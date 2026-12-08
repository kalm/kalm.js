import { describe, it, mock } from 'node:test';
import dgram from 'node:dgram';
import assert from 'node:assert/strict';
import { EventEmitter } from '../../../kalm/src/utils/events.ts';
import udp from '../../src/udp.ts';

describe('UDP transport', () => {
  it('basic setup', () => {
    assert.strictEqual(typeof udp, 'function');
    const transport = udp();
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
    const transport = udp();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return null values', () => {
        assert.deepStrictEqual(socket.remote(), { host: null, port: null });
      });
    });
  });

  describe('Given a handle reference and no configs', () => {
    const transport = udp();
    const socket = transport({}, new EventEmitter());

    describe('when fetching remote', () => {
      it('should return handle\'s values', () => {
        assert.deepStrictEqual(
          socket.remote({ host: '127.0.0.1', port: 3000 }),
          { host: '127.0.0.1', port: 3000 },
        );
      });
    });
  });
});

describe('UDP transport: sending', () => {
  function setup() {
    const emitter = new EventEmitter();
    const errors = [];
    emitter.on('error', err => errors.push(err));
    const transport = udp()({ host: '127.0.0.1', port: 9999 }, emitter);
    const handle = { host: '10.0.0.1', port: 5000, socket: { send: mock.fn() } } as any;
    return { transport, handle, errors };
  }

  it('should send the serialized frame as bytes, and mark the handle as active', () => {
    const { transport, handle } = setup();
    transport.send(handle, { frameId: 1, channels: { a: ['é'] } });
    const [data, port, host] = handle.socket.send.mock.calls[0].arguments;
    assert.ok(Buffer.isBuffer(data));
    assert.strictEqual(data.toString('utf8'), '{"frameId":1,"channels":{"a":["é"]}}');
    assert.strictEqual(port, 5000);
    assert.strictEqual(host, '10.0.0.1');
    assert.strictEqual(handle._isActive, true);
  });

  it('should refuse packets of 16384 bytes or more, measured in bytes', () => {
    const { transport, handle, errors } = setup();
    // Fewer than 16384 characters, but more than 16384 bytes
    transport.send(handle, { frameId: 1, channels: { a: ['😀'.repeat(5000)] } });
    assert.strictEqual(handle.socket.send.mock.callCount(), 0);
    assert.match(errors[0].message, /larger than 16384 bytes, tried to send \d+ bytes/);
  });

  it('should ignore missing handles and closed sockets', () => {
    const { transport, handle } = setup();
    assert.doesNotThrow(() => transport.send(null, { frameId: 1, channels: {} }));
    handle.socket = null;
    assert.doesNotThrow(() => transport.send(handle, { frameId: 1, channels: {} }));
  });
});

describe('UDP transport: receiving (server side)', () => {
  it('should deliver every datagram of a burst to the peer\'s client, in order', async () => {
    const port = 40000 + Math.floor(Math.random() * 10000);
    const emitter = new EventEmitter();
    const transport = udp()({ host: '127.0.0.1', port }, emitter);
    const peerClient = new EventEmitter() as any;
    const frames = [];
    const sockets = [];
    peerClient.on('frame', frame => frames.push(frame));
    emitter.on('socket', (handle) => {
      sockets.push(handle);
      // What the server does for a new peer
      peerClient.local = { host: handle.host, port: handle.port };
      emitter.emit('connection', peerClient);
    });
    transport.bind();
    await new Promise(resolve => emitter.once('ready', resolve));

    const sender = dgram.createSocket('udp4');
    const count = 50;
    try {
      await new Promise<void>((resolve) => {
        let sent = 0;
        for (let i = 0; i < count; i++) {
          sender.send(JSON.stringify({ frameId: i, channels: {} }), port, '127.0.0.1', () => {
            if (++sent === count) resolve();
          });
        }
      });
      const deadline = Date.now() + 2000;
      while (frames.length < count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    }
    finally {
      sender.close();
      transport.stop();
    }
    assert.strictEqual(sockets.length, 1);
    assert.deepStrictEqual(frames.map(f => f.body.frameId), Array.from({ length: count }, (_v, i) => i));
    assert.strictEqual(frames[0].payloadBytes, Buffer.byteLength(JSON.stringify({ frameId: 0, channels: {} })));
  });
});
