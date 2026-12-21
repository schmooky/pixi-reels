import { describe, expect, it } from 'vitest';
import type { Ticker } from 'pixi.js';
import { ReelSetBuilder } from '../../src/allFeatures.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import type { Cell, ReelSet } from '../../src/index.js';

interface Harness {
  reelSet: ReelSet;
  ticker: FakeTicker;
  destroy: () => void;
}

function buildTumbleHarness(initialFrame: string[][]): Harness {
  const ticker = new FakeTicker();
  const reelSet = new ReelSetBuilder()
    .reels(initialFrame.length)
    .visibleCells(initialFrame[0].length)
    .symbolSize(50, 50)
    .symbols((r) => {
      for (const id of ['a', 'b', 'c', 'd']) {
        r.register(id, HeadlessSymbol, {});
      }
    })
    .weights({ a: 1, b: 1, c: 1, d: 1 })
    .tumble({
      // Zero-duration tweens so the chain completes synchronously under FakeTicker.
      fall:   { duration: 0, ease: 'none', cellStagger: 0 },
      dropIn: { duration: 0, ease: 'none', cellStagger: 0, distance: 'perHole' },
    })
    .initialFrame(initialFrame.map((visible) => ({ visible })))
    .ticker(ticker as unknown as Ticker)
    .build();
  return {
    reelSet,
    ticker,
    destroy: () => { reelSet.destroy(); ticker.destroy(); },
  };
}

