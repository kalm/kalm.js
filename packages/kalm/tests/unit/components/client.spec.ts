import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '../../../src/components/client.ts';
import { EventEmitter } from '../../../src/utils/events.ts';

/** A routine that only emits when flushed */
function manualRoutine() {
  const state = { add: mock.fn(), stop: mock.fn(), wrap: null as (frameId: number) => void, frameId: 0 };
  const routine = (_params, wrap) => {
    state.wrap = wrap;
    return {
      add: state.add,
      size: () => 0,
      flush: () => wrap(state.frameId++),
      stop: state.stop,
    };
  };
  return { routine, state };
}

/** A transport that records the frames sent, as they would be serialized */
function recordingTransport() {
  const state = { sent: [] as any[], disconnect: mock.fn(), handle: { id: 'handle' } };
  const transport = () => ({
    bind: () => {},
    connect: handle => handle || state.handle,
    disconnect: state.disconnect,
    remote: () => ({ host: 'remote-host', port: 1234 }),
    send: (_handle, payload) => state.sent.push(JSON.parse(JSON.stringify(payload))),
    stop: () => {},
  });
  return { transport, state };
}

function setup(params: Partial<ClientConfig> = {}) {
  const r = manualRoutine();
  const t = recordingTransport();
  const emitter = new EventEmitter();
  const client = Client({
    host: '127.0.0.1',
    port: 3000,
    json: true,
    label: 'test',
    routine: r.routine,
    transport: t.transport,
    ...params,
  } as ClientConfig, emitter);
  /** Simulates a frame arriving from the transport */
  const receive = (channels: object, frameId = 7, payloadBytes = 100) => emitter.emit('frame', { body: { frameId, channels }, payloadBytes });
  return { client, routine: r.state, transport: t.state, receive };
}

