import { noticeError } from '../utils/notify.js';

type Listener = (...args: any[]) => void;

/** Receives an error a listener threw, and the name of the event it was handling. */
export type ListenerErrorHandler = (error: unknown, event: string) => void;

interface ListenerEntry {
  fn: Listener;
  context: unknown;
  once: boolean;
  /** Set when a `once` entry is called: an outer emit can still hold its list. */
  fired: boolean;
}

type AnyListener = (event: string, ...args: unknown[]) => void;

/** Call `fn` with the `n` arguments an emit received. */
function call(fn: Listener, context: unknown, n: number, a: unknown, b: unknown, c: unknown, d: unknown, more: IArguments | null): void {
  switch (n) {
    case 0:
      fn.call(context);
      return;
    case 1:
      fn.call(context, a);
      return;
    case 2:
      fn.call(context, a, b);
      return;
    case 3:
      fn.call(context, a, b, c);
      return;
    case 4:
      fn.call(context, a, b, c, d);
      return;
    default:
      fn.apply(context, Array.prototype.slice.call(more, 1));
  }
}

/**
 * Typed event emitter with zero dependencies.
 *
 * Usage:
 * ```ts
 * interface MyEvents {
 *   'foo': [x: number, y: string];
 *   'bar': [];
 * }
 * const emitter = new EventEmitter<MyEvents>();
 * emitter.on('foo', (x, y) => console.log(x, y));
 * emitter.emit('foo', 42, 'hello');
 * ```
 */
export class EventEmitter<TEvents extends Record<string, unknown[]>> {
  // Listener lists are never changed in place: on, once and off replace the
  // list. An emit walks the list it found, so listeners added or removed
  // during it take effect from the next emit, with no copy per emit.
  private _listeners = new Map<keyof TEvents, readonly ListenerEntry[]>();
  private _any: readonly AnyListener[] = [];
  private _errorHandler: ListenerErrorHandler | null = null;

  on<K extends keyof TEvents>(
    event: K,
    fn: (...args: TEvents[K]) => void,
    context?: unknown,
  ): this {
    return this._add(event, fn as Listener, context, false);
  }

  once<K extends keyof TEvents>(
    event: K,
    fn: (...args: TEvents[K]) => void,
    context?: unknown,
  ): this {
    return this._add(event, fn as Listener, context, true);
  }

  off<K extends keyof TEvents>(
    event: K,
    fn?: (...args: TEvents[K]) => void,
    context?: unknown,
  ): this {
    const entries = this._listeners.get(event);
    if (!entries) return this;

    if (!fn) {
      this._listeners.delete(event);
      return this;
    }

    const filtered = entries.filter(
      (e) => e.fn !== fn || (context !== undefined && e.context !== context),
    );
    if (filtered.length === entries.length) return this;
    if (filtered.length === 0) {
      this._listeners.delete(event);
    } else {
      this._listeners.set(event, filtered);
    }
    return this;
  }

  /**
   * Hear every event this emitter raises, name first: for a trace, an events
   * panel, a recorder. Not for game logic, which names the events it wants.
   * Runs after the event's own listeners.
   */
  onAny(fn: (event: Extract<keyof TEvents, string>, ...args: unknown[]) => void): this {
    this._any = [...this._any, fn as AnyListener];
    return this;
  }

  offAny(fn: (event: Extract<keyof TEvents, string>, ...args: unknown[]) => void): this {
    this._any = this._any.filter((f) => f !== (fn as AnyListener));
    return this;
  }

  /**
   * Who hears about a listener that throws. A throwing listener never reaches
   * the code that emitted the event, and the listeners after it still run:
   * one bug in a HUD or sound handler cannot stop a spin halfway. Without a
   * handler the error is logged (code `listener-threw`). `null` restores that.
   */
  setErrorHandler(handler: ListenerErrorHandler | null): this {
    this._errorHandler = handler;
    return this;
  }

  /**
   * Whether anything hears `event`: a listener on it, or an `onAny`. Lets a
   * caller skip building a payload nobody will read.
   */
  hasListeners(event: keyof TEvents): boolean {
    return this._listeners.has(event) || this._any.length > 0;
  }

  // TypeScript cannot match a generic rest tuple to positional parameters;
  // the implementation below takes any count, so the pairing is sound.
  // @ts-expect-error TS2394: see above.
  emit<K extends keyof TEvents>(event: K, ...args: TEvents[K]): boolean;
  // Positional parameters instead of a rest array: most events carry 0 to 2
  // arguments and fire per wrap or per cell, and a rest array is one object
  // per emit even when nothing listens. Listeners still receive exactly the
  // arguments the emit was given; past four, they are copied once.
  emit(event: keyof TEvents, a?: unknown, b?: unknown, c?: unknown, d?: unknown): boolean {
    const entries = this._listeners.get(event);
    const any = this._any;
    if (!entries && any.length === 0) return false;
    const n = arguments.length - 1;
    // biome-ignore lint/complexity/noArguments: read only past four arguments, so the common emit makes no array.
    const more = n > 4 ? arguments : null;

    if (entries) {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        if (entry.once) {
          // A listener earlier in this dispatch re-emitted the event and the
          // inner emit already ran this entry.
          if (entry.fired) continue;
          entry.fired = true;
          // Remove this specific entry by identity. Calling off(fn, context)
          // would drop *every* listener with the same fn reference, including a
          // separate persistent on() registration of the same handler.
          this._removeEntry(event, entry);
        }
        try {
          call(entry.fn, entry.context, n, a, b, c, d, more);
        } catch (error) {
          this._reportError(error, event);
        }
      }
    }
    if (any.length > 0) {
      // A `Record<string, ...>` key is a string at run time.
      const name = event as string;
      for (let i = 0; i < any.length; i++) {
        try {
          const fn = any[i]!;
          if (n <= 3) call(fn, undefined, n + 1, name, a, b, c, null);
          else fn(name, ...(more ? Array.prototype.slice.call(more, 1) : [a, b, c, d]));
        } catch (error) {
          this._reportError(error, event);
        }
      }
    }
    return true;
  }

  private _reportError(error: unknown, event: keyof TEvents): void {
    const name = String(event);
    if (this._errorHandler) {
      try {
        this._errorHandler(error, name);
        return;
      } catch (handlerError) {
        noticeError('listener-error-handler-threw', `the error handler threw while reporting a "${name}" listener:`, handlerError);
      }
    }
    noticeError('listener-threw', `a "${name}" listener threw; the other listeners and the engine carried on:`, error);
  }

  private _removeEntry(event: keyof TEvents, entry: ListenerEntry): void {
    const entries = this._listeners.get(event);
    if (!entries) return;
    const idx = entries.indexOf(entry);
    if (idx === -1) return;
    if (entries.length === 1) {
      this._listeners.delete(event);
      return;
    }
    this._listeners.set(event, [...entries.slice(0, idx), ...entries.slice(idx + 1)]);
  }

  removeAllListeners(event?: keyof TEvents): this {
    if (event !== undefined) {
      this._listeners.delete(event);
    } else {
      this._listeners.clear();
      this._any = [];
    }
    return this;
  }

  listenerCount(event: keyof TEvents): number {
    return this._listeners.get(event)?.length ?? 0;
  }

  private _add(
    event: keyof TEvents,
    fn: Listener,
    context: unknown,
    once: boolean,
  ): this {
    const entries = this._listeners.get(event);
    const entry: ListenerEntry = { fn, context, once, fired: false };
    this._listeners.set(event, entries ? [...entries, entry] : [entry]);
    return this;
  }
}
