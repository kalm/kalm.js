import { WebSocket as WSClient, WebSocketServer } from 'ws';

const nativeAPIExists = (typeof WebSocket !== 'undefined');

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

    function _decode(evt): { text: string, bytes: number } {
      const raw = (evt && evt.data !== undefined) ? evt.data : evt;
      if (typeof raw === 'string') return { text: raw, bytes: utf8Length(raw) };
      return { text: new TextDecoder().decode(raw), bytes: raw.byteLength };
    }

    function connect(handle?: WSHandle): WSHandle {
      const protocol: string = ((!!secure) || (!!cert && !!key)) === true ? 'wss' : 'ws';
      const connection: WSHandle = handle || new (nativeAPIExists ? WebSocket : WSClient)(`${protocol}://${params.host}:${params.port}`);
      connection.binaryType = 'arraybuffer';
      const evtType: string = nativeAPIExists ? 'addEventListener' : 'on';
      connection._queue = [];
      connection._timer = setInterval(() => checkTimeout(connection), socketTimeout);
      connection._isActive = false;
      connection[evtType]('message', (evt) => {
        connection._isActive = true;
        let decoded: { text: string, bytes: number };
        let body: RawFrame;
        try {
          decoded = _decode(evt);
          body = JSON.parse(decoded.text);
        }
        catch (err) {
          emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
          return;
        }
        emitter.emit('frame', { body, payloadBytes: decoded.bytes });
      });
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
