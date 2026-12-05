/**
 * SpeedProfile.brake: the spin-out slows with the symbols it still has to
 * feed in, instead of running at full speed until the result is placed.
 */
import gsap from 'gsap';
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { SpeedPresets } from '../../src/config/SpeedPresets.js';
import type { SpeedProfile } from '../../src/config/types.js';

const GRID = [{ visible: ['a', 'b', 'a'] }];

/** Spin one reel to a natural stop; the speeds it ran at while stopping. */
async function stopSpeeds(profile: SpeedProfile): Promise<number[]> {
  const h = createTestReelSet({ reels: 1, visibleCells: 3, symbolIds: ['a', 'b'], gsap });
  gsap.ticker.remove(gsap.updateRoot);
  const origin = gsap.globalTimeline.time() - h.ticker.lastTime / 1000;
  const driver = (): void => gsap.updateRoot(origin + h.ticker.lastTime / 1000);
  h.ticker.add(driver);
  try {
    h.reelSet.speed.addProfile('test', profile);
    h.reelSet.setSpeed('test');
    const spin = h.reelSet.spin();
    h.advance(600);
    h.reelSet.setResult(GRID);
    const speeds: number[] = [];
    const reel = h.reelSet.reels[0];
    for (let t = 0; t < 5000 && h.reelSet.isSpinning; t += 16) {
      h.advance(16);
      if (reel.isStopping) speeds.push(reel.speed);
      await Promise.resolve();
    }
    const result = await spin;
    expect(result.symbols[0]).toEqual(['a', 'b', 'a']);
    return speeds;
  } finally {
    h.ticker.remove(driver);
    h.destroy();
  }
}

const BASE: SpeedProfile = { ...SpeedPresets.NORMAL, name: 'test', stopDelay: 0, minimumSpinTime: 0, spinSpeed: 20 };

describe('stop brake', () => {
  it('runs the spin-out at full speed without a brake', async () => {
    const speeds = await stopSpeeds(BASE);
    expect(speeds.length).toBeGreaterThan(0);
    expect(Math.min(...speeds)).toBe(20);
  });

  it('slows towards the crawl as the result scrolls in, and lands on it', async () => {
    const speeds = await stopSpeeds({ ...BASE, brake: { crawl: 2, perSymbol: 2 } });
    expect(Math.min(...speeds)).toBeLessThan(6);
    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(2);
    // Slowing, not speeding back up: the last speed is the slowest.
    expect(speeds[speeds.length - 1]).toBe(Math.min(...speeds));
  });
});
