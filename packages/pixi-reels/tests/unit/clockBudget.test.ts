/**
 * Allocation budgets for the clock: how many ticker subscriptions a reel set
 * holds, and how many animations (tweens, timelines and their children,
 * delayed calls, cascade tracks, baked engine animations) a spin or a
 * cascade makes. Before the baked animations and tracks, a 5x3 spin made 33
 * and a 3-level 6x5 cascade 213. The numbers are ceilings measured when the budget was set; a change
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
  const add = Timeline.prototype.add;
  vi.spyOn(Timeline.prototype, 'add').mockImplementation(function (this: Timeline, ...args: Parameters<typeof add>) {
    counts.timelineChildren++;
    return add.apply(this, args);
  });
  return counts;
}

const total = (c: Counts): number => c.tweens + c.timelines + c.delayedCalls + c.timelineChildren + c.tracks + c.baked;
const grid = (reels: number, rows: string[]) => Array.from({ length: reels }, () => ({ visible: rows }));

afterEach(() => vi.restoreAllMocks());

describe('clock budget: ticker subscriptions', () => {
  it('a reel set subscribes to its ticker once', () => {
    const h = createTestReelSet({ reels: 5, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    expect(h.ticker.listenerCount).toBe(1);
    h.destroy();
    expect(h.ticker.listenerCount).toBe(0);
  });

  it('a 5x3 hold-and-win board subscribes once per cell', () => {
    const ticker = new FakeTicker();
    const board = new HoldAndWinBuilder()
      .grid(5, 3)
      .cellSize(40)
      .symbols((r) => r.register('coin', HeadlessSymbol, {}))
      .weights({ coin: 1, empty: 1 })
      .ticker(ticker as unknown as Ticker)
      .build();
    expect(ticker.listenerCount).toBe(15);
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
    // Steady state: every round makes the same.
    expect(new Set(perRound).size).toBe(1);
    // Per reel: two speed ramps, step waits and one baked bounce.
    expect(perRound[0]).toBeLessThanOrEqual(23);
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
    // First cascade: one track per reel, shared by its fall and drop-in, plus
    // one baked destroy per winner and the stop-stagger calls.
    expect(first).toBeLessThanOrEqual(39);
    // After that the tracks are reused: none is made again.
    expect(counts.tracks).toBe(tracks);
    expect(second).toBeLessThanOrEqual(33);
    expect(reelSet.clock.activeAnimations).toBe(0);
    expect(reelSet.clock.pendingWaits).toBe(0);
    reelSet.destroy();
    ticker.destroy();
  });
});
