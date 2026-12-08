/**
 * `curveMode('warp')` on the Canvas renderer draws the drum in bands, each an
 * affine piece of the flat reel texture. Where a band lands is pure geometry:
 * it has to tile the output with no gap, and stay within a fraction of a
 * pixel of what the mesh's own projection (`ReelCurve`) says.
 */
import { describe, expect, it } from 'vitest';
import { ReelCurve, resolveCurveConfig } from '../../src/core/ReelCurve.js';
import { reelAxis } from '../../src/core/ReelAxis.js';
import { planWarpBands, type WarpPlan, type WarpPlanOptions } from '../../src/curve/warpBands.js';

const CELL = 100;
const GAP = 4;
const CELLS = 3;
const MARGIN = CELL + GAP;
const WINDOW = CELLS * (CELL + GAP) - GAP;

function curveOf(amount: number, focus: number | null = null): ReelCurve {
  const curve = new ReelCurve(resolveCurveConfig(amount), reelAxis('vertical', 'forward'));
  curve.setGeometry(CELL, CELL, CELL + GAP, CELLS);
  curve.setFocus(focus);
  return curve;
}

function plan(curve: ReelCurve, over: Partial<WarpPlanOptions> = {}): WarpPlan {
  return planWarpBands({
    curve,
    main: WINDOW + MARGIN * 2,
    cross: CELL,
    margin: MARGIN,
    bleed: 0,
    resolution: 1,
    band: 4,
    ...over,
  });
}

/**
 * Where the plan draws the texture point (`cross`, `main`), reel-local, by
 * finding its band and applying the band's affine map.
 */
function drawnAt(p: WarpPlan, o: { margin: number; bleed: number; resolution: number }, cross: number, main: number) {
  const srcMain = (main + o.margin) * o.resolution;
  const srcCross = (cross + o.bleed) * o.resolution;
  const band = p.bands.find((b) => srcMain >= b.srcMain && srcMain <= b.srcMain + b.srcLength);
  if (!band) throw new Error(`no band covers main ${main}`);
  const along = ((srcMain - band.srcMain) / band.srcLength) * band.dstLength;
  return {
    main: p.originMain + (band.dstMain + along) / o.resolution,
    cross: p.originCross + (band.dstCross + srcCross * band.scale + band.shear * along) / o.resolution,
  };
}

