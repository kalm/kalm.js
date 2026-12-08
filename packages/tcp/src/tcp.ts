import net from 'net';

interface TCPSocket extends net.Socket {
  _peername: {
    address: string
    port: number
  }
}

interface TCPConfig {
  socketTimeout?: number
  reusePort?: boolean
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

export default function tcp({ socketTimeout = 30000, reusePort = false }: TCPConfig = {}): KalmTransport {
  if (typeof window !== 'undefined') throw new Error('Cannot use TCP from the browser');

  return function socket(params: ClientConfig, emitter: NodeJS.EventEmitter): Socket {
    let listener: net.Server;

    function bind(): void {
      listener = net.createServer(soc => emitter.emit('socket', soc));
      listener.on('error', err => emitter.emit('error', err));
      listener.listen({ port: params.port, host: params.host, reusePort }, () => emitter.emit('ready'));
    }

    function remote(handle?: TCPSocket): Remote {
      return {
        host: handle?.remoteAddress || handle?._peername?.address || null,
        port: handle?.remotePort || handle?._peername?.port || null,
      };
    }

    function disconnect(handle: net.Socket): void {
      if (handle) {
        handle.end();
        handle.destroy();
      }
    }

    function connect(handle: TCPSocket): TCPSocket {
      const connection: net.Socket = handle || net.connect(params.port, params.host);
      const parse = createFrameParser((frame) => {
        let body: RawFrame;
        try {
          body = JSON.parse(frame);
        }
        catch (err) {
          emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
          return;
        }
        emitter.emit('frame', { body, payloadBytes: Buffer.byteLength(frame) });
      });
      // Decodes as utf8 at the stream level, so multi-byte characters split across chunks are not corrupted
      connection.setEncoding('utf8');
      connection.on('data', parse);
      connection.on('error', err => emitter.emit('error', err));
      connection.on('connect', () => emitter.emit('connect'));
      connection.on('close', () => emitter.emit('disconnected'));
      connection.setTimeout(socketTimeout, () => disconnect(connection));
      return connection as TCPSocket;
    }

    function stop(): void {
      if (listener) listener.close();
    }

    function send(handle: net.Socket, payload: RawFrame): void {
      if (handle) handle.write(`${JSON.stringify(payload)}\n\n`);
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
