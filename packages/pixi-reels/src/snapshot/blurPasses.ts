/**
 * The 5-tap gaussian `BlurFilter` samples with at its default `kernelSize`,
 * centre tap in the middle. Copied from PixiJS (`GAUSSIAN_VALUES[5]`) so the
 * Canvas bake and the GPU bake weigh the same samples.
 */
export const BLUR_KERNEL: readonly number[] = [0.153388, 0.221461, 0.250301, 0.221461, 0.153388];

/**
 * Distance between two taps, per pass, for a `BlurFilter` of this `strength`
 * and `quality`: the same schedule `BlurFilterPass` runs on the GPU. Every
 * pass halves the spacing of the one before, and the first is scaled so the
 * variances of all passes add up to one pass at `strength`.
 *
 * @param strength blur strength in pixels, as `BlurFilter` takes it
 * @param quality number of passes
 */
export function blurPassSpacings(strength: number, quality: number): number[] {
  const passes = Math.max(1, Math.floor(quality));
  let sumOfSquares = 0;
  for (let i = 0, k = 1; i < passes; i++, k *= 0.5) sumOfSquares += k * k;
  const spacings: number[] = [];
  let spacing = strength / Math.sqrt(sumOfSquares);
  for (let i = 0; i < passes; i++, spacing *= 0.5) spacings.push(spacing);
  return spacings;
}

/**
 * The slice of a 2D context one blur pass needs. A browser's
 * `CanvasRenderingContext2D` satisfies it; tests pass a recorder.
 */
export interface BlurContext {
  globalAlpha: number;
  globalCompositeOperation: string;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: never, dx: number, dy: number): void;
}

/**
 * One blur pass: `source` drawn into `target` once per kernel tap, each copy
 * shifted along the axis by a multiple of `spacing` and added at the tap's
 * weight. `'lighter'` sums premultiplied colour and alpha, so the result is
 * the weighted mean the GPU pass computes, soft edges included.
 *
 * @param target context of the canvas to draw into; cleared first
 * @param source canvas holding the previous pass
 * @param axis which way the taps spread
 * @param spacing distance between two taps, in canvas pixels
 * @param shift where `source`'s origin lands in `target`, along the axis
 */
export function drawBlurPass(
  target: BlurContext,
  source: unknown,
  width: number,
  height: number,
  axis: 'x' | 'y',
  spacing: number,
  shift = 0,
): void {
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.globalCompositeOperation = 'source-over';
  target.globalAlpha = 1;
  target.clearRect(0, 0, width, height);
  target.globalCompositeOperation = 'lighter';
  const centre = (BLUR_KERNEL.length - 1) / 2;
  for (let tap = 0; tap < BLUR_KERNEL.length; tap++) {
    const offset = shift + (tap - centre) * spacing;
    target.globalAlpha = BLUR_KERNEL[tap];
    if (axis === 'y') target.drawImage(source as never, 0, offset);
    else target.drawImage(source as never, offset, 0);
  }
  target.globalAlpha = 1;
  target.globalCompositeOperation = 'source-over';
}
