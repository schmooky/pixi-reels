/**
 * What the 7.0 clock does with mistakes a game makes: a bad ease in config,
 * a tween callback that throws, a zero-length tween used as a set.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Ticker } from 'pixi.js';
import { ReelClock } from '../../src/utils/ReelClock.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { createTestReelSet } from '../../src/testing/index.js';
import { SpeedManager } from '../../src/speed/SpeedManager.js';
import { SpeedPresets } from '../../src/config/SpeedPresets.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { checkEases } from '../../src/utils/ease.js';

describe('a bad ease name in config', () => {
  it('throws where the profile is accepted, naming the field', () => {
    const bad = { ...SpeedPresets.NORMAL, accelerationEase: 'power2.inout' };
    expect(() => new SpeedManager(new Map([['normal', bad]]), 'normal')).toThrow(
      /speed profile 'normal'\.accelerationEase: unknown ease 'power2\.inout'/,
    );
    const manager = new SpeedManager(new Map([['normal', SpeedPresets.NORMAL]]), 'normal');
    expect(() => manager.addProfile('fast', { ...SpeedPresets.TURBO, bounceEase: 'rough' })).toThrow(/\.bounceEase/);
    expect(manager.profileNames).toEqual(['normal']);
    expect(() => manager.tune('stop' as never, { steps: { land: { ease: 'Back.easeOut.config(1.7)' } } } as never)).toThrow(
      /speed\.tune\('stop'\)\.steps\.land\.ease/,
    );
  });

  it('finds an ease at any depth, and leaves functions and class instances alone', () => {
    expect(() => checkEases({ a: [{ b: { decelerationEase: 'nope' } }] }, 'x')).toThrow(/x\.a\[0\]\.b\.decelerationEase/);
    expect(() => checkEases({ ease: (t: number) => t, view: new Map([['ease', 'nope']]) }, 'x')).not.toThrow();
    expect(() => checkEases({ ease: 'Power2.easeOut', fall: { ease: 'sine.in' } }, 'x')).not.toThrow();
  });

  it('throws from the builder, before a spin can land on random symbols', () => {
    expect(() => new ReelSetBuilder().tumble({ fall: { ease: 'slow(0.7, 0.7)' } })).toThrow(/tumble\(\)\.fall\.ease/);
  });

  it('rejects a runtime option with a bad ease before it starts anything', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    await expect(h.reelSet.nudge(0, { distance: 1, ease: 'wobbly' } as never)).rejects.toThrow(/nudge\(\) options\.ease/);
    h.destroy();
  });
});

describe('a tween callback that throws', () => {
  it('is reported; the other tweens move on the same frame and the ticker keeps running', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ticker = new FakeTicker();
    const clock = new ReelClock(ticker as unknown as Ticker);
    const a = { x: 0 };
    const b = { x: 0 };
    let updates = 0;
    clock.tweens.to(a, {
      x: 1,
      duration: 1,
      onUpdate: () => {
        updates++;
        throw new Error('game bug');
      },
    });
    clock.tweens.to(b, { x: 1, duration: 1, ease: 'none' });
    expect(() => ticker.tick(100)).not.toThrow();
    expect(b.x).toBeCloseTo(0.1);
    expect(errors).toHaveBeenCalled();
    expect(String(errors.mock.calls[0]?.[0])).toMatch(/tween-callback-threw/);
    // Stopped, so it does not throw every frame.
    ticker.tick(100);
    expect(updates).toBe(1);
    expect(b.x).toBeCloseTo(0.2);
    errors.mockRestore();
    clock.destroy();
    ticker.destroy();
  });

  it('still settles what awaits it when onComplete throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const clock = new ReelClock();
    let settled = false;
    void clock.tweens
      .to({ x: 0 }, { x: 1, duration: 0.1, onComplete: () => { throw new Error('game bug'); } })
      .then(() => { settled = true; });
    void clock.tweens.delayedCall(0.05, () => { throw new Error('game bug'); });
    clock.advance(200);
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(true);
    expect(errors).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
});

describe('a zero-length tween', () => {
  it('applies at once and fires its callbacks as it is made, as gsap does', () => {
    const clock = new ReelClock();
    const box = { alpha: 1 };
    const seen: string[] = [];
    clock.tweens.to(box, { alpha: 0, duration: 0, onStart: () => seen.push('start'), onComplete: () => seen.push('complete') });
    expect(box.alpha).toBe(0);
    expect(seen).toEqual(['start', 'complete']);
    expect(clock.activeAnimations).toBe(0);
  });

  it('waits for its delay, or for resume when made paused', () => {
    const clock = new ReelClock();
    const box = { alpha: 1 };
    clock.tweens.to(box, { alpha: 0, duration: 0, delay: 0.1 });
    const paused = clock.tweens.to({ x: 0 }, { x: 1, duration: 0, paused: true });
    expect(box.alpha).toBe(1);
    expect(paused.isComplete()).toBe(false);
    clock.advance(100);
    expect(box.alpha).toBe(0);
  });
});

describe('onInterrupt', () => {
  it('fires when an animation is killed before it completes, however it is killed', () => {
    const clock = new ReelClock();
    const seen: string[] = [];
    const box = { x: 0 };
    const a = clock.tweens.to(box, { x: 1, duration: 1, onInterrupt: () => seen.push('kill') });
    clock.tweens.to(box, { x: 1, duration: 1, onInterrupt: () => seen.push('killTweensOf') });
    const tl = clock.tweens.timeline();
    tl.to({ y: 0 }, { y: 1, duration: 1, onInterrupt: () => seen.push('timeline') });
    clock.tweens.to({ z: 0 }, { z: 1, duration: 1, onInterrupt: () => seen.push('destroy') });
    clock.advance(100);
    a.kill();
    a.kill();
    clock.tweens.killTweensOf(box);
    tl.kill();
    clock.destroy();
    expect(seen).toEqual(['kill', 'killTweensOf', 'timeline', 'destroy']);
  });

  it('does not fire for an animation that completed, and can be read or replaced', () => {
    const clock = new ReelClock();
    let fired = 0;
    const t = clock.tweens.to({ x: 0 }, { x: 1, duration: 0.1, onInterrupt: () => fired++ });
    expect(t.eventCallback('onInterrupt')).toBeTypeOf('function');
    clock.advance(200);
    t.kill();
    expect(fired).toBe(0);
    const u = clock.tweens.to({ x: 0 }, { x: 1, duration: 1 });
    u.eventCallback('onInterrupt', () => fired++);
    u.kill();
    expect(fired).toBe(1);
  });
});
