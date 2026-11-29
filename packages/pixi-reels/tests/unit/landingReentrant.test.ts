/**
 * A round finishes once, however its reels get down.
 *
 * `slamStop()` called from a `spin:reelLanded` listener lands the rest of the
 * round inside that listener, and the last of those landings finishes the
 * round. The landing that called the listener then went on and finished the
 * round a second time: `spin:allLanded` and `spin:complete` fired twice, and
 * every pin counted two turns for one spin.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, id, id] }));

/** Tick the set until its round is over, the way a game's ticker does. */
async function runUntilIdle(h: ReturnType<typeof createTestReelSet>): Promise<void> {
  const started = Date.now();
  while (h.reelSet.isSpinning && Date.now() - started < 10000) {
    h.advance(16);
    await new Promise((r) => setTimeout(r, 2));
  }
}

describe('a round finishes once', () => {
  it('slamStop() from a spin:reelLanded listener fires spin:complete once', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'wild'] });
    try {
      let allLanded = 0;
      let completes = 0;
      h.reelSet.events.on('spin:allLanded', () => allLanded++);
      h.reelSet.events.on('spin:complete', () => completes++);
      // The first reel down lands the rest at once.
      h.reelSet.events.on('spin:reelLanded', () => {
        if (h.reelSet.isSpinning) h.reelSet.slamStop();
      });

      const spin = h.reelSet.spin();
      h.reelSet.setResult(grid('a'));
      await runUntilIdle(h);
      await spin;

      expect(allLanded).toBe(1);
      expect(completes).toBe(1);
    } finally {
      h.destroy();
    }
  });

  it('a pin counts one turn for that round', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'wild'] });
    try {
      h.reelSet.pin(2, 1, 'wild', { turns: 3 });
      h.reelSet.events.on('spin:reelLanded', () => {
        if (h.reelSet.isSpinning) h.reelSet.slamStop();
      });

      const spin = h.reelSet.spin();
      h.reelSet.setResult(grid('a'));
      await runUntilIdle(h);
      await spin;

      expect(h.reelSet.getPin(2, 1)?.turns).toBe(2);
    } finally {
      h.destroy();
    }
  });
});
