/**
 * The animations the engine keeps and reuses instead of making new ones
 * each spin: a clock running inside another (a board's cells), the clock's
 * pool of step-wait calls, each reel's speed ramp and landing bounce.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Ticker } from 'pixi.js';
import { HoldAndWinBuilder } from '../../src/board/HoldAndWinBuilder.js';
import { createTestReelSet } from '../../src/testing/index.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { ReelClock } from '../../src/utils/ReelClock.js';
import { SpeedRamp } from '../../src/spin/phases/SpeedRamp.js';
import { StopPhase } from '../../src/spin/phases/StopPhase.js';
import { replaceStep, step } from '../../src/spin/phases/steps.js';

const grid = (reels: number) => Array.from({ length: reels }, () => ({ visible: ['a', 'b', 'c'] }));

/** A whole spin, landed on the ticker (spinAndLand slams, which skips the bounce). */
async function playSpin(h: ReturnType<typeof createTestReelSet>, reels: number): Promise<void> {
  const spin = h.reelSet.spin();
  h.advance(200);
  h.reelSet.setResult(grid(reels));
  await h.run(spin);
}

describe('a clock running inside another', () => {
  it('moves once per frame the outer clock moves, on the outer clock\'s time', () => {
    const outer = new ReelClock();
    const inner = new ReelClock(outer);
    const box = { x: 0 };
    inner.tweens.to(box, { x: 100, duration: 1, ease: 'none' });
    outer.advance(250);
    expect(box.x).toBeCloseTo(25);
    outer.timeScale = 2;
    outer.advance(250);
    expect(box.x).toBeCloseTo(75);
    inner.timeScale = 0.5;
    outer.advance(100);
    expect(box.x).toBeCloseTo(85);
  });

  it('stops while the outer clock is paused, waits included', async () => {
    const outer = new ReelClock();
    const inner = new ReelClock(outer);
    let waited = false;
    void inner.wait(100).then(() => {
      waited = true;
    });
    outer.pause();
    outer.advance(500);
    await Promise.resolve();
    expect(waited).toBe(false);
    outer.resume();
    outer.advance(100);
    await Promise.resolve();
    expect(waited).toBe(true);
  });

  it('stops moving once either clock is destroyed, and refuses a destroyed outer clock', () => {
    const outer = new ReelClock();
    const inner = new ReelClock(outer);
    const box = { x: 0 };
    inner.tweens.to(box, { x: 100, duration: 1, ease: 'none' });
    inner.destroy();
    outer.advance(500);
    expect(box.x).toBe(0);

    const second = new ReelClock(outer);
    outer.destroy();
    expect(second.isDestroyed).toBe(false);
    expect(() => new ReelClock(outer)).toThrow(/destroyed clock/);
  });
});

describe('the clock\'s pool of step-wait calls', () => {
  it('reuses a call that fired or was killed, never one still waiting', () => {
    const clock = new ReelClock();
    const fired: string[] = [];
    const first = clock._call(0.1, () => fired.push('first'));
    const waiting = clock._call(1, () => fired.push('waiting'));
    clock.advance(100);
    expect(fired).toEqual(['first']);

    const second = clock._call(0.1, () => fired.push('second'));
    expect(second).toBe(first);
    expect(second).not.toBe(waiting);
    clock.advance(100);
    expect(fired).toEqual(['first', 'second']);

    waiting.kill();
    const third = clock._call(0.05, () => fired.push('third'));
    expect([first, waiting]).toContain(third);
    clock.advance(50);
    expect(fired).toEqual(['first', 'second', 'third']);
  });

  it('a reused call fires once, after its own delay, and refuses a negative one', () => {
    const clock = new ReelClock();
    const call = clock._call(0, () => {});
    clock.advance(16);
    const fn = vi.fn();
    expect(clock._call(0.2, fn)).toBe(call);
    clock.advance(100);
    expect(fn).not.toHaveBeenCalled();
    clock.advance(100);
    clock.advance(100);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(() => clock._call(-1, () => {})).toThrow(RangeError);
  });
});

