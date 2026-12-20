import { Sprite } from 'pixi.js';
import type { ReelLandingContext } from '../config/types.js';
import { BlurRamp } from './BlurRamp.js';
import type { ReelClock } from '../utils/ReelClock.js';

import { ReelSymbol } from '../symbols/ReelSymbol.js';
import type { MotionBlurOptions, SpinTextureCache } from './SpinTextureCache.js';

export interface StaticSpinSymbolOptions {
  /**
   * Factory for the wrapped "live" symbol. any ReelSymbol subclass
   * (SpineReelSymbol, AnimatedSpriteSymbol, a custom class). The wrapper
   * owns the instance: it activates it while the reel is at rest and
   * deactivates it while the reel spins.
   */
  createInner: () => ReelSymbol;
  /** Shared spin-texture cache. one per reel set. */
  cache: SpinTextureCache;
  /**
   * What to show while spinning. `'blurred'` (default) crossfades the
   * static snapshot into the baked motion-blur variant; `'static'` shows
   * the crisp snapshot only and never touches the blur pipeline.
   */
  spinTexture?: 'blurred' | 'static';
  /**
   * Crossfade duration (ms) from crisp snapshot to blurred snapshot at
   * spin start. matches the reel's acceleration ramp. `0` = instant.
   * Default: 120. Ignored when `spinTexture: 'static'`.
   */
  blurRampMs?: number;
  /**
   * Motion-blur tuning forwarded to `cache.captureBlurred`. `axis` defaults
   * to the owning set's travel axis, so a horizontal set smears sideways
   * without being told; pass it explicitly only to override that. The
   * sideways travel (and snapshots fit the cell by height instead of width).
   */
  blur?: MotionBlurOptions;
}

/**
 * Wraps any `ReelSymbol` and swaps it for a cached snapshot texture while
 * the reel spins. "spin static, not Spine."
 *
 * At rest the inner symbol is live (idle loops, win animations, cascade
 * destruction all delegate to it). When the reel starts, the wrapper
 * snapshots the inner symbol through the shared {@link SpinTextureCache}
 * (or reuses a cached / user-provided texture), **deactivates** the inner
 * symbol so it costs nothing, and spins a plain Sprite instead. Symbols
 * that wrap in mid-spin only retarget that sprite's texture. no inner
 * symbol is ever created or ticked for them. On land the inner symbol is
 * reactivated on the final symbolId.
 *
 * With `spinTexture: 'blurred'` the sprite crossfades from the crisp
 * snapshot to a pre-baked motion-blur variant over `blurRampMs`, then
 * spins the blurred texture. The smear follows the reel's travel axis,
 * derived from the set's orientation (override with `blur.axis`). No
 * filter runs during the spin; the blur is baked once per symbolId and
 * cached.
 *
 * Register it like any other symbol:
 *
 * ```ts
 * const cache = new SpinTextureCache({ renderer: app.renderer });
 * builder.symbols((r) => {
 *   for (const id of ids) {
 *     r.register(id, StaticSpinSymbol, {
 *       createInner: () => new SpineReelSymbol(spineOpts),
 *       cache,
 *     });
 *   }
 * });
 * ```
 *
 * Prefer calling {@link prewarmSpinTextures} at load time so the first
 * spin doesn't pay the one-time capture cost.
 */
export class StaticSpinSymbol extends ReelSymbol {
  private _inner: ReelSymbol;
  private _cache: SpinTextureCache;
  private _mode: 'blurred' | 'static';
  private _rampMs: number;
  private _blurOpts: MotionBlurOptions | undefined;

  private _staticSprite: Sprite;
  private _blurSprite: Sprite;
  private _spinning = false;
  private _anticipating = false;
  private _cellW = 0;
  private _cellH = 0;
  private _ramp: BlurRamp | null = null;
  private _rampIndex = -1;

  constructor(options: StaticSpinSymbolOptions) {
    super();
    this._inner = options.createInner();
    this._cache = options.cache;
    this._mode = options.spinTexture ?? 'blurred';
    this._rampMs = options.blurRampMs ?? 120;
    this._blurOpts = options.blur;

    this.view.addChild(this._inner.view);
    this._staticSprite = new Sprite();
    this._staticSprite.anchor.set(0.5, 0.5);
    this._staticSprite.visible = false;
    this._blurSprite = new Sprite();
    this._blurSprite.anchor.set(0.5, 0.5);
    this._blurSprite.visible = false;
    this.view.addChild(this._staticSprite, this._blurSprite);
  }

  /**
   * @internal Bind the wrapper and the symbol it wraps to the set's clock:
   * the inner symbol's own tweens (its `playDestroy`, its win pulse) run on
   * that clock, and it hears pause and time-scale changes too.
   */
  override bindClock(clock: ReelClock): void {
    super.bindClock(clock);
    this._inner.bindClock(clock);
  }

  /** The wrapped live symbol. for type-specific access (`inner as SpineReelSymbol`). */
  get inner(): ReelSymbol {
    return this._inner;
  }

  /** True while the wrapper is showing a snapshot instead of the live symbol. */
  get isShowingSnapshot(): boolean {
    return this._spinning;
  }

