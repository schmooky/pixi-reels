import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from '../../src/events/EventEmitter.js';

interface TestEvents extends Record<string, unknown[]> {
  'foo': [x: number, y: string];
  'bar': [];
  'baz': [data: { id: number }];
}

describe('EventEmitter', () => {
  it('emits events to listeners', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn = vi.fn();
    emitter.on('foo', fn);
    emitter.emit('foo', 42, 'hello');
    expect(fn).toHaveBeenCalledWith(42, 'hello');
  });

  it('supports multiple listeners', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    emitter.on('foo', fn1);
    emitter.on('foo', fn2);
    emitter.emit('foo', 1, 'a');
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('once listeners fire only once', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn = vi.fn();
    emitter.once('bar', fn);
    emitter.emit('bar');
    emitter.emit('bar');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('off removes a specific listener', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn = vi.fn();
    emitter.on('bar', fn);
    emitter.off('bar', fn);
    emitter.emit('bar');
    expect(fn).not.toHaveBeenCalled();
  });

  it('off without fn removes all listeners for event', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    emitter.on('bar', fn1);
    emitter.on('bar', fn2);
    emitter.off('bar');
    emitter.emit('bar');
    expect(fn1).not.toHaveBeenCalled();
    expect(fn2).not.toHaveBeenCalled();
  });

  it('removeAllListeners clears everything', () => {
    const emitter = new EventEmitter<TestEvents>();
    emitter.on('foo', vi.fn());
    emitter.on('bar', vi.fn());
    emitter.removeAllListeners();
    expect(emitter.listenerCount('foo')).toBe(0);
    expect(emitter.listenerCount('bar')).toBe(0);
  });

  it('removeAllListeners with event clears only that event', () => {
    const emitter = new EventEmitter<TestEvents>();
    emitter.on('foo', vi.fn());
    emitter.on('bar', vi.fn());
    emitter.removeAllListeners('foo');
    expect(emitter.listenerCount('foo')).toBe(0);
    expect(emitter.listenerCount('bar')).toBe(1);
  });

  it('emit returns false when no listeners', () => {
    const emitter = new EventEmitter<TestEvents>();
    expect(emitter.emit('bar')).toBe(false);
  });

  it('emit returns true when listeners exist', () => {
    const emitter = new EventEmitter<TestEvents>();
    emitter.on('bar', vi.fn());
    expect(emitter.emit('bar')).toBe(true);
  });

  it('applies context to listeners', () => {
    const emitter = new EventEmitter<TestEvents>();
    const context = { value: 42 };
    emitter.on('bar', function (this: any) {
      expect(this.value).toBe(42);
    }, context);
    emitter.emit('bar');
  });

  it('is safe to emit during listener removal', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn1 = vi.fn(() => emitter.off('bar', fn2));
    const fn2 = vi.fn();
    emitter.on('bar', fn1);
    emitter.on('bar', fn2);
    emitter.emit('bar');
    // fn2 should still fire because we snapshot the array
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('once does not drop a persistent on() of the same fn reference', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn = vi.fn();
    emitter.on('bar', fn); // persistent
    emitter.once('bar', fn); // one-shot, same reference

    emitter.emit('bar'); // both fire
    expect(fn).toHaveBeenCalledTimes(2);

    emitter.emit('bar'); // only the persistent on() remains
    expect(fn).toHaveBeenCalledTimes(3);
    expect(emitter.listenerCount('bar')).toBe(1);
  });

  it('a once listener runs once when an earlier listener re-emits the same event', () => {
    const emitter = new EventEmitter<TestEvents>();
    let emits = 0;
    emitter.on('bar', () => {
      if (emits++ === 0) emitter.emit('bar');
    });
    const once = vi.fn();
    emitter.once('bar', once);
    emitter.emit('bar');
    expect(once).toHaveBeenCalledTimes(1);
    expect(emitter.listenerCount('bar')).toBe(1);
  });

  it('a throwing once listener is reported, the rest still run, and it is gone afterwards', () => {
    const emitter = new EventEmitter<TestEvents>();
    const after = vi.fn();
    const errors: Array<[unknown, string]> = [];
    emitter.setErrorHandler((error, event) => errors.push([error, event]));
    emitter.once('bar', () => {
      throw new Error('boom');
    });
    emitter.on('bar', after);
    expect(() => emitter.emit('bar')).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([[new Error('boom'), 'bar']]);
    emitter.emit('bar');
    expect(after).toHaveBeenCalledTimes(2);
    expect(errors).toHaveLength(1);
  });

  it('logs a throwing listener when no handler is set, and survives a throwing handler', () => {
    const emitter = new EventEmitter<TestEvents>();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      emitter.on('bar', () => {
        throw new Error('boom');
      });
      emitter.emit('bar');
      expect(log).toHaveBeenCalledTimes(1);
      emitter.setErrorHandler(() => {
        throw new Error('handler');
      });
      expect(() => emitter.emit('bar')).not.toThrow();
      expect(log).toHaveBeenCalledTimes(3);
    } finally {
      log.mockRestore();
    }
  });

  it('isolates a throwing onAny listener', () => {
    const emitter = new EventEmitter<TestEvents>();
    const errors: string[] = [];
    emitter.setErrorHandler((_, event) => errors.push(event));
    const second = vi.fn();
    emitter.onAny(() => {
      throw new Error('boom');
    });
    emitter.onAny(second);
    emitter.emit('bar');
    expect(second).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(['bar']);
  });

  it('a fired once leaves an accurate listenerCount', () => {
    const emitter = new EventEmitter<TestEvents>();
    emitter.once('bar', vi.fn());
    expect(emitter.listenerCount('bar')).toBe(1);
    emitter.emit('bar');
    expect(emitter.listenerCount('bar')).toBe(0);
  });

  it('listenerCount returns correct count', () => {
    const emitter = new EventEmitter<TestEvents>();
    expect(emitter.listenerCount('foo')).toBe(0);
    emitter.on('foo', vi.fn());
    expect(emitter.listenerCount('foo')).toBe(1);
    emitter.on('foo', vi.fn());
    expect(emitter.listenerCount('foo')).toBe(2);
  });
});

