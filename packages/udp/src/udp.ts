import dgram from 'dgram';

type UDPSocketHandle = {
  socket: dgram.Socket
  port: number
  host: string
  _timer?: ReturnType<typeof setInterval>
  _isActive?: boolean
  /** Whether the socket was created by this handle (client side) rather than shared with the server listener */
  _owned?: boolean
  _closed?: boolean
};

type UDPConfig = {
  type?: dgram.SocketType
  localAddr?: string
  reuseAddr?: boolean
  reusePort?: boolean
  socketTimeout?: number
};

type CacheEntry = {
  client: Client
  handle: UDPSocketHandle
  data: Buffer[]
  /** Whether an emitFrames call is already scheduled for this peer */
  scheduled?: boolean
};

function _parse(data: Buffer, emitter: { emit: (evt: string, payload: any) => any }): RawFrame | undefined {
  try {
    return JSON.parse(data.toString());
  }
  catch (err) {
    emitter.emit('error', new Error(`Unable to parse frame: ${err.message}`));
    return undefined;
  }
}

export default function udp({ type = 'udp4', localAddr, reuseAddr = false, reusePort = false, socketTimeout = 30000 }: UDPConfig = {}): KalmTransport {
  if (typeof window !== 'undefined') throw new Error('Cannot use UDP from the browser');

  return function socket(params: ClientConfig, emitter: NodeJS.EventEmitter): Socket {
    let listener: dgram.Socket;
    let clientCache: { [key: string]: CacheEntry } = Object.create(null);

    // Appends client instance and message queue
    function addClient(client: Client): void {
      const local: Remote = client.local;
      const key = `${local.host}:${local.port}`;

      // Client connection - skip
      if (local.host === params.host && local.port === params.port) return;
      if (!clientCache[key]) return;
      clientCache[key].client = client;

      // Forgets the peer once its client goes away, so that a new connection from the same address can be made
      client.on('disconnected', () => {
        if (clientCache[key] && clientCache[key].client === client) delete clientCache[key];
      });

      scheduleFrames(key);
    }

    function scheduleFrames(key: string): void {
      const entry = clientCache[key];
      if (!entry || entry.scheduled) return;
      entry.scheduled = true;
      setImmediate(() => emitFrames(key));
    }

    function emitFrames(key) {
      const entry = clientCache[key];
      if (entry) entry.scheduled = false;
      if (entry && entry.client) {
        for (let i = 0; i < entry.data.length; i++) {
          const body = _parse(entry.data[i], entry.client);
          if (body !== undefined) entry.client.emit('frame', { body, payloadBytes: entry.data[i].length });
        }
        entry.data.length = 0;
      }
    }

    function remote(handle: UDPSocketHandle): Remote {
      return {
        host: handle?.host || null,
        port: handle?.port || null,
      };
    }

    function send(handle: UDPSocketHandle, payload: RawFrame | string): void {
      if (!handle) return;
      // Encoded once, both to measure the packet and to send it
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      if (encoded.length >= 16384) {
        emitter.emit('error', new Error(`UDP Cannot send packets larger than 16384 bytes, tried to send ${encoded.length} bytes`));
        return;
      }
      if (handle.socket) {
        handle.socket.send(encoded, handle.port, handle.host);
      }
      handle._isActive = true;
    }

    function stop(): void {
      for (const key in clientCache) {
        if (clientCache[key].handle) clearInterval(clientCache[key].handle._timer);
      }
      clientCache = Object.create(null);
      if (listener) {
        listener.close();
        listener = null;
      }
    }

    function disconnect(handle?: UDPSocketHandle): void {
      if (handle) {
        if (handle._closed) return;
        handle._closed = true;
        clearInterval(handle._timer);
        // Only close sockets created for this handle, server-side handles share the server's listener
        if (handle._owned && handle.socket) {
          try {
            handle.socket.close();
          }
          catch {
            // Socket was already closed
          }
        }
        handle.socket = null;
      }
      setImmediate(() => emitter.emit('disconnected'));
    }

    function connect(handle?: UDPSocketHandle): UDPSocketHandle {
      if (handle) {
        // Server-side handle: activity is tracked by the server listener in `resolveClient`
        handle._isActive = true;
        handle._timer = setInterval(() => checkTimeout(handle), socketTimeout);
        return handle;
      }
      const connection = dgram.createSocket(type as dgram.SocketType) as dgram.Socket & { _parent: UDPSocketHandle };

      connection.on('error', err => emitter.emit('error', err));
      connection.on('message', (req) => {
        connection._parent._isActive = true;
        const body = _parse(req, emitter);
        if (body !== undefined) emitter.emit('frame', { body, payloadBytes: req.length });
      });
      // Without a localAddr, binds on all interfaces so that non-loopback hosts can be reached
      connection.bind(0, localAddr);

      const res: UDPSocketHandle = {
        host: params.host,
        port: params.port,
        socket: connection,
        _timer: null,
        _isActive: false,
        _owned: true,
      };

      connection._parent = res;

      setImmediate(() => emitter.emit('connect'));

      res._timer = setInterval(() => checkTimeout(res), socketTimeout);

      return res;
    }

    function resolveClient(origin, data) {
      const key = `${origin.address}:${origin.port}`;

      if (!clientCache[key]) {
        const handle: UDPSocketHandle = {
          host: origin.address,
          port: origin.port,
          socket: listener,
        };
        clientCache[key] = {
          client: null,
          handle,
          data: [],
        };
        emitter.emit('socket', handle);
      }

      if (data) {
        clientCache[key].handle._isActive = true;
        clientCache[key].data.push(data);
        scheduleFrames(key);
      }
    }

    function checkTimeout(handle: UDPSocketHandle) {
      if (!handle._isActive) {
        disconnect(handle);
      }
      else {
        handle._isActive = false;
      }
    }

    function bind(): void {
      listener = dgram.createSocket({ type: type as dgram.SocketType, reuseAddr, reusePort });
      listener.on('message', (data, origin) => resolveClient(origin, data));
      listener.on('error', err => emitter.emit('error', err));
      listener.bind(params.port, localAddr || params.host);
      setImmediate(() => emitter.emit('ready'));
    }

    if (emitter && typeof emitter.on === 'function') emitter.on('connection', addClient);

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
