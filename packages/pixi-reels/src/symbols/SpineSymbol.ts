import { MarrowSpine, type MarrowAsset, type Track } from 'pixi-marrow';
import { ReelSymbol } from './ReelSymbol.js';
import type { ClockState } from '../utils/ReelClock.js';

export interface SpineSymbolOptions {
  /**
   * Map of symbolId → the loaded skeleton, from `MarrowAsset.load()` (or
   * `MarrowAsset.fromCache()` for files Pixi `Assets` loaded).
   */
  assets: Record<string, MarrowAsset>;
  /** Default animation name to play in idle. Default: 'idle'. */
  idleAnimation?: string;
  /** Animation name to play on win. Default: 'win'. */
  winAnimation?: string;
  /** Default skin name. Default: 'default'. */
  defaultSkin?: string;
  /**
   * Fail loud on unmapped animations. When `true`, activating or winning with
   * a configured animation name that the skeleton doesn't define throws instead
   * of silently showing nothing (catches typos like `ide` vs `idle`). Default
   * `false` to preserve the lenient behavior. See ADR 011.
   */
  strict?: boolean;
}

/**
 * Symbol implementation using Spine 2D skeletal animation, drawn by
 * `pixi-marrow`: one skeleton per symbol, stretched over its cell.
 *
 * Import it from the `pixi-reels/spine` subpath. `pixi-marrow` is an optional
 * peer dependency that only that subpath needs.
 */
export class SpineSymbol extends ReelSymbol {
  private _spine: MarrowSpine | null = null;
  private _assets: Record<string, MarrowAsset>;
  private _idleAnimation: string;
  private _winAnimation: string;
  private _defaultSkin: string;
  /** The win in flight: its track and the resolve of its `playWin()`. */
  private _win: { entry: Track; resolve: () => void } | null = null;
  private _currentSkeletonKey: string = '';
  private _strict: boolean;
  /** The skeleton's own box in its setup pose, measured once when it is created. */
  private _setupBounds = { x: 0, y: 0, width: 0, height: 0 };
  private _cellWidth = 0;
  private _cellHeight = 0;

  constructor(options: SpineSymbolOptions) {
    super();
    if ('skeletonDataMap' in options) {
      throw new Error(
        "SpineSymbol: 'skeletonDataMap' was replaced by 'assets' in 5.0. Spine " +
        'is drawn by pixi-marrow now: pass the MarrowAsset of each symbol, ' +
        'from MarrowAsset.load({ skeleton, atlas }).',
      );
    }
    this._assets = options.assets;
    this._idleAnimation = options.idleAnimation ?? 'idle';
    this._winAnimation = options.winAnimation ?? 'win';
    this._defaultSkin = options.defaultSkin ?? 'default';
    this._strict = options.strict ?? false;
  }

  /** The skeleton on screen, for advanced needs. `null` before the first activation. */
  get spine(): MarrowSpine | null {
    return this._spine;
  }

  protected onActivate(symbolId: string): void {
    // A win left playing on the instance about to be reused, or destroyed
    // below, would never complete: settle its `await` now.
    this._settleWin();
    const asset = this._assets[symbolId];
    if (!asset) return;

    // Reuse existing spine if same skeleton
    if (this._currentSkeletonKey !== symbolId) {
      if (this._spine) {
        this.view.removeChild(this._spine);
        this._spine.destroy();
      }
      const spine = new MarrowSpine(asset);
      // pixi-marrow has no listener on one entry: the skeleton's own events,
      // matched to the track they belong to. They fire at the end of an update.
      spine.on('complete', this._onTrackComplete, this);
      spine.on('interrupt', this._onTrackTaken, this);
      spine.on('end', this._onTrackTaken, this);
      // Measured now, in the setup pose: a box read later would follow
      // whatever frame the animation happened to be on.
      const { x, y, width, height } = spine.getLocalBounds();
      this._setupBounds = { x, y, width, height };
      this._spine = spine;
      this._applyClock(spine, this.clockState);
      this.view.addChild(spine);
      this._currentSkeletonKey = symbolId;
      this._fit();
    }

    const spine = this._spine!;
    // A new skin puts the slots into their setup pose by itself.
    if (spine.info.skins.includes(this._defaultSkin)) spine.skin = this._defaultSkin;
    if (this._has(this._idleAnimation)) {
      spine.play(this._idleAnimation, { loop: true });
    } else if (this._strict) {
      throw new Error(
        `SpineSymbol(strict): idle animation '${this._idleAnimation}' not found ` +
        `on skeleton '${symbolId}'.`,
      );
    }
  }

