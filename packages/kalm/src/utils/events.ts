type Handler = (...args: any[]) => any;

export class EventEmitter extends EventTarget {
  // Maps user handlers to the wrapped listeners registered on the EventTarget, so they can be removed later
  #listeners: Map<string, Map<Handler, EventListener[]>> = new Map();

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
    this.addEventListener(eventName, wrapped, { once });
    return this;
  }

  #forget(eventName: string, handler: Handler, wrapped: EventListener): void {
    const handlers = this.#listeners.get(eventName);
    const wrappers = handlers?.get(handler);
    if (!wrappers) return;
    const index = wrappers.indexOf(wrapped);
    if (index > -1) wrappers.splice(index, 1);
    if (wrappers.length === 0) handlers.delete(handler);
    if (handlers.size === 0) this.#listeners.delete(eventName);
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
      this.removeEventListener(eventName, wrapped);
      this.#forget(eventName, handler, wrapped);
    }
    return this;
  }

  removeListener(eventName: string, handler: Handler): this {
    return this.off(eventName, handler);
  }

  emit<T>(eventName: string, detail?: T): void {
    this.dispatchEvent(new CustomEvent<T>(eventName, { detail }));
  }
}
