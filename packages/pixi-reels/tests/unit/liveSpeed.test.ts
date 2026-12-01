/**
 * `setSpeed(name, { live: true })`: a turbo pressed mid-round moves the round
 * in flight, not just the next one. Running phases retime what they have left
 * and the phases still to come run on the new profile. Without `live` the
 * round finishes on the profile it started with, as before.
 */
import gsap from 'gsap';
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import type { SpeedProfile } from '../../src/config/types.js';

const SLOW: SpeedProfile = {
  name: 'slow',
  spinDelay: 300,
  spinSpeed: 30,
  stopDelay: 600,
  anticipationDelay: 0,
  bounceDistance: 0,
  bounceDuration: 600,
  accelerationEase: 'none',
  decelerationEase: 'none',
  accelerationDuration: 100,
  minimumSpinTime: 0,
  tumble: { fall: { duration: 1200, cellStagger: 0 }, dropIn: { duration: 1200, cellStagger: 0 } },
};
const TURBO: SpeedProfile = {
  ...SLOW,
  name: 'turbo',
  spinDelay: 0,
  stopDelay: 0,
  bounceDuration: 100,
  tumble: { fall: { duration: 100, cellStagger: 0 }, dropIn: { duration: 100, cellStagger: 0 } },
};

/**
 * Drive gsap off the test's ticker, carrying on from where gsap's clock is.
 * Its clock is global: a second harness that restarted it from 0 would leave
 * every new tween waiting out the time the first one ran.
 */
function driveGsap(ticker: { lastTime: number; add: (fn: () => void) => unknown; remove: (fn: () => void) => unknown }): () => void {
  gsap.ticker.remove(gsap.updateRoot);
  const origin = gsap.globalTimeline.time() - ticker.lastTime / 1000;
  const driver = (): void => gsap.updateRoot(origin + ticker.lastTime / 1000);
  ticker.add(driver);
  return () => { ticker.remove(driver); };
}

function make(tumble = false) {
  const h = createTestReelSet({
    reels: 3,
    visibleCells: 3,
    symbolIds: ['a', 'b', 'c'],
    gsap,
    ...(tumble
      ? {
          tumble: {
            fall: { duration: 1200, ease: 'none', cellStagger: 0 },
            dropIn: { duration: 1200, ease: 'none', cellStagger: 0 },
          },
        }
      : {}),
  });
  h.reelSet.speed.addProfile('slow', SLOW);
  h.reelSet.speed.addProfile('turbo', TURBO);
  h.reelSet.setSpeed('slow');
  const stop = driveGsap(h.ticker);
  const tick = async (ms = 16) => {
    h.ticker.tick(ms);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { ...h, tick, destroy: () => { stop(); h.destroy(); } };
}

const GRID = [{ visible: ['a', 'b', 'c'] }, { visible: ['b', 'c', 'a'] }, { visible: ['c', 'a', 'b'] }];

/**
 * One round on `slow`: spin, ask for the result, switch to turbo `switchAt`
 * ms in (when `live` is given), and time it. Rounds run back to back on one
 * set, so gsap's global clock never jumps between them.
 */
async function roundLength(
  h: ReturnType<typeof make>,
  opts: { live?: boolean; switchAt?: number; tumble?: boolean } = {},
): Promise<number> {
  h.reelSet.setSpeed('slow');
  let done = false;
  let elapsed = 0;
  const spin = h.reelSet.spin(opts.tumble ? { mode: 'cascade' } : undefined).then(() => { done = true; });
  h.reelSet.setResult(GRID);
  for (let i = 0; i < 2000 && !done; i++) {
    if (opts.live !== undefined && elapsed === (opts.switchAt ?? 160)) h.reelSet.setSpeed("turbo", { live: opts.live });
    await h.tick();
    elapsed += 16;
  }
  await spin;
  expect(h.reelSet.getVisibleGrid()).toEqual(GRID.map((c) => c.visible));
  return elapsed;
}

describe('setSpeed(name, { live: true })', () => {
  it('cuts a standard round short: the stop stagger and the bounce speed up', async () => {
    const h = make();
    try {
      const slow = await roundLength(h);
      expect(await roundLength(h)).toBe(slow);
      // Without `live` nothing changes for the round in flight.
      expect(await roundLength(h, { live: false })).toBe(slow);
      // Slow: 2 x 600 ms of stop stagger plus a 600 ms bounce. Live turbo
      // drops the stagger and most of the bounce.
      expect(await roundLength(h, { live: true })).toBeLessThan(slow - 1000);
    } finally {
      h.destroy();
    }
  });

  it('cuts a tumble short: the fall and the drop-in in flight speed up', async () => {
    const h = make(true);
    try {
      // The first round catches gsap's global clock up from the test before it.
      await roundLength(h, { tumble: true });
      const slow = await roundLength(h, { tumble: true });
      expect(await roundLength(h, { tumble: true })).toBe(slow);
      expect(await roundLength(h, { tumble: true, live: false, switchAt: 400 })).toBe(slow);
      // Switched while the 1200 ms fall is running.
      expect(await roundLength(h, { tumble: true, live: true, switchAt: 400 })).toBeLessThan(slow - 1500);
    } finally {
      h.destroy();
    }
  });

  it('outside a round only changes what the next spin takes', () => {
    const h = make();
    try {
      expect(() => h.reelSet.setSpeed('turbo', { live: true })).not.toThrow();
      expect(h.reelSet.speed.activeName).toBe('turbo');
    } finally {
      h.destroy();
    }
  });
});
