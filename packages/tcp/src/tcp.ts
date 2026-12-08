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
      let buffer = '';
      // Decodes as utf8 at the stream level, so multi-byte characters split across chunks are not corrupted
      connection.setEncoding('utf8');
      connection.on('data', (req: string) => {
        buffer += req;
        const chunks = buffer.split('\n\n');
        if (buffer.substring(buffer.length - 2) !== '\n\n') {
          buffer = chunks[chunks.length - 1];
          chunks.pop();
        }
        else {
          buffer = '';
        }

        for (let i = 0; i < chunks.length; i++) {
          if (chunks[i] === '') continue;
          let body: RawFrame;
          try {
            body = JSON.parse(chunks[i]);
          }
          catch (err) {
            emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
            continue;
          }
          emitter.emit('frame', { body, payloadBytes: Buffer.byteLength(req) });
        }
      });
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
