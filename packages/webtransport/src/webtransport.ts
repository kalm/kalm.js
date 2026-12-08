import type { Http3Server } from '@fails-components/webtransport';

type WebTransportConfig = {
  cert: string
  key: string
  socketTimeout?: number
  secret: string
  serverCertificateHashes?: { algorithm: 'sha-256' | string, value: any }[]
};

type WebTransportHandle = {
  socket: WebTransportBidirectionalStream
  _writer?: WritableStreamDefaultWriter
  _timer?: ReturnType<typeof setTimeout>
  _isActive?: boolean
  _isKilled?: boolean
};

const NEWLINE = 0x0a;
// Decodes complete frames only, so a shared decoder does not need streaming mode
const decoder = new TextDecoder('utf-8');

/** Finds the next '\n\n' delimiter in a chunk */
function indexOfDelimiter(chunk: Uint8Array, from: number): number {
  let index = chunk.indexOf(NEWLINE, from);
  while (index !== -1 && index + 1 < chunk.length) {
    if (chunk[index + 1] === NEWLINE) return index;
    index = chunk.indexOf(NEWLINE, index + 2);
  }
  return -1;
}

/**
 * Splits a stream into '\n\n'-delimited frames.
 * Works on bytes: a newline byte can't be part of a multi-byte utf8 character, so only complete frames are decoded,
 * and their size is known without measuring the decoded string.
 * Only new chunks are scanned, and partial frames are joined once complete, so large frames are processed in linear time.
 */
function createFrameParser(onFrame: (frame: string, bytes: number) => void): (chunk: Uint8Array) => void {
  const pending: Uint8Array[] = [];
  let pendingBytes = 0;

  function completePending(): void {
    const bytes = pendingBytes;
    let frame = pending[0];
    if (pending.length > 1) {
      frame = new Uint8Array(bytes);
      let offset = 0;
      for (let i = 0; i < pending.length; i++) {
        frame.set(pending[i], offset);
        offset += pending[i].length;
      }
    }
    pending.length = 0;
    pendingBytes = 0;
    if (bytes > 0) onFrame(decoder.decode(frame), bytes);
  }

  return function parse(chunk: Uint8Array): void {
    let start = 0;
    // The delimiter may be split across two chunks
    if (chunk[0] === NEWLINE && pendingBytes > 0) {
      const last = pending[pending.length - 1];
      if (last[last.length - 1] === NEWLINE) {
        pending[pending.length - 1] = last.subarray(0, last.length - 1);
        pendingBytes--;
        completePending();
        start = 1;
      }
    }

    let end = indexOfDelimiter(chunk, start);
    while (end !== -1) {
      if (pendingBytes > 0) {
        if (end > start) {
          pending.push(chunk.subarray(start, end));
          pendingBytes += end - start;
        }
        completePending();
      }
      // Common case: the whole frame is in this chunk, decode it in place
      else if (end > start) onFrame(decoder.decode(chunk.subarray(start, end)), end - start);
      start = end + 2;
      end = indexOfDelimiter(chunk, start);
    }

    if (start < chunk.length) {
      const rest = (start === 0) ? chunk : chunk.subarray(start);
      pending.push(rest);
      pendingBytes += rest.length;
    }
  };
}

export default function webtransport({ cert, key, secret, socketTimeout = 30000, serverCertificateHashes = [] }: WebTransportConfig): KalmTransport {
  const encoder = new TextEncoder();

  return function socket(params: ClientConfig, emitter: NodeJS.EventEmitter): Socket {
    let listener: Http3Server;

    async function bind(): Promise<void> {
      if (typeof window !== 'undefined') throw new Error('Cannot create a WebTransport server from the browser');
      if (!cert) throw new Error('Missing cert to create a secure WebTransport server');
      if (!key) throw new Error('Missing key to create a secure WebTransport server');
      if (!secret) throw new Error('Missing secret to create a secure WebTransport server');

      const webtransport = await import('@fails-components/webtransport');

      listener = new webtransport.Http3Server({
        port: params.port,
        privKey: key,
        cert,
        secret,
        host: params.host,
        defaultDatagramsReadableMode: 'bytes',

      });
      listener.startServer();
      setTimeout(() => emitter.emit('ready'), 1);

      // Accepts sessions in the background, so that `bind` (and the `ready` event) does not wait for the server to stop
      _acceptSessions();
    }

    async function _acceptSessions(): Promise<void> {
      try {
        const sessionStream = await listener.sessionStream('/');
        const sessionReader = sessionStream.getReader();
        sessionReader.closed.catch((e: any) => console.log('session reader closed with error!', e));

        while (!listener['isKilled']) {
          const { done, value } = await sessionReader.read();
          if (done) break;

          value.closed.catch((e: any) => {
            console.log('Session closed with error! ' + e);
          });

          value.ready.then(() => {
            value.createBidirectionalStream().then(bd => emitter.emit('socket', { socket: bd }));
          });
        }
      }
      catch (err) {
        emitter.emit('error', err);
      }
    }

    function send(handle: WebTransportHandle, payload: RawFrame | string): void {
      if (!handle || !handle.socket) return;
      // A stream can only have one writer at a time: acquire it once and reuse it
      if (!handle._writer) handle._writer = handle.socket.writable.getWriter();
      // Frames are delimited, as the stream can split or merge writes
      const encoded = encoder.encode(`${JSON.stringify(payload)}\n\n`);
      handle._writer.write(encoded).catch(err => emitter.emit('error', err));
      handle._isActive = true;
    }

    function stop(): void {
      if (listener) {
        listener['isKilled'] = true;
        listener.stopServer();
      }
    }

    async function _addSocketListeners(connection: WebTransportHandle) {
      emitter.emit('connect');
      connection._isActive = true;

      const reader = connection.socket.readable.getReader();
      const parse = createFrameParser((frame, payloadBytes) => {
        let body: RawFrame;
        try {
          body = JSON.parse(frame);
        }
        catch (err) {
          emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
          return;
        }
        emitter.emit('frame', { body, payloadBytes });
      });

      reader.closed.catch((err: any) => emitter.emit('error', err));

      while (!connection._isKilled) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        parse(value);
        connection._isActive = true;
      }

      emitter.emit('disconnected');
    }

    function connect(handle?: WebTransportHandle): WebTransportHandle {
      const connection: WebTransportHandle = {
        socket: null,
        _isActive: false,
      };

      if (handle && handle.socket) {
        connection.socket = handle.socket;
        _addSocketListeners(connection);
      }
      else {
        const wt = new WebTransport(`https://${params.host}:${params.port}`, { serverCertificateHashes });
        wt.ready.then(() => wt.createBidirectionalStream().then((bd) => {
          connection.socket = bd;
          _addSocketListeners(connection);
        }));
      }

      connection._timer = setInterval(() => checkTimeout(connection), socketTimeout);

      return connection;
    }

    function checkTimeout(handle: WebTransportHandle) {
      if (!handle._isActive) {
        disconnect(handle);
      }
      else {
        handle._isActive = false;
      }
    }

    function remote(/* handle: WebTransportHandle */): Remote {
      return {
        host: null,
        port: null,
      };
    }

    function disconnect(handle) {
      if (handle) {
        handle._isKilled = true;

        clearInterval(handle._timer);
      }
    }

    return {
      bind,
      connect,
      disconnect,
      remote,
      send,
      stop,
    };
  };
}