  protected onActivate(symbolId: string): void {
    if (this._spinning) {
      // Wrapped in mid-spin: never touch the inner symbol, just retarget
      // the snapshot sprite (instantly blurred. the ramp belongs to spin
      // start, not to cells joining a reel already at speed).
      this._showSnapshot(symbolId, { instant: true });
      return;
    }
    // Joining a reel already spinning: `onReelSpinStart(true)` follows once
    // the reel has sized and placed this symbol, and shows the snapshot. Waking
    // the inner symbol now (for Spine: a pooled skeleton and its idle track)
    // would only be undone by that call, on every wrap.
    if (this._joiningSpin) return;
    if (this._inner.symbolId !== symbolId) this._inner.activate(symbolId);
    this._hideSnapshot();
  }

  protected onDeactivate(): void {
    this._killRamp();
    this._spinning = false;
    this._anticipating = false;
    this._staticSprite.visible = false;
    this._blurSprite.visible = false;
    if (this._inner.symbolId !== '') this._inner.deactivate();
  }

  override onReelSpinStart(joinedMidSpin = false): void {
    if (this._spinning) {
      // Idempotent: a repeat notification (same-id fast path during a
      // wrap) only refreshes the snapshot target.
      this._showSnapshot(this.symbolId, { instant: true });
      return;
    }
    this._spinning = true;
    this._anticipating = false;
    // Capture while the inner symbol is still live so a cache miss can
    // snapshot it in place, then put the inner symbol to sleep for the
    // duration of the spin.
    this._showSnapshot(this.symbolId, { instant: joinedMidSpin || this._rampMs <= 0 });
    if (this._inner.symbolId !== '') this._inner.deactivate();
  }

  /**
   * The reel entered its anticipation tease: it is slow enough to read, so
   * crossfade the baked blur back out and ride the crisp snapshot until
   * the land. Mid-tease installs arrive blurred (`_showSnapshot` instant)
   * and immediately relax through this same hook.
   */
  override onReelAnticipationStart(): void {
    if (!this._spinning || this._anticipating) return;
    this._anticipating = true;
    if (this._mode === 'static') return;

    this._killRamp();
    this._staticSprite.visible = true;
    this._staticSprite.alpha = 1;
    if (!this._blurSprite.visible || this._rampMs <= 0) {
      this._blurSprite.visible = false;
      return;
    }
    this._startRamp(false);
  }

  override onReelSpinEnd(): void {
    if (!this._spinning) return;
    this._spinning = false;
    this._anticipating = false;
    this._killRamp();
    this._staticSprite.visible = false;
    this._blurSprite.visible = false;
    if (this._inner.symbolId !== this.symbolId) {
      this._inner.activate(this.symbolId);
      this._inner.resize(this._cellW, this._cellH);
    }
  }

  override onReelLanded(ctx?: ReelLandingContext): void {
    // Forward the context: the inner symbol's landing rule is keyed on it.
    if (!this._spinning) this._inner.onReelLanded(ctx);
  }

  async playWin(): Promise<void> {
    return this._inner.playWin();
  }

  stopAnimation(): void {
    if (this._inner.symbolId !== '') this._inner.stopAnimation();
  }

  override async playDestroy(opts?: { delay?: number; signal?: AbortSignal }): Promise<void> {
    // Landed symbols delegate so art-specific destruction (Spine `out`
    // tracks etc.) plays; a snapshot mid-spin falls back to the generic
    // implode on the wrapper view.
    if (!this._spinning && this._inner.symbolId !== '') {
      await this._inner.playDestroy(opts);
      // Move the destroyed pose (alpha 0) from the inner view to this one: the
      // reel resets only this view when it reuses the cell, and a same-id
      // refill never re-activates the inner symbol, so the cell stayed blank
      // until the next spin. An inner view still fading belongs to an
      // overlapping destroy (a tall symbol is one instance behind every cell
      // it covers), which hands over when it ends.
      if (this._inner.view.alpha === 0) {
        this._inner.view.alpha = 1;
        this.view.alpha = 0;
      }
      return;
    }
    return super.playDestroy(opts);
  }

  resize(width: number, height: number): void {
    const resized = width !== this._cellW || height !== this._cellH;
    this._cellW = width;
    this._cellH = height;
    this._staticSprite.position.set(width / 2, height / 2);
    this._blurSprite.position.set(width / 2, height / 2);
    this._inner.resize(width, height);
    // A MultiWays reshape resizes the cell mid-spin. Re-point the snapshot at
    // the capture for the NEW size rather than stretching the old one.
    if (resized && this._spinning && this.symbolId !== '') {
      this._showSnapshot(this.symbolId, { instant: true });
      return;
    }
    this._fitSprites();
  }

  protected override onDestroy(): void {
    this._killRamp();
    // Detach before destroying so the base class's view.destroy({children})
    // doesn't double-destroy the inner view.
    if (this._inner.view.parent === this.view) this.view.removeChild(this._inner.view);
    this._inner.destroy();
  }

  // -- Internals -------------------------------------------------------------

