import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from '../../../kalm/src/utils/events.ts';
import webtransport from '../../src/webtransport.ts';

describe.skip('webtransport transport', () => {
  it('basic setup', () => {
    assert.strictEqual(typeof webtransport, 'function');
    const transport = webtransport();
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
    const transport = webtransport();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return null values', () => {
        assert.deepStrictEqual(socket.remote(), { host: null, port: null });
      });
    });
  });

  describe('Given a handle reference and no configs', () => {
    const transport = webtransport();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return handle\'s values from headers', () => {
        assert.deepStrictEqual(
          socket.remote({
            headers: { 'x-forwarded-for': '127.0.0.1' },
            connection: { remotePort: 3000 },
          }),
          { host: '127.0.0.1', port: 3000 },
        );
      });

      it('should return handle\'s values from connection', () => {
        assert.deepStrictEqual(
          socket.remote({ connection: { remoteAddress: '127.0.0.1', remotePort: 3000 } }),
          { host: '127.0.0.1', port: 3000 },
        );
      });
    });
  });
});

describe('webtransport transport: streams', () => {
  const config = { cert: 'cert', key: 'key', secret: 'secret', socketTimeout: 1000 };

  // Idle timers are mocked in every test, so that they never keep the test process alive

  /** Feeds chunks through a bidirectional stream, and resolves with what was emitted once the stream ends */
  async function run(chunks: Uint8Array[]) {
    const emitter = new EventEmitter();
    const frames = [];
    const errors = [];
    emitter.on('frame', frame => frames.push(frame));
    emitter.on('error', err => errors.push(err));
    const transport = webtransport(config)({ host: '127.0.0.1', port: 9999 }, emitter);
    const ended = new Promise(resolve => emitter.once('disconnected', resolve));
    const handle = transport.connect({ socket: { readable: ReadableStream.from(chunks), writable: new WritableStream() } as any });
    await ended;
    transport.disconnect(handle);
    return { frames, errors };
  }

  const encoder = new TextEncoder();
  const wire = (...bodies: object[]) => encoder.encode(bodies.map(body => `${JSON.stringify(body)}\n\n`).join(''));

  it('should parse frames, and report their size in bytes', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const bodies = [{ s: 'ascii' }, { s: 'héllo 😀 世界' }];
    const { frames } = await run([wire(...bodies)]);
    assert.deepStrictEqual(frames, bodies.map(b => ({ body: b, payloadBytes: encoder.encode(JSON.stringify(b)).length })));
  });

  it('should handle chunks split anywhere, including within delimiters and multi-byte characters', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const bodies = [{ s: 'é😀' }, { n: 1 }];
    const bytes = wire(...bodies);
    for (let i = 1; i < bytes.length; i++) {
      const { frames } = await run([bytes.slice(0, i), bytes.slice(i)]);
      assert.deepStrictEqual(frames.map(f => f.body), bodies, `split at ${i}`);
    }
    const { frames } = await run(Array.from(bytes, byte => new Uint8Array([byte])));
    assert.deepStrictEqual(frames.map(f => f.body), bodies);
  });

  it('should ignore empty frames, and report malformed ones', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { frames, errors } = await run([encoder.encode('\n\nnot json\n\n{"a":1}\n\n\n\n')]);
    assert.deepStrictEqual(frames.map(f => f.body), [{ a: 1 }]);
    assert.match(errors[0].message, /^Unable to parse frame/);
  });

  it('should write delimited frames, reusing the stream writer', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const written: string[] = [];
    const writable = new WritableStream({ write: (chunk) => {
      written.push(new TextDecoder().decode(chunk));
    } });
    const transport = webtransport(config)({ host: '127.0.0.1', port: 9999 }, new EventEmitter());
    const handle = { socket: { writable } } as any;
    transport.send(handle, { frameId: 1, channels: {} });
    transport.send(handle, { frameId: 2, channels: {} });
    await handle._writer.ready;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(written, ['{"frameId":1,"channels":{}}\n\n', '{"frameId":2,"channels":{}}\n\n']);
    assert.strictEqual(handle._isActive, true);
  });
});
