/**
 * A skip press during a cascade's opening spin fast-forwards the cascade; it
 * does not cut it short.
 *
 * In cascade mode the press arms auto-slam: every refill of the round lands
 * at once. Each of those landings fires `skip:requested`, and `runCascade()`
 * counted the first one as a fresh press, so a cascade with three winning
 * stages stopped after one and reported `wasSkipped: true`.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, id, id] }));

async function settle<T>(h: ReturnType<typeof createTestReelSet>, promise: Promise<T>): Promise<T> {
  let done = false;
  void promise.then(() => (done = true), () => (done = true));
  const started = Date.now();
  while (!done && Date.now() - started < 10000) {
    h.advance(16);
    await new Promise((r) => setTimeout(r, 1));
  }
  return promise;
}

describe('a skip press before runCascade()', () => {
  it('runs every winning stage, each refill landing at once', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'], tumble: {} });
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(grid('a'));
      h.reelSet.skipSpin();
      expect((await settle(h, spin)).wasSkipped).toBe(true);

      let stage = 0;
      const result = await settle(
        h,
        h.reelSet.runCascade({
          pauseAfterDestroyMs: 0,
          detectWinners: () => (stage++ < 3 ? [{ reel: 0, cell: 0 }] : []),
          nextGrid: (prev) => prev.map((reel) => ({ visible: [...reel] })),
        }),
      );

      expect(result.chainLength).toBe(3);
      expect(result.wasSkipped).toBe(false);
    } finally {
      h.destroy();
    }
  });

  it('a press during the cascade still ends it', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'], tumble: {} });
    try {
      await h.spinAndLand(grid('a'));
      let stage = 0;
      // The player presses while the first refill drops.
      h.reelSet.events.on('cascade:place:end', () => {
        if (h.reelSet.isSpinning) h.reelSet.skipSpin();
      });
      const cascade = h.reelSet.runCascade({
        pauseAfterDestroyMs: 0,
        detectWinners: () => (stage++ < 3 ? [{ reel: 0, cell: 0 }] : []),
        nextGrid: (prev) => prev.map((reel) => ({ visible: [...reel] })),
      });
      const result = await settle(h, cascade);
      expect(result.wasSkipped).toBe(true);
      expect(result.chainLength).toBeLessThan(3);
    } finally {
      h.destroy();
    }
  });
});
