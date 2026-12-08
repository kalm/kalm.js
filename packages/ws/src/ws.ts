import { WebSocket as WSClient, WebSocketServer } from 'ws';

const nativeAPIExists = (typeof WebSocket !== 'undefined');
const hasBuffer = (typeof Buffer === 'function' && typeof Buffer.byteLength === 'function');
const decoder = new TextDecoder();

type WSConfig = {
  cert?: string
  key?: string
  socketTimeout?: number
  secure?: boolean
  reusePort?: boolean
};

type WSHandle = WebSocket & {
  _queue?: string[]
  _timer?: ReturnType<typeof setTimeout>
  _remote?: Remote
  headers?: any
  _isActive?: boolean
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

/** Native byte counting where available, with a browser compatible fallback */
const byteLength: (str: string) => number = hasBuffer ? str => Buffer.byteLength(str, 'utf8') : utf8Length;

export default function ws({ cert, key, secure, socketTimeout = 30000, reusePort = false }: WSConfig = {}): KalmTransport {
  return function socket(params: ClientConfig, emitter: NodeJS.EventEmitter): Socket {
    let listener;
    let httpServer;

    async function bind(): Promise<void> {
      try {
        if (typeof window !== 'undefined') throw new Error('Cannot create a websocket server from the browser');
        if (secure) {
          if (!cert) throw new Error('Missing cert to create a secure websocket server');
          if (!key) throw new Error('Missing key to create a secure websocket server');
        }

        // Plain HTTP requests are answered with 426, like ws does for the servers it creates itself
        const rejectHttp = (req, res) => {
          res.writeHead(426, { 'Content-Type': 'text/plain' });
          res.end('Upgrade Required');
        };
        if (cert && key) {
          const https = await import('https');
          httpServer = https.createServer({ key, cert }, rejectHttp);
        }
        else {
          const http = await import('http');
          httpServer = http.createServer(rejectHttp);
        }
        // The server is created here rather than by ws, so that `reusePort` can be passed to `listen`.
        // ws forwards its 'listening' and 'error' events.
        listener = new WebSocketServer({ server: httpServer });
        listener.on('connection', (soc: WSHandle, req) => {
          // The upgrade request is the only place where the peer's address and headers are available
          soc.headers = req.headers;
          soc._remote = { host: req.socket.remoteAddress, port: req.socket.remotePort };
          emitter.emit('socket', soc);
        });
        listener.on('error', err => emitter.emit('error', err));
        listener.on('listening', () => emitter.emit('ready'));
        httpServer.listen({ port: params.port, reusePort });
      }
      catch (err) {
        emitter.emit('error', err);
      }
    }

    function send(handle: WSHandle, payload: RawFrame | string): void {
      if (!handle) return;
      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
      if (handle.readyState === 1) handle.send(serialized);
      else handle._queue.push(serialized);
      handle._isActive = true;
    }

    function stop(): void {
      if (listener) listener.close();
      // ws does not close servers it did not create
      if (httpServer) httpServer.close();
    }

    function _handleMessage(connection: WSHandle, text: string, payloadBytes: number): void {
      connection._isActive = true;
      let body: RawFrame;
      try {
        body = JSON.parse(text);
      }
      catch (err) {
        emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
        return;
      }
      emitter.emit('frame', { body, payloadBytes });
    }

    function connect(handle?: WSHandle): WSHandle {
      const protocol: string = ((!!secure) || (!!cert && !!key)) === true ? 'wss' : 'ws';
      const connection: WSHandle = handle || new (nativeAPIExists ? WebSocket : WSClient)(`${protocol}://${params.host}:${params.port}`);
      const evtType: string = nativeAPIExists ? 'addEventListener' : 'on';
      connection._queue = [];
      connection._timer = setInterval(() => checkTimeout(connection), socketTimeout);
      connection._isActive = false;
      if (typeof (connection as any).on === 'function') {
        // Node 'ws' sockets hand over the raw bytes, so the frame size is known without measuring the decoded string
        (connection as any).on('message', (data) => {
          if (Buffer.isBuffer(data)) _handleMessage(connection, data.toString('utf8'), data.length);
          else if (Array.isArray(data)) {
            const joined = Buffer.concat(data);
            _handleMessage(connection, joined.toString('utf8'), joined.length);
          }
          else _handleMessage(connection, decoder.decode(data), data.byteLength);
        });
      }
      else {
        // Native WebSockets (browser, Node's global WebSocket)
        connection.binaryType = 'arraybuffer';
        connection.addEventListener('message', (evt) => {
          const data = evt.data;
          if (typeof data === 'string') _handleMessage(connection, data, byteLength(data));
          else _handleMessage(connection, decoder.decode(data), data.byteLength);
        });
      }
      connection[evtType]('error', err => emitter.emit('error', err));
      connection[evtType]('close', () => {
        clearInterval(connection._timer);
        emitter.emit('disconnected');
      });
      connection[evtType]('open', () => {
        emitter.emit('connect');
        const queued = connection._queue;
        connection._queue = [];
        queued.forEach(payload => send(connection, payload));
        connection._isActive = true;
      });

      return connection;
    }

    function checkTimeout(handle: WSHandle) {
      if (!handle._isActive) {
        disconnect(handle);
      }
      else {
        handle._isActive = false;
      }
    }

    function remote(handle: WSHandle): Remote {
      const h = (handle && handle.headers) || {};
      const headerHost = h['x-forwarded-for'] && h['x-forwarded-for'].split(',')[0].trim();
      return {
        host: headerHost || handle?._remote?.host || null,
        port: handle?._remote?.port || null,
      };
    }

    function disconnect(handle) {
      if (handle) {
        clearInterval(handle._timer);
        handle.close();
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
