import { Container } from 'pixi.js';
import type { PerspectiveFactory } from './PerspectiveCell.js';
import type { Disposable } from '../utils/Disposable.js';
import type { ReelCellInset, ReelCellQuad, ReelLandingContext } from '../config/types.js';
import { Animation, type Tweener } from '../utils/tween.js';
import type { ClockState, ReelClock } from '../utils/ReelClock.js';
import { bakeEase, EASE_TABLE_SIZE } from '../utils/ease.js';

const RUNNING: ClockState = { paused: false, timeScale: 1 };

/** The tweener of a symbol with no clock: it cannot make a tween, and has none to kill. */
function unboundTweener(name: string): Tweener {
  const refuse = (): never => {
    throw new Error(
      `${name}.tweens: this symbol is not bound to a clock. ` +
        'Symbols built by a reel set are; a symbol built by hand needs bindClock(clock) first.',
    );
  };
  return { to: refuse, fromTo: refuse, timeline: refuse, delayedCall: refuse, killTweensOf: () => {} };
}

const POP_OUT = bakeEase('back.out(2.5)').table!;
const IMPLODE_IN = bakeEase('power3.in').table!;

function sample(table: Float64Array, p: number): number {
  const x = (p >= 1 ? 1 : p) * EASE_TABLE_SIZE;
  const i = x | 0;
  const a = table[i]!;
  return a + (table[i + 1]! - a) * (x - i);
}

/**
 * The default `playDestroy` as one animation: a 60 ms pop to 1.1x scale
 * (`back.out(2.5)`), and from 40 ms on a 140 ms implode of scale and alpha
 * to 0 (`power3.in`) from wherever the pop had them. Baked into one object
 * because a cascade destroys every winner on every level: as a timeline it
 * was four objects a symbol.
 */
class Implode extends Animation {
  private readonly _view: Container;
  private _scale0 = 1;
  private _alpha0 = 1;
  private _imploding = false;

  constructor(view: Container, delay: number) {
    super(null, delay);
    this._view = view;
  }

  /** Play again after `delay` seconds, once the last play finished or was killed. */
  reuse(delay: number): void {
    this._rearm();
    if (delay !== 0) {
      if (!Number.isFinite(delay) || delay < 0) throw new RangeError(`tween delay must be 0 or more seconds, got ${delay}.`);
    }
    this._delay = delay;
    this._scale0 = 1;
    this._alpha0 = 1;
    this._imploding = false;
  }

  duration(): number {
    return 0.18;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    const t = time - this._delay;
    if (t < 0) return;
    this._start();
    const view = this._view;
    if (t < 0.04) {
      const s = 1 + 0.1 * sample(POP_OUT, t / 0.06);
      view.scale.set(s, s);
    } else {
      if (!this._imploding) {
        this._imploding = true;
        this._scale0 = 1 + 0.1 * sample(POP_OUT, 0.04 / 0.06);
        this._alpha0 = view.alpha;
      }
      const k = 1 - sample(IMPLODE_IN, (t - 0.04) / 0.14);
      const s = t >= 0.18 ? 0 : this._scale0 * k;
      view.scale.set(s, s);
      view.alpha = t >= 0.18 ? 0 : this._alpha0 * k;
    }
    if (t >= 0.18) this._complete();
  }

  _killTweensOf(target: object): void {
    if (target === this._view || target === this._view.scale) this.kill();
  }
}

/**
 * One visible cell on a reel. the thing that actually draws.
 *
 * `ReelSymbol` is the abstract base class. Subclass it to pick a rendering
 * technology (`SpriteSymbol`, `AnimatedSpriteSymbol`, `SpineSymbol`, or a
 * custom class of your own). The reel set pools instances aggressively:
 * one instance is reused many times as it scrolls off one identity and on
 * to another, so implementations must never assume "I was just created".
 *
 * Required lifecycle hooks:
 *
 *   - `onActivate(symbolId)`. the pool just handed me a new identity. Swap
 *     texture, restart animations, bring myself out of any "ended" pose.
 *   - `onDeactivate()`. I am about to be pooled. Pause animations, clear
 *     listeners, leave myself in a clean state for the next activation.
 *   - `playWin()`. the spotlight is celebrating me. Return a promise that
 *     resolves when the one-shot animation is done.
 *   - `stopAnimation()`. spotlight is over, return to idle.
 *   - `resize(w, h)`. the reel's cell size changed (on every symbol swap).
 *     Store the dimensions and reposition internal children. Forgetting
 *     this is the single most common "why do my symbols scatter" bug.
 *
 * ```
 * create → activate(symbolId) → [playWin / stopAnimation]
 *                             → deactivate
 *                             → activate(newId) → ...
 * ```
 *
 * There's no hidden GC. Hold resources? Override `onDestroy()`.
 */
