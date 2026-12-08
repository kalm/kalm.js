import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dynamic } from '../../../src/routines/dynamic.ts';

describe('Dynamic routine', () => {
  it('should reject intervals below 1ms', () => {
    assert.throws(() => dynamic({ maxInterval: 0 }), /Must be above or equal to 1/);
  });

  it('should emit once per interval, starting from the first add', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 10 })({}, emit);
    queue.add({});
    t.mock.timers.tick(5);
    queue.add({});
    assert.strictEqual(queue.size(), 2);
    t.mock.timers.tick(4);
    assert.strictEqual(emit.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.strictEqual(emit.mock.callCount(), 1);
    assert.strictEqual(queue.size(), 0);
    // Idle: no timer, no emit
    t.mock.timers.tick(50);
    assert.strictEqual(emit.mock.callCount(), 1);
  });

  it('should emit immediately when reaching maxPackets', () => {
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 1000, maxPackets: 2 })({}, emit);
    queue.add({});
    assert.strictEqual(emit.mock.callCount(), 0);
    queue.add({});
    assert.strictEqual(emit.mock.callCount(), 1);
    queue.stop();
  });

  it('should emit immediately when reaching the bytes threshold, counting binary payloads only', () => {
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 1000, threshold: 4 })({}, emit);
    queue.add('a long string, not counted');
    queue.add({ foo: 'not counted either' });
    queue.add(new Uint8Array(2));
    assert.strictEqual(emit.mock.callCount(), 0);
    queue.add(new ArrayBuffer(2));
    assert.strictEqual(emit.mock.callCount(), 1);
    queue.add(Buffer.alloc(4));
    assert.strictEqual(emit.mock.callCount(), 2);
    queue.stop();
  });

  it('should increase frame ids on every emit', () => {
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 1000, maxPackets: 1 })({}, emit);
    queue.add({});
    queue.add({});
    queue.add({});
    assert.deepStrictEqual(emit.mock.calls.map(c => c.arguments[0]), [0, 1, 2]);
  });

  it('should emit when flushed, and cancel the pending timer', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 10 })({}, emit);
    queue.add({});
    queue.flush();
    assert.strictEqual(emit.mock.callCount(), 1);
    t.mock.timers.tick(20);
    assert.strictEqual(emit.mock.callCount(), 1);
  });

  it('should not emit once stopped', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const emit = mock.fn();
    const queue = dynamic({ maxInterval: 10 })({}, emit);
    queue.add({});
    queue.stop();
    t.mock.timers.tick(20);
    assert.strictEqual(emit.mock.callCount(), 0);
  });
});
