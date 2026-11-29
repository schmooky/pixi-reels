/**
 * A skip press while a MultiWays reshape migrates a pin overlay (the
 * AdjustPhase tween).
 *
 * `AdjustPhase.onSkip` fast-forwards its timeline with `progress(1)`. gsap
 * runs the timeline's `onComplete` inside that call, and the `onComplete`
 * clears the phase's tween handle, so `kill()` on the next line threw a
 * TypeError out of the press and left the round half skipped.
 */
import type { Ticker } from 'pixi.js';
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { driveGsapWithTicker } from '../../src/utils/gsapTicker.js';
import type { SpeedProfile } from '../../src/config/types.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const FAST: SpeedProfile = {
  name: 'fast',
  spinDelay: 0,
  spinSpeed: 30,
  stopDelay: 0,
  anticipationDelay: 0,
  bounceDistance: 0,
  bounceDuration: 20,
  accelerationDuration: 20,
  minimumSpinTime: 0,
};

const RESULT: ColumnTarget[] = Array.from({ length: 3 }, () => ({ visible: ['a', 'a', 'a'] }));

describe('AdjustPhase skip', () => {
  it.each(['slam', 'quicken'] as const)('a %s press while a pin migrates lands the round', async (mode) => {
    const h = createTestReelSet({
      reels: 3,
      multiways: { minCells: 2, maxCells: 6, reelExtent: 600 },
      symbolIds: ['a', 'wild'],
    });
    // One clock for the reels and the tweens, so the press lands mid-tween.
    const stopGsap = driveGsapWithTicker(h.ticker as unknown as Ticker);
    const { reelSet } = h;
    try {
      reelSet.speed.addProfile(FAST.name, FAST);
      reelSet.setSpeed(FAST.name);
      reelSet.pin(1, 4, 'wild', { turns: 'permanent' });
      let adjusting = false;
      reelSet.reels[1].events.on('phase:enter', (name) => {
        if (name === 'adjust') adjusting = true;
      });

      const spin = reelSet.spin();
      let settled = false;
      void spin.then(() => { settled = true; }, () => { settled = true; });
      // 6 -> 3 cells moves the pin from cell 4 to cell 2: AdjustPhase tweens it.
      reelSet.setShape([3, 3, 3]);
      reelSet.setResult(RESULT);
      for (let f = 0; f < 100 && !adjusting; f++) {
        h.ticker.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }
      expect(adjusting, 'the pin never started migrating, so the test proves nothing').toBe(true);

      expect(() => reelSet.skipSpin({ mode })).not.toThrow();
      for (let f = 0; f < 100 && !settled; f++) {
        h.ticker.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }
      const result = await spin;
      expect(result.wasSkipped).toBe(true);
      expect(reelSet.isSpinning).toBe(false);
      expect(reelSet.reels.map((r) => r.visibleCells)).toEqual([3, 3, 3]);
    } finally {
      h.destroy();
      stopGsap();
    }
  });
});
