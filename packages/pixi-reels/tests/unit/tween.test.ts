/**
 * The clock's tweener: tweens, timelines and delayed calls that move only
 * when the clock advances, with GSAP-style ease names and positions.
 */
import { describe, expect, it, vi } from 'vitest';
import { ReelClock } from '../../src/utils/ReelClock.js';
import { bakeEase, EASE_TABLE_SIZE, resolveEase } from '../../src/utils/ease.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import type { Ticker } from 'pixi.js';

describe('tweens', () => {
  it('moves a property only when the clock advances, and lands on the exact end value', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    const onComplete = vi.fn();
    clock.tweens.to(target, { x: 100, duration: 1, ease: 'none', onComplete });
    expect(target.x).toBe(0);
    clock.advance(250);
    expect(target.x).toBeCloseTo(25);
    clock.advance(1000);
    expect(target.x).toBe(100);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(clock.activeAnimations).toBe(0);
  });

  it('reads start values when it starts, not when it is made', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    clock.tweens.to(target, { x: 10, duration: 1, delay: 1, ease: 'none' });
    target.x = 5;
    clock.advance(1500);
    expect(target.x).toBeCloseTo(7.5);
  });

  it('takes relative values, several targets and fromTo', () => {
    const clock = new ReelClock();
    const a = { x: 10 };
    const b = { x: 20 };
    clock.tweens.to([a, b], { x: '+=5', duration: 0.1 });
    const c = { y: 0 };
    clock.tweens.fromTo(c, { y: 50 }, { y: 100, duration: 0.1 });
    expect(c.y).toBe(50);
    clock.advance(100);
    expect([a.x, b.x, c.y]).toEqual([15, 25, 100]);
  });

  it('runs repeat and yoyo, ending back where it started', () => {
    const clock = new ReelClock();
    const target = { s: 1 };
    clock.tweens.to(target, { s: 2, duration: 0.2, ease: 'none', repeat: 1, yoyo: true });
    clock.advance(200);
    expect(target.s).toBe(2);
    clock.advance(100);
    expect(target.s).toBeCloseTo(1.5);
    clock.advance(100);
    expect(target.s).toBe(1);
  });

  it('is a thenable that settles on completion and never after kill', async () => {
    const clock = new ReelClock();
    const done = vi.fn();
    const killed = vi.fn();
    void clock.tweens.to({ x: 0 }, { x: 1, duration: 0.1 }).then(done);
    const k = clock.tweens.to({ x: 0 }, { x: 1, duration: 0.1, onComplete: killed });
    void k.then(killed);
    k.kill();
    clock.advance(200);
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
    expect(killed).not.toHaveBeenCalled();
  });

  it('progress(1) jumps to the end with callbacks, and refuses to go back', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    const onComplete = vi.fn();
    const tween = clock.tweens.to(target, { x: 1, duration: 10, delay: 5, onComplete });
    tween.progress(1);
    expect(target.x).toBe(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    const other = clock.tweens.to({ x: 0 }, { x: 1, duration: 1 });
    clock.advance(500);
    expect(() => other.progress(0.1)).toThrow(RangeError);
  });

  it('follows its own time scale and pause', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    const tween = clock.tweens.to(target, { x: 1, duration: 1, ease: 'none' });
    tween.timeScale(2);
    clock.advance(250);
    expect(target.x).toBeCloseTo(0.5);
    tween.pause();
    clock.advance(1000);
    expect(target.x).toBeCloseTo(0.5);
    tween.resume();
    clock.advance(250);
    expect(target.x).toBe(1);
  });

  it('killTweensOf kills top-level tweens and timeline children of that target', () => {
    const clock = new ReelClock();
    const a = { x: 0 };
    const b = { x: 0 };
    clock.tweens.to(a, { x: 1, duration: 1 });
    const tl = clock.tweens.timeline();
    tl.to(a, { x: 1, duration: 1 }).to(b, { x: 1, duration: 1 }, 0);
    clock.tweens.killTweensOf(a);
    clock.advance(1000);
    expect(a.x).toBe(0);
    expect(b.x).toBe(1);
  });

  it('fails loudly on a value it cannot tween and on an unknown ease', () => {
    const clock = new ReelClock();
    expect(() => clock.tweens.to({ x: 0 }, { x: 1, ease: 'wobbly.out' })).toThrow(/unknown ease 'wobbly.out'/);
    expect(() => clock.tweens.to({ x: 'a' }, { x: 1, duration: 0.1 })).toThrow(/cannot tween 'x'/);
  });

  it('rejects a setting it does not take, or a misspelt key, when the tween is made', () => {
    const clock = new ReelClock();
    const target = { alpha: 0 };
    expect(() => clock.tweens.to(target, { alpha: 1, overwrite: 'auto' } as never)).toThrow(/cannot tween 'overwrite'/);
    expect(() => clock.tweens.to(target, { alhpa: 1 } as never)).toThrow(/cannot tween 'alhpa'/);
    expect(() => clock.tweens.to(target, { alpha: '+=x' } as never)).toThrow(/not a number/);
    // fromTo takes the start value from its from object.
    expect(() => clock.tweens.fromTo({} as { x?: number }, { x: 0 }, { x: 1 })).not.toThrow();
    // Nothing reached the clock, so the frame cannot throw.
    expect(() => clock.advance(16)).not.toThrow();
  });

  it('refuses a tween on a destroyed clock', () => {
    const clock = new ReelClock();
    clock.destroy();
    expect(() => clock.tweens.to({ x: 0 }, { x: 1 })).toThrow(/destroyed clock/);
  });
});