  /**
   * Point the snapshot sprites at `symbolId`'s cached textures, capturing
   * on miss. With `instant`, the end state is applied directly (blurred
   * fully visible); otherwise the crisp→blur crossfade ramp starts.
   */
  private _showSnapshot(symbolId: string, opts: { instant: boolean }): void {
    const staticTex = this._ensureStatic(symbolId);
    this._staticSprite.texture = staticTex;

    if (this._mode === 'blurred') {
      this._blurSprite.texture = this._cache.captureBlurred(
        symbolId,
        this._cellW,
        this._cellH,
        this._resolvedBlur(),
      );
    }
    this._fitSprites();

    if (this._mode === 'static') {
      this._staticSprite.visible = true;
      this._staticSprite.alpha = 1;
      return;
    }

    if (opts.instant) {
      // Anticipating: the tease shows the crisp snapshot. never bring the
      // blur back for re-notifications or same-id wraps mid-tease.
      if (this._anticipating) {
        this._killRamp();
        this._blurSprite.visible = false;
        this._staticSprite.visible = true;
        this._staticSprite.alpha = 1;
        return;
      }
      // Already ramping? Let the running crossfade finish on the new
      // textures instead of snapping mid-fade.
      if (this._ramp !== null && this._ramp.fading(this, this._rampIndex)) return;
      this._staticSprite.visible = false;
      this._blurSprite.visible = true;
      this._blurSprite.alpha = 1;
      return;
    }

    this._killRamp();
    this._staticSprite.visible = true;
    this._staticSprite.alpha = 1;
    this._blurSprite.visible = true;
    this._blurSprite.alpha = 0;
    this._startRamp(true);
  }

  /**
   * Static texture for `symbolId`, capturing from the inner symbol on a
   * cache miss. If the inner symbol currently holds a different identity
   * (mid-spin wrap), it is briefly activated offscreen for the capture and
   * deactivated again. one-time cost per symbolId and cell size; avoid it with
   * `prewarmSpinTextures`.
   */
  private _ensureStatic(symbolId: string) {
    // Size-keyed: on MultiWays the same id is a different cell size on every
    // reel, and each reel has to spin on a snapshot of ITS size.
    const cached = this._cache.getStatic(symbolId, this._cellW, this._cellH);
    if (cached) return cached;

    const needsTempActivation = this._inner.symbolId !== symbolId;
    if (needsTempActivation) {
      this._inner.activate(symbolId);
      this._inner.resize(this._cellW, this._cellH);
    }
    const tex = this._cache.captureStatic(symbolId, this._inner.view, this._cellW, this._cellH);
    if (needsTempActivation && this._spinning) this._inner.deactivate();
    return tex;
  }

  private _hideSnapshot(): void {
    this._killRamp();
    this._staticSprite.visible = false;
    this._blurSprite.visible = false;
  }

  /**
   * Uniformly fit both sprites to the cell along the axis the blur does
   * NOT pad (keeps aspect; the padded axis then centers out evenly past
   * the cell). Vertical reels fit by width; horizontal strips fit by
   * height.
   */
  private _fitSprites(): void {
    if (this._cellW <= 0 || this._cellH <= 0) return;
    const fitByHeight = this._resolvedBlur().axis === 'x';
    for (const sprite of [this._staticSprite, this._blurSprite]) {
      const tw = sprite.texture.width;
      const th = sprite.texture.height;
      if (tw <= 0 || th <= 0) continue;
      sprite.scale.set(fitByHeight ? this._cellH / th : this._cellW / tw);
    }
  }

  /**
   * Blur options with the smear axis resolved.
   *
   * The smear must follow the strip, so the default comes from the owning
   * set's orientation rather than being hardcoded to `'y'`. Before this,
   * a horizontal set using `StaticSpinSymbol` smeared vertically - across
   * the direction of travel - and nothing said so. An explicit
   * `blur.axis` still wins, for art that wants a deliberate cross-smear.
   */
  private _resolvedBlur(): MotionBlurOptions {
    return { ...this._blurOpts, axis: this._blurOpts?.axis ?? this.mainAxis };
  }

  private _killRamp(): void {
    const ramp = this._ramp;
    if (ramp !== null) {
      this._ramp = null;
      ramp.leave(this, this._rampIndex);
      this._rampIndex = -1;
    }
  }

  /**
   * Crossfade the blur in (spin start) or out (the tease), sharing one
   * clock animation with every snapshot that starts the same fade this
   * instant: see {@link BlurRamp}.
   */
  private _startRamp(fadeIn: boolean): void {
    const clock = this._boundClock;
    // Unbound: throw the same error `this.tweens` does.
    if (clock === null) this.tweens.to(this._blurSprite, {});
    this._ramp = BlurRamp.join(clock!, this, this._blurSprite, fadeIn, this._rampMs / 1000);
    this._rampIndex = this._ramp.lastIndex;
  }

  /** @internal The shared ramp finished this symbol's fade. */
  _blurRampDone(fadeIn: boolean): void {
    this._ramp = null;
    this._rampIndex = -1;
    if (fadeIn) this._staticSprite.visible = false;
    else this._blurSprite.visible = false;
  }
}
