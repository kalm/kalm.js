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

/** Counts the utf8 bytes of a string without allocating (browser compatible, unlike Buffer.byteLength) */
function utf8Length(str: string): number {
  let bytes = str.length;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      // Surrogate pair: 4 bytes for 2 UTF-16 code units
      bytes += 2;
      i++;
    }
    else bytes += 2;
  }
  return bytes;
}

/**
 * Splits a utf8 stream into '\n\n'-delimited frames.
 * Only new chunks are scanned, and partial frames are joined once complete, so large frames are processed in linear time.
 */
function createFrameParser(onFrame: (frame: string) => void): (chunk: string) => void {
  const pending: string[] = [];

  function complete(lastPart: string): void {
    let frame = lastPart;
    if (pending.length > 0) {
      pending.push(lastPart);
      frame = pending.join('');
      pending.length = 0;
    }
    if (frame !== '') onFrame(frame);
  }

  return function parse(chunk: string): void {
    let start = 0;
    // The delimiter may be split across two chunks
    if (chunk[0] === '\n' && pending.length > 0 && pending[pending.length - 1].endsWith('\n')) {
      const last = pending.pop();
      complete(last.substring(0, last.length - 1));
      start = 1;
    }

    let end = chunk.indexOf('\n\n', start);
    while (end !== -1) {
      complete(chunk.substring(start, end));
      start = end + 2;
      end = chunk.indexOf('\n\n', start);
    }

    if (start < chunk.length) pending.push(start === 0 ? chunk : chunk.substring(start));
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
          console.log('sessionReader.read() - waiting for session...');
          const { done, value } = await sessionReader.read();
          if (done) {
            console.log('done! break loop.');
            break;
          }

          value.closed.then(() => {
            console.log('Session closed successfully!');
          }).catch((e: any) => {
            console.log('Session closed with error! ' + e);
          });

          value.ready.then(() => {
            console.log('session ready!', value);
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
      // One decoder per stream, in streaming mode, so multi-byte characters split across chunks are preserved
      const decoder = new TextDecoder('utf-8');
      const parse = createFrameParser((frame) => {
        let body: RawFrame;
        try {
          body = JSON.parse(frame);
        }
        catch (err) {
          emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
          return;
        }
        emitter.emit('frame', { body, payloadBytes: utf8Length(frame) });
      });

      reader.closed.catch((err: any) => emitter.emit('error', err));

      while (!connection._isKilled) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        console.log('got value!', value);
        // value is a Uint8Array.
        parse(decoder.decode(value, { stream: true }));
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
