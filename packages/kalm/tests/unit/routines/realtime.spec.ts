import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { realtime } from '../../../src/routines/realtime.ts';

describe('Realtime routine', () => {
  it('should emit synchronously on every add, with increasing frame ids', () => {
    const emit = mock.fn();
    const queue = realtime()({}, emit);
    queue.add(1);
    queue.add(2);
    assert.deepStrictEqual(emit.mock.calls.map(c => c.arguments[0]), [0, 1]);
    assert.strictEqual(queue.size(), 0);
  });

  it('should treat realtime() and realtime({}) the same', () => {
    const emit = mock.fn();
    realtime({})({}, emit).add(1);
    assert.strictEqual(emit.mock.callCount(), 1);
  });

  it('should defer emits to the next cycle when deferred', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const emit = mock.fn();
    const queue = realtime({ deferred: true })({}, emit);
    queue.add(1);
    assert.strictEqual(emit.mock.callCount(), 0);
    t.mock.timers.tick(0);
    assert.strictEqual(emit.mock.callCount(), 1);
  });

  it('should not emit when flushed', () => {
    const emit = mock.fn();
    realtime()({}, emit).flush();
    assert.strictEqual(emit.mock.callCount(), 0);
  });
});
