import { describe, it, mock } from 'node:test';
import { EventEmitter as NodeEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { EventEmitter } from '../../../kalm/src/utils/events.ts';
import ws from '../../src/ws.ts';

describe('ws transport', () => {
  it('basic setup', () => {
    assert.strictEqual(typeof ws, 'function');
    const transport = ws();
    assert.strictEqual(typeof transport, 'function');
    const socket = transport({}, new EventEmitter());

    assert.strictEqual(typeof socket.bind, 'function');
    assert.strictEqual(typeof socket.connect, 'function');
    assert.strictEqual(typeof socket.disconnect, 'function');
    assert.strictEqual(typeof socket.remote, 'function');
    assert.strictEqual(typeof socket.stop, 'function');
    assert.strictEqual(typeof socket.send, 'function');
  });

  describe('Given an empty handle reference and no configs', () => {
    const transport = ws();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return null values', () => {
        assert.deepStrictEqual(socket.remote(), { host: null, port: null });
      });
    });
  });

  describe('Given a handle reference and no configs', () => {
    const transport = ws();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return handle\'s values from headers', () => {
        assert.deepStrictEqual(
          socket.remote({
            headers: { 'x-forwarded-for': '127.0.0.1' },
            _remote: { host: '10.0.0.1', port: 3000 },
          }),
          { host: '127.0.0.1', port: 3000 },
        );
      });

      it('should return handle\'s values from the upgrade request', () => {
        assert.deepStrictEqual(
          socket.remote({ _remote: { host: '127.0.0.1', port: 3000 } }),
          { host: '127.0.0.1', port: 3000 },
        );
      });
    });
  });
});

/** A socket from the 'ws' library: Node style events, plus EventTarget style ones */
function wsLibHandle(readyState = 1) {
  const handle = new NodeEmitter() as any;
  handle.addEventListener = (name, fn) => handle.on(name, fn);
  handle.readyState = readyState;
  handle.send = mock.fn();
  handle.close = mock.fn();
  return handle;
}

/** A native WebSocket (browser, Node's global WebSocket): EventTarget only */
function nativeHandle(readyState = 1) {
  const handle = new EventTarget() as any;
  handle.readyState = readyState;
  handle.send = mock.fn();
  handle.close = mock.fn();
  return handle;
}

function setup(t, handle, config = {}) {
  // Mocked, so that the idle timers never keep the test process alive
  t.mock.timers.enable({ apis: ['setInterval'] });
  const emitter = new EventEmitter();
  const frames = [];
  const errors = [];
  emitter.on('frame', frame => frames.push(frame));
  emitter.on('error', err => errors.push(err));
  const transport = ws({ socketTimeout: 1000, ...config })({ host: '127.0.0.1', port: 9999 }, emitter);
  transport.connect(handle);
  return { emitter, frames, errors, transport };
}

const multiByte = JSON.stringify({ s: 'héllo 😀 世界' });

