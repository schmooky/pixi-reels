/**
 * PixiJS's Canvas renderer draws no meshes and runs no filters. These are the
 * places the engine takes another path there (ADR 027): the warp, the spin
 * blur bake and the per-symbol curve.
 *
 * Node has no 2D canvas, so every canvas here is a recorder: what gets drawn
 * is checked, not how it looks. The look is checked in a browser, on
 * `tests/e2e/fixtures/orientation-matrix/canvas.html`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Container,
  DOMAdapter,
  RendererType,
  RenderTexture,
  Texture,
  type Rectangle,
  type Renderer,
  type Ticker,
} from 'pixi.js';
import * as root from '../../src/index.js';
import * as core from '../../src/core/index.js';
import { curve } from '../../src/curve/index.js';
import { CanvasReelWarp } from '../../src/curve/CanvasReelWarp.js';
import { ReelWarp } from '../../src/core/ReelWarp.js';
import { isCanvasRenderer } from '../../src/utils/isCanvasRenderer.js';
import { BLUR_KERNEL } from '../../src/snapshot/blurPasses.js';
import { bakeBlurOnCanvas, type CanvasBlurBake } from '../../src/snapshot/canvasBlur.js';
import { SpriteSymbol } from '../../src/symbols/SpriteSymbol.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { onNotice, resetNoticesForTest, type Notice } from '../../src/utils/notify.js';
import type { ReelSetFeature } from '../../src/core/features.js';
import type { SnapshotRenderer } from '../../src/snapshot/SpinTextureCache.js';

// -- A canvas that records what is drawn on it -------------------------------

interface Draw {
  image: unknown;
  args: number[];
  alpha: number;
  op: string;
  transform: number[];
}
interface FakeCanvas {
  width: number;
  height: number;
  draws: Draw[];
  clears: number;
  getContext(kind: string): unknown;
}

function fakeCanvas(width = 0, height = 0): FakeCanvas {
  const canvas: FakeCanvas = { width, height, draws: [], clears: 0, getContext: () => context };
  let transform = [1, 0, 0, 1, 0, 0];
  const context = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    setTransform: (...m: number[]) => { transform = m; },
    clearRect: () => { canvas.clears++; canvas.draws.length = 0; },
    drawImage(image: unknown, ...args: number[]) {
      canvas.draws.push({ image, args, alpha: this.globalAlpha, op: this.globalCompositeOperation, transform });
    },
  };
  return canvas;
}

const realAdapter = DOMAdapter.get();
beforeEach(() => {
  DOMAdapter.set({ ...realAdapter, createCanvas: (w?: number, h?: number) => fakeCanvas(w, h) as never });
});
afterEach(() => {
  DOMAdapter.set(realAdapter);
});

// -- isCanvasRenderer ---------------------------------------------------------

describe('isCanvasRenderer', () => {
  it('is true for the Canvas renderer only', () => {
    expect(isCanvasRenderer({ type: RendererType.CANVAS })).toBe(true);
    expect(isCanvasRenderer({ type: RendererType.WEBGL })).toBe(false);
    expect(isCanvasRenderer({ type: RendererType.WEBGPU })).toBe(false);
  });

  it('reads a stub without a type, or no renderer at all, as a GPU one', () => {
    expect(isCanvasRenderer({})).toBe(false);
    expect(isCanvasRenderer(undefined)).toBe(false);
    expect(isCanvasRenderer(null)).toBe(false);
  });
});

// -- The motion-blur bake -----------------------------------------------------

/** A renderer that renders nothing but hands back textures and canvases of the right size. */
function snapshotRenderer(type: number, resolution = 1) {
  const frames: Rectangle[] = [];
  const read: Texture[] = [];
  const flat: FakeCanvas[] = [];
  const renderer = {
    type,
    generateTexture: vi.fn((options: { frame?: Rectangle; resolution?: number }) => {
      if (options.frame) frames.push(options.frame);
      return RenderTexture.create({
        width: options.frame?.width ?? 10,
        height: options.frame?.height ?? 10,
        resolution: options.resolution ?? resolution,
      });
    }),
    texture: {
      generateCanvas: (texture: Texture) => {
        read.push(texture);
        const canvas = fakeCanvas(
          Math.round(texture.frame.width * texture.source.resolution),
          Math.round(texture.frame.height * texture.source.resolution),
        );
        flat.push(canvas);
        return canvas;
      },
    },
  };
  return { renderer: renderer as unknown as SnapshotRenderer, frames, read, flat };
}

