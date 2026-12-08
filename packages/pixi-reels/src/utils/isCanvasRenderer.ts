import { RendererType } from 'pixi.js';

/**
 * True when `renderer` is PixiJS's Canvas renderer, the one that draws with
 * the 2D canvas API (`app.init({ preference: 'canvas' })`, or the fallback
 * when neither WebGL nor WebGPU starts).
 *
 * It draws no mesh, runs no filter and applies no sprite mask, so the few
 * places the engine reaches for one of those ask this first and take another
 * path (ADR 027). A stub without a `type`, or no renderer at all, reads as a
 * GPU renderer: the paths that were always there stay the default.
 */
export function isCanvasRenderer(renderer: object | null | undefined): boolean {
  const type = (renderer as { type?: number } | null | undefined)?.type ?? 0;
  return (type & RendererType.CANVAS) !== 0;
}