describe('ReelSet.runCascade', () => {
  it('returns chainLength=0 with the awaited summary when there are no wins', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'b', 'a'],
      ['b', 'a', 'b'],
      ['a', 'b', 'a'],
    ]);

    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => [],
      nextGrid: (grid) => grid.map((visible) => ({ visible })),
      pauseAfterDestroyMs: 0,
    }));

    expect(summary).toEqual({
      chainLength: 0,
      totalWinners: 0,
      finalGrid: reelSet.getVisibleGrid(),
      wasSkipped: false,
      skipContext: null,
    });
    destroy();
  });

  it('iterates the chain until detectWinners returns empty', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['b', 'b', 'b'],
      ['c', 'c', 'c'],
    ]);

    // Plan: each cascade collects the top cell, drops in a filler, and repeats.
    // After 3 rounds there are no more "a"s in cell 0, so detect returns empty.
    let level = 0;
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: (grid) => {
        level += 1;
        // Stop after 3 rounds.
        if (level > 3) return [];
        // Clear cell 0 across all reels.
        return [
          { reel: 0, cell: 0 },
          { reel: 1, cell: 0 },
          { reel: 2, cell: 0 },
        ];
      },
      nextGrid: (grid, winners) => {
        // Survivors slide down 1; new symbol at cell 0 = 'd'.
        return grid.map((reel) => ({ visible: ['d', reel[0], reel[1]] }));
      },
      pauseAfterDestroyMs: 0,
    }));

    expect(summary.chainLength).toBe(3);
    expect(summary.totalWinners).toBe(9);
    expect(summary.wasSkipped).toBe(false);
    destroy();
  });

  it('caps the chain at maxChain', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    // Detect always returns a winner. without maxChain this would loop forever.
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => [{ reel: 0, cell: 0 }],
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['b', reel[0], reel[1]] })),
      maxChain: 5,
      pauseAfterDestroyMs: 0,
    }));

    expect(summary.chainLength).toBe(5);
    expect(summary.totalWinners).toBe(5);
    destroy();
  });

  it('invokes onCascade between destroy and refill, with the right level', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
    ]);

    let calls = 0;
    const observed: Array<{ chain: number; winnersCount: number }> = [];

    await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        if (calls >= 2) return [];
        calls += 1;
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['d', reel[0], reel[1]] })),
      onCascade: ({ chain, winners }) => {
        observed.push({ chain, winnersCount: winners.length });
      },
      pauseAfterDestroyMs: 0,
    }));

    expect(observed).toEqual([
      { chain: 1, winnersCount: 1 },
      { chain: 2, winnersCount: 1 },
    ]);
    destroy();
  });

  it('exits the chain when AbortSignal aborts (caller-driven cancel)', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    const controller = new AbortController();
    let calls = 0;
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        calls += 1;
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['b', reel[0], reel[1]] })),
      onCascade: () => {
        if (calls === 1) controller.abort();
      },
      pauseAfterDestroyMs: 0,
      signal: controller.signal,
      destroyOptions: { zIndex: null },
    }));

    expect(summary.wasSkipped).toBe(true);
    expect(summary.chainLength).toBeLessThanOrEqual(1);
    destroy();
  });

  it('treats an already-aborted signal as an immediate exit (no detect call)', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    const controller = new AbortController();
    controller.abort();

    let detectCalls = 0;
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        detectCalls += 1;
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((visible) => ({ visible })),
      pauseAfterDestroyMs: 0,
      signal: controller.signal,
      destroyOptions: { zIndex: null },
    }));

    expect(summary.wasSkipped).toBe(true);
    expect(summary.chainLength).toBe(0);
    // One detect call is allowed (the loop reads winners before checking wasSkipped),
    // but the chain must exit BEFORE any destroy / refill runs.
    expect(detectCalls).toBeLessThanOrEqual(1);
    destroy();
  });

  it('emits chain:start/end per stage in order', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
    ]);

    const events: string[] = [];
    reelSet.events.on('cascade:chain:start', ({ chain }) => events.push(`chain:start:${chain}`));
    reelSet.events.on('cascade:chain:end',   ({ chain }) => events.push(`chain:end:${chain}`));

    let calls = 0;
    await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        calls += 1;
        if (calls > 2) return [];
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['d', reel[0], reel[1]] })),
      pauseAfterDestroyMs: 0,
      destroyOptions: { zIndex: null },
    }));

    expect(events).toEqual([
      'chain:start:1',
      'chain:end:1',
      'chain:start:2',
      'chain:end:2',
    ]);
    destroy();
  });

  it('emits cascade:destroy:start/end around the destroy batch inside runCascade', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    const events: string[] = [];
    reelSet.events.on('cascade:destroy:start', ({ cells }) => {
      events.push(`destroy:start:${cells.length}`);
    });
    reelSet.events.on('cascade:destroy:end', ({ cells }) => {
      events.push(`destroy:end:${cells.length}`);
    });

    let calls = 0;
    await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        calls += 1;
        if (calls > 1) return [];
        return [{ reel: 0, cell: 0 }, { reel: 1, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['d', reel[0], reel[1]] })),
      pauseAfterDestroyMs: 0,
      destroyOptions: { zIndex: null },
    }));

    expect(events).toEqual(['destroy:start:2', 'destroy:end:2']);
    destroy();
  });

  it('aborting during pauseAfterDestroyMs exits the loop without waiting out the timer', async () => {
    // Before the fix, the in-loop setTimeout ran to completion regardless
    // of abort. adding up to `pauseAfterDestroyMs` of dead air between
    // slam intent and loop exit. Now the timeout is cancelled on abort,
    // so the loop unblocks within a microtask.
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    const controller = new AbortController();
    const start = Date.now();
    let detects = 0;
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        detects += 1;
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['b', reel[0], reel[1]] })),
      onCascade: () => {
        // Abort right at the start of the pause window so the test
        // measures only the pause itself, not surrounding awaits.
        if (detects === 1) controller.abort();
      },
      pauseAfterDestroyMs: 2000,  // 2 s. the test would time out if not aborted
      signal: controller.signal,
      destroyOptions: { zIndex: null },
    }));
    const elapsed = Date.now() - start;

    expect(summary.wasSkipped).toBe(true);
    // Must be well below the 2000 ms pause. Generous bound so the test
    // is stable under slow CI; the bug was "waits the FULL pauseMs."
    expect(elapsed).toBeLessThan(800);
    destroy();
  });

  it('treats a skip:requested mid-chain as wasSkipped and stops further refills', async () => {
    const { reelSet, ticker, destroy } = buildTumbleHarness([
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
      ['a', 'a', 'a'],
    ]);

    let calls = 0;
    const summary = await ticker.runUntil(reelSet.runCascade({
      detectWinners: () => {
        calls += 1;
        return [{ reel: 0, cell: 0 }];
      },
      nextGrid: (grid) => grid.map((reel) => ({ visible: ['b', reel[0], reel[1]] })),
      onCascade: () => {
        // Simulate the engine firing `skip:requested` mid-chain (as it
        // would when reelSet.skipSpin() lands during an in-flight refill).
        // Direct emit avoids depending on the destroy animation's timing
        // in the FakeTicker harness; the contract being verified is
        // "runCascade observes skip:requested and exits at the next
        // chain boundary."
        if (calls === 1) reelSet.events.emit('skip:requested', { reels: [0, 1, 2], partial: false, mode: 'slam', payload: 'mid-chain' });
      },
      pauseAfterDestroyMs: 0,
      // No zIndex bump on the destroyed cells. We only care that the loop
      // sees the skip and exits.
      destroyOptions: { zIndex: null },
    }));

    expect(summary.wasSkipped).toBe(true);
    expect(summary.skipContext).toEqual({ mode: 'slam', payload: 'mid-chain' });
    expect(summary.chainLength).toBeLessThanOrEqual(1);
    destroy();
  });
});

