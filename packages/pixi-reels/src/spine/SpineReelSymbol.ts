import type { MarrowAsset, MarrowSpine, Track } from 'pixi-marrow';
import { ReelSymbol } from '../symbols/ReelSymbol.js';
import type { ClockState } from '../utils/ReelClock.js';
import type { ReelLandingContext } from '../config/types.js';
import { createSpine, type SpineInstanceOptions, type SpineInstancePool } from './SpinePool.js';

/**
 * The shortest mix pixi-marrow treats as a mix. `stop({ mix: 0 })` clears a
 * track and leaves the pose where the track put it; any mix above zero goes
 * through the empty animation instead, which hands what the track keyed back
 * to the tracks under it. This is that, with no visible blend.
 */
const INSTANT_MIX = 1e-6;

/** The animation names of each loaded skeleton, shared by its instances. */
const animationNames = new WeakMap<MarrowAsset, Set<string>>();

function hasAnimation(spine: MarrowSpine, name: string): boolean {
  let names = animationNames.get(spine.asset);
  if (!names) {
    names = new Set(spine.info.animations.map((animation) => animation.name));
    animationNames.set(spine.asset, names);
  }
  return names.has(name);
}

/**
 * Per-symbol overrides so a skeleton with unusual animation names still works.
 *
 * Example: Bonanza's `low_1` has a typo (`ide` instead of `idle`).
 * `{ low1: { idle: 'ide' } }` fixes it without touching the asset.
 */
export type SymbolAnimOverrides = Record<
  string,
  Partial<Record<'idle' | 'landing' | 'win' | 'out' | 'blur', string>>
>;

/**
 * One spine source, plus an optional skin. Either the aliases of a skeleton
 * and an atlas that Pixi `Assets` loaded (after `registerMarrowAssets()` from
 * `pixi-marrow`), or an `asset` that `MarrowAsset.load` returned.
 */
export type SpineSymbolSource = (
  | { skeleton: string; atlas: string; asset?: undefined }
  | { asset: MarrowAsset; skeleton?: undefined; atlas?: undefined }
) & {
  /**
   * Skin applied when the instance is created. Lets several symbolIds share
   * one multi-skin skeleton (e.g. a `lowSymbols` skeleton with skins
   * `low1`..`low5`) instead of shipping one skeleton per symbol.
   */
  skin?: string;
};

export interface SpineReelSymbolOptions {
  /** Map of symbolId -> spine source. */
  spineMap: Record<string, SpineSymbolSource>;
  /** Default idle animation name. Default: 'idle'. */
  idleAnimation?: string;
  /** Default win animation name. Default: 'win'. */
  winAnimation?: string;
  /** Default landing (one-shot) animation name. Default: 'landing'. */
  landingAnimation?: string;
  /**
   * Default "exit" animation name. used as the cascade pop / disintegrate.
   * If the skeleton doesn't have it, callers should fall back to an alpha tween.
   * Default: 'disintegration'.
   */
  outAnimation?: string;
  /** Default "blur" (fast spin) animation name. Default: 'blur'. */
  blurAnimation?: string;
  /** Per-symbol overrides (see SymbolAnimOverrides). */
  animations?: SymbolAnimOverrides;
  /** Scale for spine instances. Default: 1. */
  scale?: number;
  /**
   * If true, automatically plays the `blur` animation when the owning reel
   * enters the spin phase, and reverts to idle when it lands. Requires the
   * skeleton to have a `blur` animation (or the overridden name). Default: false.
   */
  autoPlayBlur?: boolean;
  /**
   * What plays when the owning reel lands, concurrently with the stop-phase
   * bounce. Default: false (nothing).
   *
   * - `true`: the `landing` animation (or the overridden name), then idle.
   * - `false`: nothing.
   * - a function: asked per landing with the {@link ReelLandingContext} -
   *   which reel and cell this symbol landed in - and returns one of the
   *   above, or an animation NAME to play as the landing beat on this reel
   *   and cell instead. So a symbol can land on reels 1-3, skip its landing
   *   on the reel a takeover is about to run on, and play a different beat
   *   on the last one.
   *
   * Requires the skeleton to have the animation; a missing one is skipped.
   */
  autoPlayLanding?: boolean | ((ctx: ReelLandingContext) => LandingDecision);
  /**
   * Options handed to every `MarrowSpine` the symbol creates: `ticker`
   * (pass `app.ticker` so its `speed` and `stop()` reach the skeletons),
   * `renderMode`, `perf` and the rest. The symbol sets `autoUpdate` itself.
   * With a `pool` the pool creates the instances, so they go there instead.
   */
  spine?: SpineInstanceOptions;
  /**
   * Take skeleton instances from a pool shared with other symbols, and give
   * them back when the symbol leaves its cell, instead of keeping the ones
   * this symbol made. Pass the same pool to every registration that should
   * share: `new SpinePool()` from `pixi-reels/spine`, or any object with its
   * `take` and `give`. See {@link SpinePool}.
   */
  pool?: SpineInstancePool;
}

