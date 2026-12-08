type Handler = (...args: any[]) => any;

/** Reports a handler's error like EventTarget does: asynchronously, without interrupting the dispatch */
function _report(err: unknown): void {
  queueMicrotask(() => {
    throw err;
  });
}

export class EventEmitter extends EventTarget {
  // Maps user handlers to the wrapped listeners registered on the EventTarget, so they can be removed later
  #listeners: Map<string, Map<Handler, EventListener[]>> = new Map();
  // Number of listeners added through on/once, per event
  #counts: Map<string, number> = new Map();
  // Listeners added directly through addEventListener, per event
  #direct: Map<string, Set<EventListenerOrEventListenerObject>> = new Map();
  // Kalm's own handlers, called directly rather than through an Event dispatch
  #internal: Map<string, Handler[]> = new Map();

  constructor() {
    super();
  }

  #add(eventName: string, handler: Handler, once: boolean): this {
    let handlers = this.#listeners.get(eventName);
    if (!handlers) {
      handlers = new Map();
      this.#listeners.set(eventName, handlers);
    }
    const wrapped = (evt: CustomEvent) => {
      if (once) this.#forget(eventName, handler, wrapped);
      return handler(evt.detail);
    };
    const wrappers = handlers.get(handler) || [];
    wrappers.push(wrapped);
    handlers.set(handler, wrappers);
    this.#counts.set(eventName, (this.#counts.get(eventName) || 0) + 1);
    super.addEventListener(eventName, wrapped, { once });
    return this;
  }

  #forget(eventName: string, handler: Handler, wrapped: EventListener): void {
    const handlers = this.#listeners.get(eventName);
    const wrappers = handlers?.get(handler);
    if (!wrappers) return;
    const index = wrappers.indexOf(wrapped);
    if (index === -1) return;
    wrappers.splice(index, 1);
    const count = this.#counts.get(eventName) - 1;
    if (count > 0) this.#counts.set(eventName, count);
    else this.#counts.delete(eventName);
    if (wrappers.length === 0) handlers.delete(handler);
    if (handlers.size === 0) this.#listeners.delete(eventName);
  }

  addEventListener(eventName: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void {
    if (listener) {
      let direct = this.#direct.get(eventName);
      if (!direct) {
        direct = new Set();
        this.#direct.set(eventName, direct);
      }
      // Listeners removed by the EventTarget itself (`once` or `signal` options) stay counted:
      // over-counting only costs a dispatch, while under-counting would drop events
      direct.add(listener);
    }
    super.addEventListener(eventName, listener, options);
  }

  removeEventListener(eventName: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean): void {
    const direct = this.#direct.get(eventName);
    if (direct && listener) {
      direct.delete(listener);
      if (direct.size === 0) this.#direct.delete(eventName);
    }
    super.removeEventListener(eventName, listener, options);
  }

  /**
   * Registers a handler for Kalm's internal use. Internal handlers are called directly when the event is emitted,
   * before the listeners added through on/once/addEventListener, and are not counted by listenerCount.
   * Like with EventTarget, an error thrown by a handler is reported asynchronously and does not stop the dispatch.
   */
  _onInternal(eventName: string, handler: Handler): this {
    const handlers = this.#internal.get(eventName);
    // Replaced rather than mutated, so that a dispatch in progress is not affected (like EventTarget)
    this.#internal.set(eventName, handlers ? [...handlers, handler] : [handler]);
    return this;
  }

  /** Removes a handler registered with _onInternal */
  _offInternal(eventName: string, handler: Handler): this {
    const handlers = this.#internal.get(eventName);
    if (!handlers) return this;
    const index = handlers.indexOf(handler);
    if (index === -1) return this;
    const remaining = handlers.filter((_h, i) => i !== index);
    if (remaining.length > 0) this.#internal.set(eventName, remaining);
    else this.#internal.delete(eventName);
    return this;
  }

  /** Returns the number of listeners for a given event */
  listenerCount(eventName: string): number {
    return (this.#counts.get(eventName) || 0) + (this.#direct.get(eventName)?.size || 0);
  }

  on(eventName: string, handler: Handler): this {
    return this.#add(eventName, handler, false);
  }

  once(eventName: string, handler: Handler): this {
    return this.#add(eventName, handler, true);
  }

  off(eventName: string, handler: Handler): this {
    const wrappers = this.#listeners.get(eventName)?.get(handler);
    if (wrappers && wrappers.length > 0) {
      // Like Node's EventEmitter, removes the most recently added instance of the handler
      const wrapped = wrappers[wrappers.length - 1];
      super.removeEventListener(eventName, wrapped);
      this.#forget(eventName, handler, wrapped);
    }
    return this;
  }

  removeListener(eventName: string, handler: Handler): this {
    return this.off(eventName, handler);
  }

  emit<T>(eventName: string, detail?: T): void {
    const internal = this.#internal.get(eventName);
    if (internal !== undefined) {
      for (let i = 0; i < internal.length; i++) {
        try {
          internal[i](detail);
        }
        catch (err) {
          _report(err);
        }
      }
    }
    // Skips allocating and dispatching an event that nobody listens to
    if (this.listenerCount(eventName) === 0) return;
    this.dispatchEvent(new CustomEvent<T>(eventName, { detail }));
  }
}
