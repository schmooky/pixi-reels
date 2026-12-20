/**
 * Allocation budgets for the clock: how many ticker subscriptions a reel set
 * holds, and how many animations (tweens, timelines and their children,
 * delayed calls, cascade tracks, baked engine animations) a spin or a
 * cascade makes. Before the baked animations and tracks, a 5x3 spin made 33
 * and a 3-level 6x5 cascade 213. Since each reel reuses its ramps and
 * bounce, each symbol its destroy and the clock its calls, a spin after the
 * first makes none and a cascade after the first about 4. The numbers are ceilings measured when the budget was set; a change
 * that lowers one should lower its ceiling, and a change that raises one has
 * to say why here.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticker } from 'pixi.js';
import { ReelSetBuilder } from '../../src/allFeatures.js';
import { HoldAndWinBuilder } from '../../src/board/HoldAndWinBuilder.js';
import { createTestReelSet } from '../../src/testing/index.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { Timeline } from '../../src/utils/tween.js';
import { ReelClock } from '../../src/utils/ReelClock.js';
import { CellTrack } from '../../src/cascade/CellTrack.js';

interface Counts {
  tweens: number;
  timelines: number;
  delayedCalls: number;
  timelineChildren: number;
  /** Cascade tracks made (a track reused run after run counts once). */
  tracks: number;
  /** Other engine-built animations run on the clock (a symbol's default destroy). */
  baked: number;
}

/** Count what is made on `clock` (and on timelines anywhere) from now on. */
function countOn(clock: ReelClock): Counts {
  const counts: Counts = { tweens: 0, timelines: 0, delayedCalls: 0, timelineChildren: 0, tracks: 0, baked: 0 };
  const tweens = clock.tweens;
  for (const [method, key] of [
    ['to', 'tweens'],
    ['fromTo', 'tweens'],
    ['timeline', 'timelines'],
    ['delayedCall', 'delayedCalls'],
  ] as const) {
    const original = tweens[method] as (...args: unknown[]) => unknown;
    vi.spyOn(tweens, method).mockImplementation(((...args: unknown[]) => {
      counts[key]++;
      return original(...args);
    }) as never);
  }
  const seen = new WeakSet<object>();
  const run = ReelClock.prototype._run;
  vi.spyOn(ReelClock.prototype, '_run').mockImplementation(function (this: ReelClock, animation) {
    if (!seen.has(animation)) {
      seen.add(animation);
      if (animation instanceof CellTrack) counts.tracks++;
      else counts.baked++;
    }
    return run.call(this, animation);
  });
  // Step waits come from the clock's pool: count a call the first time it is seen.
  const call = ReelClock.prototype._call;
  vi.spyOn(ReelClock.prototype, '_call').mockImplementation(function (this: ReelClock, seconds, fn) {
    const made = call.call(this, seconds, fn);
    if (!seen.has(made)) {
      seen.add(made);
      counts.delayedCalls++;
    }
    return made;
  });
  const add = Timeline.prototype.add;
  vi.spyOn(Timeline.prototype, 'add').mockImplementation(function (this: Timeline, ...args: Parameters<typeof add>) {
    counts.timelineChildren++;
    return add.apply(this, args);
  });
  return counts;
}

const total = (c: Counts): number => c.tweens + c.timelines + c.delayedCalls + c.timelineChildren + c.tracks + c.baked;
/** A small deterministic generator in `[0, 1)`. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const grid = (reels: number, rows: string[]) => Array.from({ length: reels }, () => ({ visible: rows }));

afterEach(() => vi.restoreAllMocks());

describe('clock budget: ticker subscriptions', () => {
  it('a reel set subscribes to its ticker once', () => {
    const h = createTestReelSet({ reels: 5, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    expect(h.ticker.listenerCount).toBe(1);
    h.destroy();
    expect(h.ticker.listenerCount).toBe(0);
  });

  it('a 5x3 hold-and-win board subscribes once, through the clock every cell runs inside', () => {
    const ticker = new FakeTicker();
    const board = new HoldAndWinBuilder()
      .grid(5, 3)
      .cellSize(40)
      .symbols((r) => r.register('coin', HeadlessSymbol, {}))
      .weights({ coin: 1, empty: 1 })
      .ticker(ticker as unknown as Ticker)
      .build();
    // Was one per cell (15) before the cells ran inside the board's clock.
    expect(ticker.listenerCount).toBe(1);
    board.destroy();
    expect(ticker.listenerCount).toBe(0);
  });
});

describe('clock budget: per round', () => {
  it('a 5x3 spin stays within its budget, round after round, and leaves nothing on the clock', async () => {
    const h = createTestReelSet({ reels: 5, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const counts = countOn(h.reelSet.clock);
    const perRound: number[] = [];
    for (let round = 0; round < 3; round++) {
      const before = total(counts);
      const spin = h.reelSet.spin();
      h.advance(200);
      h.reelSet.setResult(grid(5, ['a', 'b', 'c']));
      await h.run(spin);
      perRound.push(total(counts) - before);
      expect(h.reelSet.clock.activeAnimations).toBe(0);
      expect(h.reelSet.clock.pendingWaits).toBe(0);
    }
    // The first round makes each reel's speed ramp and bounce and the
    // clock's pool of step-wait calls (was 23 a round when every spin made
    // fresh tweens); every round after reuses them and makes nothing.
    expect(perRound[0]).toBeLessThanOrEqual(14);
    expect(perRound.slice(1)).toEqual([0, 0]);
    h.destroy();
  });

  it('a 3-level 6x5 cascade stays within its budget and leaves nothing on the clock', async () => {
    const ticker = new FakeTicker();
    const reelSet = new ReelSetBuilder()
      .reels(6)
      .visibleCells(5)
      .symbolSize(50, 50)
      .symbols((r) => {
        for (const id of ['a', 'b', 'c', 'd']) r.register(id, HeadlessSymbol, {});
      })
      .tumble({})
      // Seeded: which pooled symbols win for the first time (and so make
      // their destroy animation) depends on the strip's random fill.
      .rng(seeded(7))
      .initialFrame(grid(6, ['a', 'b', 'c', 'd', 'a']))
      .ticker(ticker as unknown as Ticker)
      .build();
    const counts = countOn(reelSet.clock);
    const cascade = async (): Promise<number> => {
      const before = total(counts);
      let level = 0;
      await ticker.runUntil(
        reelSet.runCascade({
          detectWinners: () => (level++ < 3 ? [0, 1, 2, 3, 4, 5].map((reel) => ({ reel, cell: 2 })) : []),
          nextGrid: (g) => g.map((reel) => ({ visible: ['b', reel[0]!, reel[1]!, reel[3]!, reel[4]!] })),
          pauseAfterDestroyMs: 0,
        }),
      );
      return total(counts) - before;
    };
    const first = await cascade();
    const tracks = counts.tracks;
    const second = await cascade();
    // First cascade: one track per reel, shared by its fall and drop-in, one
    // destroy animation per symbol that wins, and the clock's pool of
    // stagger calls (was 39 before the destroys and calls were reused).
    expect(first).toBeLessThanOrEqual(29);
    // After that the tracks, the calls and every symbol's destroy are reused:
    // only a symbol winning for the first time makes one: 4 with this seed (was 33).
    expect(counts.tracks).toBe(tracks);
    expect(second).toBeLessThanOrEqual(4);
    expect(reelSet.clock.activeAnimations).toBe(0);
    expect(reelSet.clock.pendingWaits).toBe(0);
    reelSet.destroy();
    ticker.destroy();
  });
});