/**
 * What a Spine symbol does on a landing: `true` for its configured landing
 * one-shot, `false` for nothing, or the name of another animation to play as
 * this landing's one-shot (then idle). See `autoPlayLanding`.
 */
export type LandingDecision = boolean | string;

/**
 * What a one-shot leaves on its track once it completes. See
 * {@link SpineReelSymbol.playOneShot}.
 *
 * - `'idle'`: the idle loop, the way `playWin()` and `playLanding()` end.
 * - `'hold'`: the last frame, the way `playOut()` ends, so a disintegrated
 *   symbol stays gone.
 * - `'clear'`: nothing. The track is emptied (mixed out over the state's
 *   skeleton's `defaultMix`) and the tracks under it show through: the end
 *   for an overlay on track 1 and up.
 */
export type OneShotEnd = 'idle' | 'hold' | 'clear';

/** Options for {@link SpineReelSymbol.playOneShot}. */
export interface OneShotOptions {
  /** Track to play on. Default `0`, the track idle, win and landing use. */
  track?: number;
  /**
   * What the track shows once the animation completes. Default `'idle'` on
   * track 0 and `'clear'` on any other track, where idle does not live.
   */
  then?: OneShotEnd;
}

/**
 * ReelSymbol implementation using Spine 2D skeletons.
 *
 * Caches one Spine instance per symbolId for instant swapping, plays idle on
 * activate, and exposes the canonical set of one-shot animations (`landing`,
 * `win`, `out`, reactions). Modeled on the Bonanza / Hold & Win slot-game
 * conventions. drop in any skeleton that follows the same vocabulary.
 *
 * Import from the `pixi-reels/spine` subpath so non-Spine consumers can
 * tree-shake this module and `pixi-marrow`, the Spine runtime it draws with,
 * out of their production bundle:
 *
 * ```ts
 * import { SpineReelSymbol } from 'pixi-reels/spine';
 * ```
 */
export class SpineReelSymbol extends ReelSymbol {
  /** Without a pool: the instances this symbol made, one per symbol id it has shown. */
  private _spines = new Map<string, MarrowSpine>();
  private _currentSpine: MarrowSpine | null = null;
  /** With a pool: the source the instance on screen was taken for, to give it back under. */
  private _currentSource: SpineSymbolSource | null = null;
  private _spineOptions: SpineInstanceOptions;
  private _pool: SpineInstancePool | null;
  private _spineMap: Record<string, SpineSymbolSource>;
  private _defaultAnims: { idle: string; win: string; landing: string; out: string; blur: string };
  private _overrides: SymbolAnimOverrides;
  private _scale: number;
  private _autoPlayBlur: boolean;
  private _autoPlayLanding: boolean | ((ctx: ReelLandingContext) => LandingDecision);
  /** What the symbol put on each track last, until it ends. See {@link trackOn}. */
  private _tracks = new Map<number, Track>();
  /** The one-shot in flight on each track: its handle, its resolve and what follows it. */
  private _oneShots = new Map<number, { entry: Track; resolve: () => void; then: OneShotEnd }>();
  /**
   * Overlay tracks (1 and up) a one-shot finished on with `then: 'hold'`,
   * still showing its last frame: `stopAnimation()` clears them. A record
   * goes as soon as anything else takes its track.
   */
  private _heldOverlays = new Map<number, Track>();
  private _cellWidth = 0;
  private _cellHeight = 0;

