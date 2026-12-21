import { Sprite, type Texture } from 'pixi.js';
import { ReelSymbol, PerspectiveCell, type ReelCellInset, type ReelCellQuad, type Timeline } from 'pixi-reels';

/**
 * Sprite symbol that swaps to a pre-rendered motion-blur texture during the
 * SPIN phase. Canonical slot-production pattern: while the reel is spinning,
 * show the blurred variant; on landing, show the crisp base texture.
 *
 * Callers wire blur toggling to reel events:
 *
 * ```ts
 * reel.events.on('phase:enter', (name) => {
 *   if (name === 'spin') setBlurOnAllCells(reel, true);
 * });
 * reel.events.on('phase:enter', (name) => {
 *   if (name === 'stop') setBlurOnAllCells(reel, false);
 * });
 * ```
 *
 * This class lives in the docs site's `runtime/` folder, not in the
 * library, because blur-on-spin is a canonical pattern rather than engine
 * API. Copy it into your game code unchanged - it is 60 lines.
 */
export interface BlurSpriteSymbolOptions {
  /** Map of symbolId -> base Texture. */
  textures: Record<string, Texture>;
  /** Optional map of symbolId -> motion-blur Texture. Missing entries fall through to base. */
  blurTextures?: Record<string, Texture>;
  /** Anchor on the underlying Sprite. Default: { x: 0.5, y: 0.5 } - centered in the cell. */
  anchor?: { x: number; y: number };
  /** Letterbox-fit to the cell instead of stretching (maintains aspect). Default: true. */
  fit?: boolean;
}

export class BlurSpriteSymbol extends ReelSymbol {
  private _sprite: Sprite;
  private _textures: Record<string, Texture>;
  private _blurTextures: Record<string, Texture>;
  private _fit: boolean;
  private _cellW = 0;
  private _cellH = 0;
  private _blurred = false;
  private _winTween: Timeline | null = null;
  private _perspective: PerspectiveCell;

  constructor(options: BlurSpriteSymbolOptions) {
    super();
    this._textures = options.textures;
    this._blurTextures = options.blurTextures ?? {};
    this._fit = options.fit ?? true;
    const anchor = options.anchor ?? { x: 0.5, y: 0.5 };
    this._sprite = new Sprite();
    this._sprite.anchor.set(anchor.x, anchor.y);
    this.view.addChild(this._sprite);
    this._perspective = new PerspectiveCell(this.view, this._sprite);
  }

  /**
   * Where this symbol's art really sits inside its cell, as fractions of the
   * cell box. Letterbox fitting leaves bars on one axis, and a trimmed atlas
   * frame leaves transparent margin on both, so without this the reel would
   * project (and inflate) the whole cell instead of the gem in the middle of
   * it. See the `Reel curvature` recipe.
   */
  override get cellInset(): ReelCellInset | null {
    if (this._cellW <= 0 || this._cellH <= 0) return null;
    const tex = this._sprite.texture;
    const scale = this._sprite.scale.x;
    if (!(scale > 0)) return null;
    const trim = tex.trim ?? { x: 0, y: 0, width: tex.orig.width, height: tex.orig.height };
    // The fitted `orig` box is centred in the cell; the art sits at `trim`
    // inside that box, both at the sprite's own scale.
    const left = (this._cellW - tex.orig.width * scale) / 2 + trim.x * scale;
    const top = (this._cellH - tex.orig.height * scale) / 2 + trim.y * scale;
    return {
      left: left / this._cellW,
      top: top / this._cellH,
      right: (left + trim.width * scale) / this._cellW,
      bottom: (top + trim.height * scale) / this._cellH,
    };
  }

  /**
   * Draw through a real perspective quad when the reel is curved.
   *
   * `PerspectiveCell` is exported by the library precisely so a custom
   * texture-backed symbol can do this in a few lines: hand it the quad and the
   * current texture and it swaps the sprite for a `PerspectiveMesh`. Without
   * this override the base class would fall back to a uniform scale, which
   * looks fine but never keystones.
   */
  override applyCellQuad(quad: ReelCellQuad | null): void {
    if (this._perspective.apply(quad, this._sprite.texture)) {
      // The mesh's corners carry the whole projection, so the view stays at
      // identity or the curve would be applied twice.
      this.view.scale.set(1, 1);
      this.view.pivot.set(0, 0);
      return;
    }
    // Declined - these Hold & Win gems are atlas sub-frames. The base class's
    // uniform-scale fit still puts the cell on the drum.
    super.applyCellQuad(quad);
  }

  protected onActivate(_symbolId: string): void {
    this._applyTexture();
  }

  protected onDeactivate(): void {
    this._killWinTween();
    this._blurred = false;
    this._sprite.scale.set(1, 1);
  }

  /** Swap between base and blur textures. No-op if already in that state. */
  setBlurred(blurred: boolean): void {
    if (this._blurred === blurred) return;
    this._blurred = blurred;
    this._applyTexture();
  }

  get blurred(): boolean {
    return this._blurred;
  }

  /**
   * The win beat is a "wow": anticipate (5 f), wow (8 f), wait (13 f),
   * decrease (34 f) with an elastic settle, at 60 fps. The hold is what the
   * eye reads; a plain up-and-back pulse of the same length only flickers.
   * Scale is relative to the fitted rest scale, so it survives a blur swap.
   */
  async playWin(): Promise<void> {
    this._killWinTween();
    this._rescale();
    const rest = this._sprite.scale.x;
    const at = (k: number) => ({ x: rest * k, y: rest * k });
    return new Promise<void>((resolve) => {
      // On the reel set's clock: pause and timeScale reach the win pulse too.
      this._winTween = this.tweens
        .timeline({ onComplete: resolve })
        .to(this._sprite.scale, { ...at(0.95), duration: 5 / 60, ease: 'sine.inOut' })
        .to(this._sprite.scale, { ...at(1.15), duration: 8 / 60, ease: 'power2.out' })
        .to(this._sprite.scale, { ...at(1.165), duration: 13 / 60, ease: 'sine.inOut' })
        .to(this._sprite.scale, { ...at(1), duration: 34 / 60, ease: 'elastic.out(1, 0.4)' });
    });
  }

  stopAnimation(): void {
    this._killWinTween();
    this._rescale();
  }

  resize(width: number, height: number): void {
    this._cellW = width;
    this._cellH = height;
    this._sprite.x = width / 2;
    this._sprite.y = height / 2;
    this._rescale();
  }

  protected override onDestroy(): void {
    this._killWinTween();
  }

  private _applyTexture(): void {
    const id = this.symbolId;
    if (!id) return;
    const tex =
      (this._blurred ? this._blurTextures[id] : undefined) ?? this._textures[id];
    if (tex) {
      this._sprite.texture = tex;
      this._rescale();
      // A blur swap changes the texture under a live mesh; tell it, or the
      // curved cell keeps drawing the crisp frame through the whole spin.
      this._perspective.syncTexture(tex);
    }
  }

  private _rescale(): void {
    if (this._cellW <= 0 || this._cellH <= 0) return;
    if (!this._fit) {
      this._sprite.width = this._cellW;
      this._sprite.height = this._cellH;
      return;
    }
    const tw = this._sprite.texture.width;
    const th = this._sprite.texture.height;
    if (tw <= 0 || th <= 0) return;
    const scale = Math.min(this._cellW / tw, this._cellH / th);
    this._sprite.scale.set(scale);
  }

  private _killWinTween(): void {
    if (this._winTween) {
      this._winTween.kill();
      this._winTween = null;
    }
  }
}
