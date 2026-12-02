import { Container, Graphics, RenderLayer } from 'pixi.js';
import type { Disposable } from '../utils/Disposable.js';
import type { ReelAxis } from './ReelAxis.js';
import { VERTICAL_FORWARD } from './ReelAxis.js';

/**
 * Bounding rectangle for one reel. what `MaskStrategy` builds the clip
 * geometry from. SCREEN-space and viewport-local (origin = viewport
 * top-left), in reel order.
 *
 * The rect is screen-space in every orientation, so which of its four
 * numbers means "along the strip" depends on the axis: on a vertical set
 * `y`/`height` run along the strip and `x`/`width` march the reels; on a
 * horizontal set that is exactly reversed. Read {@link MaskContext.axis}
 * rather than assuming - `axis.toLocal(width, height)` gives you the pair
 * as `{ cross, main }`.
 */
export interface ReelMaskRect {
  /** Left edge, viewport-local. */
  x: number;
  /** Top edge, viewport-local. */
  y: number;
  /** Screen width of the reel box. */
  width: number;
  /** Screen height of the reel box. */
  height: number;
}

/**
 * Everything a mask strategy is given. Passed as one object so the axis
 * cannot be forgotten, and so later additions do not break the signature.
 */
export interface MaskContext {
  /** One rect per reel, in reel order. Empty before the builder supplies them. */
  readonly rects: readonly ReelMaskRect[];
  /** Viewport bounding-box width. */
  readonly width: number;
  /** Viewport bounding-box height. */
  readonly height: number;
  /**
   * The set's travel axis. `axis.mainProp` is the screen axis strips run
   * along, so a strategy that rounds "the ends of each reel" can round the
   * right two corners instead of guessing.
   */
  readonly axis: ReelAxis;
  /**
   * Cross-axis room, per side, that `curveBleed` asked for. Art wider than its
   * cell hangs over by this much, so a strategy that clips to the board would
   * cut it straight back off - the outermost reels worst of all, where the
   * overhang leaves the board entirely. Inflate by it on the CROSS axis only:
   * the main axis is where the buffer cells live, and they are meant to stay
   * hidden. `0` unless `ReelSetBuilder.curveBleed()` was called.
   */
  readonly bleed: number;
  /**
   * Screen-space offset every drawn shape should be shifted by. `undefined`
   * (treated as `{ x: 0, y: 0 }`) for a context the viewport built itself;
   * set only by the `inset(...)` decorator, which shrinks `rects` and the
   * viewport box and then uses this to move strategies that draw from
   * `(0, 0)` rather than from a rect.
   *
   * A strategy that draws only from `ctx.rects` may ignore it - the rects are
   * already shifted. A strategy that draws from `ctx.width`/`ctx.height` must
   * add it, or `inset` will resize its mask without moving it.
   */
  readonly origin?: { x: number; y: number };
}

/**
 * Version marker every strategy must carry. A v1 strategy has positional
 * `(rects, totalWidth, totalHeight)` parameters and no axis; handed a
 * {@link MaskContext} it would read `rects` as an object, find no `.length`,
 * and quietly fall through to a full-bleed rect - clipping nothing, with no
 * error. The marker turns that into a named throw at `maskStrategy()`.
 */
export const MASK_STRATEGY_VERSION = 2;

/**
 * Strategy for building the viewport's clip mask. Public. pass a custom
 * implementation to `ReelSetBuilder.maskStrategy(...)` to clip the reels
 * with any shape PixiJS Graphics can express (rounded frames, hex grids,
 * etc.). Two ship with the engine:
 *
 * - {@link RectMaskStrategy}. the reels as one window (default). Each reel
 *   clips at its own two ends, so a pyramid keeps its steps and never shows
 *   the buffer cells past a short reel; nothing is cut at the gap between
 *   two reels.
 * - {@link SharedRectMaskStrategy}. single bounding-box rect spanning
 *   every reel. On a set whose reels are all the same length it draws the
 *   same window as the default.
 *
 * **v2:** both methods take a single {@link MaskContext} instead of
 * positional arguments, and the context carries the axis. Implementations
 * must set `version = MASK_STRATEGY_VERSION`.
 */
export interface MaskStrategy {
  /**
   * Must equal {@link MASK_STRATEGY_VERSION}. Validated by
   * `ReelSetBuilder.maskStrategy()`.
   */
  readonly version: typeof MASK_STRATEGY_VERSION;
  /** Build (or rebuild) the mask graphic. Returns the Graphics to use as the mask. */
  build(ctx: MaskContext): Graphics;
  /** Update the mask when reel boxes resize (e.g. MultiWays reshape). */
  update(graphics: Graphics, ctx: MaskContext): void;
}