  constructor(options: SpineReelSymbolOptions) {
    super();
    this._spineMap = options.spineMap;
    this._defaultAnims = {
      idle: options.idleAnimation ?? 'idle',
      win: options.winAnimation ?? 'win',
      landing: options.landingAnimation ?? 'landing',
      out: options.outAnimation ?? 'disintegration',
      blur: options.blurAnimation ?? 'blur',
    };
    this._overrides = options.animations ?? {};
    this._scale = options.scale ?? 1;
    this._autoPlayBlur = options.autoPlayBlur ?? false;
    this._autoPlayLanding = options.autoPlayLanding ?? false;
    if (options.pool && options.spine) {
      throw new Error(
        "SpineReelSymbol: 'spine' does nothing next to 'pool', because the pool creates the " +
        'skeletons. Give the options to the pool: new SpinePool({ spine: { ... } }).',
      );
    }
    this._spineOptions = options.spine ?? {};
    this._pool = options.pool ?? null;
  }

  override onReelSpinStart(): void {
    if (this._autoPlayBlur) this.playBlur();
  }

  override onReelSpinEnd(): void {
    if (this._autoPlayBlur) this.stopAnimation();
  }

  override onReelLanded(ctx?: ReelLandingContext): void {
    const rule = this._autoPlayLanding;
    // A manual call without a context cannot be asked per reel; treat the
    // rule as its unconditional form.
    const decision: LandingDecision =
      typeof rule === 'function' ? (ctx ? rule(ctx) : true) : rule;
    if (decision === false) return;
    if (decision === true) {
      void this.playLanding();
      return;
    }
    void this.trackLanding(this.playOneShot(decision));
  }

  /** Resolve an animation name for the current symbol, respecting overrides. */
  private _animNameFor(role: 'idle' | 'landing' | 'win' | 'out' | 'blur'): string {
    const override = this._overrides[this.symbolId]?.[role];
    return override ?? this._defaultAnims[role];
  }

  protected onActivate(symbolId: string): void {
    // Settle any lingering one-shot from a prior pool use so the caller's
    // `await playWin()` doesn't dangle when the symbol is recycled
    // mid-animation. Before the swap: each one-shot detaches from its own spine.
    this._settleOneShots();
    // A hold and a track belong to the spine being parked, not the one about to show.
    this._heldOverlays.clear();
    this._tracks.clear();
    this._park();

    const cfg = this._spineMap[symbolId];
    if (!cfg) return;
    const spine = this._take(symbolId, cfg);

    // A reveal can resize the skeleton for its final pose. Restore the
    // configured scale before playing the next activation's animation.
    spine.scale.set(this._scale);
    this._positionSpine(spine);
    spine.visible = true;
    // Only the spine on screen ticks. Every other cached instance would
    // otherwise keep running its state and world transform on the shared
    // ticker while hidden - hundreds of them on a Hold & Win board.
    const clock = this.clockState;
    spine.autoUpdate = !clock.paused;
    spine.timeScale = clock.timeScale;
    this._currentSpine = spine;

    this._playIdle(spine, 0);
    // Apply the pose NOW. a freshly created (or setup-pose-reset) skeleton
    // shows its setup pose until its next ticker update, so anything that
    // renders it synchronously after activation. a same-frame first paint,
    // or a SpinTextureCache snapshot capture. would see the wrong frame.
    spine.update(0);
  }

  protected override onClockChange(state: ClockState): void {
    const spine = this._currentSpine;
    if (!spine || spine.destroyed) return;
    spine.autoUpdate = !state.paused;
    spine.timeScale = state.timeScale;
  }

  /**
   * The instance to show for a symbol id: from the shared pool, or the one
   * this symbol made for the id and kept.
   */
  private _take(symbolId: string, cfg: SpineSymbolSource): MarrowSpine {
    if (this._pool) {
      const spine = this._pool.take(cfg);
      this._currentSource = cfg;
      this._adopt(spine);
      return spine;
    }
    let spine = this._spines.get(symbolId);
    if (!spine) {
      spine = createSpine(cfg, this._spineOptions);
      this._spines.set(symbolId, spine);
      this._adopt(spine);
    }
    return spine;
  }

