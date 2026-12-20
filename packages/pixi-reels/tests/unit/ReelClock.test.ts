/**
 * ReelClock: one time source for a reel set. Waits, tweens made on the
 * clock's tweener and the ticker delta all stop on pause() and follow the
 * time scale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReelClock } from '../../src/utils/ReelClock.js';

describe('ReelClock waits', () => {
  // Waits count down in clock time: only advance() (the ticker) moves them.
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  it('resolves on the frame its clock time runs out, and not on wall time', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(done).toBe(false);
    clock.advance(99);
    await flush();
    expect(done).toBe(false);
    clock.advance(1);
    await flush();
    expect(done).toBe(true);
    expect(clock.pendingWaits).toBe(0);
  });

  it('holds a wait while paused and runs the rest on resume', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    clock.advance(60);
    clock.pause();
    clock.advance(1000);
    await flush();
    expect(done).toBe(false);
    clock.resume();
    clock.advance(39);
    await flush();
    expect(done).toBe(false);
    clock.advance(1);
    await flush();
    expect(done).toBe(true);
  });

  it('runs a wait faster at a higher time scale, including one already running', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    clock.advance(50);
    clock.timeScale = 2;
    // 50 clock ms left, at double speed.
    clock.advance(24);
    await flush();
    expect(done).toBe(false);
    clock.advance(1);
    await flush();
    expect(done).toBe(true);
  });

  it('resolves early on abort and on destroy, and drops its abort listener when it runs out', async () => {
    const clock = new ReelClock();
    const controller = new AbortController();
    let aborted = false;
    let destroyed = false;
    void clock.wait(1000, controller.signal).then(() => (aborted = true));
    void clock.wait(1000).then(() => (destroyed = true));
    controller.abort();
    clock.destroy();
    await flush();
    expect(aborted).toBe(true);
    expect(destroyed).toBe(true);

    const live = new ReelClock();
    const signal = new AbortController().signal;
    const remove = vi.spyOn(signal, 'removeEventListener');
    const wait = live.wait(10, signal);
    live.advance(10);
    await wait;
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('runs tweens, then waits, then frame listeners, with the clock delta', () => {
    const clock = new ReelClock();
    const order: string[] = [];
    const target = { x: 0 };
    clock.tweens.to(target, { x: 1, duration: 1, ease: 'none', onUpdate: () => order.push('tween') });
    void clock.wait(5).then(() => order.push('wait settled'));
    const deltas: number[] = [];
    const stop = clock._onFrame((ms) => {
      order.push('frame');
      deltas.push(ms);
    });
    clock.timeScale = 2;
    clock.advance(16);
    stop();
    clock.advance(16);
    expect(order).toEqual(['tween', 'frame', 'tween']);
    expect(deltas).toEqual([32]);
    clock.destroy();
  });
});

describe('ReelClock tweens and state', () => {
  it('runs its tweens on clock time: scale and pause apply, a tween paused by the game stays paused', () => {
    const clock = new ReelClock();
    const a = { x: 0 };
    const b = { x: 0 };
    const own = clock.tweens.to(b, { x: 1, duration: 1, ease: 'none' });
    clock.tweens.to(a, { x: 1, duration: 1, ease: 'none' });
    try {
      clock.timeScale = 0.5;
      clock.advance(400);
      expect(a.x).toBeCloseTo(0.2);
      own.pause(); // the game paused this one itself
      clock.pause();
      clock.advance(400);
      expect(a.x).toBeCloseTo(0.2);
      clock.resume();
      clock.advance(400);
      expect(a.x).toBeCloseTo(0.4);
      expect(own.paused()).toBe(true);
      expect(b.x).toBeCloseTo(0.2);
    } finally {
      clock.destroy();
    }
  });

  it('scales and stops the ticker delta', () => {
    const clock = new ReelClock();
    expect(clock.delta(16)).toBe(16);
    clock.timeScale = 0.25;
    expect(clock.delta(16)).toBe(4);
    clock.pause();
    expect(clock.delta(16)).toBe(0);
  });

  it('notifies on every change and refuses a time scale that is not above zero', () => {
    const clock = new ReelClock();
    const states: string[] = [];
    clock.subscribe((s) => states.push(`${s.paused}:${s.timeScale}`));
    expect(clock.pause()).toBe(true);
    expect(clock.pause()).toBe(false);
    clock.timeScale = 2;
    clock.resume();
    expect(states).toEqual(['true:1', 'true:2', 'false:2']);
    expect(() => (clock.timeScale = 0)).toThrow(RangeError);
    expect(() => (clock.timeScale = Number.NaN)).toThrow(RangeError);
  });
});