describe('planWarpBands', () => {
  it('tiles the output on whole pixel rows, with no gap and no overlap', () => {
    const p = plan(curveOf(0.5));
    expect(p.bands.length).toBeGreaterThan(20);
    let row = p.bands[0].dstMain;
    for (const band of p.bands) {
      expect(Number.isInteger(band.dstMain)).toBe(true);
      expect(Number.isInteger(band.dstLength)).toBe(true);
      expect(band.dstMain).toBe(row);
      row += band.dstLength;
    }
    expect(row).toBe(p.pixelMain);
  });

  it('reads the flat texture front to back, every row once', () => {
    const p = plan(curveOf(0.5));
    let at = p.bands[0].srcMain;
    expect(at).toBeCloseTo(0, 6);
    for (const band of p.bands) {
      expect(band.srcLength).toBeGreaterThan(0);
      expect(band.srcMain).toBeCloseTo(at, 6);
      at += band.srcLength;
    }
    expect(at).toBeCloseTo(WINDOW + MARGIN * 2, 3);
  });

  it('lands every point in the window within a third of a pixel of the drum projection', () => {
    // At 0.9 the window's edge is squeezed so hard that a single pixel row
    // spans a visible change of scale, and a row is as thin as a band gets.
    for (const [amount, limit] of [[0.2, 0.34], [0.5, 0.34], [0.9, 0.75]] as const) {
      const curve = curveOf(amount);
      const p = plan(curve);
      const focus = curve.focusCross;
      let worst = 0;
      for (let main = 0; main <= WINDOW; main += 3) {
        for (const cross of [0, 25, 50, 75, 100]) {
          const drawn = drawnAt(p, { margin: MARGIN, bleed: 0, resolution: 1 }, cross, main);
          const scale = curve.scaleAt(main);
          worst = Math.max(
            worst,
            Math.abs(drawn.main - curve.mapMain(main)),
            Math.abs(drawn.cross - (focus + (cross - focus) * scale)),
          );
        }
      }
      expect(worst).toBeLessThan(limit);
    }
  });

  it('thins the bands where the scale changes fast, down to single rows at the rim of a tight drum', () => {
    const tight = plan(curveOf(0.9));
    // The buffer cells of a 0.9 drum are squeezed to a few rows each; one
    // 4-row band there would span half a cell at a single scale.
    const rim = tight.bands.filter((band) => band.dstMain < 12);
    expect(rim.every((band) => band.dstLength === 1)).toBe(true);
    // A gentle drum keeps the full thickness through the middle of the window.
    const gentle = plan(curveOf(0.2));
    const middle = gentle.bands.filter((band) => Math.abs(band.dstMain - gentle.pixelMain / 2) < 20);
    expect(middle.every((band) => band.dstLength === 4)).toBe(true);
    // Splitting is what the tolerance buys: a looser one plans fewer bands.
    expect(plan(curveOf(0.9), { tolerance: 4 }).bands.length).toBeLessThan(tight.bands.length);
  });

  it('follows a focus outside the reel, and widens the output to hold the lean', () => {
    // The board's middle, two reels to the right of this one.
    const curve = curveOf(0.6, 2.5 * (CELL + GAP));
    const options = { margin: MARGIN, bleed: 20, resolution: 1 };
    const p = plan(curve, { cross: CELL + 40, bleed: 20 });
    // Bands lean: the far edge of the output is past the texture's own.
    expect(p.originCross + p.pixelCross).toBeGreaterThan(CELL + 20 + 1);
    expect(p.bands.some((band) => Math.abs(band.shear) > 0.01)).toBe(true);
    const focus = curve.focusCross;
    let worst = 0;
    for (let main = -MARGIN + 1; main < WINDOW + MARGIN - 1; main += 5) {
      for (const cross of [-20, 50, 120]) {
        const drawn = drawnAt(p, options, cross, main);
        worst = Math.max(worst, Math.abs(drawn.cross - (focus + (cross - focus) * curve.scaleAt(main))));
      }
    }
    // The band's lean is exact on the centreline; off it, the error is the
    // change of scale over one band times the distance from that line.
    expect(worst).toBeLessThan(0.75);
  });

  it('draws a flat curve straight through', () => {
    const p = plan(curveOf(0));
    expect(p.originMain).toBe(-MARGIN);
    expect(p.originCross).toBe(0);
    expect(p.pixelMain).toBe(WINDOW + MARGIN * 2);
    expect(p.pixelCross).toBe(CELL);
    for (const band of p.bands) {
      expect(band.scale).toBe(1);
      expect(band.shear).toBeCloseTo(0, 10);
      expect(band.srcLength).toBeCloseTo(band.dstLength, 6);
      expect(band.dstCross).toBeCloseTo(0, 10);
    }
  });

  it('plans in device pixels: twice the resolution, twice the rows, the same place on screen', () => {
    const curve = curveOf(0.5);
    const one = plan(curve);
    const two = plan(curve, { resolution: 2 });
    expect(two.pixelMain).toBeGreaterThanOrEqual(one.pixelMain * 2 - 2);
    expect(two.pixelMain).toBeLessThanOrEqual(one.pixelMain * 2 + 2);
    expect(two.bands.length).toBeGreaterThan(one.bands.length * 1.8);
    for (const main of [-50, 0, 80, 156, 250, 340]) {
      const a = drawnAt(one, { margin: MARGIN, bleed: 0, resolution: 1 }, 30, main);
      const b = drawnAt(two, { margin: MARGIN, bleed: 0, resolution: 2 }, 30, main);
      expect(Math.abs(a.main - b.main)).toBeLessThan(0.5);
      expect(Math.abs(a.cross - b.cross)).toBeLessThan(0.5);
    }
  });

  it('never plans a band thinner than a pixel row', () => {
    const p = plan(curveOf(0.5), { band: 0.2 });
    expect(p.bands.every((band) => band.dstLength === 1)).toBe(true);
  });
});
