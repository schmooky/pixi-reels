import { CanvasSource, Container, DOMAdapter, Rectangle, Sprite, Texture } from 'pixi.js';
import type { SnapshotRenderer } from './SpinTextureCache.js';
import { blurPassSpacings, drawBlurPass, type BlurContext } from './blurPasses.js';

/** What the bake reads pixels back through: `renderer.texture` on any PixiJS renderer. */
interface CanvasReader {
  generateCanvas(texture: Texture): { width: number; height: number };
}

/** One motion-blur bake, with every default `captureBlurred` resolves already filled in. */
export interface CanvasBlurBake {
  renderer: SnapshotRenderer;
  /** The static snapshot to blur. Left alone: the cache owns it. */
  texture: Texture;
  /** Cell size the snapshot is fitted to. */
  width: number;
  height: number;
  /** Smear axis. */
  axis: 'y' | 'x';
  /** Blur strength in pixels, as `BlurFilter` takes it. */
  strength: number;
  /** Number of blur passes. */
  quality: number;
  /** Transparent room on each end of the axis, in pixels. */
  padding: number;
  /** Texture resolution. `undefined` means the renderer's own. */
  resolution: number | undefined;
}

/**
 * `SpinTextureCache`'s motion-blur bake on PixiJS's Canvas renderer, where
 * `BlurFilter` draws nothing.
 *
 * It runs the passes `BlurFilter` runs on the GPU, with `drawImage` in place
 * of the shader: every pass draws the previous one five times along the spin
 * axis, at the filter's own gaussian weights and tap spacing, added together.
 * The texture has the size and padding of the GPU one, so a symbol draws it
 * the same way.
 */
export function bakeBlurOnCanvas(bake: CanvasBlurBake): Texture {
  const { renderer, axis, width, height, padding, strength } = bake;
  const reader = (renderer as { texture?: Partial<CanvasReader> }).texture;
  if (!reader?.generateCanvas) {
    throw new Error(
      'SpinTextureCache.captureBlurred(): the renderer has no texture.generateCanvas(), which the ' +
        'Canvas bake reads the static snapshot through. Pass a PixiJS renderer (app.renderer) to SpinTextureCache.',
    );
  }

  // Blur on a canvas wider than the result, the way the filter pads its own
  // input: a pass must be able to push the smear past the final edge and the
  // next one pull some of it back, or the padding band comes out too dark.
  const margin = Math.max(padding, Math.ceil(strength * 2) + 1);
  const along = (extra: number): { width: number; height: number } => ({
    width: width + (axis === 'x' ? extra * 2 : 0),
    height: height + (axis === 'y' ? extra * 2 : 0),
  });

  // The snapshot, fitted to the cell and flattened to a plain canvas. One
  // render does both, so a user-provided static texture (an atlas frame,
  // trimmed, rotated, another size) needs no handling of its own.
  const scene = new Container();
  const sprite = new Sprite(bake.texture);
  sprite.width = width;
  sprite.height = height;
  if (axis === 'y') sprite.y = margin;
  else sprite.x = margin;
  scene.addChild(sprite);
  const padded = along(margin);
  const flat = renderer.generateTexture({
    target: scene,
    frame: new Rectangle(0, 0, padded.width, padded.height),
    resolution: bake.resolution,
    antialias: true,
  });
  // Destroy the scratch scene but not the cached static texture.
  scene.destroy({ children: true });
  const resolution = flat.source.resolution;
  let from = reader.generateCanvas(flat) as unknown as HTMLCanvasElement;
  flat.destroy(true);

  const spacings = blurPassSpacings(strength, bake.quality).map((spacing) => spacing * resolution);
  const final = along(padding);
  const out = DOMAdapter.get().createCanvas(
    Math.round(final.width * resolution),
    Math.round(final.height * resolution),
  ) as HTMLCanvasElement;
  let to = spacings.length > 1
    ? (DOMAdapter.get().createCanvas(from.width, from.height) as HTMLCanvasElement)
    : from;
  for (let pass = 0; pass < spacings.length - 1; pass++) {
    drawBlurPass(context(to), from, to.width, to.height, axis, spacings[pass]);
    [from, to] = [to, from];
  }
  // The last pass lands in the result, cropped from the working margin back
  // to the padding the caller asked for.
  drawBlurPass(
    context(out),
    from,
    out.width,
    out.height,
    axis,
    spacings[spacings.length - 1],
    (padding - margin) * resolution,
  );

  return new Texture({
    // No explicit size: the source takes it from the canvas, and a size that
    // disagreed by a rounding would make it resize the canvas, clearing it.
    source: new CanvasSource({ resource: out, resolution }),
  });
}

function context(canvas: HTMLCanvasElement): BlurContext {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('SpinTextureCache.captureBlurred(): no 2D context on the blur canvas.');
  return ctx as unknown as BlurContext;
}
