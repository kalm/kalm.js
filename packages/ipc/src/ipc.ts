import net from 'node:net';
import fs from 'node:fs';

interface IPCSocket extends net.Socket {
  server?: {
    _connectionKey: string
  }
  _server?: {
    _pipeName: string
  }
  _handle?: {
    fd: number
  }
}

type IPCConfig = {
  socketTimeout?: number
  path?: string
};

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

// Windows only supports named pipes, which live in a dedicated namespace
const defaultPath = (typeof process === 'object' && process.platform === 'win32') ? '\\\\?\\pipe\\app.socket-' : '/tmp/app.socket-';

export default function ipc({ socketTimeout = 30000, path: socketPath = defaultPath }: IPCConfig = {}): KalmTransport {
  if (typeof window !== 'undefined') throw new Error('Cannot use IPC from the browser');
  if (typeof socketPath !== 'string' || socketPath === '') throw new Error(`Invalid IPC location, path must be a non-empty string: ${socketPath}`);

  return function socket(params: ClientConfig, emitter: NodeJS.EventEmitter): Socket {
    let listener: net.Server;
    const location = `${socketPath}${params.port}`;

    /**
     * A socket file left behind by a crashed process makes listen fail with EADDRINUSE.
     * If nothing answers on it, it is stale: remove it and try again (once).
     */
    function _recoverStaleSocket(originalError: Error): void {
      const probe = net.connect(location);
      probe.on('connect', () => {
        probe.destroy();
        emitter.emit('error', originalError);
      });
      probe.on('error', (probeError: NodeJS.ErrnoException) => {
        if (probeError.code !== 'ECONNREFUSED') {
          emitter.emit('error', originalError);
          return;
        }
        try {
          fs.unlinkSync(location);
        }
        catch (unlinkError) {
          emitter.emit('error', unlinkError);
          return;
        }
        listener.listen(location);
      });
    }

    function bind(): void {
      let retried = false;
      listener = net.createServer(soc => emitter.emit('socket', soc));
      listener.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && !retried) {
          retried = true;
          _recoverStaleSocket(err);
          return;
        }
        emitter.emit('error', err);
      });
      listener.listen(location, () => emitter.emit('ready'));
    }

    function remote(handle: IPCSocket): Remote {
      return {
        host: handle?._server?._pipeName || handle?.server?._connectionKey || null,
        port: handle?._handle?.fd || null,
      };
    }

    function disconnect(handle): void {
      if (handle) {
        handle.end();
        handle.destroy();
      }
    }

    function connect(handle: IPCSocket): IPCSocket {
      const connection: net.Socket = handle || net.connect(location);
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
      return connection;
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