/**
 * One reel's box in `(cross, main)` space. See {@link windowSpans}.
 * @internal
 */
export interface WindowSpan {
  c0: number;
  c1: number;
  m0: number;
  m1: number;
}

/**
 * The reel rects of `ctx` as one window, in `(cross, main)` space and in reel
 * order.
 *
 * A mask is there to hide what lies past the ends of the reels, the buffer
 * cells. It is not there to cut the art at the gap between two reels: a glow,
 * a wing or a block two reels wide crosses that gap. So every gap between two
 * reels that sit side by side is split down its middle and each reel's box
 * reaches the middle, and `ctx.bleed` moves only the two outermost cross edges
 * (out for curve bleed, in for an `inset()`). The main axis is left alone: each
 * reel still clips at its own two ends, so a jagged set keeps its steps.
 *
 * The strategies that draw the set as one window build on this; `scope:
 * 'reel'` of `RoundedRectMaskStrategy`, which draws every reel as its own
 * card, does not.
 * @internal
 */
export function windowSpans(ctx: MaskContext): WindowSpan[] {
  const axis = ctx.axis;
  const spans = ctx.rects.map((r) => {
    const pos = axis.toLocal(r.x, r.y);
    const size = axis.toLocal(r.width, r.height);
    return { c0: pos.cross, c1: pos.cross + size.cross, m0: pos.main, m1: pos.main + size.main };
  });
  // The same objects, ordered along the cross axis.
  const byCross = [...spans].sort((a, b) => a.c0 - b.c0);
  for (let i = 1; i < byCross.length; i++) {
    const before = byCross[i - 1];
    const after = byCross[i];
    if (after.c0 > before.c1) {
      const middle = (before.c1 + after.c0) / 2;
      before.c1 = middle;
      after.c0 = middle;
    }
  }
  // `?? 0` because `MaskContext` is public: a context built by third-party
  // code may predate `bleed`, and NaN here would be a mask that clips
  // everything. Negative is an `inset()`.
  const bleed = ctx.bleed ?? 0;
  if (byCross.length > 0) {
    byCross[0].c0 -= bleed;
    byCross[byCross.length - 1].c1 += bleed;
  }
  return spans;
}

/**
 * {@link windowSpans} as screen rects, one per reel, in reel order.
 * `ctx.origin` is not applied.
 * @internal
 */
export function windowRects(ctx: MaskContext): ReelMaskRect[] {
  return windowSpans(ctx).map((s) => {
    const pos = ctx.axis.toScreen(s.c0, s.m0);
    const size = ctx.axis.toScreen(s.c1 - s.c0, s.m1 - s.m0);
    return { x: pos.x, y: pos.y, width: size.x, height: size.y };
  });
}

/**
 * The default mask: the reels as one window, one rect per reel.
 *
 * Each reel clips at its own two ends, so a pyramid or a MultiWays set keeps
 * its steps and never shows the buffer cells past a short reel. Across the
 * reels nothing is cut: each rect reaches the middle of the gap to its
 * neighbour, so art that crosses a gap (a glow, a wing, a block two reels
 * wide) draws whole. Curve bleed and an `inset()` move only the two outer
 * edges. See {@link windowSpans}.
 *
 * PixiJS masks support multiple shapes inside a single Graphics. the union
 * of every filled shape is the visible region. So drawing one rect per reel
 * gives the engine a jagged-but-rectangular mask without a custom shader.
 *
 * To clip every reel to its own column instead, as 4.x did, use
 * `new RoundedRectMaskStrategy({ radius: 0, scope: 'reel' })`.
 *
 * If `rects` is empty (the builder hasn't supplied per-reel rects yet),
 * this falls back to a single bounding-box rect.
 */
export class RectMaskStrategy implements MaskStrategy {
  readonly version = MASK_STRATEGY_VERSION;

  build(ctx: MaskContext): Graphics {
    const g = new Graphics();
    this.draw(g, ctx);
    return g;
  }

  update(g: Graphics, ctx: MaskContext): void {
    g.clear();
    this.draw(g, ctx);
  }

  /**
   * Draw into a Graphics somebody else owns, so this strategy can be combined
   * by `composeMasks(...)` / `inset(...)`. Does not clear.
   */
  draw(g: Graphics, ctx: MaskContext): void {
    const o = ctx.origin ?? { x: 0, y: 0 };
    if (ctx.rects.length === 0) {
      // Cross axis only - `toScreen(bleed, 0)` puts it on x for a vertical
      // set and on y for a horizontal one.
      const out = ctx.axis.toScreen(ctx.bleed ?? 0, 0);
      g.rect(o.x - out.x, o.y - out.y, ctx.width + out.x * 2, ctx.height + out.y * 2).fill({
        color: 0xffffff,
      });
      return;
    }
    for (const r of windowRects(ctx)) {
      g.rect(o.x + r.x, o.y + r.y, r.width, r.height).fill({ color: 0xffffff });
    }
  }
}