  /** Make an instance this symbol's: its listeners and its view. */
  private _adopt(spine: MarrowSpine): void {
    // pixi-marrow has no listener on one entry: the skeleton's own events,
    // matched to the handle they belong to. They fire at the end of an update.
    spine.on('complete', this._onTrackComplete, this);
    spine.on('interrupt', this._onTrackTaken, this);
    spine.on('end', this._onTrackEnd, this);
    this.view.addChild(spine);
  }

  /** Play `name` on a track and remember its handle. */
  private _play(spine: MarrowSpine, track: number, name: string, loop: boolean): Track {
    const entry = spine.play(name, { track, loop });
    this._tracks.set(track, entry);
    this._heldOverlays.delete(track);
    return entry;
  }

  /** Loop the idle animation on a track, when the skeleton has one. */
  private _playIdle(spine: MarrowSpine, track: number): void {
    const idleName = this._animNameFor('idle');
    if (hasAnimation(spine, idleName)) this._play(spine, track, idleName, true);
  }

  protected onDeactivate(): void {
    this._settleOneShots();
    this._heldOverlays.clear();
    this._tracks.clear();
    const spine = this._currentSpine;
    // A view the game destroyed with its children took the spines with it.
    // A shared pool resets what it takes back; an instance this symbol keeps
    // is reset here.
    if (spine && !spine.destroyed && !this._pool) {
      spine.stop();
      // Reset the skeleton to its setup pose, otherwise a symbol that ends on
      // an invisible "out" frame (e.g. after `playOut()` / disintegrate) is
      // still invisible when the pool reassigns it on the next spin.
      spine.setupPose();
    }
    this._park();
  }

  /**
   * Stop showing the instance on screen, if there is one. With a shared pool
   * it goes back there, for any symbol to take. Without one it stays in this
   * symbol, hidden and off the ticker until its id shows again.
   */
  private _park(): void {
    const spine = this._currentSpine;
    const source = this._currentSource;
    this._currentSpine = null;
    this._currentSource = null;
    if (!spine || spine.destroyed) return;
    if (this._pool && source) {
      // The next symbol that takes it must not hear through this one's ears.
      spine.off('complete', this._onTrackComplete, this);
      spine.off('interrupt', this._onTrackTaken, this);
      spine.off('end', this._onTrackEnd, this);
      spine.timeScale = 1;
      this._pool.give(source, spine);
      return;
    }
    spine.visible = false;
    spine.autoUpdate = false;
  }

  // -- Canonical one-shot animations ---------------------------------------

  /** Play the win animation on track 0. Returns when it completes. */
  async playWin(): Promise<void> {
    return this.playOneShot(this._animNameFor('win'));
  }

  /**
   * Play the landing animation (one-shot). Call this when the reel settles.
   * typically inside a `spin:reelLanded` listener.
   */
  override async playLanding(): Promise<void> {
    return this.trackLanding(this.playOneShot(this._animNameFor('landing')));
  }

  /**
   * Play the exit / disintegrate animation. Returns a promise that resolves
   * when it completes. Use in cascades instead of the default alpha fade.
   */
  async playOut(): Promise<void> {
    return this.playOneShot(this._animNameFor('out'), { then: 'hold' });
  }

  /**
   * Play an animation once and resolve when it completes: the awaitable
   * form of `playOnTrack(track, name, false)`, and what `playWin()`,
   * `playLanding()` and `playOut()` are built on. `then` says what the track
   * shows afterwards (see {@link OneShotEnd}).
   *
   * Each track holds one one-shot at a time. The promise resolves when the
   * animation completes, or early when something else takes its track
   * first: another one-shot on that track, `playBlur()` or
   * `stopAnimation()`, a direct `spine.play()` on the track, or the symbol
   * being recycled. One-shots on different tracks run side by side. A name
   * the skeleton does not have resolves at once and plays nothing.
   *
   * ```ts
   * await coin.playOneShot('collect');                   // track 0, then idle
   * await coin.playOneShot('react_u', { track: 1 });     // overlay, cleared after
   * await coin.playOneShot('explode', { then: 'hold' }); // stays on its last frame
   * ```
   */
  playOneShot(animation: string, options: OneShotOptions = {}): Promise<void> {
    const spine = this._currentSpine;
    if (!spine || !hasAnimation(spine, animation)) return Promise.resolve();
    const track = options.track ?? 0;
    const then = options.then ?? (track === 0 ? 'idle' : 'clear');

    // A new one-shot settles the previous one on THIS track only; without
    // that, back-to-back `playWin()` / `playOut()` calls would silently
    // abandon the first promise.
    this._settleOneShot(track);

    return new Promise<void>((resolve) => {
      const entry = this._play(spine, track, animation, false);
      this._oneShots.set(track, { entry, resolve, then });
    });
  }