const bakeOf = (renderer: SnapshotRenderer, over: Partial<CanvasBlurBake> = {}): CanvasBlurBake => ({
  renderer,
  texture: Texture.WHITE,
  width: 100,
  height: 120,
  axis: 'y',
  strength: 24,
  quality: 4,
  padding: 24,
  resolution: undefined,
  ...over,
});

describe('bakeBlurOnCanvas', () => {
  it('bakes a texture the size the GPU bake has: the cell plus the padding at both ends of the axis', () => {
    const { renderer } = snapshotRenderer(RendererType.CANVAS);
    const vertical = bakeBlurOnCanvas(bakeOf(renderer));
    expect([vertical.width, vertical.height]).toEqual([100, 120 + 24 * 2]);
    const horizontal = bakeBlurOnCanvas(bakeOf(renderer, { axis: 'x' }));
    expect([horizontal.width, horizontal.height]).toEqual([100 + 24 * 2, 120]);
    vertical.destroy(true);
    horizontal.destroy(true);
  });

  it('blurs on a wider canvas than it returns, and crops with the last pass', () => {
    const { renderer, frames } = snapshotRenderer(RendererType.CANVAS);
    const texture = bakeBlurOnCanvas(bakeOf(renderer));
    // The working margin is the filter's own padding, 2 * strength + 1.
    const margin = 24 * 2 + 1;
    expect(frames[0].height).toBe(120 + margin * 2);
    const out = texture.source.resource as unknown as FakeCanvas;
    expect(out.draws).toHaveLength(BLUR_KERNEL.length);
    // Centre tap of the last pass: the source shifted back by the margin it loses.
    expect(out.draws[2].args).toEqual([0, 24 - margin]);
    expect(out.draws.every((draw) => draw.op === 'lighter')).toBe(true);
    texture.destroy(true);
  });

  it('runs one pass per quality step, each on the result of the one before', () => {
    const { renderer, flat } = snapshotRenderer(RendererType.CANVAS);
    const texture = bakeBlurOnCanvas(bakeOf(renderer, { quality: 3 }));
    const out = texture.source.resource as unknown as FakeCanvas;
    // Pass 1 reads the snapshot, pass 2 reads pass 1, the last reads pass 2.
    const snapshot = flat[0];
    const second = snapshot.draws[0].image as FakeCanvas;
    expect(second).not.toBe(snapshot);
    expect(second.draws[0].image).toBe(snapshot);
    expect(out.draws[0].image).toBe(snapshot);
    // Tap spacing halves from pass to pass.
    const spacing = (canvas: FakeCanvas) => canvas.draws[3].args[1] - canvas.draws[2].args[1];
    expect(spacing(snapshot)).toBeCloseTo(spacing(second) / 2, 10);
    expect(spacing(out)).toBeCloseTo(spacing(snapshot) / 2, 10);
    texture.destroy(true);
  });

  it('works in device pixels at a resolution above 1 and keeps the texture at cell size', () => {
    const { renderer } = snapshotRenderer(RendererType.CANVAS, 2);
    const texture = bakeBlurOnCanvas(bakeOf(renderer, { quality: 1 }));
    const out = texture.source.resource as unknown as FakeCanvas;
    expect([out.width, out.height]).toEqual([200, (120 + 48) * 2]);
    expect([texture.width, texture.height]).toEqual([100, 168]);
    // One pass at the full strength: taps 24 units apart, 48 pixels.
    expect(out.draws[3].args[1] - out.draws[2].args[1]).toBeCloseTo(48, 10);
    texture.destroy(true);
  });

  it('destroys its scratch render and leaves the static snapshot alone', () => {
    const { renderer, read } = snapshotRenderer(RendererType.CANVAS);
    const source = RenderTexture.create({ width: 100, height: 120 });
    const texture = bakeBlurOnCanvas(bakeOf(renderer, { texture: source }));
    expect(read[0].destroyed).toBe(true);
    expect(source.destroyed).toBe(false);
    texture.destroy(true);
    source.destroy(true);
  });

  it('names what is missing when the renderer cannot hand pixels back', () => {
    const renderer = { type: RendererType.CANVAS, generateTexture: () => Texture.WHITE } as SnapshotRenderer;
    expect(() => bakeBlurOnCanvas(bakeOf(renderer))).toThrow(/no texture\.generateCanvas\(\)/);
  });
});

