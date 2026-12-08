/* Requires ------------------------------------------------------------------ */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { connect, listen } from '../../packages/kalm/dist/kalm.js';

import ipc from '../../packages/ipc/dist/ipc.js';
import tcp from '../../packages/tcp/dist/tcp.js';
import udp from '../../packages/udp/dist/udp.js';
import ws from '../../packages/ws/dist/ws.js';

const transports = { ipc, tcp, udp, ws };

/* Suite -------------------------------------------------------------------- */

describe('Transport behaviors', () => {
  Object.keys(transports).forEach((name, index) => {
    describe(`${name}`, () => {
      const port = 3200 + index;
      let server;
      let client;

      function start(options = {}) {
        server = listen({ transport: transports[name](), port, ...options });
        server.on('error', (e) => {
          throw e;
        });
        client = connect({ transport: transports[name](), port, ...options });
        client.on('error', (e) => {
          throw e;
        });
      }

      /** Resolves with the server-side client of the first connection */
      const connection = (): Promise<any> => new Promise(resolve => server.once('connection', resolve));

      afterEach((_t, done) => {
        client?.destroy();
        server?.stop();
        server = null;
        client = null;
        setTimeout(() => done(), 100);
      });

      it('should report the frame size in bytes for multi-byte payloads', async () => {
        start();
        const payload = { text: 'héllo 😀 世界' };
        const connected = connection();
        client.write('test', payload);
        const remote = await connected;
        const [message, context] = await new Promise<any[]>(resolve => remote.subscribe('test', (m, ctx) => resolve([m, ctx])));
        assert.deepStrictEqual(message, payload);
        const frame = JSON.stringify({ frameId: 0, channels: { test: [payload] } });
        assert.strictEqual(context.frame.payloadBytes, Buffer.byteLength(frame));
      });

      it('should deliver a burst of messages, in order', async () => {
        start();
        const count = (name === 'udp') ? 100 : 1000;
        const connected = connection();
        for (let i = 0; i < count; i++) client.write('burst', { i, text: 'é' });
        const remote = await connected;
        const received = await new Promise<number[]>((resolve) => {
          const list = [];
          remote.subscribe('burst', (m) => {
            list.push(m.i);
            if (list.length === count) resolve(list);
          });
        });
        assert.deepStrictEqual(received, Array.from({ length: count }, (_v, i) => i));
      });

      it('should route numeric channel names and names matching Object.prototype properties', async () => {
        start();
        const connected = connection();
        client.write(42, 'number');
        client.write('toString', 'toString');
        client.write('__proto__', 'proto');
        const remote = await connected;
        const received = await new Promise<string[]>((resolve) => {
          const list = [];
          const collect = (m) => {
            list.push(m);
            if (list.length === 3) resolve(list.sort());
          };
          remote.subscribe('42', collect);
          remote.subscribe('toString', collect);
          remote.subscribe('__proto__', collect);
        });
        assert.deepStrictEqual(received, ['number', 'proto', 'toString']);
      });

      it('should send binary messages when json is false', async () => {
        start({ json: false });
        const connected = connection();
        client.write('bin', Buffer.from([0, 1, 254, 255]));
        const remote = await connected;
        const message = await new Promise(resolve => remote.subscribe('bin', resolve));
        assert.deepStrictEqual(message, new Uint8Array([0, 1, 254, 255]));
      });

      it('should emit raw frames to public listeners', async () => {
        start();
        const connected = connection();
        client.write('test', { foo: 'bar' });
        const remote = await connected;
        const frame: any = await new Promise(resolve => remote.on('frame', resolve));
        assert.deepStrictEqual(frame.body.channels, { test: [{ foo: 'bar' }] });
        assert.ok(frame.payloadBytes > 0);
      });

      it('should answer back through the server-side client', async () => {
        start();
        server.on('connection', c => c.subscribe('ping', m => c.write('pong', m + 1)));
        const answer = new Promise(resolve => client.subscribe('pong', resolve));
        client.write('ping', 1);
        assert.strictEqual(await answer, 2);
      });
    });
  });
});
