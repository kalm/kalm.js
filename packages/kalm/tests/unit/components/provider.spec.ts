import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from '../../../src/components/server.ts';
import { EventEmitter } from '../../../src/utils/events.ts';

function setup() {
  const state = { bind: mock.fn(), stop: mock.fn(), disconnect: mock.fn(), sent: [] as any[] };
  const transport = () => ({
    bind: state.bind,
    connect: handle => handle,
    disconnect: state.disconnect,
    remote: handle => ({ host: handle.host, port: handle.port }),
    // Serialized like a real transport, as the queues are cleared once sent
    send: (handle, payload) => state.sent.push({ handle, payload: JSON.parse(JSON.stringify(payload)) }),
    stop: state.stop,
  });
  // Emits every write immediately
  const routine = (_params, wrap) => ({ add: () => wrap(0), size: () => 0, flush: () => {}, stop: () => {} });
  const emitter = new EventEmitter();
  const server = Server({ host: '127.0.0.1', port: 3000, json: true, label: 'srv', transport, routine } as ClientConfig, emitter);
  /** Simulates an incoming connection */
  const accept = (host = '10.0.0.1', port = 5000) => emitter.emit('socket', { host, port });
  return { server, state, accept };
}

describe('Server', () => {
  it('should bind the transport and expose the server API', () => {
    const { server, state } = setup();
    assert.strictEqual(state.bind.mock.callCount(), 1);
    assert.strictEqual(server.label, 'srv');
    assert.strictEqual(server.port, 3000);
    assert.deepStrictEqual(server.connections, []);
    for (const method of ['broadcast', 'stop', 'on', 'off', 'listenerCount']) {
      assert.strictEqual(typeof server[method], 'function', method);
    }
  });

  it('should create a client for every incoming connection', () => {
    const { server, accept } = setup();
    const onConnection = mock.fn();
    server.on('connection', onConnection);
    accept('10.0.0.1', 5000);
    assert.strictEqual(onConnection.mock.callCount(), 1);
    const client = onConnection.mock.calls[0].arguments[0];
    assert.deepStrictEqual(server.connections, [client]);
    assert.deepStrictEqual(client.remote, { host: '10.0.0.1', port: 5000 });
    assert.match(client.label, /^srv\./);
  });

  it('should forget clients once disconnected', () => {
    const { server, accept } = setup();
    accept('10.0.0.1');
    accept('10.0.0.2');
    const [first, second] = server.connections;
    first.emit('disconnected');
    assert.deepStrictEqual(server.connections, [second]);
  });

  it('should broadcast messages to every client', () => {
    const { server, state, accept } = setup();
    accept('10.0.0.1');
    accept('10.0.0.2');
    server.broadcast('news', { n: 1 });
    assert.deepStrictEqual(state.sent.map(s => s.handle.host), ['10.0.0.1', '10.0.0.2']);
    assert.deepStrictEqual(state.sent[0].payload.channels, { news: [{ n: 1 }] });
  });

  it('should destroy clients and stop the transport when stopped', async () => {
    const { server, state, accept } = setup();
    accept();
    accept();
    server.stop();
    assert.strictEqual(server.connections.length, 0);
    assert.strictEqual(state.stop.mock.callCount(), 1);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.strictEqual(state.disconnect.mock.callCount(), 2);
  });

  it('should not count its own handlers as listeners', () => {
    const { server } = setup();
    assert.strictEqual(server.listenerCount('socket'), 0);
    assert.strictEqual(server.listenerCount('error'), 0);
  });
});