// -- SpinTextureCache ---------------------------------------------------------

// A real BlurFilter compiles a GL program, which needs a DOM canvas.
vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  return { ...actual, BlurFilter: class { constructor(_options?: unknown) {} } };
});

describe('SpinTextureCache on the Canvas renderer', () => {
  it('bakes the blur on a 2D canvas, at the size the filter bake has, and caches it', () => {
    const { renderer, flat } = snapshotRenderer(RendererType.CANVAS);
    const cache = new root.SpinTextureCache({ renderer });
    const still = cache.captureStatic('cherry', new Container(), 100, 120);

    const blurred = cache.captureBlurred('cherry', 100, 120);
    // Default strength is 20% of the cell along the axis, the padding the same.
    expect([blurred.width, blurred.height]).toEqual([100, 120 + 24 * 2]);
    expect((blurred.source.resource as unknown as FakeCanvas).draws.length).toBeGreaterThan(0);
    expect(cache.captureBlurred('cherry', 100, 120)).toBe(blurred);
    expect(flat).toHaveLength(1);
    expect(still.destroyed).toBe(false);
    cache.destroy();
    expect(blurred.destroyed).toBe(true);
  });

  it('smears along x for a reel that travels sideways', () => {
    const { renderer } = snapshotRenderer(RendererType.CANVAS);
    const cache = new root.SpinTextureCache({ renderer, blur: { axis: 'x', strength: 10, padding: 12 } });
    cache.captureStatic('cherry', new Container(), 100, 120);
    const blurred = cache.captureBlurred('cherry', 100, 120);
    expect([blurred.width, blurred.height]).toEqual([100 + 12 * 2, 120]);
    cache.destroy();
  });

  it('keeps the filter bake on WebGL and WebGPU, where no canvas is read back', () => {
    for (const type of [RendererType.WEBGL, RendererType.WEBGPU]) {
      const { renderer, flat } = snapshotRenderer(type);
      const cache = new root.SpinTextureCache({ renderer });
      cache.captureStatic('cherry', new Container(), 100, 120);
      const blurred = cache.captureBlurred('cherry', 100, 120);
      expect(flat).toHaveLength(0);
      expect(blurred).toBeInstanceOf(RenderTexture);
      cache.destroy();
    }
  });
});

// -- Curved reels -------------------------------------------------------------

function builder(Builder: typeof core.ReelSetBuilder, ...features: ReelSetFeature[]) {
  return new Builder()
    .use(...features)
    .reels(3)
    .visibleCells(3)
    .symbolSize(120, 100)
    .ticker(new FakeTicker() as unknown as Ticker)
    .symbols((r) => {
      for (const id of ['a', 'b', 'c']) r.register(id, HeadlessSymbol, {});
    });
}

function stubRenderer(type: number) {
  const render = vi.fn();
  return { renderer: { type, resolution: 1, render } as unknown as Renderer, render };
}