export abstract class ReelSymbol implements Disposable {
  /** The PixiJS container that holds this symbol's visual. */
  public readonly view: Container;

  private _symbolId: string = '';
  private _isDestroyed = false;

  private _mainAxis: 'x' | 'y' = 'y';
  private _clock: ReelClock | null = null;
  private _implode: Implode | null = null;
  private _clockOff: (() => void) | null = null;

  constructor() {
    this.view = new Container();
  }

  /**
   * Makes tweens on the owning set's clock: they advance with the set's
   * ticker, and pause and scale with the set. Animate a subclass with it.
   *
   * Bound by `SymbolFactory` when the symbol is created. On a symbol built
   * outside a set and never bound with {@link bindClock}, making a tween
   * throws (it would have no clock to run on); `killTweensOf` has nothing
   * to kill and does nothing, so cleanup paths stay safe.
   */
  protected get tweens(): Tweener {
    return this._clock?.tweens ?? unboundTweener(this.constructor.name);
  }

  /** @internal The clock this symbol is bound to, or `null` before {@link bindClock}. */
  get _boundClock(): ReelClock | null {
    return this._clock;
  }

  /**
   * The screen axis the owning set's strips travel along: `'y'` for a
   * vertical set, `'x'` for a horizontal one.
   *
   * Symbols are otherwise orientation-agnostic - `resize(width, height)` is
   * screen-space and always will be. This exists for the few effects that
   * genuinely follow travel, motion blur being the one in the box.
   */
  protected get mainAxis(): 'x' | 'y' {
    return this._mainAxis;
  }

  /** @internal. Bound by `SymbolFactory` from the set's orientation. */
  bindMainAxis(prop: 'x' | 'y'): void {
    this._mainAxis = prop;
  }

  /**
   * The owning set's clock state: paused or not, and its time scale. Tweens
   * on {@link tweens} follow the clock by themselves; read this (and override
   * {@link onClockChange}) for an animation that runs on its own time, like
   * a Spine skeleton or an `AnimatedSprite`.
   */
  protected get clockState(): ClockState {
    return this._clock?.state ?? RUNNING;
  }

  /**
   * Builds the perspective mesh a texture symbol draws through on a curved
   * reel. Bound by `SymbolFactory` when the set has the `curve` feature;
   * `null` otherwise, and then no quad ever arrives.
   *
   * @internal
   */
  _perspectiveFactory: PerspectiveFactory | null = null;

  /**
   * Called by `SymbolFactory` when the set has the `curve` feature.
   *
   * @internal
   */
  bindPerspective(factory: PerspectiveFactory): void {
    this._perspectiveFactory = factory;
  }

  /** @internal. Called by `SymbolFactory` when the symbol is created. */
  bindClock(clock: ReelClock): void {
    this._clockOff?.();
    this._clock = clock;
    this._clockOff = clock.subscribe((state) => this.onClockChange(state));
    if (clock.paused || clock.timeScale !== 1) this.onClockChange(clock.state);
  }

  /**
   * Subclass hook: the set was paused, resumed or given a new time scale.
   * Apply it to anything that animates on its own time. The default does
   * nothing; tweens on {@link tweens} need nothing.
   */
  protected onClockChange(_state: ClockState): void {}

  get symbolId(): string {
    return this._symbolId;
  }

  private _data: unknown = undefined;

  /**
   * The cell's payload from the result that landed this symbol
   * (`ColumnTarget.data`): a coin's value, a multiplier, a collector's
   * target. `undefined` when the cell has none. It stays with the symbol
   * until the symbol leaves the strip, so a held reel keeps its values.
   */
  get data(): unknown {
    return this._data;
  }

  /**
   * Give this symbol its cell's payload. The reel calls it as the symbol
   * lands (or as it enters the strip during the stop, so a coin shows its
   * value on the way in); a feature that changes a value on the board, a
   * collect, calls it directly. Does nothing when the value is the same.
   */
  setData(data: unknown): void {
    if (Object.is(data, this._data)) return;
    this._data = data;
    this.onDataChange(data);
  }

