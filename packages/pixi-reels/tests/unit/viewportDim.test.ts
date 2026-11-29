/**
 * M7 - the single dim overlay is shared by the spotlight and cascade
 * destroySymbols({ dim }). Reference-counting keeps it up until the last
 * consumer releases it, so an overlapping pair can't hide it out from under
 * the other (flicker / lost dim in cascade+win sequences).
 */
import { describe, it, expect } from 'vitest';
import type { FillInstruction } from 'pixi.js';
import type { ReelViewport } from '../../src/core/ReelViewport.js';
import { createTestReelSet } from '../../src/testing/index.js';

/** How dark the overlay draws: its alpha times its fill's, over black. */
function drawnDarkness(vp: ReelViewport): number {
  const fills = vp.dimOverlay.context.instructions.filter(
    (i): i is FillInstruction => i.action === 'fill',
  );
  expect(fills).toHaveLength(1);
  expect(fills[0].data.style.color).toBe(0x000000);
  return vp.dimOverlay.alpha * fills[0].data.style.alpha;
}

describe('ReelViewport dim strength', () => {
  it('draws the alpha it is given: dimAmount 0.5 is 50 percent black', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    try {
      const vp = h.reelSet.viewport;
      await h.reelSet.spotlight.show([{ reelIndex: 0, cellIndex: 0 }], { dimAmount: 0.5 });
      expect(drawnDarkness(vp)).toBeCloseTo(0.5, 5);
      h.reelSet.spotlight.hide();

      vp.showDim(0.8);
      expect(drawnDarkness(vp)).toBeCloseTo(0.8, 5);
      // A resize redraws the overlay; the strength must survive it.
      vp.updateMaskSize(vp.maskWidth + 10, vp.maskHeight + 10);
      expect(drawnDarkness(vp)).toBeCloseTo(0.8, 5);
      vp.hideDim();
    } finally {
      h.destroy();
    }
  });
});

describe('ReelViewport dim ref-counting', () => {
  it('keeps the dim up until the last overlapping consumer releases it', () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    try {
      const vp = h.reelSet.viewport;
      expect(vp.dimOverlay.visible).toBe(false);

      vp.showDim(0.5); // consumer A (e.g. spotlight)
      vp.showDim(0.35); // consumer B (e.g. cascade destroy) overlaps
      expect(vp.dimOverlay.visible).toBe(true);

      vp.hideDim(); // A finishes; B still active
      expect(vp.dimOverlay.visible).toBe(true);

      vp.hideDim(); // B finishes; now hidden
      expect(vp.dimOverlay.visible).toBe(false);
    } finally {
      h.destroy();
    }
  });

  it('floors the count at zero on an unbalanced hideDim', () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    try {
      const vp = h.reelSet.viewport;
      vp.hideDim(); // stray hide - must not push the count negative
      vp.showDim(0.5);
      expect(vp.dimOverlay.visible).toBe(true);
      vp.hideDim();
      expect(vp.dimOverlay.visible).toBe(false);
    } finally {
      h.destroy();
    }
  });
});
