import {
  CanvasSource,
  Container,
  DOMAdapter,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
  type Ticker,
} from 'pixi.js';
import type { Disposable } from '../utils/Disposable.js';
import { TickerRef } from '../utils/TickerRef.js';
import type { ReelAxis } from '../core/ReelAxis.js';
import type { ReelCurve } from '../core/ReelCurve.js';
import { planWarpBands, type WarpPlan } from './warpBands.js';

/**
 * Band thickness in device pixels. The quality knob, as the mesh grid is for
 * `ReelWarp`: a band is drawn as one affine piece, so its scale across the
 * strip is constant over these rows. At 4 the step between two bands stays
 * under a third of a pixel at slot sizes, and a reel costs one `drawImage`
 * per 4 rows.
 */
const BAND = 4;

/**
 * `ReelWarp` for PixiJS's Canvas renderer, which draws no meshes.
 *
 * The reel is rendered to a texture exactly as `ReelWarp` does. Where that
 * class hands the texture to a `MeshPlane`, this one redraws it on a second
 * canvas in thin bands, each squeezed, scaled and leaned to its place on the
 * drum ({@link planWarpBands}), and shows the result as one sprite. So
 * everything inside the reel bends, Spine and `Graphics` included, and the
 * symbols need no change.
 *
 * Costs what `ReelWarp` costs, one render pass per reel per frame, plus one
 * `drawImage` per band. Same limits too: use `ReelSet.getCellQuad()` rather
 * than screen-space hit tests.
 *
 * Part of the `curve` feature, which builds it in place of `ReelWarp` when
 * the builder's renderer is the Canvas one.
 */
export class CanvasReelWarp extends Container implements Disposable {
  private readonly _sprite: Sprite;
  private _texture: RenderTexture;
  private _plan!: WarpPlan;
  private _canvas!: HTMLCanvasElement;
  private _context!: CanvasRenderingContext2D;
  private _isDestroyed = false;
  private _width: number;
  private _height: number;
  private readonly _tickerRef: TickerRef;

  /** Same arguments as `ReelWarp`. */
  constructor(
    private readonly _source: Container,
    private readonly _renderer: Renderer,
    private readonly _curve: ReelCurve,
    private readonly _axis: ReelAxis,
    width: number,
    height: number,
    ticker: Ticker,
    private readonly _margin = 0,
    private readonly _bleed = 0,
  ) {
    super();
    const grown = this._axis.toScreen(_bleed * 2, _margin * 2);
    this._width = Math.max(1, Math.ceil(width + Math.abs(grown.x)));
    this._height = Math.max(1, Math.ceil(height + Math.abs(grown.y)));
    this._texture = RenderTexture.create({
      width: this._width,
      height: this._height,
      resolution: _renderer.resolution,
    });
    this._sprite = new Sprite();
    this.addChild(this._sprite);
    this._layout();
    // Every tick, as `ReelWarp` does: symbols animate on a reel at rest.
    this._tickerRef = new TickerRef(ticker);
    this._tickerRef.add(() => this.update());
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  /** How many bands one redraw draws. */
  get bandCount(): number {
    return this._plan.bands.length;
  }

  /** Redraw the reel into its texture, then the texture onto the drum. */
  update(): void {
    if (this._isDestroyed) return;
    // Park the strip at the texture's origin for the off-screen draw; see
    // `ReelWarp.update()` for why the container is moved and not transformed.
    const { x, y } = this._source.position;
    const shift = this._axis.toScreen(this._bleed, this._margin);
    this._source.position.set(shift.x, shift.y);
    this._renderer.render({
      container: this._source,
      target: this._texture,
      clear: true,
    });
    this._source.position.set(x, y);
    this._drawBands();
  }

  /** Re-measure after a reshape, and re-plan the bands. */
  resize(width: number, height: number): void {
    const grown = this._axis.toScreen(this._bleed * 2, this._margin * 2);
    const w = Math.max(1, Math.ceil(width + Math.abs(grown.x)));
    const h = Math.max(1, Math.ceil(height + Math.abs(grown.y)));
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this._texture.resize(w, h);
    this._layout();
  }

  destroy(): void {
    if (this._isDestroyed) return;
    this._isDestroyed = true;
    this._tickerRef.destroy();
    const drawn = this._sprite.texture;
    this._sprite.destroy();
    drawn.destroy(true);
    this._texture.destroy(true);
    super.destroy({ children: true });
  }

  /**
   * Plan the bands for the current size and give the sprite a canvas that
   * fits them. Once per geometry change: the projection does not move while
   * the strip does.
   */
  private _layout(): void {
    const resolution = this._texture.source.resolution;
    const flat = this._axis.toLocal(this._width, this._height);
    this._plan = planWarpBands({
      curve: this._curve,
      main: flat.main,
      cross: flat.cross,
      margin: this._margin,
      bleed: this._bleed,
      resolution,
      band: BAND,
    });
    const pixels = this._axis.toScreen(this._plan.pixelCross, this._plan.pixelMain);
    const canvas = DOMAdapter.get().createCanvas(pixels.x, pixels.y) as HTMLCanvasElement;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('CanvasReelWarp: no 2D context on the warp canvas.');
    this._canvas = canvas;
    this._context = context;

    const previous = this._sprite.texture;
    this._sprite.texture = new Texture({ source: new CanvasSource({ resource: canvas, resolution }) });
    if (previous !== Texture.EMPTY) previous.destroy(true);
    const origin = this._axis.toScreen(this._plan.originCross, this._plan.originMain);
    this._sprite.position.set(origin.x, origin.y);
  }

  private _drawBands(): void {
    // The Canvas renderer keeps a render texture's pixels in a canvas of its
    // own, which is what makes this cheap: no read-back, just a draw.
    const flat = this._texture.source.resource as CanvasImageSource | null | undefined;
    if (!flat) {
      throw new Error(
        'CanvasReelWarp: the reel texture has no canvas behind it. This warp is for ' +
          "PixiJS's Canvas renderer; WebGL and WebGPU use ReelWarp.",
      );
    }
    const context = this._context;
    const vertical = this._axis.orientation === 'vertical';
    const across = this._axis.toLocal(this._texture.source.pixelWidth, this._texture.source.pixelHeight).cross;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this._canvas.width, this._canvas.height);
    for (const band of this._plan.bands) {
      if (vertical) {
        context.setTransform(band.scale, 0, band.shear, 1, band.dstCross, band.dstMain);
        context.drawImage(flat, 0, band.srcMain, across, band.srcLength, 0, 0, across, band.dstLength);
      } else {
        context.setTransform(1, band.shear, 0, band.scale, band.dstMain, band.dstCross);
        context.drawImage(flat, band.srcMain, 0, band.srcLength, across, 0, 0, band.dstLength, across);
      }
    }
  }
}
