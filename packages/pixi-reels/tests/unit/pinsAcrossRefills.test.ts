/**
 * A cascade's refills are part of the round its spin started, so they spend
 * no pin turns.
 *
 * `refill()` fires `spin:start` and `spin:allLanded` like a spin, and the pin
 * lifecycle counted each refill as a spin of its own: a "sticky wild for 3
 * spins" ran out inside one cascade round, and an `'eval'` pin (an expanding
 * wild held for the round's evaluation) vanished at the first refill.
 * `expand()` steps already worked this way.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, id, id] }));

describe('pins across a cascade', () => {
  it('a numeric pin loses one turn for the round, not one per refill', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'wild'], tumble: {} });
    try {
      h.reelSet.pin(2, 2, 'wild', { turns: 3 });
      await h.spinAndLand(grid('a'));
      expect(h.reelSet.getPin(2, 2)?.turns).toBe(2);

      for (let stage = 0; stage < 3; stage++) {
        const refill = h.reelSet.refill({ winners: [{ reel: 0, cell: 0 }], grid: grid('b') });
        h.reelSet.slamStop();
        await refill;
      }
      expect(h.reelSet.getPin(2, 2)?.turns).toBe(2);

      // The next spin is the next round.
      await h.spinAndLand(grid('a'));
      expect(h.reelSet.getPin(2, 2)?.turns).toBe(1);
    } finally {
      h.destroy();
    }
  });

  it("an 'eval' pin lasts through the refills and ends with the round", async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'wild'], tumble: {} });
    try {
      await h.spinAndLand(grid('a'));
      h.reelSet.pin(2, 0, 'wild', { turns: 'eval' });

      // The next grid keeps the wild where it is, as a server's would.
      const next: ColumnTarget[] = [
        { visible: ['b', 'a', 'a'] },
        { visible: ['a', 'a', 'a'] },
        { visible: ['wild', 'a', 'a'] },
      ];
      const refill = h.reelSet.refill({ winners: [{ reel: 0, cell: 0 }], grid: next });
      h.reelSet.slamStop();
      await refill;
      expect(h.reelSet.getPin(2, 0)).toBeDefined();

      await h.spinAndLand(grid('a'));
      expect(h.reelSet.getPin(2, 0)).toBeUndefined();
    } finally {
      h.destroy();
    }
  });
});