describe('Client', () => {
  describe('instance', () => {
    it('should expose the client API', () => {
      const { client } = setup();
      for (const method of ['write', 'destroy', 'disconnect', 'subscribe', 'unsubscribe', 'getChannels', 'on', 'once', 'off', 'listenerCount']) {
        assert.strictEqual(typeof client[method], 'function', method);
      }
      assert.strictEqual(client.label, 'test');
      assert.deepStrictEqual(client.remote, { host: '127.0.0.1', port: 3000 });
      assert.strictEqual(client.local, null);
    });

    it('should use the transport for the remote of server-side clients', () => {
      const { client } = setup({ isServer: true });
      assert.deepStrictEqual(client.remote, { host: 'remote-host', port: 1234 });
      assert.deepStrictEqual(client.local, { host: '127.0.0.1', port: 3000 });
    });
  });

  describe('#write', () => {
    it('should queue messages per channel and send them as one frame', () => {
      const { client, routine, transport } = setup();
      client.write('a', { n: 1 });
      client.write('b', { n: 2 });
      client.write('a', { n: 3 });
      assert.strictEqual(routine.add.mock.callCount(), 3);
      assert.strictEqual(transport.sent.length, 0);
      routine.wrap(5);
      assert.deepStrictEqual(transport.sent, [{ frameId: 5, channels: { a: [{ n: 1 }, { n: 3 }], b: [{ n: 2 }] } }]);
    });

    it('should hand the original message to the routine', () => {
      const { client, routine } = setup({ json: false });
      const message = Buffer.from('hello');
      client.write('a', message);
      assert.strictEqual(routine.add.mock.calls[0].arguments[0], message);
    });

    it('should clear the queues once sent, and skip empty frames', () => {
      const { client, routine, transport } = setup();
      client.write('a', 1);
      routine.wrap(0);
      routine.wrap(1);
      assert.strictEqual(transport.sent.length, 1);
    });

    it('should not send channels without queued messages', () => {
      const { client, routine, transport } = setup();
      client.subscribe('idle', () => {});
      client.write('a', 1);
      routine.wrap(0);
      assert.deepStrictEqual(Object.keys(transport.sent[0].channels), ['a']);
    });

    it('should keep the frame\'s channel order: array indexes first, then insertion order', () => {
      const { client, routine, transport } = setup();
      client.write('b', 1);
      client.write(10, 1);
      client.write('a', 1);
      client.write(2, 1);
      routine.wrap(0);
      assert.deepStrictEqual(Object.keys(transport.sent[0].channels), ['2', '10', 'b', 'a']);
    });

    it('should treat numbers and their string form as the same channel', () => {
      const { client, routine, transport } = setup();
      client.write(1, 'x');
      client.write('1', 'y');
      routine.wrap(0);
      assert.deepStrictEqual(transport.sent[0].channels, { 1: ['x', 'y'] });
    });

    it('should accept channel names matching Object.prototype properties', () => {
      const { client, routine, transport } = setup();
      client.write('toString', 1);
      client.write('__proto__', 2);
      client.write('constructor', 3);
      routine.wrap(0);
      assert.deepStrictEqual(JSON.stringify(transport.sent[0].channels), '{"toString":[1],"__proto__":[2],"constructor":[3]}');
    });

    it('should send binary messages as base64 strings when json is false', () => {
      const { client, routine, transport } = setup({ json: false });
      client.write('a', Buffer.from([1, 2, 3]));
      client.write('a', 'hé');
      routine.wrap(0);
      assert.deepStrictEqual(transport.sent[0].channels.a, ['AQID', Buffer.from('hé').toString('base64')]);
    });

    it('should reject unsupported binary messages when json is false', () => {
      const { client } = setup({ json: false });
      assert.throws(() => client.write('a', { foo: 'bar' }), TypeError);
    });
  });

  describe('#subscribe', () => {
    it('should throw when the handler is not a function', () => {
      const { client } = setup();
      assert.throws(() => client.subscribe('a', null), /not a function/);
      assert.throws(() => client.subscribe('a', 'nope' as any), /not a function/);
    });

    it('should call handlers with the message and its context', () => {
      const { client, receive } = setup();
      const handler = mock.fn();
      client.subscribe('a', handler);
      receive({ a: [{ n: 1 }, { n: 2 }] }, 9, 64);
      assert.strictEqual(handler.mock.callCount(), 2);
      assert.deepStrictEqual(handler.mock.calls[1].arguments, [{ n: 2 }, {
        client,
        frame: { channel: 'a', id: 9, messageIndex: 1, payloadBytes: 64, payloadMessages: 2 },
      }]);
    });

    it('should give each handler its own context', () => {
      const { client, receive } = setup();
      const contexts = [];
      client.subscribe('a', (_m, ctx) => contexts.push(ctx));
      client.subscribe('a', (_m, ctx) => contexts.push(ctx));
      receive({ a: [1] });
      assert.notStrictEqual(contexts[0], contexts[1]);
      assert.notStrictEqual(contexts[0].frame, contexts[1].frame);
    });

    it('should call handlers detached, with an undefined `this`', () => {
      const { client, receive } = setup();
      const handler = mock.fn(function () {});
      client.subscribe('a', handler);
      receive({ a: [1] });
      assert.strictEqual(handler.mock.callCount(), 1);
      assert.strictEqual(handler.mock.calls[0].this, undefined);
    });

    it('should dispatch channels in the frame\'s order, and messages in order', () => {
      const { client, receive } = setup();
      const calls = [];
      client.subscribe('a', m => calls.push(`a${m}`));
      client.subscribe('b', m => calls.push(`b${m}`));
      receive({ b: [1, 2], a: [3] });
      assert.deepStrictEqual(calls, ['b1', 'b2', 'a3']);
    });

    it('should match numeric subscriptions with incoming channel names', () => {
      const { client, receive } = setup();
      const handler = mock.fn();
      client.subscribe(1, handler);
      receive({ 1: ['x'] });
      assert.strictEqual(handler.mock.callCount(), 1);
      assert.strictEqual(handler.mock.calls[0].arguments[1].frame.channel, '1');
    });

    it('should ignore channels without subscriptions, inherited names and malformed frames', () => {
      const { client, receive } = setup();
      const handler = mock.fn();
      client.subscribe('a', handler);
      assert.doesNotThrow(() => {
        receive({ other: [1], toString: [1], constructor: [1] });
        receive({ a: 'not an array' });
        receive(null);
        emitFrame(client, null);
        emitFrame(client, { frameId: 1 });
      });
      assert.strictEqual(handler.mock.callCount(), 0);
    });

    it('should skip handlers removed while a message is dispatched', () => {
      const { client, receive } = setup();
      const second = mock.fn();
      client.subscribe('a', () => client.unsubscribe('a', second));
      client.subscribe('a', second);
      receive({ a: [1, 2] });
      assert.strictEqual(second.mock.callCount(), 0);
    });

    it('should call handlers added during a dispatch from the next message on', () => {
      const { client, receive } = setup();
      const late = mock.fn();
      let added = false;
      client.subscribe('a', () => {
        if (!added) client.subscribe('a', late);
        added = true;
      });
      receive({ a: [1, 2] });
      assert.deepStrictEqual(late.mock.calls.map(c => c.arguments[0]), [2]);
    });

    it('should stop dispatching a channel unsubscribed during the dispatch', () => {
      const { client, receive } = setup();
      const handler = mock.fn(() => client.unsubscribe('a'));
      client.subscribe('a', handler);
      receive({ a: [1, 2, 3] });
      assert.strictEqual(handler.mock.callCount(), 1);
    });

    it('should decode binary messages when json is false', () => {
      const { client, receive } = setup({ json: false });
      const received = [];
      client.subscribe('a', m => received.push(m));
      receive({ a: ['AQID', [4, 5]] });
      assert.deepStrictEqual(received, [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]);
    });

    it('should give each handler its own copy of binary messages', () => {
      const { client, receive } = setup({ json: false });
      const received = [];
      client.subscribe('a', m => received.push(m));
      client.subscribe('a', m => received.push(m));
      receive({ a: ['AQID'] });
      assert.notStrictEqual(received[0], received[1]);
    });
  });

  describe('#unsubscribe', () => {
    it('should remove a single handler', () => {
      const { client, receive } = setup();
      const kept = mock.fn();
      const removed = mock.fn();
      client.subscribe('a', kept);
      client.subscribe('a', removed);
      client.unsubscribe('a', removed);
      receive({ a: [1] });
      assert.strictEqual(kept.mock.callCount(), 1);
      assert.strictEqual(removed.mock.callCount(), 0);
    });

    it('should remove all handlers when none is given, and forget the channel', () => {
      const { client, receive } = setup();
      const handler = mock.fn();
      client.subscribe('a', handler);
      client.subscribe('a', handler);
      client.unsubscribe('a');
      receive({ a: [1] });
      assert.strictEqual(handler.mock.callCount(), 0);
      assert.deepStrictEqual(client.getChannels(), []);
    });

    it('should accept numeric channel names', () => {
      const { client } = setup();
      client.subscribe('5', () => {});
      client.unsubscribe(5);
      assert.deepStrictEqual(client.getChannels(), []);
    });

    it('should keep channels that still have queued messages', () => {
      const { client, routine, transport } = setup();
      const handler = () => {};
      client.subscribe('a', handler);
      client.write('a', 1);
      client.unsubscribe('a', handler);
      assert.deepStrictEqual(client.getChannels(), ['a']);
      routine.wrap(0);
      assert.deepStrictEqual(transport.sent[0].channels, { a: [1] });
    });

    it('should ignore unknown channels and handlers', () => {
      const { client } = setup();
      client.subscribe('a', () => {});
      assert.doesNotThrow(() => client.unsubscribe('unknown'));
      assert.doesNotThrow(() => client.unsubscribe('a', () => {}));
      assert.deepStrictEqual(client.getChannels(), ['a']);
    });
  });

  describe('#getChannels', () => {
    it('should list array indexes first, in ascending order, then other names in insertion order', () => {
      const { client } = setup();
      client.subscribe('z', () => {});
      client.subscribe(10, () => {});
      client.write('a', 1);
      client.subscribe(2, () => {});
      client.subscribe('01', () => {});
      assert.deepStrictEqual(client.getChannels(), ['2', '10', 'z', 'a', '01']);
    });
  });

  describe('events', () => {
    it('should still emit frames to public listeners', () => {
      const { client, receive } = setup();
      const listener = mock.fn();
      client.on('frame', listener);
      receive({ a: [1] }, 3, 12);
      assert.deepStrictEqual(listener.mock.calls[0].arguments[0], { body: { frameId: 3, channels: { a: [1] } }, payloadBytes: 12 });
    });

    it('should not count its own handlers as listeners', () => {
      const { client } = setup();
      for (const event of ['connect', 'disconnected', 'error', 'frame']) {
        assert.strictEqual(client.listenerCount(event), 0, event);
      }
    });

    it('should stop the routine and emit disconnect asynchronously when the transport disconnects', async () => {
      const { client, routine } = setup();
      const disconnect = mock.fn();
      client.on('disconnect', disconnect);
      client.emit('disconnected');
      assert.strictEqual(routine.stop.mock.callCount(), 1);
      assert.strictEqual(disconnect.mock.callCount(), 0);
      await new Promise(resolve => setTimeout(resolve, 5));
      assert.strictEqual(disconnect.mock.callCount(), 1);
    });
  });

  describe('#destroy', () => {
    it('should flush pending messages, stop the routine and disconnect the transport', async () => {
      const { client, routine, transport } = setup({ isServer: true });
      client.write('a', 1);
      client.destroy();
      assert.deepStrictEqual(transport.sent[0].channels, { a: [1] });
      assert.strictEqual(routine.stop.mock.callCount(), 1);
      await new Promise(resolve => setTimeout(resolve, 5));
      assert.strictEqual(transport.disconnect.mock.callCount(), 1);
      assert.strictEqual(transport.disconnect.mock.calls[0].arguments[0], transport.handle);
    });

    it('should not disconnect a client that never connected', async () => {
      const { client, transport } = setup();
      client.destroy();
      await new Promise(resolve => setTimeout(resolve, 5));
      assert.strictEqual(transport.disconnect.mock.callCount(), 0);
    });

    it('should disconnect a client once connected', async () => {
      const { client, transport } = setup();
      client.emit('connect');
      client.disconnect();
      await new Promise(resolve => setTimeout(resolve, 5));
      assert.strictEqual(transport.disconnect.mock.callCount(), 1);
    });
  });
});

function emitFrame(client, body) {
  client.emit('frame', { body, payloadBytes: 0 });
}
