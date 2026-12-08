/**
 * reelSet.pause() / resume() / timeScale: one clock for the strips, the
 * set's tweens and its waits. A paused round stays in flight and lands once
 * time runs again.
 */
import gsap from 'gsap';
import { describe, it, expect } from 'vitest';
import { createTestReelSet, type TestReelSetOptions } from '../../src/testing/index.js';
import type { ClockState } from '../../src/utils/ReelClock.js';

const SYMBOLS = ['a', 'b'];
const GRID = [{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }];

/** A test set with gsap driven off its fake ticker, so the start ramp runs. */
function make(opts: TestReelSetOptions) {
  const h = createTestReelSet({ symbolIds: SYMBOLS, gsap, ...opts });
  gsap.ticker.remove(gsap.updateRoot);
  const origin = gsap.globalTimeline.time() - h.ticker.lastTime / 1000;
  const driver = (): void => gsap.updateRoot(origin + h.ticker.lastTime / 1000);
  h.ticker.add(driver);
  return {
    ...h,
    destroy: () => {
      h.ticker.remove(driver);
      h.destroy();
    },
  };
}

describe('reel set clock', () => {
  it('freezes the strips while paused and lands the round after resume', async () => {
    const h = make({ reels: 2, visibleCells: 3 });
    try {
      const spin = h.reelSet.spin();
      spin.catch(() => {});
      h.advance(400);
      const travelled = h.reelSet.reels[0].travelledCells;
      expect(travelled).toBeGreaterThan(0);

      h.reelSet.pause();
      expect(h.reelSet.isPaused).toBe(true);
      h.advance(1000);
      expect(h.reelSet.reels[0].travelledCells).toBe(travelled);

      h.reelSet.resume();
      h.advance(100);
      expect(h.reelSet.reels[0].travelledCells).toBeGreaterThan(travelled);

      h.reelSet.setResult(GRID);
      h.reelSet.slamStop();
      const result = await spin;
      expect(result.symbols).toEqual([
        ['a', 'a', 'a'],
        ['b', 'b', 'b'],
      ]);
    } finally {
      h.destroy();
    }
  });

  it('runs the strips at the time scale', () => {
    const run = (scale: number): number => {
      const h = make({ reels: 1, visibleCells: 3 });
      try {
        h.reelSet.timeScale = scale;
        void h.reelSet.spin().catch(() => {});
        h.advance(2000);
        return h.reelSet.reels[0].travelledCells;
      } finally {
        h.destroy();
      }
    };
    const normal = run(1);
    const slow = run(0.5);
    expect(slow).toBeGreaterThan(0);
    expect(slow).toBeLessThan(normal);
  });

  it('emits clock:changed and shares one clock with every reel', () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const states: ClockState[] = [];
      h.reelSet.events.on('clock:changed', (s) => states.push(s));
      h.reelSet.pause();
      h.reelSet.timeScale = 0.5;
      h.reelSet.resume();
      expect(states).toEqual([
        { paused: true, timeScale: 1 },
        { paused: true, timeScale: 0.5 },
        { paused: false, timeScale: 0.5 },
      ]);
      for (const reel of h.reelSet.reels) expect(reel.clock).toBe(h.reelSet.clock);
    } finally {
      h.destroy();
    }
  });
});
