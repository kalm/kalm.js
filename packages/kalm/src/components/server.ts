import { log } from '../utils/logger.ts';
import { EventEmitter } from '../utils/events.ts';
import { uniqueLabel } from '../utils/label.ts';
import { Client } from './client.ts';

export function Server(params: ClientConfig, emitter: EventEmitter): Server {
  const connections = [];
  const socket: Socket = params.transport(params, emitter);

  function broadcast(channel: string, payload: Serializable): void {
    connections.forEach(c => c.write(channel, payload));
  }

  function stop(): void {
    log('stopping server');

    connections.forEach(connection => connection.destroy());
    connections.length = 0;
    socket.stop();
  }

  function _handleError(err) {
    log(`error ${err}`);
  }

  function handleConnection(handle) {
    const origin: Remote = socket.remote(handle);

    const clientEmitter = new EventEmitter();
    const client = Client({
      ...params,
      host: origin.host,
      isServer: true,
      port: origin.port,
      label: `${params.label}.${uniqueLabel()}`,
      server: {
        broadcast,
        connections,
        label: params.label,
        stop,
      },
    }, clientEmitter, handle);

    connections.push(client);
    emitter.emit('connection', client);
    log(`connection from ${origin.host}:${origin.port}`);

    clientEmitter._onInternal('disconnected', () => {
      const clientIndex = connections.findIndex(o => o == client);
      if (clientIndex > -1) connections.splice(clientIndex, 1);
    });
  }

  emitter._onInternal('socket', handleConnection);
  emitter._onInternal('error', _handleError);
  log(`listening on ${params.host}:${params.port}`);
  socket.bind();

  return Object.assign(emitter, {
    label: params.label,
    port: params.port,
    broadcast,
    stop,
    connections,
    transport: socket,
  });
}
