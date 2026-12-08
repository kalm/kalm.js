import { EventEmitter } from '../utils/events.ts';
import { log } from '../utils/logger.ts';
import { decodeBinary, encodeBinary, toBytes } from '../utils/binary.ts';

/** Channel names are object keys on the wire: numbers and their string form are the same channel */
function _channelKey(channelName: string | number): string {
  return (typeof channelName === 'string') ? channelName : String(channelName);
}

/** Whether a key is ordered as an array index by Object.keys */
function _isArrayIndex(key: string): boolean {
  return /^(?:0|[1-9]\d*)$/.test(key) && +key < 4294967295;
}

export function Client(params: ClientConfig, emitter: EventEmitter, socket?: any): Client {
  // Sockets handed over by a server are already connected and will not emit a 'connect' event
  let connected = params.isServer ? 2 : 1;

  type Channel = {
    name: string
    packets: any[]
    handlers: ((packet: any, context: Context) => void)[]
  };

  // A Map, so that channel names like "constructor" or "__proto__" can't resolve to inherited properties,
  // while keeping fast lookups and allocation-free iteration (prototype-less objects are slow, dictionary-mode objects)
  const channels: Map<string, Channel> = new Map();
  const routine = params.routine(params, _wrap);
  const transport: Socket = params.transport(params, emitter);
  let instance = null;

  const remote: Remote = (params.isServer) ? transport.remote(socket) : { host: params.host, port: params.port };
  const local: Remote = (params.isServer) ? { host: params.host, port: params.port } : null;

  function _resolveChannel(channelName: string): Channel {
    let channel = channels.get(channelName);
    if (channel === undefined) {
      channel = {
        name: channelName,
        packets: [],
        handlers: [],
      };
      channels.set(channelName, channel);
    }
    return channel;
  }

  function getChannels(): string[] {
    // Same order as Object.keys on the former channels object: array indexes first, in ascending order, then insertion order
    const indexes: string[] = [];
    const names: string[] = [];
    for (const channelName of channels.keys()) {
      if (_isArrayIndex(channelName)) indexes.push(channelName);
      else names.push(channelName);
    }
    if (indexes.length === 0) return names;
    indexes.sort((a, b) => +a - +b);
    return indexes.concat(names);
  }

  function _wrap(frameId: number): void {
    // Channels are added in insertion order, and the payload object puts array indexes first: the frame's keys keep the same order
    const payload = { frameId, channels: {} };
    let hasPackets = false;
    for (const channel of channels.values()) {
      if (channel.packets.length > 0) {
        hasPackets = true;
        // Assigning "__proto__" would replace the object's prototype rather than add a channel
        if (channel.name === '__proto__') {
          Object.defineProperty(payload.channels, channel.name, { value: channel.packets, enumerable: true, writable: true, configurable: true });
        }
        else payload.channels[channel.name] = channel.packets;
      }
    }

    if (hasPackets) {
      transport.send(socket, payload);
      for (const channel of channels.values()) {
        channel.packets.length = 0;
      }
    }
  }

  function _handleConnect(): void {
    connected = 2;
    log(`connected to ${params.host}:${params.port}`);
  }

  function _handleError(err: Error): void {
    log(`error ${err.message}`);
  }

  function _handleRequest(frameEvent: { body: RawFrame, payloadBytes: number }): void {
    const frame = frameEvent.body;
    if (!frame || !frame.channels) return;
    const channelNames = Object.keys(frame.channels);
    for (let c = 0; c < channelNames.length; c++) {
      const channelName = channelNames[c];
      // Handlers can only (un)subscribe while one of them runs, so a channel without subscription can be skipped whole
      if (!channels.has(channelName)) continue;
      const packets = frame.channels[channelName];
      if (!Array.isArray(packets)) continue;
      const payloadMessages = packets.length;
      for (let messageIndex = 0; messageIndex < payloadMessages; messageIndex++) {
        // Looked up for every packet, as handlers may unsubscribe (or resubscribe) while the frame is dispatched
        const channel = channels.get(channelName);
        if (channel === undefined) continue;
        const packet = packets[messageIndex];
        // Same iteration rules as forEach: the length is fixed upfront, and removed handlers are skipped
        const handlers = channel.handlers;
        const numHandlers = handlers.length;
        for (let h = 0; h < numHandlers; h++) {
          if (!(h in handlers)) continue;
          // Called detached from the array, so that `this` stays undefined in handlers
          const handler = handlers[h];
          handler(
            (params.json ? packet : decodeBinary(packet)),
            {
              client: instance,
              frame: {
                channel: channelName,
                id: frame.frameId,
                messageIndex,
                payloadBytes: frameEvent.payloadBytes,
                payloadMessages,
              },
            },
          );
        }
      }
    }
  }

  function _handleDisconnect() {
    connected = 0;
    if (typeof routine.stop === 'function') routine.stop();
    log(`lost connection to ${params.host}:${params.port}`);
    // Gives a chance for other internal listeners to run their business logic
    setTimeout(() => emitter.emit('disconnect'), 0);
  }

  function write(channelName: string | number, message: Serializable): void {
    // The routine receives the original message, so that binary payload sizes can be measured
    const original = message;
    if (params.json !== true) {
      message = encodeBinary(toBytes(message));
    }

    _resolveChannel(_channelKey(channelName)).packets.push(message);
    routine.add(original);
  }

  function destroy(): void {
    routine.flush();
    if (typeof routine.stop === 'function') routine.stop();
    if (connected > 1) setTimeout(() => transport.disconnect(socket), 0);
  }

  function subscribe(channelName: string | number, handler: (msg: any, context: Context) => void): void {
    if (!handler || typeof handler !== 'function') throw new Error(`Subscribe handler is not a function: ${String(handler)}`);
    _resolveChannel(_channelKey(channelName)).handlers.push(handler);
  }

  function unsubscribe(channelName: string | number, handler?: (msg: any, context: Context) => void): void {
    const key = _channelKey(channelName);
    const channel = channels.get(key);
    if (channel === undefined) return;
    if (handler) {
      const index = channel.handlers.indexOf(handler);
      if (index > -1) channel.handlers.splice(index, 1);
    }
    else channel.handlers = [];

    if (channel.handlers.length === 0 && channel.packets.length === 0) channels.delete(key);
  }

  // Internal handlers are called directly, without allocating and dispatching an Event
  emitter._onInternal('connect', _handleConnect);
  emitter._onInternal('disconnected', _handleDisconnect);
  emitter._onInternal('error', _handleError);
  emitter._onInternal('frame', _handleRequest);

  if (!socket && !params.socket) log(`connecting to ${params.host}:${params.port}`);
  socket = transport.connect(socket || params.socket);

  instance = Object.assign(emitter, {
    write,
    destroy,
    disconnect: destroy,
    subscribe,
    unsubscribe,
    remote,
    local,
    label: params.label,
    getChannels,
  });
  return instance;
}
