/**
 * Behaviors shared by the stream transports (TCP, IPC): framing, sending and idle timeouts.
 * Runs against a fake socket, so that chunk boundaries can be controlled.
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter as NodeEmitter } from 'node:events';
import { EventEmitter } from '../../packages/kalm/src/utils/events.ts';

type Factory = (config: { socketTimeout?: number }) => KalmTransport;

function fakeSocket() {
  const socket = new NodeEmitter() as NodeEmitter & { write: any, end: any, destroy: any };
  socket.write = mock.fn();
  socket.end = mock.fn();
  socket.destroy = mock.fn();
  return socket;
}

export function describeStreamTransport(name: string, factory: Factory): void {
  function setup(config: { socketTimeout?: number } = { socketTimeout: 0 }) {
    const emitter = new EventEmitter();
    const frames: { body: any, payloadBytes: number }[] = [];
    const errors: Error[] = [];
    emitter.on('frame', frame => frames.push(frame));
    emitter.on('error', err => errors.push(err));
    const transport = factory(config)({ port: 9999, host: '127.0.0.1' }, emitter);
    const handle = fakeSocket();
    transport.connect(handle);
    const feed = (...chunks: (string | Buffer)[]) => chunks.forEach(chunk => handle.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    return { emitter, frames, errors, transport, handle, feed };
  }

  const wire = (...bodies: object[]) => bodies.map(body => `${JSON.stringify(body)}\n\n`).join('');

  describe(`${name} transport: framing`, () => {
    it('should parse a frame and report its size, without the delimiter', () => {
      const { frames, feed } = setup();
      feed('{"a":1}\n\n');
      assert.deepStrictEqual(frames, [{ body: { a: 1 }, payloadBytes: 7 }]);
    });

    it('should parse every frame of a chunk, in order', () => {
      const { frames, feed } = setup();
      feed(wire({ n: 1 }, { n: 2 }, { n: 3 }));
      assert.deepStrictEqual(frames.map(f => f.body.n), [1, 2, 3]);
    });

    it('should report the size of multi-byte frames in bytes', () => {
      const { frames, feed } = setup();
      const bodies = [{ s: 'ascii' }, { s: 'héllo 😀 世界' }, { s: 'ascii again' }];
      feed(wire(...bodies));
      assert.deepStrictEqual(frames.map(f => f.body), bodies);
      assert.deepStrictEqual(frames.map(f => f.payloadBytes), bodies.map(b => Buffer.byteLength(JSON.stringify(b))));
    });

    it('should wait for incomplete frames', () => {
      const { frames, feed } = setup();
      feed('{"a":');
      assert.strictEqual(frames.length, 0);
      feed('1}');
      assert.strictEqual(frames.length, 0);
      feed('\n\n');
      assert.deepStrictEqual(frames, [{ body: { a: 1 }, payloadBytes: 7 }]);
    });

    it('should handle chunks split anywhere, including within delimiters and multi-byte characters', () => {
      const bodies = [{ s: 'é😀' }, { n: 1 }, { s: '世界' }];
      const bytes = Buffer.from(wire(...bodies));
      const expected = bodies.map(b => ({ body: b, payloadBytes: Buffer.byteLength(JSON.stringify(b)) }));
      for (let i = 0; i <= bytes.length; i++) {
        for (let j = i; j <= bytes.length; j++) {
          const { frames, feed } = setup();
          const parts = [bytes.subarray(0, i), bytes.subarray(i, j), bytes.subarray(j)].filter(p => p.length > 0);
          feed(...parts.map(p => Buffer.from(p)));
          assert.deepStrictEqual(frames, expected, `split at ${i} and ${j}`);
        }
      }
    });

    it('should handle frames arriving one byte at a time', () => {
      const { frames, feed } = setup();
      const bodies = [{ s: 'é😀' }, { n: 2 }];
      for (const byte of Buffer.from(wire(...bodies))) feed(Buffer.from([byte]));
      assert.deepStrictEqual(frames.map(f => f.body), bodies);
    });

    it('should reassemble large frames spread over many chunks', () => {
      const { frames, feed } = setup();
      const body = { list: Array.from({ length: 5000 }, (_v, i) => ({ i, s: 'é' })) };
      const bytes = Buffer.from(wire(body, { tail: true }));
      for (let i = 0; i < bytes.length; i += 1000) feed(Buffer.from(bytes.subarray(i, i + 1000)));
      assert.deepStrictEqual(frames.map(f => f.body), [body, { tail: true }]);
      assert.strictEqual(frames[0].payloadBytes, Buffer.byteLength(JSON.stringify(body)));
    });

    it('should ignore empty frames', () => {
      const { frames, feed } = setup();
      feed('\n\n{"a":1}\n\n\n\n{"b":2}\n\n');
      assert.deepStrictEqual(frames.map(f => f.body), [{ a: 1 }, { b: 2 }]);
    });

    it('should match delimiters from the start of a newline run, leaving an odd newline to the next frame', () => {
      const { frames, feed } = setup();
      feed('{"a":1}\n\n\n{"b":2}\n\n');
      assert.deepStrictEqual(frames, [{ body: { a: 1 }, payloadBytes: 7 }, { body: { b: 2 }, payloadBytes: 8 }]);
    });

    it('should emit an error for malformed frames, and keep parsing the next ones', () => {
      const { frames, errors, feed } = setup();
      feed('not json\n\n{"a":1}\n\n');
      assert.strictEqual(errors.length, 1);
      assert.match(errors[0].message, /^Unable to parse frame/);
      assert.deepStrictEqual(frames.map(f => f.body), [{ a: 1 }]);
    });
  });

  describe(`${name} transport: socket events`, () => {
    it('should forward connect, error and close events', () => {
      const { emitter, handle } = setup();
      const connect = mock.fn();
      const error = mock.fn();
      const disconnected = mock.fn();
      emitter.on('connect', connect);
      emitter.on('error', error);
      emitter.on('disconnected', disconnected);
      handle.emit('connect');
      handle.emit('error', new Error('oops'));
      handle.emit('close');
      assert.strictEqual(connect.mock.callCount(), 1);
      assert.strictEqual(error.mock.calls[0].arguments[0].message, 'oops');
      assert.strictEqual(disconnected.mock.callCount(), 1);
    });
  });

  describe(`${name} transport: send`, () => {
    it('should write the serialized frame followed by the delimiter', () => {
      const { transport, handle } = setup();
      transport.send(handle, { frameId: 1, channels: { a: [1] } });
      assert.deepStrictEqual(handle.write.mock.calls[0].arguments, ['{"frameId":1,"channels":{"a":[1]}}\n\n']);
    });

    it('should ignore missing handles', () => {
      const { transport } = setup();
      assert.doesNotThrow(() => transport.send(null, { frameId: 1, channels: {} }));
    });
  });

  describe(`${name} transport: disconnect`, () => {
    it('should end and destroy the socket', () => {
      const { transport, handle } = setup();
      transport.disconnect(handle);
      assert.strictEqual(handle.end.mock.callCount(), 1);
      assert.strictEqual(handle.destroy.mock.callCount(), 1);
    });

    it('should ignore missing handles', () => {
      const { transport } = setup();
      assert.doesNotThrow(() => transport.disconnect(null));
    });
  });

  describe(`${name} transport: idle timeout`, () => {
    it('should close connections idle for socketTimeout', (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const { handle } = setup({ socketTimeout: 1000 });
      t.mock.timers.tick(999);
      assert.strictEqual(handle.destroy.mock.callCount(), 0);
      t.mock.timers.tick(1);
      assert.strictEqual(handle.destroy.mock.callCount(), 1);
    });

    it('should postpone the timeout when receiving data', (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const { handle, feed } = setup({ socketTimeout: 1000 });
      t.mock.timers.tick(400);
      feed('{"a":1}\n\n');
      t.mock.timers.tick(1000);
      assert.strictEqual(handle.destroy.mock.callCount(), 0);
      // Closed between socketTimeout and 1.5x socketTimeout after the last activity
      t.mock.timers.tick(500);
      assert.strictEqual(handle.destroy.mock.callCount(), 1);
    });

    it('should postpone the timeout when sending data', (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const { transport, handle } = setup({ socketTimeout: 1000 });
      t.mock.timers.tick(400);
      transport.send(handle, { frameId: 0, channels: {} });
      t.mock.timers.tick(1000);
      assert.strictEqual(handle.destroy.mock.callCount(), 0);
      t.mock.timers.tick(500);
      assert.strictEqual(handle.destroy.mock.callCount(), 1);
    });

    it('should stop checking once the socket is closed', (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const { handle } = setup({ socketTimeout: 1000 });
      handle.emit('close');
      t.mock.timers.tick(5000);
      assert.strictEqual(handle.destroy.mock.callCount(), 0);
    });

    it('should be disabled with a socketTimeout of 0', (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const { handle } = setup({ socketTimeout: 0 });
      t.mock.timers.tick(100000);
      assert.strictEqual(handle.destroy.mock.callCount(), 0);
    });
  });
}
