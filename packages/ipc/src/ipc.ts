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

const DELIMITER = Buffer.from('\n\n');
const NEWLINE = 0x0a;

/** Socket fields used to track idle connections */
type ActivityTracking = {
  _isActive?: boolean
  _idleChecks?: number
  _timer?: ReturnType<typeof setInterval>
};

/**
 * Splits a stream into '\n\n'-delimited frames.
 * Delimiters are found on bytes (a newline byte can't be part of a multi-byte utf8 character), and all the complete frames of a chunk
 * are decoded at once, then split within V8, so that small frames don't each cost native calls.
 * Only new chunks are scanned, and partial frames are joined once complete, so large frames are processed in linear time.
 */
function createFrameParser(onFrame: (frame: string, bytes: number) => void): (chunk: Buffer) => void {
  const pending: Buffer[] = [];
  let pendingBytes = 0;

  function completePending(): void {
    const bytes = pendingBytes;
    const frame = (pending.length === 1) ? pending[0] : Buffer.concat(pending, bytes);
    pending.length = 0;
    pendingBytes = 0;
    if (bytes > 0) onFrame(frame.toString('utf8'), bytes);
  }

  /** Emits the frames of a region that starts on a frame and ends right before a delimiter */
  function splitRegion(chunk: Buffer, start: number, end: number): void {
    const text = chunk.toString('utf8', start, end);
    // Each byte decoded to exactly one character (ascii, the usual case for JSON): frame sizes are their lengths.
    // A region is never split within a character, so this holds for every frame of the region
    const oneBytePerChar = (text.length === end - start);
    let from = 0;
    let index = text.indexOf('\n\n');
    while (true) {
      const to = (index === -1) ? text.length : index;
      if (to > from) {
        const frame = (from === 0 && to === text.length) ? text : text.substring(from, to);
        onFrame(frame, oneBytePerChar ? frame.length : Buffer.byteLength(frame, 'utf8'));
      }
      if (index === -1) return;
      from = index + 2;
      index = text.indexOf('\n\n', from);
    }
  }

  function keep(chunk: Buffer, start: number): void {
    if (start < chunk.length) {
      const rest = (start === 0) ? chunk : chunk.subarray(start);
      pending.push(rest);
      pendingBytes += rest.length;
    }
  }

  return function parse(chunk: Buffer): void {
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

    // Completes the frame started in previous chunks
    if (pendingBytes > 0) {
      const end = chunk.indexOf(DELIMITER, start);
      if (end === -1) {
        keep(chunk, start);
        return;
      }
      if (end > start) {
        pending.push(chunk.subarray(start, end));
        pendingBytes += end - start;
      }
      completePending();
      start = end + 2;
    }

    // Every remaining complete frame ends at, or before, the last delimiter of the chunk
    const last = chunk.lastIndexOf(DELIMITER);
    if (last >= start) {
      // In a run of newlines, delimiters are matched from the start of the run (like a forward scan would):
      // an odd newline is left to the next frame
      let runStart = last;
      while (runStart > start && chunk[runStart - 1] === NEWLINE) runStart--;
      const runLength = last + 2 - runStart;
      if (runStart > start) splitRegion(chunk, start, runStart);
      start = runStart + runLength - (runLength % 2);
    }

    keep(chunk, start);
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

    function disconnect(handle: net.Socket & ActivityTracking): void {
      if (handle) {
        clearInterval(handle._timer);
        handle.end();
        handle.destroy();
      }
    }

    function connect(handle: IPCSocket): IPCSocket {
      const connection: net.Socket = handle || net.connect(location);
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
      const tracked = connection as net.Socket & ActivityTracking;
      connection.on('data', (chunk: Buffer) => {
        tracked._isActive = true;
        parse(chunk);
      });
      connection.on('error', err => emitter.emit('error', err));
      connection.on('connect', () => emitter.emit('connect'));
      connection.on('close', () => {
        clearInterval(tracked._timer);
        emitter.emit('disconnected');
      });
      // Idle connections are closed after socketTimeout to 1.5x socketTimeout without reads or writes.
      // An activity flag is used rather than socket.setTimeout, which resets a timer on every read and write
      if (socketTimeout > 0) {
        tracked._isActive = false;
        tracked._idleChecks = 0;
        tracked._timer = setInterval(() => checkTimeout(tracked), socketTimeout / 2);
        // Like socket timeouts, does not keep the process alive
        tracked._timer.unref();
      }
      return connection;
    }

    function checkTimeout(handle: net.Socket & ActivityTracking): void {
      if (handle._isActive) {
        handle._isActive = false;
        handle._idleChecks = 0;
      }
      // Two checks in a row without activity: idle for at least socketTimeout
      else if (++handle._idleChecks >= 2) disconnect(handle);
    }

    function stop(): void {
      if (listener) listener.close();
    }

    function send(handle: net.Socket & ActivityTracking, payload: RawFrame): void {
      if (handle) {
        handle._isActive = true;
        handle.write(`${JSON.stringify(payload)}\n\n`);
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