  /** A one-shot played to its end: settle it, then put what follows on its track. */
  private _onTrackComplete(entry: Track): void {
    const pending = this._oneShots.get(entry.track);
    // A loop completes once per turn, and so does any animation the game
    // plays itself: only the one-shot in flight on this track counts.
    if (!pending || pending.entry !== entry) return;
    const spine = this._currentSpine;
    const { track } = entry;
    const { then } = pending;
    this._settleOneShot(track, entry);
    if (!spine) return;
    if (then === 'idle') {
      this._playIdle(spine, track);
    } else if (then === 'clear') {
      spine.stop({ track, mix: Math.max(spine.defaultMix, INSTANT_MIX) });
      this._tracks.delete(track);
    } else if (track !== 0) {
      this._heldOverlays.set(track, entry);
    }
  }

  /** Something else took the track before the one-shot on it completed. */
  private _onTrackTaken(entry: Track): void {
    this._settleOneShot(entry.track, entry);
  }

  /** An animation will not be applied again: forget what the symbol knew of it. */
  private _onTrackEnd(entry: Track): void {
    const { track } = entry;
    this._settleOneShot(track, entry);
    if (this._tracks.get(track) === entry) this._tracks.delete(track);
    if (this._heldOverlays.get(track) === entry) this._heldOverlays.delete(track);
  }

  /**
   * Cascade-destruction override. If the skeleton has the configured
   * `out` (disintegration) animation, play it. Otherwise fall back to the
   * base class's tweened scale-and-fade so a partial skeleton still cascades
   * cleanly. `opts.delay` is honored (seconds, mirrors the tweened version)
   * so callers can stagger a winning cluster. `opts.signal` aborts
   * the (pre-delay or in-flight) animation early. the resolve fires
   * immediately;
   * the view is left at `alpha: 0` for parity with the tweened fallback so
   * the destroyed pose is consistent across symbol kinds.
   */
  override async playDestroy(opts?: { delay?: number; signal?: AbortSignal }): Promise<void> {
    const outName = this._animNameFor('out');
    const hasOut = !!this._currentSpine && hasAnimation(this._currentSpine, outName);
    if (!hasOut) return super.playDestroy(opts);

    const signal = opts?.signal;
    if (signal?.aborted) {
      this.view.alpha = 0;
      return;
    }

    const delay = opts?.delay ?? 0;
    if (delay > 0) {
      // Honor abort during the pre-delay window. skip the disintegrate
      // entirely if the player slammed before it could start.
      const aborted = await new Promise<boolean>((resolve) => {
        const t = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(false);
        }, delay * 1000);
        const onAbort = (): void => {
          clearTimeout(t);
          resolve(true);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
      });
      if (aborted) {
        this.view.alpha = 0;
        return;
      }
    }

    // Race the play against abort. On abort, settle the one-shot promise
    // (which resolves the awaiter) and snap the view to the destroyed pose
    //. the underlying spine track ticks until the next track set, but
    // alpha=0 keeps it invisible.
    if (signal) {
      const onAbort = (): void => {
        this._settleOneShot(0);
        this.view.alpha = 0;
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        await this.playOut();
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
      return;
    }
    return this.playOut();
  }