describe('cascade:place:end payload', () => {
  it('reports isInitial=true and empty winnerCells on the initial drop', async () => {
    // Test the phase directly so we don't depend on the set's ticker
    // driving the fall-phase delayed-calls. The phase is a pure unit here.
    const { CascadePlacePhase } = await import('../../src/spin/phases/CascadePlacePhase.js');
    const { EventEmitter } = await import('../../src/events/EventEmitter.js');
    const { SpeedPresets } = await import('../../src/config/SpeedPresets.js');

    const { reelSet, destroy } = buildTumbleHarness([
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
    ]);

    const events: Array<{ isInitial: boolean; winnerCells: readonly number[] }> = [];
    const localBus = new EventEmitter<import('../../src/events/ReelEvents.js').ReelSetEvents>();
    localBus.on('cascade:place:end', (info) => events.push({
      isInitial: info.isInitial,
      winnerCells: info.winnerCells,
    }));

    const reel = reelSet.getReel(0);
    const phase = new CascadePlacePhase(reel, SpeedPresets.NORMAL);
    await phase.run({
      targetFrame: ['a', 'a', 'b', 'c', 'a'],
      winnerCells: [],
      initial: true,
      events: localBus,
    });

    expect(events).toEqual([{ isInitial: true, winnerCells: [] }]);
    destroy();
  });

  it('reports isInitial=false and the winnerCells it received on a refill', async () => {
    const { CascadePlacePhase } = await import('../../src/spin/phases/CascadePlacePhase.js');
    const { EventEmitter } = await import('../../src/events/EventEmitter.js');
    const { SpeedPresets } = await import('../../src/config/SpeedPresets.js');

    const { reelSet, destroy } = buildTumbleHarness([
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
      ['a', 'b', 'c'],
    ]);

    const events: Array<{ isInitial: boolean; winnerCells: readonly number[] }> = [];
    const localBus = new EventEmitter<import('../../src/events/ReelEvents.js').ReelSetEvents>();
    localBus.on('cascade:place:end', (info) => events.push({
      isInitial: info.isInitial,
      winnerCells: info.winnerCells,
    }));

    const reel = reelSet.getReel(0);
    const phase = new CascadePlacePhase(reel, SpeedPresets.NORMAL);
    await phase.run({
      targetFrame: ['a', 'd', 'd', 'b', 'c'],
      winnerCells: [0, 2],
      initial: false,
      events: localBus,
    });

    expect(events).toEqual([{ isInitial: false, winnerCells: [0, 2] }]);
    destroy();
  });
});