describe('EventEmitter.onAny', () => {
  it('hears every event, name first, after the event\'s own listeners', () => {
    const emitter = new EventEmitter<TestEvents>();
    const order: string[] = [];
    emitter.on('foo', () => order.push('own'));
    emitter.onAny((event, ...args) => order.push(`any:${String(event)}:${args.join(',')}`));
    emitter.emit('foo', 1, 'a');
    emitter.emit('bar');
    expect(order).toEqual(['own', 'any:foo:1,a', 'any:bar:']);
  });

  it('is enough on its own: emit reports handled with no named listener', () => {
    const emitter = new EventEmitter<TestEvents>();
    const fn = vi.fn();
    emitter.onAny(fn);
    expect(emitter.emit('bar')).toBe(true);
    expect(fn).toHaveBeenCalledWith('bar');
  });

  it('offAny stops it, and removeAllListeners() clears it', () => {
    const emitter = new EventEmitter<TestEvents>();
    const a = vi.fn();
    const b = vi.fn();
    emitter.onAny(a).onAny(b);
    emitter.offAny(a);
    emitter.emit('bar');
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    emitter.removeAllListeners();
    expect(emitter.emit('bar')).toBe(false);
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe('EventEmitter dispatch without copies', () => {
  type Ev = { zero: []; one: [number]; four: [number, number, number, number]; six: [number, number, number, number, number, number] };

  it('hands each listener exactly the arguments the emit was given', () => {
    const e = new EventEmitter<Ev>();
    const seen: number[][] = [];
    const record = function (...args: number[]) {
      seen.push(args);
    };
    e.on('zero', record);
    e.on('one', record);
    e.on('four', record);
    e.on('six', record);
    e.emit('zero');
    e.emit('one', 1);
    e.emit('four', 1, 2, 3, 4);
    e.emit('six', 1, 2, 3, 4, 5, 6);
    expect(seen).toEqual([[], [1], [1, 2, 3, 4], [1, 2, 3, 4, 5, 6]]);
  });

  it('hands onAny the name and the same arguments, at any count', () => {
    const e = new EventEmitter<Ev>();
    const seen: unknown[][] = [];
    e.onAny((...args) => seen.push(args));
    e.emit('zero');
    e.emit('four', 1, 2, 3, 4);
    e.emit('six', 1, 2, 3, 4, 5, 6);
    expect(seen).toEqual([['zero'], ['four', 1, 2, 3, 4], ['six', 1, 2, 3, 4, 5, 6]]);
  });

  it('runs the listeners it found: one added during an emit waits for the next, one removed still runs', () => {
    const e = new EventEmitter<Ev>();
    const order: string[] = [];
    const late = () => order.push('late');
    const second = () => order.push('second');
    e.on('zero', () => {
      order.push('first');
      e.on('zero', late);
      e.off('zero', second);
    });
    e.on('zero', second);
    e.emit('zero');
    expect(order).toEqual(['first', 'second']);
    order.length = 0;
    e.emit('zero');
    expect(order).toEqual(['first', 'late']);
  });

  it('says whether anything hears an event', () => {
    const e = new EventEmitter<Ev>();
    const fn = () => {};
    expect(e.hasListeners('one')).toBe(false);
    e.on('one', fn);
    expect(e.hasListeners('one')).toBe(true);
    expect(e.hasListeners('zero')).toBe(false);
    e.off('one', fn);
    expect(e.hasListeners('one')).toBe(false);
    e.onAny(fn);
    expect(e.hasListeners('zero')).toBe(true);
  });
});
