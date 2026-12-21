import { Sprite, type Texture } from 'pixi.js';
import type { Tween } from '../utils/tween.js';

import type { ReelCellInset, ReelCellQuad } from '../config/types.js';
import { ReelSymbol } from './ReelSymbol.js';
import { textureCellInset, type PerspectiveCell } from './PerspectiveCell.js';

export interface SpriteSymbolOptions {
  /** Map of symbolId → Texture. */
  textures: Record<string, Texture>;
  /** Anchor point. Default: { x: 0.5, y: 0.5 }. */
  anchor?: { x: number; y: number };
}

/**
 * Symbol implementation using a simple PixiJS Sprite.
 * Swaps texture on activate. Win animation is a tweened scale pulse.
 *
 * On a curved reel it draws the same texture through a `PerspectiveMesh`
 * instead, so the cell is a real projected trapezoid rather than a rectangle
 * that has been scaled down. See {@link ReelSymbol.applyCellQuad}.
 */
export class SpriteSymbol extends ReelSymbol {
  private _sprite: Sprite;
  private _textures: Record<string, Texture>;
  private _winTween: Tween | null = null;
  /** Settles the `playWin()` promise of the tween in flight. */
  private _winResolve: (() => void) | null = null;
  /** Built the first time this symbol lands on a curved reel. */
  private _perspective: PerspectiveCell | null = null;
  /**
   * The scale `resize()` fitted the sprite to its cell with: the sprite's rest
   * pose, which a win pulses around and `stopAnimation()` returns to.
   */
  private _fitScale = { x: 1, y: 1 };

  constructor(options: SpriteSymbolOptions) {
    super();
    this._textures = options.textures;
    const anchor = options.anchor ?? { x: 0, y: 0 };
    this._sprite = new Sprite();
    this._sprite.anchor.set(anchor.x, anchor.y);
    this.view.addChild(this._sprite);
  }

  protected onActivate(symbolId: string): void {
    const texture = this._textures[symbolId];
    if (texture) {
      this._sprite.texture = texture;
      // The pool hands this instance a new identity without re-projecting, so
      // the mesh has to be told about the swap or it keeps drawing the old one.
      this._perspective?.syncTexture(texture);
    }
  }

  protected onDeactivate(): void {
    this._killWinTween();
    this._sprite.scale.set(1, 1);
    this._perspective?.resetTransform();
  }

  override get cellInset(): ReelCellInset | null {
    return textureCellInset(this._sprite.texture);
  }

  override applyCellQuad(quad: ReelCellQuad | null): void {
    if (quad && !this._perspective && this._perspectiveFactory) {
      this._perspective = this._perspectiveFactory(this.view, this._sprite);
    }
    if (this._perspective?.apply(quad, this._sprite.texture)) {
      // The mesh's own corners carry the whole projection, so the view must
      // stay at identity. Anything else would apply the curve twice.
      this.view.scale.set(1, 1);
      this.view.pivot.set(0, 0);
      return;
    }
    // The mesh declined this texture (today: any atlas sub-frame). Take the
    // base class's uniform-scale fit so the cell is still on the drum.
    super.applyCellQuad(quad);
  }

  async playWin(): Promise<void> {
    this._killWinTween();
    // Pulse whichever object is actually on screen. The mesh is pivoted on the
    // quad's centre, so it swells in place the same way the sprite does.
    const target = this._perspective?.isActive ? this._perspective.mesh : this._sprite;
    if (!target) return;
    // Pulse around the rest pose, and start from it, so a win that cuts an
    // earlier one short does not settle on that one's mid-pulse scale. The
    // sprite rests at its fit to the cell; the mesh at 1, since its corners
    // carry the projection.
    const rest = target === this._sprite ? this._fitScale : { x: 1, y: 1 };
    target.scale.set(rest.x, rest.y);
    return new Promise<void>((resolve) => {
      this._winResolve = resolve;
      this._winTween = this.tweens.to(target.scale, {
        x: rest.x * 1.15,
        y: rest.y * 1.15,
        duration: 0.15,
        yoyo: true,
        repeat: 1,
        ease: 'power2.inOut',
        onComplete: () => {
          this._winTween = null;
          this._winResolve = null;
          resolve();
        },
      });
    });
  }

  stopAnimation(): void {
    this._killWinTween();
    this._sprite.scale.set(this._fitScale.x, this._fitScale.y);
    this._perspective?.resetTransform();
  }

  resize(width: number, height: number): void {
    this._sprite.width = width;
    this._sprite.height = height;
    this._fitScale = { x: this._sprite.scale.x, y: this._sprite.scale.y };
  }

  protected override onDestroy(): void {
    this._killWinTween();
    this._perspective?.destroy();
  }

  /** Kill the win tween in flight and settle its promise, so no `await playWin()` hangs on a stopped win. */
  private _killWinTween(): void {
    if (this._winTween) {
      this._winTween.kill();
      this._winTween = null;
    }
    const resolve = this._winResolve;
    this._winResolve = null;
    resolve?.();
  }
}