/**
 * Single bounding-box mask covering every reel. On a set whose reels are all
 * the same length it draws the same window as the default
 * {@link RectMaskStrategy}. Reach for it when something has to draw past a
 * short reel's ends: the builder picks it for a `curveFocus` that leans cells
 * over a shorter neighbour.
 *
 * Pyramid layouts using this strategy will show buffer cells past the ends
 * of short reels (the "pyramid peek". covered by frame art in production).
 *
 * @example
 * builder.maskStrategy(new SharedRectMaskStrategy())
 */
export class SharedRectMaskStrategy implements MaskStrategy {
  readonly version = MASK_STRATEGY_VERSION;

  build(ctx: MaskContext): Graphics {
    const g = new Graphics();
    this.draw(g, ctx);
    return g;
  }

  update(g: Graphics, ctx: MaskContext): void {
    g.clear();
    this.draw(g, ctx);
  }

  /**
   * Draw into a Graphics somebody else owns, so this strategy can be combined
   * by `composeMasks(...)` / `inset(...)`. Does not clear.
   */
  draw(g: Graphics, ctx: MaskContext): void {
    // Cross axis only - `toScreen(bleed, 0)` puts it on x for a vertical set
    // and on y for a horizontal one, so this needs no orientation branch.
    // `?? 0` because `MaskContext` is public and `bleed` was added after v2
    // shipped: a context built by third-party code predates the field, and
    // `toScreen(undefined, 0)` would quietly produce a NaN rect - a mask that
    // clips everything, with no error anywhere.
    const out = ctx.axis.toScreen(ctx.bleed ?? 0, 0);
    const o = ctx.origin ?? { x: 0, y: 0 };
    g.rect(
      o.x - out.x,
      o.y - out.y,
      ctx.width + out.x * 2,
      ctx.height + out.y * 2,
    ).fill({ color: 0xffffff });
  }
}

/**
 * The clipping window + layering tricks for a reel set.
 *
 * The viewport is the "looking-glass" of the slot: a rectangle the size
 * of the visible grid with a PixiJS mask so symbols scrolling above or
 * below the visible cells are hidden. It also provides three stacking
 * layers so win animations can break out of the mask:
 *
 *   - `maskedContainer`. the normal place for reels. Clipped to the
 *     visible area so buffer cells never leak.
 *   - `unmaskedContainer`. rendered on top of the mask. Use for a symbol
 *     whose celebration animation expands beyond its cell (a big expanding
 *     wild, a splash frame).
 *   - `spotlightContainer`. above everything else. Win spotlight lifts
 *     winning symbols here temporarily so dim overlay + bounce don't clip.
 *   - `promotedLayer`. a `RenderLayer` above all three, where
 *     `ReelSet.promote()` draws a symbol without moving it. Empty unless
 *     someone calls `promote()`.
 *
 * `dimOverlay` is a semi-transparent rectangle the spotlight fades in
 * behind the promoted winners to visually push the losers into the
 * background.
 */
export class ReelViewport extends Container implements Disposable {
  public readonly maskedContainer: Container;
  public readonly unmaskedContainer: Container;
  public readonly spotlightContainer: Container;
  public readonly dimOverlay: Graphics;
  /**
   * Draw order for symbols `ReelSet.promote()` has raised: a `RenderLayer`,
   * so a promoted view renders here while keeping its real parent - no
   * reparenting, no transform re-bake, and the mask it escapes is the one
   * that clips its parent rather than one it was moved out of.
   */
  public readonly promotedLayer: RenderLayer;
  /**
   * Under `symbolLayering('grid')`: one sorted layer, inside the mask, that
   * every reel container's children draw through, so `zIndex` orders symbols
   * across reels and not only within one. `null` under the default
   * `'reel'`, where each reel container sorts its own.
   */
  symbolLayer: RenderLayer | null = null;

  private _mask: Graphics;
  private _maskStrategy: MaskStrategy;
  private _maskWidth: number;
  private _maskHeight: number;
  private _maskRects: ReelMaskRect[] = [];
  private readonly _axis: ReelAxis;
  private readonly _bleed: number;
  private _isDestroyed = false;
  /**
   * Number of active dim requests. The single overlay is shared by the
   * spotlight and cascade `destroySymbols({ dim })`; reference-counting it
   * keeps the dim up until the LAST consumer releases it, so an overlapping
   * pair can't hide it out from under the other.
   */
  private _dimCount = 0;

