/**
 * The Canvas renderer has no `BlurFilter`, so `SpinTextureCache` bakes the
 * spin blur with `drawImage` there. It is meant to look like the GPU bake, which
 * comes down to two things Node can check: the passes are the ones
 * `BlurFilterPass` schedules, and one pass adds up its taps the way the
 * shader does.
 */
import { describe, expect, it } from 'vitest';
import { BLUR_KERNEL, blurPassSpacings, drawBlurPass, type BlurContext } from '../../src/snapshot/blurPasses.js';

/** Convolve a 1D signal with one pass of the kernel at `spacing`, linear taps. */
function convolve(signal: Float64Array, spacing: number): Float64Array {
  const out = new Float64Array(signal.length);
  const centre = (BLUR_KERNEL.length - 1) / 2;
  for (let i = 0; i < signal.length; i++) {
    let sum = 0;
    for (let tap = 0; tap < BLUR_KERNEL.length; tap++) {
      const at = i + (tap - centre) * spacing;
      const low = Math.floor(at);
      const t = at - low;
      const a = signal[low] ?? 0;
      const b = signal[low + 1] ?? 0;
      sum += BLUR_KERNEL[tap] * (a * (1 - t) + b * t);
    }
    out[i] = sum;
  }
  return out;
}

function deviation(signal: Float64Array): { mass: number; sigma: number } {
  let mass = 0;
  let mean = 0;
  for (let i = 0; i < signal.length; i++) { mass += signal[i]; mean += signal[i] * i; }
  mean /= mass;
  let variance = 0;
  for (let i = 0; i < signal.length; i++) variance += signal[i] * (i - mean) ** 2;
  return { mass, sigma: Math.sqrt(variance / mass) };
}

describe('blurPassSpacings', () => {
  it('halves the tap spacing every pass, as BlurFilterPass does', () => {
    const spacings = blurPassSpacings(20, 4);
    expect(spacings).toHaveLength(4);
    for (let i = 1; i < spacings.length; i++) expect(spacings[i]).toBeCloseTo(spacings[i - 1] / 2, 10);
  });

  it('scales the first pass so the variances of all passes add up to one pass at `strength`', () => {
    for (const [strength, quality] of [[20, 4], [7.5, 2], [30, 6]] as const) {
      const sumOfSquares = blurPassSpacings(strength, quality).reduce((sum, s) => sum + s * s, 0);
      expect(Math.sqrt(sumOfSquares)).toBeCloseTo(strength, 10);
    }
  });

  it('is one pass at the full strength for quality 1, and never fewer than one', () => {
    expect(blurPassSpacings(12, 1)).toEqual([12]);
    expect(blurPassSpacings(12, 0)).toEqual([12]);
  });

  it('smears an impulse as wide as the GPU filter does, whatever the quality', () => {
    // BlurFilter's kernel has a variance of 1.670026 taps squared, so a blur
    // of strength S is a gaussian of about 1.29 * S pixels. The pass count
    // changes how smooth it is, not how wide.
    const kernelSigma = Math.sqrt(
      BLUR_KERNEL.reduce((sum, weight, tap) => sum + weight * (tap - 2) ** 2, 0),
    );
    expect(kernelSigma).toBeCloseTo(1.2923, 3);
    for (const quality of [1, 2, 4]) {
      let signal = new Float64Array(801);
      signal[400] = 1;
      for (const spacing of blurPassSpacings(20, quality)) signal = convolve(signal, spacing);
      const { mass, sigma } = deviation(signal);
      expect(mass).toBeCloseTo(1, 4);
      // Linear sampling at fractional offsets adds a sliver of its own.
      expect(sigma / (kernelSigma * 20)).toBeGreaterThan(0.995);
      expect(sigma / (kernelSigma * 20)).toBeLessThan(1.01);
    }
  });
});

describe('drawBlurPass', () => {
  function recorder() {
    const draws: { alpha: number; op: string; dx: number; dy: number }[] = [];
    const cleared: number[][] = [];
    const context: BlurContext = {
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      setTransform: () => {},
      clearRect: (x, y, w, h) => { cleared.push([x, y, w, h]); },
      drawImage(_image, dx, dy) {
        draws.push({ alpha: this.globalAlpha, op: this.globalCompositeOperation, dx, dy });
      },
    };
    return { context, draws, cleared };
  }

  it('draws the source once per tap, added at the tap weight, spread along the axis', () => {
    const { context, draws, cleared } = recorder();
    drawBlurPass(context, {}, 100, 140, 'y', 8);
    expect(cleared).toEqual([[0, 0, 100, 140]]);
    expect(draws.map((d) => d.dy)).toEqual([-16, -8, 0, 8, 16]);
    expect(draws.every((d) => d.dx === 0 && d.op === 'lighter')).toBe(true);
    expect(draws.map((d) => d.alpha)).toEqual([...BLUR_KERNEL]);
    expect(draws.reduce((sum, d) => sum + d.alpha, 0)).toBeCloseTo(1, 5);
  });

  it('spreads along x for a horizontal reel and leaves y alone', () => {
    const { context, draws } = recorder();
    drawBlurPass(context, {}, 140, 100, 'x', 5);
    expect(draws.map((d) => d.dx)).toEqual([-10, -5, 0, 5, 10]);
    expect(draws.every((d) => d.dy === 0)).toBe(true);
  });

  it('shifts every tap by the crop offset', () => {
    const { context, draws } = recorder();
    drawBlurPass(context, {}, 100, 100, 'y', 4, -12);
    expect(draws.map((d) => d.dy)).toEqual([-20, -16, -12, -8, -4]);
  });

  it('hands the context back in its default state', () => {
    const { context } = recorder();
    drawBlurPass(context, {}, 10, 10, 'y', 1);
    expect(context.globalAlpha).toBe(1);
    expect(context.globalCompositeOperation).toBe('source-over');
  });
});