const warpsOf = (reelSet: root.ReelSet) =>
  reelSet.viewport.maskedContainer.children.filter(
    (child) => child instanceof ReelWarp || child instanceof CanvasReelWarp,
  );

describe("curveMode('warp') on the Canvas renderer", () => {
  it('bends each reel in bands on a 2D canvas, where WebGL takes the mesh', () => {
    const onCanvas = builder(root.ReelSetBuilder)
      .curve(0.4).curveMode('warp').renderer(stubRenderer(RendererType.CANVAS).renderer).build();
    expect(warpsOf(onCanvas)).toHaveLength(3);
    expect(warpsOf(onCanvas).every((warp) => warp instanceof CanvasReelWarp)).toBe(true);

    const onWebGl = builder(root.ReelSetBuilder)
      .curve(0.4).curveMode('warp').renderer(stubRenderer(RendererType.WEBGL).renderer).build();
    expect(warpsOf(onWebGl).every((warp) => warp instanceof ReelWarp)).toBe(true);
    onCanvas.destroy();
    onWebGl.destroy();
  });

  it('renders the reel to its texture, then draws one band per planned slice', () => {
    const { renderer, render } = stubRenderer(RendererType.CANVAS);
    const reelSet = builder(core.ReelSetBuilder, curve)
      .curve(0.4).curveMode('warp').renderer(renderer).build();
    const warp = warpsOf(reelSet)[1] as CanvasReelWarp;
    const strip = reelSet.reels[1].container;
    const home = strip.x;
    // The stub renderer draws nothing, so it leaves behind the reel texture
    // the canvas the real one would have, and notes where the strip stood.
    const flat = fakeCanvas(120, 400);
    let parkedAt = Number.NaN;
    render.mockImplementation((options: { target: RenderTexture }) => {
      options.target.source.resource = flat as never;
      parkedAt = strip.x;
    });

    warp.update();
    const drawn = (warp.children[0] as unknown as { texture: Texture }).texture.source.resource as unknown as FakeCanvas;
    expect(warp.bandCount).toBeGreaterThan(20);
    expect(drawn.draws).toHaveLength(warp.bandCount);
    expect(drawn.draws.every((draw) => draw.image === flat)).toBe(true);
    // Middle of the drum: drawn at 1:1. The first band: squeezed across.
    const scales = drawn.draws.map((draw) => draw.transform[0]);
    expect(Math.max(...scales)).toBeCloseTo(1, 2);
    expect(scales[0]).toBeLessThan(0.95);
    // The strip is parked at the texture's origin only for the draw.
    expect(home).toBeGreaterThan(0);
    expect(parkedAt).toBe(0);
    expect(strip.x).toBe(home);
    // A second redraw clears the first: the bands never pile up.
    warp.update();
    expect(drawn.draws).toHaveLength(warp.bandCount);
    reelSet.destroy();
  });

  it('says what a warp without a canvas behind its texture is for', () => {
    const { renderer } = stubRenderer(RendererType.CANVAS);
    const reelSet = builder(core.ReelSetBuilder, curve)
      .curve(0.4).curveMode('warp').renderer(renderer).build();
    expect(() => (warpsOf(reelSet)[0] as CanvasReelWarp).update()).toThrow(
      /no canvas behind it.*WebGL and WebGPU use ReelWarp/,
    );
    reelSet.destroy();
  });

  it('re-plans its bands when the reel is resized', () => {
    const { renderer } = stubRenderer(RendererType.CANVAS);
    const reelSet = builder(root.ReelSetBuilder).curve(0.4).curveMode('warp').renderer(renderer).build();
    const warp = warpsOf(reelSet)[0] as CanvasReelWarp;
    const before = warp.bandCount;
    warp.resize(120, 600);
    expect(warp.bandCount).toBeGreaterThan(before);
    reelSet.destroy();
  });

  it('comes with the curve feature: the core needs nothing else for it', () => {
    const { renderer } = stubRenderer(RendererType.CANVAS);
    const reelSet = builder(core.ReelSetBuilder, curve)
      .curve(0.4).curveMode('warp').renderer(renderer).build();
    expect(warpsOf(reelSet).every((warp) => warp instanceof CanvasReelWarp)).toBe(true);
    reelSet.destroy();
    // And without `curve`, the error is the one every renderer gets.
    expect(() =>
      builder(core.ReelSetBuilder).curve(0.4).curveMode('warp').renderer(renderer).build(),
    ).toThrow(/needs the 'curve' feature/);
  });
});

