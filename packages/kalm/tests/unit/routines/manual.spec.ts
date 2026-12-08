import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { manual } from '../../../src/routines/manual.ts';

describe('Manual routine', () => {
  it('should only emit when flushed', () => {
    const emit = mock.fn();
    const routine = manual();
    const queue = routine.queue({}, emit);
    queue.add({});
    queue.add({});
    assert.strictEqual(queue.size(), 2);
    assert.strictEqual(emit.mock.callCount(), 0);
    routine.flush();
    assert.strictEqual(emit.mock.callCount(), 1);
    assert.strictEqual(queue.size(), 0);
  });

  it('should flush every queue sharing the routine', () => {
    const first = mock.fn();
    const second = mock.fn();
    const routine = manual();
    routine.queue({}, first);
    routine.queue({}, second);
    routine.flush();
    assert.strictEqual(first.mock.callCount(), 1);
    assert.strictEqual(second.mock.callCount(), 1);
  });

  it('should increase frame ids per queue', () => {
    const emit = mock.fn();
    const routine = manual();
    const queue = routine.queue({}, emit);
    routine.flush();
    queue.flush();
    assert.deepStrictEqual(emit.mock.calls.map(c => c.arguments[0]), [0, 1]);
  });

  it('should forget stopped queues', () => {
    const emit = mock.fn();
    const routine = manual();
    routine.queue({}, emit).stop();
    routine.flush();
    assert.strictEqual(emit.mock.callCount(), 0);
  });
});