  /**
   * Subclass hook: the cell's payload changed. Draw it here (a coin's value,
   * a multiplier badge). Called with `undefined` when the payload goes away,
   * which includes the symbol going back to the pool.
   */
  protected onDataChange(_data: unknown): void {}

  private _landing: Promise<void> | null = null;

  /**
   * The landing beat this symbol started on its latest `onReelLanded()`, or
   * `null` if it started none. Stays set (resolved) until the reel moves
   * again or the symbol is pooled, so a presenter that lands cells one at a
   * time - `HoldAndWinBoard` on a lock, a win spotlight - can sequence after
   * the landing (`await symbol.landing`) instead of stomping it, and can
   * tell a symbol that already landed from one that still needs
   * `playLanding()`.
   *
   * Subclasses report a landing through {@link trackLanding}.
   */
  get landing(): Promise<void> | null {
    return this._landing;
  }

  /**
   * Subclass helper: record `run` as this symbol's landing beat (see
   * {@link landing}) and return it. `SpineReelSymbol` wraps its landing
   * one-shot in it; a sprite symbol wraps its settle tween.
   */
  protected trackLanding(run: Promise<void>): Promise<void> {
    this._landing = run;
    return run;
  }

  /** @internal Called by the reel when it leaves rest; the landing is over. */
  resetLanding(): void {
    this._landing = null;
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  /**
   * Activate the symbol with a new identity. Called when the symbol enters
   * the visible reel or is recycled from the pool. Resets container
   * transform / filter state for parity with deactivate().
   */
  /**
   * @internal `true` only during an `activate()` for a reel that is spinning
   * and will call `onReelSpinStart(true)` straight after placing this symbol.
   * A symbol whose spin presentation replaces its live art (a snapshot) can
   * skip waking that art, which the spin start would put back to sleep.
   */
  _joiningSpin = false;

  activate(symbolId: string): void {
    this._symbolId = symbolId;
    this.view.visible = true;
    this.view.alpha = 1;
    this.view.scale.set(1, 1);
    this.view.rotation = 0;
    this.view.filters = null;
    // Tint is a mutable visual like the rest: a symbol arriving from the pool
    // must not wear a colour some previous cell put on it. Cleared on both
    // sides of the recycle so neither half has to trust the other.
    this.view.tint = 0xffffff;
    this.view.zIndex = 0;
    this.onActivate(symbolId);
  }

  /**
   * Deactivate the symbol before returning it to the pool. Stops
   * animations, hides the view, and resets container transform / filter
   * state so subclass decorations don't leak across recycles.
   */
  deactivate(): void {
    this.stopAnimation();
    this.setData(undefined);
    this.onDeactivate();
    this._symbolId = '';
    this._landing = null;
    this.view.visible = false;
    this.view.alpha = 1;
    this.view.scale.set(1, 1);
    this.view.rotation = 0;
    this.view.filters = null;
    // See activate(). A symbol dimmed by the board (or tinted by a game) is
    // released to the pool the moment its cell swaps, and the pool hands the
    // same instance to a different cell - which would inherit the colour.
    this.view.tint = 0xffffff;
    this.view.zIndex = 0;
  }

  /** Pool reset. aliases deactivate. */
  reset(): void {
    this.deactivate();
  }

  destroy(): void {
    if (this._isDestroyed) return;
    // The view may already be gone: a container the game destroyed with its
    // children while the view sat in it. There is nothing left to stop or
    // clean visually then, and a `stopAnimation()` that reaches into a
    // destroyed child (`CardSymbol` resets its label's scale) throws.
    if (!this.view.destroyed) {
      this.stopAnimation();
      this.onDeactivate();
    }
    this.onDestroy();
    this._clockOff?.();
    this._clockOff = null;
    if (!this.view.destroyed) this.view.destroy({ children: true });
    this._isDestroyed = true;
  }

  /** Subclass hook: set up visuals for the given symbolId. */
  protected abstract onActivate(symbolId: string): void;

  /** Subclass hook: clean up visuals. */
  protected abstract onDeactivate(): void;

  /** Subclass hook: additional cleanup on destroy. */
  protected onDestroy(): void {}

  /** Play the win/highlight animation for this symbol. Resolves when complete. */
  abstract playWin(): Promise<void>;

  /**
   * Play the landing beat for this symbol - the settle a symbol does as its
   * reel stops, before (or instead of) any celebration. Resolves when done.
   *
   * The reel engine never calls this itself: `onReelLanded()` is the
   * engine-driven hook, fired on every landed symbol. This is the explicit
   * counterpart for a caller that lands cells one at a time - `HoldAndWinBoard`
   * calls it on each lock when built with `lockAnimation('landing')`.
   *
   * Default: resolves at once. `SpineReelSymbol` overrides it with the
   * skeleton's `landing` track; a sprite symbol can override it with a tween.
   */
  async playLanding(): Promise<void> {}

  /** Immediately stop any running animation and return to idle. */
  abstract stopAnimation(): void;

  /** Resize the symbol's visual to fit the given dimensions. */
  abstract resize(width: number, height: number): void;

  /**
   * Play the cascade-destruction animation for this symbol. Called by
   * consumers (typically via `reelSet.destroySymbols(...)`) to disintegrate
   * a winning cell before the next cascade refill drops fresh symbols in.
   *
   * Override in subclasses for art-appropriate destruction, e.g. a Spine
   * symbol can play its `disintegration` track here, or a sprite symbol can
   * swap to a shatter atlas. The promise must resolve when the symbol is no
   * longer visible.
   *
   * Default: a snappy "poof" centered on the symbol's bounds regardless of
   * the view's anchor. Tiny anticipation pop (~60 ms) then a fast implode to
   * `scale: 0` + `alpha: 0` (~140 ms), ~200 ms total, no rotation. Reads
   * cleanly under win-cluster pacing without competing with the win
   * presenter. The view is left at `alpha: 0` (destroyed); position / pivot
   * are restored so pool reuse via `_replaceSymbol`'s same-id fast path
   * doesn't inherit a stale pivot offset.
   *
   * `opts.delay`. seconds to wait before the animation starts. Use to
   * stagger a cluster of winners (e.g. `i * 0.015`).
   * `opts.signal`. abort signal. If aborted (now or mid-animation), the
   * tween is killed and the view is snapped to its destroyed pose
   * (`alpha: 0`, transform restored). The promise resolves normally. abort
   * means "skip to the end," not "fail". Subclasses that override this
   * method MUST honor the signal or document why they can't (e.g. a Spine
   * `disintegration` track is uninterruptible).
   */
  async playDestroy(opts?: { delay?: number; signal?: AbortSignal }): Promise<void> {
    const view = this.view;
    // Pivot to bounds-center so the scale collapses around the visual
    // centre, and keep the rest transform so pool reuse sees a clean state.
    const restorePivot = this._pivotOnCentre();

    const delay = opts?.delay ?? 0;
    const signal = opts?.signal;

    const snapDestroyed = (): void => {
      view.alpha = 0;
      view.scale.set(0, 0);
    };

    // Pre-abort: skip the tween entirely and snap to the destroyed pose.
    if (signal?.aborted) {
      snapDestroyed();
      restorePivot();
      view.scale.set(1, 1);
      view.alpha = 0;
      return;
    }

    const clock = this._clock;
    // Unbound: throw the same error `this.tweens` does.
    if (!clock) this.tweens.to(view, {});
    // A brief anticipation pop with overshoot, then a snappy implode of scale
    // and alpha into the cell centre: see `Implode`.
    // The symbol's own implode, reused cascade after cascade; a fresh one only
    // while the last is still playing.
    let implode = this._implode;
    if (implode === null || implode._owner !== null) {
      implode = new Implode(view, delay);
      this._implode ??= implode;
    } else {
      implode.reuse(delay);
    }
    clock!._run(implode);
    await new Promise<void>((resolve) => {
      const onAbort = (): void => {
        implode.kill();
        snapDestroyed();
        resolve();
      };
      implode.eventCallback('onComplete', () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });

    // Restore transform. alpha stays 0 (the symbol IS destroyed). Scale
    // restored to 1 so pool reuse via `_replaceSymbol`'s same-id fast path
    // doesn't inherit a stale 0× scale; _replaceSymbol also resets scale
    // explicitly but a defensive restore here makes the destroyed cell
    // observably "ready to be re-skinned" between calls.
    restorePivot();
    view.scale.set(1, 1);
  }

  /**
   * Animate this symbol AWAY, without destroying it.
   *
   * The counterpart to {@link playIn}, and the seam a mystery reveal needs:
   * the cells on screen dissolve, their identities are swapped underneath, and
   * the new ones arrive. `playDestroy` is the cascade's version of the same
   * beat and is deliberately separate - it is tuned as a "this cell was a
   * winner and is being consumed" poof, and a reveal is not that.
   *
   * Leaves the view hidden (`alpha: 0`) with its transform restored, so the
   * caller may swap the identity and call `playIn` next.
   *
   * Override for art-appropriate exits - a Spine symbol plays its own `out`
   * track here. Honour `opts.signal`: abort means "snap to the end", not
   * "fail", so the promise still resolves.
   *
   * Default: a ~180 ms shrink-and-fade with no overshoot, centred on the
   * symbol's bounds rather than the view origin.
   */
  async playOut(opts?: { delay?: number; signal?: AbortSignal }): Promise<void> {
    await this._tweenPresence('out', opts);
  }

  /**
   * Animate this symbol IN, from nothing to its resting pose.
   *
   * Owns its own start pose. A symbol that has just been re-activated is fully
   * visible (`activate()` resets alpha and scale), so an entrance that assumed
   * it started hidden would pop before it animated. This sets the hidden pose
   * first, then plays.
   *
   * Override for art-appropriate entrances - a Spine symbol plays its own `in`
   * track here. Honour `opts.signal`: abort snaps to the RESTING pose (alpha 1,
   * scale 1), because arriving is what the caller asked for.
   *
   * Default: a ~200 ms fade and scale-up with a small overshoot.
   */
  async playIn(opts?: { delay?: number; signal?: AbortSignal }): Promise<void> {
    await this._tweenPresence('in', opts);
  }

  /**
   * Shared body of {@link playIn} / {@link playOut}.
   *
   * One function because the two are the same tween read in opposite
   * directions, and because the fiddly part - pivoting to the visual centre so
   * the scale does not collapse toward the view's (0, 0) corner, and
   * compensating the position for the pivot move - is identical and easy to get
   * subtly wrong twice. Same correction as `playDestroy`: a container renders a
   * local point at `position + (point - pivot) * scale`, so a curved reel (which
   * scales every cell) would make the symbol jump without the `* scale` term.
   */
  private async _tweenPresence(
    direction: 'in' | 'out',
    opts?: { delay?: number; signal?: AbortSignal },
  ): Promise<void> {
    const view = this.view;
    const restorePivot = this._pivotOnCentre();

    const snapEnd = (): void => {
      if (direction === 'out') {
        view.alpha = 0;
        view.scale.set(1, 1);
      } else {
        view.visible = true;
        view.alpha = 1;
        view.scale.set(1, 1);
      }
    };

    const delay = opts?.delay ?? 0;
    const signal = opts?.signal;

    if (direction === 'in') {
      // Own the start pose: `activate()` leaves a freshly swapped symbol fully
      // visible, so without this the new art is on screen for a frame before
      // the entrance begins.
      view.visible = true;
      view.alpha = 0;
      view.scale.set(0.72, 0.72);
    }

    if (signal?.aborted) {
      snapEnd();
      restorePivot();
      return;
    }

    // Two tweens straight on the clock, no timeline: they start together and
    // the longer one settles the call.
    await new Promise<void>((resolve) => {
      const done = (): void => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const out = direction === 'out';
      const scale = this.tweens.to(view.scale, out
        ? { x: 0.72, y: 0.72, duration: 0.18, ease: 'power2.in', delay }
        : { x: 1, y: 1, duration: 0.2, ease: 'back.out(1.7)', delay, onComplete: done });
      const fade = this.tweens.to(view, out
        ? { alpha: 0, duration: 0.18, ease: 'power2.in', delay, onComplete: done }
        : { alpha: 1, duration: 0.16, ease: 'power2.out', delay });
      function onAbort(): void {
        scale.kill();
        fade.kill();
        snapEnd();
        resolve();
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });

    // Scale back to 1 either way: a hidden symbol still has to be a legal
    // resting pose, or pool reuse inherits the shrunken scale.
    view.scale.set(1, 1);
    restorePivot();
  }

  /** The view's pivot and position at rest, while a presence tween has it pivoted on its centre. */
  private _restPose: { pivotX: number; pivotY: number; x: number; y: number } | null = null;
  /** How many `playDestroy` / `playIn` / `playOut` calls are holding `_restPose`. */
  private _restPoseHolds = 0;

  /**
   * Pivot the view on its visual centre for `playDestroy` / `playIn` /
   * `playOut`, so their scale collapses around the art instead of the view's
   * (0, 0) corner, and return the function that puts the rest pivot and
   * position back.
   *
   * Re-entrant: the first of any overlapping calls captures the rest pose and
   * the last one to finish restores it. A tall symbol is one instance behind
   * every cell it covers, so destroying a win that lists all of them runs one
   * call per cell on it at once. Read per call, the "original" of the second
   * call was the pivot the first had already moved, and the instance was left
   * half a block off in every cell that reused it.
   */
  private _pivotOnCentre(): () => void {
    const view = this.view;
    let rest = this._restPose;
    if (!rest) {
      rest = { pivotX: view.pivot.x, pivotY: view.pivot.y, x: view.x, y: view.y };
      const bounds = view.getLocalBounds();
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      // Moving the pivot moves the view by `delta * scale`, not by `delta`: a
      // container renders a local point at `position + (point - pivot) * scale`.
      // Scale is 1 on a plain reel, which is why dropping it went unnoticed, but
      // a curved reel scales every cell and the symbol would jump on destroy.
      view.pivot.set(cx, cy);
      view.x = rest.x + (cx - rest.pivotX) * view.scale.x;
      view.y = rest.y + (cy - rest.pivotY) * view.scale.y;
      this._restPose = rest;
    }
    this._restPoseHolds++;
    const pose = rest;
    return () => {
      this._restPoseHolds--;
      if (this._restPoseHolds > 0) return;
      this._restPose = null;
      view.pivot.set(pose.pivotX, pose.pivotY);
      view.x = pose.x;
      view.y = pose.y;
    };
  }

  /**
   * The part of its cell this symbol's art actually covers, or `null` (the
   * default) for "all of it".
   *
   * Slot art is usually smaller than its cell - a trimmed atlas frame is a
   * shape floating in a much bigger transparent box - and the reel needs to
   * know that to project the rectangle the art is really in. Overriding this
   * is what stops a small symbol being inflated to the cell's edges and given
   * the cell's keystone instead of its own, milder one.
   *
   * Read once per projection, so it may change with the symbol's identity.
   */
  get cellInset(): ReelCellInset | null {
    return null;
  }

  /**
   * The owning reel is curved: render into this projected quad instead of the
   * flat cell rectangle. `null` means the reel is flat again.
   *
   * The quad's corners are SCREEN-space and local to this view's own origin,
   * clockwise from top-left, and `width` / `height` give the flat cell box the
   * quad replaces. Called on every frame of motion and on every placement, so
   * it must be cheap and idempotent.
   *
   * **The default is an approximation.** A `Container` transform is affine, so
   * it cannot express a trapezoid; the base class fits the quad as closely as
   * an affine transform can - a UNIFORM scale about the quad's centre. Uniform
   * on purpose: symbol art is usually smaller than its cell and has a shape a
   * player recognises, and squashing one axis turns a `7` into a squashed `7`
   * rather than a `7` seen at an angle.
   *
   * Override this to render the real perspective. {@link SpriteSymbol} and
   * {@link AnimatedSpriteSymbol} do, by drawing their texture through a
   * `PerspectiveMesh`, which costs no extra render pass because the content is
   * already a texture. A symbol whose content is an arbitrary subtree (Spine, a
   * composite of sprites and text) cannot do that without rendering itself to a
   * texture every frame, so it keeps the affine fit.
   *
   * Whatever you do here, do NOT move `view.position`: the reel reads that
   * coordinate back to work out which slot this symbol is in.
   */
  applyCellQuad(quad: ReelCellQuad | null): void {
    const view = this.view;
    if (quad === null) {
      view.scale.set(1, 1);
      view.pivot.set(0, 0);
      return;
    }
    // Measure the trapezoid: the mean of its two parallel edges, and the
    // distance between their midpoints.
    const nearWidth = Math.hypot(quad.x1 - quad.x0, quad.y1 - quad.y0);
    const farWidth = Math.hypot(quad.x2 - quad.x3, quad.y2 - quad.y3);
    const across = (nearWidth + farWidth) / 2;
    const along = Math.hypot(
      (quad.x3 + quad.x2) / 2 - (quad.x0 + quad.x1) / 2,
      (quad.y3 + quad.y2) / 2 - (quad.y0 + quad.y1) / 2,
    );
    // CONTAIN, not cover. A quad in the middle of the window is TALLER than
    // the flat cell (that is the drum magnifying what faces you), so a scale
    // picked to fill it would also make the symbol wider than its column and
    // overlap its neighbours - very visible on art that fills its cell
    // edge-to-edge. Taking the smaller ratio keeps every symbol inside its own
    // projected footprint at the cost of a little slack on one axis.
    const scale =
      quad.width > 0 && quad.height > 0
        ? Math.min(across / quad.width, along / quad.height)
        : 1;

    const cx = (quad.x0 + quad.x1 + quad.x2 + quad.x3) / 4;
    const cy = (quad.y0 + quad.y1 + quad.y2 + quad.y3) / 4;
    view.scale.set(scale, scale);
    // A container renders a local point at `position + (point - pivot) * scale`
    // and `position` must not move, so putting the flat box's centre on the
    // quad's centre has to be paid for entirely out of the pivot.
    view.pivot.set(
      quad.x + quad.width / 2 - cx / scale,
      quad.y + quad.height / 2 - cy / scale,
    );
  }

  /**
   * Lifecycle hook: the owning reel is spinning.
   * Default: no-op. Override (e.g. SpineReelSymbol.autoPlayBlur,
   * StaticSpinSymbol) to swap to a spin presentation automatically.
   *
   * Fired on every strip symbol (visible AND buffer cells) when the reel
   * enters the spin phase, and again with `joinedMidSpin: true` on each
   * symbol freshly installed while the reel is already spinning (pool
   * recycling wipes symbol state, so a wrapped-in symbol can't know the
   * reel is moving without this). Implementations MUST be idempotent.
   * the same instance can be notified more than once per spin.
   *
   * @param joinedMidSpin true when this symbol was installed into a reel
   * already at speed (skip start-of-spin transitions like blur ramps).
   */
  onReelSpinStart(joinedMidSpin?: boolean): void {}

  /**
   * Lifecycle hook: the owning reel is about to stop (just before bounce).
   * Default: no-op.
   */
  onReelSpinEnd(): void {}

  /**
   * Lifecycle hook: the owning reel entered its anticipation (tease) phase.
   * it is still spinning, but slowed enough that the strip is readable.
   * Spin presentations that obscure symbols (blur textures, smear
   * animations) should relax so the player can follow the tease. Also
   * fired on symbols installed while the reel is anticipating.
   * Implementations MUST be idempotent. Default: no-op.
   */
  onReelAnticipationStart(): void {}

  /**
   * Lifecycle hook: the owning reel's tease is over; it fires as the reel
   * lands, with the set's `anticipation:reelEnd`, and only on a reel that
   * teased. Undo whatever `onReelAnticipationStart()` turned on (a glow, a
   * tension loop). Default: no-op.
   */
  onReelAnticipationEnd(): void {}

  /**
   * Lifecycle hook: the round is over and this symbol is at rest on the
   * board. Fired on every visible symbol at `spin:complete`, and again when a
   * `WinPresenter` sequence hands the board back. Start an idle loop here (a
   * glint every few seconds); `onReelSpinStart()` is where it stops. Must be
   * idempotent. Default: no-op.
   */
  onReelIdle(): void {}

  /**
   * Dim this symbol for a presentation, or bring it back: `alpha` is the
   * opacity asked for, `1` for full. `WinPresenter` calls it on the cells
   * outside the win. The default writes `view.alpha`; override it for a dim
   * of your own (a darker tint, a desaturating filter, a Spine skin).
   */
  applyDim(alpha: number): void {
    this.view.alpha = alpha;
  }

  /**
   * Lifecycle hook: the owning reel has landed on its final symbols.
   * Default: no-op. Override (e.g. SpineReelSymbol.autoPlayLanding) to fire
   * a landing animation concurrently with the bounce.
   *
   * `ctx` says which reel and cell this symbol landed in, so an override can
   * play a different beat - or none - on a particular reel. The engine always
   * supplies it; it is optional only so an override written as
   * `onReelLanded()` keeps compiling. Fired before the reel's `landing` event
   * and the set's `spin:reelLanding`, by contract.
   */
  onReelLanded(ctx?: ReelLandingContext): void {}
}