describe('ws transport: receiving', () => {
  describe('from a ws library socket', () => {
    it('should parse text messages, and report their size in bytes', (t) => {
      const handle = wsLibHandle();
      const { frames } = setup(t, handle);
      handle.emit('message', Buffer.from(multiByte), false);
      assert.deepStrictEqual(frames, [{ body: JSON.parse(multiByte), payloadBytes: Buffer.byteLength(multiByte) }]);
    });

    it('should parse ArrayBuffer and fragmented messages', (t) => {
      const handle = wsLibHandle();
      const { frames } = setup(t, handle);
      const bytes = Buffer.from(multiByte);
      handle.emit('message', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), true);
      handle.emit('message', [bytes.subarray(0, 5), bytes.subarray(5)], true);
      assert.deepStrictEqual(frames.map(f => f.payloadBytes), [bytes.length, bytes.length]);
      assert.deepStrictEqual(frames.map(f => f.body), [JSON.parse(multiByte), JSON.parse(multiByte)]);
    });

    it('should not touch binaryType', (t) => {
      const handle = wsLibHandle();
      setup(t, handle);
      assert.strictEqual(handle.binaryType, undefined);
    });
  });

  describe('from a native WebSocket', () => {
    it('should parse string messages, and report their size in bytes', (t) => {
      const handle = nativeHandle();
      const { frames } = setup(t, handle);
      handle.dispatchEvent(new MessageEvent('message', { data: multiByte }));
      assert.deepStrictEqual(frames, [{ body: JSON.parse(multiByte), payloadBytes: Buffer.byteLength(multiByte) }]);
    });

    it('should parse binary messages', (t) => {
      const handle = nativeHandle();
      const { frames } = setup(t, handle);
      assert.strictEqual(handle.binaryType, 'arraybuffer');
      const bytes = new TextEncoder().encode(multiByte);
      handle.dispatchEvent(new MessageEvent('message', { data: bytes.buffer }));
      assert.deepStrictEqual(frames, [{ body: JSON.parse(multiByte), payloadBytes: bytes.length }]);
    });
  });

  it('should emit an error for malformed messages', (t) => {
    const handle = wsLibHandle();
    const { frames, errors } = setup(t, handle);
    handle.emit('message', Buffer.from('not json'), false);
    handle.emit('message', Buffer.from('{"a":1}'), false);
    assert.match(errors[0].message, /^Unable to parse frame/);
    assert.deepStrictEqual(frames.map(f => f.body), [{ a: 1 }]);
  });
});

describe('ws transport: sending', () => {
  it('should send serialized frames on open sockets', (t) => {
    const handle = nativeHandle(1);
    const { transport } = setup(t, handle);
    transport.send(handle, { frameId: 1, channels: { a: [1] } });
    assert.deepStrictEqual(handle.send.mock.calls[0].arguments, ['{"frameId":1,"channels":{"a":[1]}}']);
  });

  it('should queue frames until the socket opens, then send them in order, once serialized', (t) => {
    const handle = nativeHandle(0);
    const { emitter, transport } = setup(t, handle);
    const connect = mock.fn();
    emitter.on('connect', connect);
    transport.send(handle, { frameId: 1, channels: {} });
    transport.send(handle, { frameId: 2, channels: {} });
    assert.strictEqual(handle.send.mock.callCount(), 0);
    handle.readyState = 1;
    handle.dispatchEvent(new Event('open'));
    assert.strictEqual(connect.mock.callCount(), 1);
    assert.deepStrictEqual(handle.send.mock.calls.map(c => c.arguments[0]), ['{"frameId":1,"channels":{}}', '{"frameId":2,"channels":{}}']);
  });

  it('should ignore missing handles', (t) => {
    const { transport } = setup(t, nativeHandle());
    assert.doesNotThrow(() => transport.send(null, { frameId: 1, channels: {} }));
  });
});

describe('ws transport: lifecycle', () => {
  it('should emit disconnected when the socket closes, and stop the idle timer', (t) => {
    const handle = nativeHandle();
    const { emitter } = setup(t, handle);
    const disconnected = mock.fn();
    emitter.on('disconnected', disconnected);
    handle.dispatchEvent(new Event('close'));
    assert.strictEqual(disconnected.mock.callCount(), 1);
    t.mock.timers.tick(5000);
    assert.strictEqual(handle.close.mock.callCount(), 0);
  });

  it('should close idle sockets', (t) => {
    const handle = nativeHandle();
    setup(t, handle);
    t.mock.timers.tick(999);
    assert.strictEqual(handle.close.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.strictEqual(handle.close.mock.callCount(), 1);
  });

  it('should keep active sockets open', (t) => {
    const handle = wsLibHandle();
    setup(t, handle);
    t.mock.timers.tick(900);
    handle.emit('message', Buffer.from('{}'), false);
    t.mock.timers.tick(100);
    assert.strictEqual(handle.close.mock.callCount(), 0);
  });

  it('should close the socket on disconnect, and ignore missing handles', (t) => {
    const handle = nativeHandle();
    const { transport } = setup(t, handle);
    transport.disconnect(handle);
    assert.strictEqual(handle.close.mock.callCount(), 1);
    assert.doesNotThrow(() => transport.disconnect(null));
  });
});