  protected override onClockChange(state: ClockState): void {
    if (this._spine && !this._spine.destroyed) this._applyClock(this._spine, state);
  }

  private _applyClock(spine: MarrowSpine, state: ClockState): void {
    spine.autoUpdate = !state.paused;
    spine.timeScale = state.timeScale;
  }

  protected onDeactivate(): void {
    // Settle any pending playWin so awaiters don't hang when the symbol is
    // recycled mid-animation. Mirrors the same fix in SpineReelSymbol.
    this._settleWin();
    // The tracks only: a listener on the skeleton is not the symbol's to drop.
    if (this._spine && !this._spine.destroyed) this._spine.stop();
  }

  async playWin(): Promise<void> {
    const spine = this._spine;
    if (!spine) return;
    if (!this._has(this._winAnimation)) {
      if (this._strict) {
        throw new Error(
          `SpineSymbol(strict): win animation '${this._winAnimation}' not found ` +
          `on skeleton '${this._currentSkeletonKey}'.`,
        );
      }
      return;
    }

    // A win still playing settles before this one takes its track, or its
    // `await` would wait on an animation that never completes.
    this._settleWin();
    return new Promise<void>((resolve) => {
      this._win = { entry: spine.play(this._winAnimation), resolve };
    });
  }

  stopAnimation(): void {
    const spine = this._spine;
    // A view the game destroyed with its children took the spine with it.
    if (!spine || spine.destroyed) return;
    this._settleWin();
    if (this._has(this._idleAnimation)) spine.play(this._idleAnimation, { loop: true });
  }

  /** The win played to its end: settle it and put idle back. */
  private _onTrackComplete(entry: Track): void {
    if (!this._settleWin(entry)) return;
    if (this._spine && this._has(this._idleAnimation)) {
      this._spine.play(this._idleAnimation, { loop: true });
    }
  }

  /**
   * Something else took track 0 before the win completed: a subclass
   * swapping the animation, `stopAnimation()`, the tracks cleared.
   */
  private _onTrackTaken(entry: Track): void {
    this._settleWin(entry);
  }

  private _has(animation: string): boolean {
    return !!this._spine && this._spine.info.animations.some((a) => a.name === animation);
  }

  /**
   * Settle the win in flight, if any: resolve its `playWin()`. An event
   * passes its own `entry`, so a late event from an earlier win cannot settle
   * a newer one. `true` when it settled one.
   */
  private _settleWin(entry?: Track): boolean {
    const win = this._win;
    if (!win || (entry !== undefined && win.entry !== entry)) return false;
    this._win = null;
    win.resolve();
    return true;
  }

  resize(width: number, height: number): void {
    this._cellWidth = width;
    this._cellHeight = height;
    this._fit();
  }

  /**
   * Stretch the skeleton's setup-pose box over the cell rectangle. The box is
   * local, so it leaves out the scale this method sets and the transform of
   * every parent: a second call gives the same fit.
   */
  private _fit(): void {
    const spine = this._spine;
    if (!spine || this._cellWidth <= 0 || this._cellHeight <= 0) return;
    const bounds = this._setupBounds;
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const scaleX = this._cellWidth / bounds.width;
    const scaleY = this._cellHeight / bounds.height;
    spine.scale.set(scaleX, scaleY);
    spine.position.set(-bounds.x * scaleX, -bounds.y * scaleY);
  }

  protected override onDestroy(): void {
    this._settleWin();
    if (this._spine) {
      // The spine goes, and everything listening to it with it.
      this._spine.destroy();
      this._spine = null;
    }
  }
}
