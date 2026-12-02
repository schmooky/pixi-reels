/**
 * An `unmask: true` symbol on a tumble board is lifted above the mask at rest.
 * A cascade refill used to pull every lifted symbol back under the mask the
 * moment it began, so an oversized symbol that did not move was clipped while
 * its neighbours fell, and a mover stayed clipped until the last cell of its
 * reel had landed. Now a still cell keeps its lift through the refill, and a
 * mover comes out from under the mask on its own landing.
 */
import gsap from 'gsap';
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { driveGsapWithTicker } from '../../src/utils/gsapTicker.js';
import type { ReelSet } from '../../src/index.js';

function make(visible: string[]) {
  const h = createTestReelSet({
    reels: 1,
    visibleCells: 3,
    symbolIds: ['a', 'b', 'c', 'big'],
    weights: { a: 1, b: 1, c: 1 },
    symbolData: { big: { weight: 0, unmask: true } },
    tumble: {
      fall: { duration: 100, ease: 'none', cellStagger: 0 },
      // Bottom first, 200 ms apart: each mover lands well before the next.
      dropIn: { duration: 100, ease: 'none', cellStagger: 200, distance: 'perHole', cellOrder: 'endFirst' },
    },
    initialFrame: [{ visible }],
    gsap,
  });
  const stopDriving = driveGsapWithTicker(h.ticker, gsap);
  return {
    ...h,
    destroy: () => {
      stopDriving();
      h.destroy();
    },
  };
}

const lifted = (reelSet: ReelSet, cell: number): boolean =>
  reelSet.reels[0].getSymbolAt(cell).view.parent === reelSet.viewport.unmaskedContainer;

async function run(h: ReturnType<typeof make>, p: Promise<unknown>, each: () => void): Promise<void> {
  let done = false;
  void p.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 400 && !done; i++) {
    h.ticker.tick(16);
    await new Promise((r) => setTimeout(r, 0));
    each();
  }
  await p;
}

describe('cascade refill keeps unmask symbols above the mask', () => {
  it('keeps a still survivor lifted for the whole refill', async () => {
    // The top cell is cleared; `b` and `big` below it do not move.
    const h = make(['a', 'b', 'big']);
    try {
      const { reelSet } = h;
      expect(lifted(reelSet, 2)).toBe(true);
      const seen: boolean[] = [];
      reelSet.events.on('cascade:place:end', () => seen.push(lifted(reelSet, 2)));
      reelSet.events.on('cascade:dropIn:start', () => seen.push(lifted(reelSet, 2)));
      await run(h, reelSet.refill({ winners: [{ reel: 0, cell: 0 }], grid: [{ visible: ['c', 'b', 'big'] }] }), () =>
        seen.push(lifted(reelSet, 2)),
      );
      expect(seen.length).toBeGreaterThan(2);
      expect(seen.every(Boolean)).toBe(true);
      expect(lifted(reelSet, 2)).toBe(true);
    } finally {
      h.destroy();
    }
  });

  it('lifts a mover on its own landing, before the reel lands', async () => {
    // The bottom cell is cleared: `big` slides from cell 0 to cell 1, `a`
    // from 1 to 2, and a new `c` drops into cell 0 last.
    const h = make(['big', 'a', 'b']);
    try {
      const { reelSet } = h;
      let reelLanded = false;
      let liftedBeforeReelLanded = false;
      let maskedWhileMoving = false;
      reelSet.reels[0].events.on('landing', () => { reelLanded = true; });
      reelSet.events.on('cascade:dropIn:start', () => { maskedWhileMoving = !lifted(reelSet, 1); });
      await run(h, reelSet.refill({ winners: [{ reel: 0, cell: 2 }], grid: [{ visible: ['c', 'big', 'a'] }] }), () => {
        if (!reelLanded && lifted(reelSet, 1)) liftedBeforeReelLanded = true;
      });
      // Masked while it slides, lifted the moment it settles, and still
      // lifted once the reel is at rest.
      expect(maskedWhileMoving).toBe(true);
      expect(liftedBeforeReelLanded).toBe(true);
      expect(reelLanded).toBe(true);
      expect(lifted(reelSet, 1)).toBe(true);
      expect(reelSet.getVisibleGrid()[0]).toEqual(['c', 'big', 'a']);
    } finally {
      h.destroy();
    }
  });

  it('still re-masks everything when a new spin starts', async () => {
    const h = make(['a', 'b', 'big']);
    try {
      const { reelSet } = h;
      await run(h, reelSet.refill({ winners: [{ reel: 0, cell: 0 }], grid: [{ visible: ['c', 'b', 'big'] }] }), () => {});
      expect(lifted(reelSet, 2)).toBe(true);
      const spin = reelSet.spin();
      h.ticker.tick(16);
      await new Promise((r) => setTimeout(r, 0));
      expect(lifted(reelSet, 2)).toBe(false);
      reelSet.setResult([{ visible: ['a', 'b', 'c'] }]);
      await run(h, spin, () => {});
    } finally {
      h.destroy();
    }
  });
});