describe('a reel\'s own speed ramp and bounce', () => {
  it('reuses the same ramp and bounce spin after spin', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const reel = h.reelSet.reels[0]!;
    await playSpin(h, 3);
    const ramp = reel._speedRamp;
    const bounce = reel._bounce;
    expect(ramp).toBeInstanceOf(SpeedRamp);
    expect(bounce).not.toBeNull();
    await playSpin(h, 3);
    expect(reel._speedRamp).toBe(ramp);
    expect(reel._bounce).toBe(bounce);
    expect(h.reelSet.clock.activeAnimations).toBe(0);
    h.destroy();
  });

  it('moves speed as a tween would, and dies with killTweensOf(reel)', () => {
    const h = createTestReelSet({ reels: 1, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const reel = h.reelSet.reels[0]!;
    const twin = { speed: 0 };
    reel.speed = 0;
    const ramp = SpeedRamp.run(reel, 40, 0.2, 'power2.in');
    h.reelSet.clock.tweens.to(twin, { speed: 40, duration: 0.2, ease: 'power2.in' });
    for (let i = 0; i < 5; i++) {
      h.reelSet.clock.advance(30);
      expect(reel.speed).toBeCloseTo(twin.speed, 3);
    }
    reel.tweens.killTweensOf(reel);
    expect(ramp.isKilled()).toBe(true);
    const at = reel.speed;
    h.reelSet.clock.advance(100);
    expect(reel.speed).toBe(at);
    h.destroy();
  });

  it('makes a new ramp while the reel\'s own is still running, and keeps its own', () => {
    const h = createTestReelSet({ reels: 1, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const reel = h.reelSet.reels[0]!;
    const own = SpeedRamp.run(reel, 10, 1, 'none');
    const other = SpeedRamp.run(reel, 20, 1, 'none');
    expect(other).not.toBe(own);
    expect(reel._speedRamp).toBe(own);
    h.destroy();
  });

  it('leaves the reel\'s bounce alone when a phase passes its own animation', async () => {
    const built: string[] = [];
    const h = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      symbolIds: ['a', 'b', 'c'],
      phases: (f) =>
        f.register('stop', StopPhase, {
          steps: (steps) =>
            replaceStep(
              steps,
              'bounce',
              step('bounce', (ctx) => {
                const phase = ctx.phase as unknown as StopPhase;
                return phase.bounce({
                  animation: (b) => {
                    built.push('custom');
                    return b.tweens.to(b.container, { [b.main]: b.base, duration: b.seconds });
                  },
                });
              }),
            ),
        }),
    });
    await playSpin(h, 1);
    expect(built).toEqual(['custom']);
    expect(h.reelSet.reels[0]!._bounce).toBeNull();
    h.destroy();
  });
});

describe('a hold-and-win board\'s clock', () => {
  function board() {
    const ticker = new FakeTicker();
    const b = new HoldAndWinBuilder()
      .grid(3, 1)
      .cellSize(40)
      .symbols((r) => r.register('coin', HeadlessSymbol, {}))
      .weights({ coin: 1, empty: 1 })
      .ticker(ticker as unknown as Ticker)
      .build();
    return { b, ticker };
  }

  it('is the clock every cell runs inside', () => {
    const { b, ticker } = board();
    const box = { x: 0 };
    b.reelAt({ reel: 1, cell: 0 }).clock.tweens.to(box, { x: 10, duration: 0.1, ease: 'none' });
    b.clock.pause();
    ticker.tick(100);
    expect(box.x).toBe(0);
    b.clock.resume();
    b.clock.timeScale = 2;
    ticker.tick(25);
    expect(box.x).toBeCloseTo(5);
    b.destroy();
    expect(b.clock.isDestroyed).toBe(true);
    ticker.destroy();
  });

  it('holds a respin still while paused and finishes it on resume', async () => {
    const { b, ticker } = board();
    b.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
    let done = false;
    const respin = b.respin([]).then(() => {
      done = true;
    });
    b.clock.pause();
    for (let i = 0; i < 300; i++) {
      ticker.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(done).toBe(false);
    b.clock.resume();
    await ticker.runUntil(respin);
    expect(done).toBe(true);
    b.destroy();
    ticker.destroy();
  });
});
