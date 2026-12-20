/**
 * ReelClock: one time source for a reel set. Waits, tweens made on the
 * clock's tweener and the ticker delta all stop on pause() and follow the
 * time scale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReelClock } from '../../src/utils/ReelClock.js';

describe('ReelClock waits', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves after the given clock time', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('holds a wait while paused and runs the rest on resume', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(60);
    clock.pause();
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    clock.resume();
    await vi.advanceTimersByTimeAsync(39);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('runs a wait faster at a higher time scale, including one already running', async () => {
    const clock = new ReelClock();
    let done = false;
    void clock.wait(100).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(50);
    clock.timeScale = 2;
    // 50 clock ms left, at double speed.
    await vi.advanceTimersByTimeAsync(24);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('resolves early on abort and on destroy', async () => {
    const clock = new ReelClock();
    const controller = new AbortController();
    let aborted = false;
    let destroyed = false;
    void clock.wait(1000, controller.signal).then(() => (aborted = true));
    void clock.wait(1000).then(() => (destroyed = true));
    controller.abort();
    clock.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(aborted).toBe(true);
    expect(destroyed).toBe(true);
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