  constructor(
    width: number,
    height: number,
    position: { x: number; y: number } = { x: 0, y: 0 },
    maskStrategy: MaskStrategy = new RectMaskStrategy(),
    axis: ReelAxis = VERTICAL_FORWARD,
    bleed = 0,
  ) {
    super();
    this.x = position.x;
    this.y = position.y;
    this._maskStrategy = maskStrategy;
    this._maskWidth = width;
    this._maskHeight = height;
    this._axis = axis;
    this._bleed = bleed;

    this._mask = this._maskStrategy.build(this._maskContext());

    this.maskedContainer = new Container();
    this.maskedContainer.sortableChildren = true;
    this.maskedContainer.addChild(this._mask);
    this.maskedContainer.mask = this._mask;
    this.addChild(this.maskedContainer);

    this.unmaskedContainer = new Container();
    this.unmaskedContainer.sortableChildren = true;
    this.addChild(this.unmaskedContainer);

    this.dimOverlay = new Graphics();
    // Opaque black: showDim(alpha) alone sets how dark the dim draws.
    this.dimOverlay.rect(0, 0, width, height).fill({ color: 0x000000, alpha: 1 });
    this.dimOverlay.visible = false;
    this.addChild(this.dimOverlay);

    this.spotlightContainer = new Container();
    this.spotlightContainer.sortableChildren = true;
    this.addChild(this.spotlightContainer);

    // Last child, so a promoted view draws above every container above -
    // including a spotlight running at the same time. Sortable by the same
    // `zIndex` a symbol already carries, so several promoted symbols keep
    // the order the set gave them.
    this.promotedLayer = new RenderLayer({ sortableChildren: true });
    this.addChild(this.promotedLayer);
  }

  /**
   * @internal The builder's `symbolLayering('grid')`. Adds the layer above
   * every reel container in `maskedContainer`, so it stays under the mask.
   */
  enableSymbolLayer(): RenderLayer {
    if (!this.symbolLayer) {
      this.symbolLayer = new RenderLayer({ sortableChildren: true });
      this.symbolLayer.zIndex = Number.MAX_SAFE_INTEGER;
      this.maskedContainer.addChild(this.symbolLayer);
    }
    return this.symbolLayer;
  }

  /** The viewport mask bounding box width (independent of children bounds). */
  get maskWidth(): number { return this._maskWidth; }
  /** The viewport mask bounding box height. */
  get maskHeight(): number { return this._maskHeight; }
  /** Per-reel mask rects last passed to the strategy. Used by debug overlays. */
  get maskRects(): readonly ReelMaskRect[] { return this._maskRects; }

  /** @internal The strategy drawing the mask, for the engine's own checks. */
  get maskStrategy(): MaskStrategy { return this._maskStrategy; }
  /** Internal mask Graphics. Exposed so debug helpers can recolor it. */
  get maskGraphics(): Graphics { return this._mask; }
  /** The set's travel axis. Read by debug overlays and mask strategies. */
  get axis(): ReelAxis { return this._axis; }

  private _maskContext(): MaskContext {
    return {
      rects: this._maskRects,
      width: this._maskWidth,
      height: this._maskHeight,
      axis: this._axis,
      bleed: this._bleed,
    };
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  /** Show the dim overlay with given opacity. Reference-counted with hideDim. */
  showDim(alpha: number = 0.5): void {
    this._dimCount++;
    this.dimOverlay.alpha = alpha;
    this.dimOverlay.visible = true;
  }

  /** Release one dim request; hides the overlay only when the last one clears. */
  hideDim(): void {
    if (this._dimCount > 0) this._dimCount--;
    if (this._dimCount === 0) this.dimOverlay.visible = false;
  }

  /** Update mask size and per-reel rects. Used after pyramid/MultiWays shape changes. */
  updateMaskSize(width: number, height: number, rects: ReelMaskRect[] = []): void {
    this._maskWidth = width;
    this._maskHeight = height;
    this._maskRects = rects;
    this._maskStrategy.update(this._mask, this._maskContext());
    // The dim overlay is sized once at construction; a viewport resize (e.g.
    // a MultiWays reshape growing the tallest reel) must resize it too, or the
    // spotlight dims a stale rectangle. Its runtime alpha is set by showDim.
    this.dimOverlay.clear();
    this.dimOverlay.rect(0, 0, width, height).fill({ color: 0x000000, alpha: 1 });
  }

  destroy(): void {
    if (this._isDestroyed) return;
    this._isDestroyed = true;
    // Clear the back-reference every attached view holds before the layer
    // goes; a view the symbol pool outlives must not point at a dead layer.
    this.promotedLayer.detachAll();
    super.destroy({ children: true });
  }
}