  /**
   * Swap the primary track to the blur animation for the SPIN phase. Reverts
   * to idle automatically on `stopAnimation()` or next activate.
   *
   * If a one-shot promise (`playWin` / `playLanding` / `playOut`) is in
   * flight on the same track, settle it first so the caller's `await`
   * doesn't dangle when its track is hijacked.
   */
  playBlur(): void {
    if (!this._currentSpine) return;
    const name = this._animNameFor('blur');
    if (!hasAnimation(this._currentSpine, name)) return;
    // Idempotent: the reel re-notifies spin state on mid-spin symbol
    // installs; restarting the loop each time would snap it to frame 0.
    if (this._tracks.get(0)?.animation === name) return;
    this._settleOneShot(0);
    this._play(this._currentSpine, 0, name, true);
  }

  /**
   * Play an arbitrary animation on a given track. Non-blocking: returns the
   * pixi-marrow `Track`, for a loop or for setting the animation up yourself
   * (`speed`, `alpha`, `configure()`). To wait for a one-shot and have the
   * track go back to idle (or clear) after it, use
   * {@link SpineReelSymbol.playOneShot}.
   */
  playOnTrack(track: number, animName: string, loop = false): Track | null {
    if (!this._currentSpine) return null;
    if (!hasAnimation(this._currentSpine, animName)) return null;
    this._settleOneShot(track);
    return this._play(this._currentSpine, track, animName, loop);
  }

  /**
   * What the symbol last put on a track: the idle loop, the blur, a one-shot
   * or a `playOnTrack()` animation. `null` for an empty track, and once that
   * animation ended. pixi-marrow has no `getCurrent(track)`, so this is the
   * way to ask what a symbol plays. An animation the game starts itself
   * through {@link SpineReelSymbol.spine} is not reported here.
   */
  trackOn(track = 0): Track | null {
    return this._tracks.get(track) ?? null;
  }

  stopAnimation(): void {
    const spine = this._currentSpine;
    // A view the game destroyed with its children took the spines with it.
    if (!spine || spine.destroyed) return;
    // Every one-shot stops: a pending promise settles, and an overlay
    // one-shot on a higher track is cleared off the symbol, whether it is
    // still playing or already holding its last frame.
    const overlays = new Set<number>(this._heldOverlays.keys());
    for (const track of [...this._oneShots.keys()]) {
      this._settleOneShot(track);
      if (track !== 0) overlays.add(track);
    }
    for (const track of overlays) {
      spine.stop({ track, mix: INSTANT_MIX });
      this._tracks.delete(track);
    }
    this._heldOverlays.clear();
    this._playIdle(spine, 0);
  }

  /** Access the underlying `MarrowSpine`. for advanced needs (reactions, events). */
  get spine(): MarrowSpine | null {
    return this._currentSpine;
  }

  // -- Internals -----------------------------------------------------------

  /**
   * Settle the one-shot in flight on `track`, if any: resolve its promise.
   * Called before a new one-shot takes the track, by `playBlur` (track 0),
   * and from the skeleton's completion and interruption events, which pass
   * their `entry` so a late event of an old one-shot cannot settle a newer
   * one. `true` when it settled one.
   */
  private _settleOneShot(track: number, entry?: Track): boolean {
    const pending = this._oneShots.get(track);
    // From an event: only its own one-shot, never a newer one on the track.
    if (!pending || (entry !== undefined && pending.entry !== entry)) return false;
    this._oneShots.delete(track);
    pending.resolve();
    return true;
  }

  /**
   * Settle every one-shot in flight, on every track. Called when the symbol
   * is recycled (`onActivate` / `onDeactivate`), so no caller's `await`
   * outlives the animation it was waiting on.
   */
  private _settleOneShots(): void {
    for (const track of [...this._oneShots.keys()]) this._settleOneShot(track);
  }

  resize(width: number, height: number): void {
    this._cellWidth = width;
    this._cellHeight = height;
    for (const [, spine] of this._spines) this._positionSpine(spine);
    // An instance from a shared pool is in no cache of this symbol's.
    if (this._currentSpine) this._positionSpine(this._currentSpine);
  }

  private _positionSpine(spine: MarrowSpine): void {
    spine.x = this._cellWidth / 2;
    spine.y = this._cellHeight / 2;
  }

  protected override onDestroy(): void {
    this._settleOneShots();
    // The instances this symbol made go, and their listeners with them. One
    // from a shared pool went back to it when the symbol was deactivated.
    for (const [, spine] of this._spines) spine.destroy();
    this._spines.clear();
  }
}
