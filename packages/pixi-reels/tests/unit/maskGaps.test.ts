/**
 * A mask clips the reels as one window: it hides what lies beyond the ends of
 * the reels (the buffer cells), and it does not cut a strip out of the art at
 * the gap between two reels.
 *
 * The per-reel rects used to stop at each reel's own edge, so a glow, a wing
 * or a wide block that crossed a cross-axis gap lost a gap-wide strip there.
 * Every strategy that draws the set as one window now splits each gap down
 * its middle. `RoundedRectMaskStrategy` with `scope: 'reel'` still draws each
 * reel as its own card: that is what it is for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticker } from 'pixi.js';
import {
  RectMaskStrategy,
  type MaskContext,
  type ReelMaskRect,
} from '../../src/core/ReelViewport.js';
import {
  RoundedRectMaskStrategy,
  SilhouetteMaskStrategy,
  inset,
} from '../../src/core/maskStrategies.js';
import { reelAxis, VERTICAL_FORWARD } from '../../src/core/ReelAxis.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';

/** Three 100 px reels, 300 px long, 4 px apart: gaps at x 100..104 and 204..208. */
function gappedCtx(overrides: Partial<MaskContext> = {}): MaskContext {
  const rects: ReelMaskRect[] = [
    { x: 0, y: 0, width: 100, height: 300 },
    { x: 104, y: 0, width: 100, height: 300 },
    { x: 208, y: 0, width: 100, height: 300 },
  ];
  return { rects, width: 308, height: 300, axis: VERTICAL_FORWARD, bleed: 0, ...overrides };
}

/** A short reel, a tall one, a short one, 4 px apart. The tall one is 50 px longer at each end. */
function gappedPyramidCtx(): MaskContext {
  const rects: ReelMaskRect[] = [
    { x: 0, y: 50, width: 100, height: 300 },
    { x: 104, y: 0, width: 100, height: 400 },
    { x: 208, y: 50, width: 100, height: 300 },
  ];
  return { rects, width: 308, height: 400, axis: VERTICAL_FORWARD, bleed: 0 };
}

const covers = (ctx: MaskContext, strategy: { build(c: MaskContext): { containsPoint(p: { x: number; y: number }): boolean } }) => {
  const g = strategy.build(ctx);
  return (x: number, y: number): boolean => g.containsPoint({ x, y });
};

describe('the default mask has no strips at reel gaps', () => {
  it('covers the gap between two reels', () => {
    const inside = covers(gappedCtx(), new RectMaskStrategy());
    expect(inside(100.5, 150)).toBe(true);
    expect(inside(102, 150)).toBe(true);
    expect(inside(103.5, 150)).toBe(true);
    expect(inside(206, 150)).toBe(true);
  });

  it('still hides what lies past the ends of the reels', () => {
    const inside = covers(gappedCtx(), new RectMaskStrategy());
    expect(inside(50, -1)).toBe(false);
    expect(inside(102, -1)).toBe(false);
    expect(inside(102, 301)).toBe(false);
  });

  it('keeps the steps of a jagged set: each reel owns half the gap', () => {
    const inside = covers(gappedPyramidCtx(), new RectMaskStrategy());
    // Beside the tall reel, past the short reel's end: the tall reel's half.
    expect(inside(103, 20)).toBe(true);
    // The short reel's half there is outside the short reel: hidden.
    expect(inside(101, 20)).toBe(false);
    // Where both reels are, the whole gap.
    expect(inside(101, 200)).toBe(true);
  });

  it('runs on the y axis for a horizontal set', () => {
    const ctx: MaskContext = {
      rects: [
        { x: 0, y: 0, width: 300, height: 100 },
        { x: 0, y: 104, width: 300, height: 100 },
      ],
      width: 300,
      height: 204,
      axis: reelAxis('horizontal', 'forward'),
      bleed: 0,
    };
    const inside = covers(ctx, new RectMaskStrategy());
    expect(inside(150, 102)).toBe(true);
    expect(inside(301, 102)).toBe(false);
  });

  it('moves only the two outer edges for curve bleed', () => {
    const inside = covers(gappedCtx({ bleed: 12 }), new RectMaskStrategy());
    expect(inside(-11, 150)).toBe(true);
    expect(inside(319, 150)).toBe(true);
    expect(inside(-13, 150)).toBe(false);
    expect(inside(102, 150)).toBe(true);
  });

  it('insets only the outer edges, so an inset opens no slit between reels', () => {
    const inside = covers(gappedCtx(), inset(new RectMaskStrategy(), 5));
    expect(inside(4, 150)).toBe(false);
    expect(inside(6, 150)).toBe(true);
    expect(inside(100, 150)).toBe(true);
    expect(inside(102, 150)).toBe(true);
    expect(inside(104, 150)).toBe(true);
    expect(inside(302, 150)).toBe(true);
    expect(inside(304, 150)).toBe(false);
  });
});

describe('the other one-window strategies close the gap too', () => {
  afterEach(() => vi.restoreAllMocks());

  it("RoundedRectMaskStrategy scope 'outer' covers the gap", () => {
    const inside = covers(gappedCtx(), new RoundedRectMaskStrategy({ radius: 16, scope: 'outer' }));
    expect(inside(102, 150)).toBe(true);
    // The window's corners still round.
    expect(inside(1, 1)).toBe(false);
  });

  it('SilhouetteMaskStrategy draws one outline across a gap, without a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const inside = covers(gappedPyramidCtx(), new SilhouetteMaskStrategy({ radius: 10, concaveRadius: 0 }));
    expect(inside(102, 200)).toBe(true);
    expect(inside(101, 20)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("RoundedRectMaskStrategy scope 'reel' keeps every reel its own card", () => {
    const inside = covers(gappedCtx(), new RoundedRectMaskStrategy({ radius: 0, scope: 'reel' }));
    expect(inside(102, 150)).toBe(false);
  });
});

describe('a built set', () => {
  it('covers its gaps with the default mask, wide blocks or not', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const reelSet = new ReelSetBuilder()
      .reels(5)
      .visibleCells(4)
      .symbolSize(80, 80)
      .symbolGap(4, 4)
      .symbols((r) => {
        r.register('a', HeadlessSymbol, {});
        r.register('bonus', HeadlessSymbol, {});
      })
      .symbolData({ bonus: { weight: 0, size: { reels: 2, cells: 2 } } })
      .ticker(new FakeTicker() as unknown as Ticker)
      .build();
    try {
      expect(reelSet.viewport.maskStrategy).toBeInstanceOf(RectMaskStrategy);
      const mask = reelSet.viewport.maskGraphics;
      // The gap between reel 0 (x 0..80) and reel 1 (x 84..164), in the mask's own space.
      expect(mask.containsPoint({ x: 82, y: 100 })).toBe(true);
      expect(info.mock.calls.some((args) => String(args[0]).includes('SharedRectMaskStrategy'))).toBe(false);
    } finally {
      reelSet.destroy();
      info.mockRestore();
    }
  });
});
