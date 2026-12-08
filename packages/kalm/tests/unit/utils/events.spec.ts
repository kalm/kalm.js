import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from '../../../src/utils/events.ts';

describe('EventEmitter', () => {
  describe('on / once / off', () => {
    it('should pass the emitted value to handlers', () => {
      const emitter = new EventEmitter();
      const handler = mock.fn();
      emitter.on('test', handler);
      emitter.emit('test', { foo: 'bar' });
      assert.deepStrictEqual(handler.mock.calls[0].arguments, [{ foo: 'bar' }]);
    });

    it('should return the emitter, for chaining', () => {
      const emitter = new EventEmitter();
      const handler = () => {};
      assert.strictEqual(emitter.on('test', handler), emitter);
      assert.strictEqual(emitter.once('test', handler), emitter);
      assert.strictEqual(emitter.off('test', handler), emitter);
      assert.strictEqual(emitter.removeListener('test', handler), emitter);
    });

    it('should call handlers in registration order', () => {
      const emitter = new EventEmitter();
      const calls: string[] = [];
      emitter.on('test', () => calls.push('a'));
      emitter.on('test', () => calls.push('b'));
      emitter.emit('test');
      assert.deepStrictEqual(calls, ['a', 'b']);
    });

    it('should only call once handlers one time', () => {
      const emitter = new EventEmitter();
      const handler = mock.fn();
      emitter.once('test', handler);
      emitter.emit('test');
      emitter.emit('test');
      assert.strictEqual(handler.mock.callCount(), 1);
    });

    it('should remove the most recently added instance of a handler', () => {
      const emitter = new EventEmitter();
      const handler = mock.fn();
      emitter.on('test', handler);
      emitter.on('test', handler);
      emitter.off('test', handler);
      emitter.emit('test');
      assert.strictEqual(handler.mock.callCount(), 1);
      emitter.removeListener('test', handler);
      emitter.emit('test');
      assert.strictEqual(handler.mock.callCount(), 1);
    });

    it('should ignore removing unknown handlers', () => {
      const emitter = new EventEmitter();
      assert.doesNotThrow(() => emitter.off('test', () => {}));
    });

    it('should deliver CustomEvents to addEventListener listeners', () => {
      const emitter = new EventEmitter();
      const listener = mock.fn();
      emitter.addEventListener('test', listener);
      emitter.emit('test', 42);
      assert.strictEqual(listener.mock.callCount(), 1);
      assert.strictEqual((listener.mock.calls[0].arguments[0] as CustomEvent).detail, 42);
      emitter.removeEventListener('test', listener);
      emitter.emit('test', 42);
      assert.strictEqual(listener.mock.callCount(), 1);
    });
  });

  describe('listenerCount', () => {
    it('should count on, once and addEventListener listeners', () => {
      const emitter = new EventEmitter();
      const handler = () => {};
      const listener = () => {};
      assert.strictEqual(emitter.listenerCount('test'), 0);
      emitter.on('test', handler);
      emitter.on('test', handler);
      emitter.once('test', handler);
      emitter.addEventListener('test', listener);
      assert.strictEqual(emitter.listenerCount('test'), 4);
      assert.strictEqual(emitter.listenerCount('other'), 0);
    });

    it('should decrease as listeners are removed or consumed', () => {
      const emitter = new EventEmitter();
      const handler = () => {};
      const listener = () => {};
      emitter.on('test', handler);
      emitter.once('test', () => {});
      emitter.addEventListener('test', listener);
      emitter.emit('test');
      assert.strictEqual(emitter.listenerCount('test'), 2);
      emitter.off('test', handler);
      assert.strictEqual(emitter.listenerCount('test'), 1);
      emitter.removeEventListener('test', listener);
      assert.strictEqual(emitter.listenerCount('test'), 0);
    });

    it('should count a listener added twice through addEventListener once, like EventTarget', () => {
      const emitter = new EventEmitter();
      const listener = () => {};
      emitter.addEventListener('test', listener);
      emitter.addEventListener('test', listener);
      assert.strictEqual(emitter.listenerCount('test'), 1);
    });

    it('should not count internal handlers', () => {
      const emitter = new EventEmitter();
      emitter._onInternal('test', () => {});
      assert.strictEqual(emitter.listenerCount('test'), 0);
    });
  });

  describe('emit', () => {
    it('should not dispatch an Event when there are no listeners', () => {
      const emitter = new EventEmitter();
      const dispatch = mock.method(emitter, 'dispatchEvent');
      emitter.emit('test', 1);
      assert.strictEqual(dispatch.mock.callCount(), 0);
      emitter.on('test', () => {});
      emitter.emit('test', 1);
      assert.strictEqual(dispatch.mock.callCount(), 1);
    });
  });

  describe('internal handlers', () => {
    it('should be called directly, without dispatching an Event', () => {
      const emitter = new EventEmitter();
      const dispatch = mock.method(emitter, 'dispatchEvent');
      const handler = mock.fn();
      emitter._onInternal('test', handler);
      emitter.emit('test', 'value');
      assert.deepStrictEqual(handler.mock.calls[0].arguments, ['value']);
      assert.strictEqual(dispatch.mock.callCount(), 0);
    });

    it('should run before public listeners, in registration order', () => {
      const emitter = new EventEmitter();
      const calls: string[] = [];
      emitter.on('test', () => calls.push('public'));
      emitter._onInternal('test', () => calls.push('internal 1'));
      emitter._onInternal('test', () => calls.push('internal 2'));
      emitter.emit('test');
      assert.deepStrictEqual(calls, ['internal 1', 'internal 2', 'public']);
    });

    it('should not call handlers added during a dispatch until the next one', () => {
      const emitter = new EventEmitter();
      const late = mock.fn();
      emitter._onInternal('test', () => emitter._onInternal('test', late));
      emitter.emit('test');
      assert.strictEqual(late.mock.callCount(), 0);
      emitter.emit('test');
      assert.strictEqual(late.mock.callCount(), 1);
    });

    it('should be removable', () => {
      const emitter = new EventEmitter();
      const handler = mock.fn();
      const other = mock.fn();
      emitter._onInternal('test', handler);
      emitter._onInternal('test', other);
      assert.strictEqual(emitter._offInternal('test', handler), emitter);
      emitter.emit('test');
      assert.strictEqual(handler.mock.callCount(), 0);
      assert.strictEqual(other.mock.callCount(), 1);
      emitter._offInternal('test', other);
      emitter.emit('test');
      assert.strictEqual(other.mock.callCount(), 1);
      assert.doesNotThrow(() => emitter._offInternal('unknown', other));
    });

    it('should report errors asynchronously, without stopping the dispatch', () => {
      const emitter = new EventEmitter();
      const reported: (() => void)[] = [];
      const microtask = mock.method(globalThis, 'queueMicrotask', (fn: () => void) => reported.push(fn));
      const next = mock.fn();
      const listener = mock.fn();
      try {
        emitter._onInternal('test', () => {
          throw new Error('boom');
        });
        emitter._onInternal('test', next);
        emitter.on('test', listener);
        assert.doesNotThrow(() => emitter.emit('test'));
      }
      finally {
        microtask.mock.restore();
      }
      assert.strictEqual(next.mock.callCount(), 1);
      assert.strictEqual(listener.mock.callCount(), 1);
      assert.strictEqual(reported.length, 1);
      assert.throws(reported[0], /boom/);
    });
  });
});
