type Listener = (...args: any[]) => void;

/** Typed events. `E` maps the name of an event to the arguments of its listeners. */
export class Emitter<E extends { [K in keyof E]: unknown[] }> {
  private _listeners = new Map<keyof E, Listener[]>();

  /** Add a listener. Returns `this` for chaining. */
  on<K extends keyof E>(event: K, fn: (...args: E[K]) => void): this {
    this._listeners.set(event, [...(this._listeners.get(event) ?? []), fn]);
    return this;
  }

  /** Remove a listener, or all listeners of the event. */
  off<K extends keyof E>(event: K, fn?: (...args: E[K]) => void): this {
    this._listeners.set(event, fn ? (this._listeners.get(event) ?? []).filter((f) => f !== fn) : []);
    return this;
  }

  /** @internal An error in one listener must not stop the call or the other listeners. */
  _emit<K extends keyof E>(event: K, ...args: E[K]): void {
    for (const fn of this._listeners.get(event) ?? []) {
      try {
        fn(...args);
      } catch (e) {
        console.error(e);
      }
    }
  }
}