describe('timelines', () => {
  it('sequences children, reading each start value when that child starts', () => {
    const clock = new ReelClock();
    const target = { y: 0 };
    clock.tweens
      .timeline()
      .to(target, { y: 10, duration: 0.1, ease: 'none' })
      .to(target, { y: 0, duration: 0.1, ease: 'none' });
    clock.advance(100);
    expect(target.y).toBe(10);
    clock.advance(50);
    expect(target.y).toBeCloseTo(5);
    clock.advance(50);
    expect(target.y).toBe(0);
  });

  it("places children at seconds, '<', '>', '<+=n' and '+=n'", () => {
    const clock = new ReelClock();
    const tl = clock.tweens.timeline();
    const t = { a: 0, b: 0, c: 0, d: 0, e: 0 };
    tl.to(t, { a: 1, duration: 1 })
      .to(t, { b: 1, duration: 0.5 }, '<')
      .to(t, { c: 1, duration: 0.5 }, '<+=0.25')
      .to(t, { d: 1, duration: 0.5 }, '>')
      .to(t, { e: 1, duration: 0.5 }, 3);
    expect(tl.duration()).toBe(3.5);
    clock.advance(200);
    expect([t.a > 0, t.b > 0, t.c, t.d]).toEqual([true, true, 0, 0]);
    clock.advance(100); // 0.3 s: c started at 0.25
    expect(t.c).toBeGreaterThan(0);
    clock.advance(400); // 0.7 s: d waits for c's end at 0.75
    expect(t.d).toBe(0);
    clock.advance(100);
    expect(t.d).toBeGreaterThan(0);
    clock.advance(2100); // 2.9 s
    expect(t.e).toBe(0);
    clock.advance(200);
    expect(t.e).toBeGreaterThan(0);
    expect(() => tl.to(t, { a: 1 }, 'label')).toThrow(/not supported/);
  });

  it('fires calls in time order, including every call a progress(1) jump passes', () => {
    const clock = new ReelClock();
    const order: string[] = [];
    const tl = clock.tweens.timeline({ onComplete: () => order.push('done') });
    tl.call(() => order.push('b'), undefined, 0.5)
      .call((x: string) => order.push(x), ['a'], 0.1)
      .to({ x: 0 }, { x: 1, duration: 1 }, 0);
    clock.advance(200);
    expect(order).toEqual(['a']);
    tl.progress(1);
    expect(order).toEqual(['a', 'b', 'done']);
  });

  it('replaces onComplete through eventCallback', () => {
    const clock = new ReelClock();
    const first = vi.fn();
    const second = vi.fn();
    const tl = clock.tweens.timeline({ onComplete: first });
    tl.to({ x: 0 }, { x: 1, duration: 0.1 });
    tl.eventCallback('onComplete', second);
    clock.advance(200);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('finishes its last child even where the sum of the times rounds down', () => {
    const clock = new ReelClock();
    const { tweens } = clock;
    expect(0.7 + 0.1 - 0.7).toBeLessThan(0.1);
    const target = { x: 0, stepped: 0, delayed: 0, nested: 0 };
    const done: string[] = [];
    const last = (name: string) => ({ [name]: 1, duration: 0.1, ease: 'steps(1)', onComplete: () => done.push(name) });
    tweens.timeline().to(target, { x: 1, duration: 0.7 }).to(target, last('stepped'));
    tweens.timeline().to(target, { ...last('delayed'), delay: 0.7 });
    tweens.timeline().add(tweens.timeline({ delay: 0.7 }).to(target, last('nested')));
    tweens.timeline().to(target, { x: 1, duration: 0.7 }).add(tweens.delayedCall(0.1, () => done.push('call')));
    clock.advance(1000);
    expect(target).toEqual({ x: 1, stepped: 1, delayed: 1, nested: 1 });
    expect(done.sort()).toEqual(['call', 'delayed', 'nested', 'stepped']);
  });

  it('kill stops every child without callbacks', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    const call = vi.fn();
    const tl = clock.tweens.timeline({ onComplete: call });
    tl.to(target, { x: 1, duration: 1 }).call(call);
    clock.advance(100);
    tl.kill();
    const x = target.x;
    clock.advance(2000);
    expect(target.x).toBe(x);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('delayedCall', () => {
  it('calls with its params once its delay has run on the clock', () => {
    const clock = new ReelClock();
    const fn = vi.fn();
    clock.tweens.delayedCall(0.5, fn, [1, 'two']);
    clock.advance(499);
    expect(fn).not.toHaveBeenCalled();
    clock.advance(1);
    expect(fn).toHaveBeenCalledWith(1, 'two');
  });
});

describe('the clock drives its tweens', () => {
  it('advances on its ticker, scaled, and not at all while paused', () => {
    const ticker = new FakeTicker();
    const clock = new ReelClock(ticker as unknown as Ticker);
    const target = { x: 0 };
    clock.tweens.to(target, { x: 1, duration: 1, ease: 'none' });
    ticker.tick(100);
    expect(target.x).toBeCloseTo(0.1);
    clock.timeScale = 2;
    ticker.tick(100);
    expect(target.x).toBeCloseTo(0.3);
    clock.pause();
    ticker.tick(500);
    expect(target.x).toBeCloseTo(0.3);
    clock.resume();
    clock.destroy();
    expect(ticker.listenerCount).toBe(0);
  });

  it('runs frame listeners after the tweens move', () => {
    const clock = new ReelClock();
    const target = { x: 0 };
    const seen: number[] = [];
    clock.tweens.to(target, { x: 1, duration: 0.1, ease: 'none' });
    const off = clock._onFrame(() => seen.push(target.x));
    clock.advance(50);
    off();
    clock.advance(50);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeCloseTo(0.5);
  });
});

describe('eases', () => {
  it('reads the GSAP names the engine accepts', () => {
    for (const name of [
      'none', 'linear', 'power0.out', 'power1.out', 'power2.in', 'power3.inOut', 'power4.out',
      'sine.inOut', 'expo.out', 'circ.in', 'back.out(1.7)', 'elastic.out(1, 0.3)', 'bounce.out', 'steps(4)', 'quad.in',
    ]) {
      const ease = resolveEase(name);
      expect(ease(0)).toBeCloseTo(0, 5);
      expect(ease(1)).toBeCloseTo(1, 5);
    }
  });

  it('matches the curves at their midpoints', () => {
    expect(resolveEase('power1.out')(0.5)).toBeCloseTo(0.75);
    expect(resolveEase('power2.in')(0.5)).toBeCloseTo(0.125);
    expect(resolveEase('sine.inOut')(0.5)).toBeCloseTo(0.5);
    expect(resolveEase('back.out(2)')(0.5)).toBeGreaterThan(1);
    expect(resolveEase('steps(4)')(0.3)).toBe(0.25);
    expect(resolveEase(undefined)).toBe(resolveEase('power1.out'));
  });
});

describe('killTweensOf with a list', () => {
  it('kills the tweens of every object in the list', () => {
    const clock = new ReelClock();
    const a = { x: 0 };
    const b = { x: 0 };
    clock.tweens.to([a, b], { x: 1, duration: 1 });
    clock.tweens.to(b, { x: 1, duration: 1 });
    clock.tweens.killTweensOf([a, b]);
    expect(clock.activeAnimations).toBe(0);
  });
});

describe('the hot path', () => {
  it('reads every named ease within 1e-4 of its curve, from a table only where the table is that close', () => {
    const baked = ['power1.out', 'power3.in', 'power4.inOut', 'sine.inOut', 'back.out(1.7)', 'back.inOut', 'back.inOut(3)', 'elastic.inOut'];
    // Too sharp for a table at this tolerance: these are called directly.
    const direct = ['expo.out', 'expo.inOut', 'elastic.out(1, 0.3)', 'elastic.out(1, 0.1)', 'elastic.in(2, 0.05)'];
    for (const name of [...baked, ...direct]) {
      const { table, fn } = bakeEase(name);
      if (baked.includes(name)) expect(table, name).not.toBeNull();
      else expect(table, name).toBeNull();
      let worst = 0;
      // Dense, so a peak between two samples cannot hide.
      for (let i = 0; i <= 100_000; i++) {
        const p = i / 100_000;
        let read = fn(p);
        if (table) {
          const x = p * EASE_TABLE_SIZE;
          const k = x | 0;
          read = table[k]! + (table[k + 1]! - table[k]!) * (x - k);
        }
        worst = Math.max(worst, Math.abs(read - fn(p)));
      }
      expect(worst, name).toBeLessThan(1e-4);
      if (table) {
        expect(table[0]).toBe(fn(0));
        expect(table[EASE_TABLE_SIZE]).toBe(fn(1));
      }
    }
  });

  it("reads gsap 2's ease names as gsap 3 does", () => {
    for (const [legacy, name] of [
      ['Power2.easeOut', 'power2.out'],
      ['Power3.easeIn', 'power3.in'],
      ['Sine.easeInOut', 'sine.inOut'],
      ['Back.easeOut', 'back.out'],
      ['Expo.easeIn', 'expo.in'],
    ] as const) {
      for (const p of [0, 0.1, 0.37, 0.5, 0.81, 1]) expect(resolveEase(legacy)(p), legacy).toBe(resolveEase(name)(p));
    }
    expect(resolveEase('Linear.easeNone')(0.3)).toBe(0.3);
    expect(resolveEase('Power0.easeNone')(0.3)).toBe(0.3);
    expect(() => resolveEase('Wobble.easeOut')).toThrow(/unknown ease/);
  });

  it('calls steps(n), bounce, circ and function eases as they are, unbaked', () => {
    expect(bakeEase('steps(4)').table).toBeNull();
    expect(bakeEase('bounce.out').table).toBeNull();
    expect(bakeEase('circ.inOut').table).toBeNull();
    const custom = (t: number): number => t * t;
    expect(bakeEase(custom)).toEqual({ table: null, fn: custom });
    const clock = new ReelClock();
    const target = { x: 0 };
    clock.tweens.to(target, { x: 1, duration: 1, ease: 'steps(4)' });
    clock.advance(490);
    expect(target.x).toBe(0.25);
    clock.destroy();
  });

  it('refuses a negative delay instead of starting early', () => {
    const clock = new ReelClock();
    expect(() => clock.tweens.to({ x: 0 }, { x: 1, delay: -0.1 })).toThrow(RangeError);
    clock.destroy();
  });

  it('plays a child added before the part of a timeline that already finished', () => {
    const clock = new ReelClock();
    const order: string[] = [];
    const tl = clock.tweens.timeline();
    tl.call(() => order.push('a'), undefined, 0);
    tl.call(() => order.push('b'), undefined, 0.1);
    tl.call(() => order.push('end'), undefined, 1);
    clock.advance(200);
    // Slotted at 0.05, behind 'a' and 'b' that already ran: it runs on the next frame.
    tl.call(() => order.push('late'), undefined, 0.05);
    clock.advance(16);
    clock.advance(1000);
    expect(order).toEqual(['a', 'b', 'late', 'end']);
    clock.destroy();
  });

  it('makes a delayed call without a tween, and kill cancels it', () => {
    const clock = new ReelClock();
    const fn = vi.fn();
    const call = clock.tweens.delayedCall(0.1, fn);
    expect('targets' in call).toBe(false);
    call.kill();
    clock.advance(200);
    expect(fn).not.toHaveBeenCalled();
    expect(clock.activeAnimations).toBe(0);
    clock.destroy();
  });
});
