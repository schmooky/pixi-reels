/**
 * ReelClock: one time source for a reel set. Waits, tweens made on the
 * clock's gsap and the ticker delta all stop on pause() and follow the time
 * scale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsap } from 'gsap';
import { ReelClock } from '../../src/utils/ReelClock.js';

describe('ReelClock waits', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves after the given clock time', async () => {
    const clock = new ReelClock(gsap);
    let done = false;
    void clock.wait(100).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('holds a wait while paused and runs the rest on resume', async () => {
    const clock = new ReelClock(gsap);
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
    const clock = new ReelClock(gsap);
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
    const clock = new ReelClock(gsap);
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
  it('adopts tweens made on its gsap: scale and pause follow the clock', () => {
    const clock = new ReelClock(gsap);
    const tween = clock.gsap.to({ x: 0 }, { x: 1, duration: 10 });
    const own = clock.gsap.to({ x: 0 }, { x: 1, duration: 10 });
    try {
      clock.timeScale = 0.5;
      expect(tween.timeScale()).toBe(0.5);
      // A tween made after the change starts at the clock's scale.
      const late = clock.gsap.to({ x: 0 }, { x: 1, duration: 10 });
      expect(late.timeScale()).toBe(0.5);
      late.kill();

      own.pause(); // the game paused this one itself
      clock.pause();
      expect(tween.paused()).toBe(true);
      clock.resume();
      expect(tween.paused()).toBe(false);
      expect(own.paused()).toBe(true);
    } finally {
      tween.kill();
      own.kill();
      clock.destroy();
    }
  });

  it('scales and stops the ticker delta', () => {
    const clock = new ReelClock(gsap);
    expect(clock.delta(16)).toBe(16);
    clock.timeScale = 0.25;
    expect(clock.delta(16)).toBe(4);
    clock.pause();
    expect(clock.delta(16)).toBe(0);
  });

  it('notifies on every change and refuses a time scale that is not above zero', () => {
    const clock = new ReelClock(gsap);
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