describe("curveMode('symbol') on the Canvas renderer", () => {
  const texture = RenderTexture.create({ width: 120, height: 100 });
  const sprites = (renderer: Renderer) =>
    new root.ReelSetBuilder()
      .reels(3)
      .visibleCells(3)
      .symbolSize(120, 100)
      .ticker(new FakeTicker() as unknown as Ticker)
      .symbols((r) => {
        for (const id of ['a', 'b', 'c']) r.register(id, SpriteSymbol, { textures: { a: texture, b: texture, c: texture } });
      })
      .curve(0.5)
      .renderer(renderer)
      .build();
  /** Symbols of reel 0 that were handed the mesh factory `SpriteSymbol` draws a curved cell through. */
  const bound = (reelSet: root.ReelSet) =>
    reelSet.reels[0].symbols.filter((symbol) => symbol._perspectiveFactory !== null);

  it('gives no symbol a perspective mesh, which that renderer cannot draw', () => {
    const onCanvas = sprites(stubRenderer(RendererType.CANVAS).renderer);
    expect(bound(onCanvas)).toHaveLength(0);
    // Still on the drum: a cell away from the focus is fitted with a scale.
    expect(onCanvas.reels[0].symbols.some((symbol) => symbol.view.scale.y < 1)).toBe(true);

    const onWebGl = sprites(stubRenderer(RendererType.WEBGL).renderer);
    expect(bound(onWebGl)).toHaveLength(onWebGl.reels[0].symbols.length);
    onCanvas.destroy();
    onWebGl.destroy();
  });
});

describe("the curve-flat-on-canvas notice", () => {
  const texture = RenderTexture.create({ width: 120, height: 100 });
  const build = (renderer: Renderer, mode: 'symbol' | 'warp', bend: number | undefined) => {
    const b = new root.ReelSetBuilder()
      .reels(3)
      .visibleCells(3)
      .symbolSize(120, 100)
      .ticker(new FakeTicker() as unknown as Ticker)
      .symbols((r) => {
        for (const id of ['a', 'b', 'c']) r.register(id, SpriteSymbol, { textures: { a: texture, b: texture, c: texture } });
      })
      .curveMode(mode)
      .renderer(renderer);
    if (bend !== undefined) b.curve(bend);
    return b.build();
  };
  const heard = (run: () => root.ReelSet): Notice[] => {
    resetNoticesForTest();
    const notices: Notice[] = [];
    const off = onNotice((notice) => notices.push(notice));
    run().destroy();
    off();
    return notices.filter((notice) => notice.code === 'curve-flat-on-canvas');
  };

  it('says the keystone is missing, and that the warp has it', () => {
    const notices = heard(() => build(stubRenderer(RendererType.CANVAS).renderer, 'symbol', 0.5));
    expect(notices).toHaveLength(1);
    expect(notices[0].kind).toBe('info');
    expect(notices[0].message).toMatch(/does not keystone.*Use curveMode\('warp'\)/);
  });

  it('stays quiet on a GPU renderer, in warp mode and on a flat set', () => {
    expect(heard(() => build(stubRenderer(RendererType.WEBGL).renderer, 'symbol', 0.5))).toHaveLength(0);
    expect(heard(() => build(stubRenderer(RendererType.CANVAS).renderer, 'warp', 0.5))).toHaveLength(0);
    expect(heard(() => build(stubRenderer(RendererType.CANVAS).renderer, 'symbol', undefined))).toHaveLength(0);
  });
});
