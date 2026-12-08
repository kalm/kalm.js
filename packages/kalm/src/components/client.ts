import { EventEmitter } from '../utils/events.ts';
import { log } from '../utils/logger.ts';
import { decodeBinary, encodeBinary, toBytes } from '../utils/binary.ts';

export function Client(params: ClientConfig, emitter: EventEmitter, socket?: any): Client {
  // Sockets handed over by a server are already connected and will not emit a 'connect' event
  let connected = params.isServer ? 2 : 1;

  type Channel = {
    name: string
    packets: any[]
    handlers: ((packet: any, context: Context) => void)[]
  };

  // Prototype-less, so that channel names like "constructor" or "__proto__" can't resolve to inherited properties
  const channels: { [channel: string]: Channel } = Object.create(null);
  const routine = params.routine(params, _wrap);
  const transport: Socket = params.transport(params, emitter);
  let instance = null;

  const remote: Remote = (params.isServer) ? transport.remote(socket) : { host: params.host, port: params.port };
  const local: Remote = (params.isServer) ? { host: params.host, port: params.port } : null;

  function _resolveChannel(channelName: string): Channel {
    if (!(channelName in channels)) {
      channels[channelName] = {
        name: channelName,
        packets: [],
        handlers: [],
      };
    }
    return channels[channelName];
  }

  function getChannels() {
    return Object.keys(channels);
  }

  function _wrap(frameId: number): void {
    const payload = { frameId, channels: {} };
    let hasPackets = false;
    for (const channelName in channels) {
      if (channels[channelName].packets.length > 0) {
        hasPackets = true;
        payload.channels[channelName] = channels[channelName].packets;
      }
    }

    if (hasPackets) {
      transport.send(socket, payload);
    }

    for (const channelName in channels) {
      channels[channelName].packets.length = 0;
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
    if (frame && frame.channels) {
      Object.keys(frame.channels).forEach((channelName) => {
        frame.channels[channelName].forEach((packet, messageIndex) => {
          if (channelName in channels) {
            channels[channelName].handlers.forEach(handler => handler(
              (params.json ? packet : decodeBinary(packet)),
              {
                client: instance,
                frame: {
                  channel: channelName,
                  id: frame.frameId,
                  messageIndex,
                  payloadBytes: frameEvent.payloadBytes,
                  payloadMessages: frame.channels[channelName].length,
                },
              },
            ));
          }
        });
      });
    }
  }

  function _handleDisconnect() {
    connected = 0;
    if (typeof routine.stop === 'function') routine.stop();
    log(`lost connection to ${params.host}:${params.port}`);
    // Gives a chance for other internal listeners to run their business logic
    setTimeout(() => emitter.emit('disconnect'), 0);
  }

  function write(channelName: string, message: Serializable): void {
    // The routine receives the original message, so that binary payload sizes can be measured
    const original = message;
    if (params.json !== true) {
      message = encodeBinary(toBytes(message));
    }

    _resolveChannel(channelName).packets.push(message);
    routine.add(original);
  }

  function destroy(): void {
    routine.flush();
    if (typeof routine.stop === 'function') routine.stop();
    if (connected > 1) setTimeout(() => transport.disconnect(socket), 0);
  }

  function subscribe(channelName: string, handler: (msg: any, context: Context) => void): void {
    if (!handler || typeof handler !== 'function') throw new Error(`Subscribe handler is not a function: ${String(handler)}`);
    _resolveChannel(channelName).handlers.push(handler);
  }

  function unsubscribe(channelName: string, handler?: (msg: any, context: Context) => void): void {
    if (!(channelName in channels)) return;
    if (handler) {
      const index = channels[channelName].handlers.indexOf(handler);
      if (index > -1) channels[channelName].handlers.splice(index, 1);
    }
    else channels[channelName].handlers = [];

    if (channels[channelName].handlers.length === 0 && channels[channelName].packets.length === 0) delete channels[channelName];
  }

  emitter.on('connect', _handleConnect);
  emitter.on('disconnected', _handleDisconnect);
  emitter.on('error', _handleError);
  emitter.on('frame', _handleRequest);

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
