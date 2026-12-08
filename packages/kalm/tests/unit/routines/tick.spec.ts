import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { tick } from '../../../src/routines/tick.ts';

describe('Tick routine', () => {
  it('should reject frequencies outside of ]0, 1000]', () => {
    assert.throws(() => tick({ hz: 0 }), /Unable to set Hertz/);
    assert.throws(() => tick({ hz: -1 }), /Unable to set Hertz/);
    assert.throws(() => tick({ hz: 1001 }), /Unable to set Hertz/);
    assert.doesNotThrow(() => tick({ hz: 1000 }));
  });

  it('should emit on every tick that has packets', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const emit = mock.fn();
    const queue = tick({ hz: 10 })({}, emit);
    t.mock.timers.tick(0);
    queue.add({});
    queue.add({});
    assert.strictEqual(queue.size(), 2);
    t.mock.timers.tick(100);
    assert.strictEqual(emit.mock.callCount(), 1);
    assert.strictEqual(queue.size(), 0);
    queue.stop();
  });

  it('should skip idle ticks, while still advancing the frame id', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const emit = mock.fn();
    const queue = tick({ hz: 10 })({}, emit);
    t.mock.timers.tick(0);
    t.mock.timers.tick(300);
    assert.strictEqual(emit.mock.callCount(), 0);
    queue.add({});
    t.mock.timers.tick(100);
    assert.strictEqual(emit.mock.callCount(), 1);
    // Ticks at 0, 100, 200, 300 were idle
    assert.strictEqual(emit.mock.calls[0].arguments[0], 4);
    queue.stop();
  });

  it('should emit pending packets when flushed', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const emit = mock.fn();
    const queue = tick({ hz: 10 })({}, emit);
    queue.add({});
    queue.flush();
    assert.strictEqual(emit.mock.callCount(), 1);
    queue.stop();
  });

  it('should not emit once stopped', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const emit = mock.fn();
    const queue = tick({ hz: 10 })({}, emit);
    t.mock.timers.tick(0);
    queue.add({});
    queue.stop();
    t.mock.timers.tick(500);
    assert.strictEqual(emit.mock.callCount(), 0);
  });

  it('should start on the next tick boundary relative to the seed', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_030 });
    const emit = mock.fn();
    const queue = tick({ hz: 10, seed: 1_000_000 })({}, emit);
    queue.add({});
    t.mock.timers.tick(69);
    assert.strictEqual(emit.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.strictEqual(emit.mock.callCount(), 1);
    // 30ms after the seed, the first boundary is frame 1
    assert.strictEqual(emit.mock.calls[0].arguments[0], 1);
    queue.stop();
  });
});
