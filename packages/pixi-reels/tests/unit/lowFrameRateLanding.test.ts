/**
 * A reel lands its target frame at any frame rate.
 *
 * The stop phase feeds the target frame one symbol per wrap. Since the speed
 * cap became per second, one slow frame can carry the strip more than a slot,
 * so more than one wrap; a wrap after the frame ran out fed a random symbol,
 * and the reel landed a slot off with a stray symbol in its first cell. CI's
 * software renderer runs slow enough to hit it.
 */
import type { Ticker } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import { driveGsapWithTicker } from '../../src/utils/gsapTicker.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const IDS = ['a', 'b', 'c', 'd', 'e'];

/** A different, recognisable grid each round. */
function gridFor(round: number): ColumnTarget[] {
  return [0, 1, 2].map((reel) => ({
    visible: [0, 1, 2].map((cell) => IDS[(round + reel * 2 + cell) % IDS.length]),
  }));
}

describe('landing at a low frame rate', () => {
  it('lands every round on its target from 8 to 60 fps', async () => {
    // One set and one clock for every rate: gsap reads its time off this
    // ticker, and a second ticker would start that clock again from zero.
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: IDS });
    const stopGsap = driveGsapWithTicker(h.ticker as unknown as Ticker);
    try {
      let round = 0;
      for (const fps of [8, 10, 15, 20, 24, 30, 60]) {
        const frame = 1000 / fps;
        for (let i = 0; i < 3; i++, round++) {
          const target = gridFor(round);
          const spin = h.reelSet.spin();
          h.reelSet.setResult(target);
          let done = false;
          void spin.then(() => (done = true), () => (done = true));
          for (let t = 0; t < 10000 && !done; t += frame) {
            h.advance(frame, frame);
            await new Promise((r) => setTimeout(r, 0));
          }
          expect(done, `${fps} fps, round ${i} never landed`).toBe(true);
          expect((await spin).symbols, `${fps} fps, round ${i}`).toEqual(target.map((c) => c.visible));
        }
      }
    } finally {
      stopGsap();
      h.destroy();
    }
  }, 60_000);
});
