import type { Ticker } from 'pixi.js';
import type { Disposable } from './Disposable.js';
import { TickerRef } from './TickerRef.js';
import { noticeError } from './notify.js';
import {
  delayedCall,
  newCall,
  Timeline,
  Tween,
  type Animation,
  type AnimationOwner,
  type ReusableCall,
  type TimelineVars,
  type Tweener,
  type TweenVars,
} from './tween.js';

/** Finished step-wait calls a clock keeps for reuse; more run at once are made fresh. */
const SPARE_CALLS = 16;

/** A clock's state, as {@link ReelClock.subscribe} listeners and symbols read it. */
export interface ClockState {
  readonly paused: boolean;
  readonly timeScale: number;
}

interface Wait {
  /** Clock milliseconds still to run. */
  remaining: number;
  done: boolean;
  resolve: () => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | null;
}

interface FrameListener {
  fn: (deltaMs: number) => void;
  live: boolean;
}

/**
 * One time source for a reel set: pause, resume and time scale apply to
 * everything the set animates.
 *
 * A reel set runs on three kinds of time: the ticker's frame delta (strip
 * motion, phase timing), tweens (bounces, nudges, cascades, symbol
 * animations) and plain waits (stop stagger, tumble holds, win presentation
 * pauses). The clock owns all three, and the set's ticker drives all three
 * from one subscription:
 *
 *   - the frame delta goes through {@link delta} and the frame listeners,
 *   - every tween made with {@link tweens} (which is what `reel.tweens`, a
 *     phase's `ctx.tweens` and a symbol's `this.tweens` are) runs on the
 *     clock,
 *   - waits go through {@link wait} and count down in clock time.
 *
 * Time stops when the clock is paused, and when the ticker stops (a hidden
 * browser tab), and runs `timeScale` times as fast otherwise. Waits resolve
 * on the frame their time runs out.
 *
 * ```ts
 * reelSet.timeScale = 0.25; // slow motion, for a review of the feel
 * ```
 */
function currentDocument(): VisibilitySource {
  if (typeof document === 'undefined') {
    throw new Error('ReelClock.pauseWhenHidden(): there is no document here; pass the page to watch.');
  }
  return document;
}

/** What {@link ReelClock.pauseWhenHidden} watches: `document`, or a stand-in with the same shape. */
export interface VisibilitySource {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export class ReelClock implements Disposable, AnimationOwner {
  /** Makes tweens, timelines and delayed calls that run on this clock. */
  readonly tweens: Tweener;

  private _scale = 1;
  private _paused = false;
  private _destroyed = false;
  // Arrays iterated in place: an entry that finishes is marked and swept
  // after the frame, so a frame copies nothing.
  private readonly _anims: Animation[] = [];
  private readonly _waits: Wait[] = [];
  private readonly _frameListeners: FrameListener[] = [];
  private readonly _spareCalls: ReusableCall[] = [];
  private _animsDirty = false;
  private _waitsDirty = false;
  private _framesDirty = false;
  private _iterating = false;
  // Counts frames, so an animation put on the clock during a frame waits for
  // the next one even when its old entry sits later in the list.
  private _frame = 0;
  private readonly _listeners = new Set<(state: ClockState) => void>();
  private readonly _visibilityOffs = new Set<() => void>();
  private readonly _tickerRef: TickerRef | null;
  private _parentOff: (() => void) | null = null;

  /**
   * @param driver - What moves the clock every frame. A ticker (a reel set
   *   passes its own), or another clock: this one then runs inside it, once
   *   per frame that clock moves, after its tweens and waits, on its time.
   *   Pausing or slowing that clock pauses or slows this one too (a board's
   *   cells run on the board's clock this way). Without either, call
   *   {@link advance} yourself.
   */
  constructor(driver?: Ticker | ReelClock) {
    this.tweens = {
      to: (target: object, vars: TweenVars) => this._ownTween(new Tween(target, vars)),
      fromTo: (target: object, from: Record<string, unknown>, to: TweenVars) =>
        this._ownTween(new Tween(target, to, from)),
      timeline: (vars?: TimelineVars) => this._own(new Timeline(vars)),
      delayedCall: <A extends unknown[]>(seconds: number, callback: (...args: A) => void, params?: A) =>
        this._own(delayedCall(seconds, callback, params)),
      killTweensOf: (target: object | readonly object[]) => {
        const anims = this._anims;
        const n = anims.length;
        if (Array.isArray(target)) {
          for (const t of target) for (let i = 0; i < n; i++) anims[i]!._killTweensOf(t);
        } else {
          for (let i = 0; i < n; i++) anims[i]!._killTweensOf(target as object);
        }
        this._compact();
      },
    };
    if (driver instanceof ReelClock) {
      if (driver._destroyed) throw new Error('ReelClock: cannot run inside a destroyed clock.');
      this._tickerRef = null;
      this._parentOff = driver._onFrame((ms) => this.advance(ms));
    } else {
      this._tickerRef = driver ? new TickerRef(driver) : null;
      this._tickerRef?.add((t) => this.advance(t.deltaMS));
    }
  }

  get paused(): boolean {
    return this._paused;
  }

  get timeScale(): number {
    return this._scale;
  }

  set timeScale(value: number) {
    this.setTimeScale(value);
  }

  /** @internal `true` when a ticker or another clock drives this one, so frame listeners run. */
  get _driven(): boolean {
    return this._tickerRef !== null || this._parentOff !== null;
  }

  get isDestroyed(): boolean {
    return this._destroyed;
  }

  /** The current state, for a listener or a symbol that drives its own animation. */
  get state(): ClockState {
    return { paused: this._paused, timeScale: this._scale };
  }

  /**
   * Run time `value` times as fast: `0.5` is half speed, `2` double. Applies
   * from the next frame, to tweens and waits already running. Throws on
   * anything but a finite number above zero (pause for zero).
   */
  setTimeScale(value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`ReelClock.timeScale must be a finite number above 0 (use pause() to stop time), got ${String(value)}.`);
    }
    if (value === this._scale || this._destroyed) return;
    this._scale = value;
    this._notify();
  }

  /** Stop time. Returns `false` when the clock was already paused. */
  pause(): boolean {
    if (this._paused || this._destroyed) return false;
    this._paused = true;
    this._notify();
    return true;
  }

  /** Start time again. Returns `false` when the clock was not paused. */
  resume(): boolean {
    if (!this._paused || this._destroyed) return false;
    this._paused = false;
    this._notify();
    return true;
  }

  /**
   * Pause this clock while the page is hidden (a background tab, a minimised
   * window, a lobby hiding the game's frame) and resume it when the page is
   * visible again. Returns the function that stops watching.
   *
   * A hidden tab usually stops the ticker anyway, and with it every tween
   * and wait. This makes it explicit: `paused` and `subscribe()` report it,
   * so a game can mute sound or show a "paused" state, symbols that follow
   * the clock (Spine) pause with it, and time also stops where a hidden page
   * still gets frames. It only resumes a pause it made itself: a clock the
   * game paused stays paused when the page comes back.
   *
   * `page` defaults to `document`; pass anything with `hidden` and the
   * `visibilitychange` event, such as a test double.
   */
  pauseWhenHidden(page: VisibilitySource = currentDocument()): () => void {
    let pausedHere = false;
    const sync = (): void => {
      if (page.hidden) {
        if (this.pause()) pausedHere = true;
      } else if (pausedHere) {
        pausedHere = false;
        this.resume();
      }
    };
    page.addEventListener('visibilitychange', sync);
    sync();
    const stop = (): void => {
      page.removeEventListener('visibilitychange', sync);
      this._visibilityOffs.delete(stop);
    };
    this._visibilityOffs.add(stop);
    return stop;
  }

  /** A ticker delta in clock time: `0` while paused, scaled otherwise. */
  delta(ms: number): number {
    return this._paused ? 0 : ms * this._scale;
  }

  /**
   * Resolve once `ms` of clock time has passed, on that frame. Resolves
   * early when `signal` aborts (callers that need the abort tell it apart by
   * reading the signal), and when the clock is destroyed.
   */
  wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (!(ms > 0) || signal?.aborted || this._destroyed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const wait: Wait = { remaining: ms, done: false, resolve, signal, onAbort: null };
      if (signal) {
        wait.onAbort = () => this._finish(wait);
        signal.addEventListener('abort', wait.onAbort, { once: true });
      }
      this._waits.push(wait);
    });
  }

  /**
   * Move the clock forward by `ms` of ticker time, scaled by
   * {@link timeScale}: tweens advance, waits count down, then the frame
   * listeners run. Nothing moves while paused. A clock built with a ticker
   * (every reel set's is) calls this each frame itself: call it only on a
   * clock you built without one, or time runs twice as fast.
   */
  advance(ms: number): void {
    if (this._paused || this._destroyed || !(ms > 0)) return;
    const clockMs = ms * this._scale;
    const seconds = clockMs / 1000;
    const frameId = ++this._frame;
    this._iterating = true;
    try {
      // Bounded by the length at the start: what a callback adds starts next
      // frame. A callback can destroy the clock, which empties the arrays, so
      // every loop also stops once that happens.
      const anims = this._anims;
      for (let i = 0, n = anims.length; i < n && !this._destroyed; i++) {
        const anim = anims[i]!;
        if (anim._owner !== this || anim._bornFrame === frameId) continue;
        // A throw from a callback must not leave this frame: out of a Pixi
        // ticker listener it stops the ticker for good. Report it, stop that
        // animation (so it does not throw every frame), and run the rest.
        try {
          anim._advance(seconds);
        } catch (error) {
          anim.kill();
          noticeError('tween-callback-threw', 'a tween callback threw; the tween was stopped and the clock carried on:', error);
        }
      }
      const waits = this._waits;
      for (let i = 0, n = waits.length; i < n && !this._destroyed; i++) {
        const wait = waits[i]!;
        if (wait.done) continue;
        wait.remaining -= clockMs;
        if (wait.remaining <= 0) this._finish(wait);
      }
      const frames = this._frameListeners;
      for (let i = 0, n = frames.length; i < n && !this._destroyed; i++) {
        const frame = frames[i]!;
        if (!frame.live) continue;
        try {
          frame.fn(clockMs);
        } catch (error) {
          noticeError('clock-frame-threw', 'a per-frame update on the clock threw; the clock carried on:', error);
        }
      }
    } finally {
      this._iterating = false;
      this._compact();
    }
  }

  /**
   * @internal Run `listener` every frame time moves, after the tweens and
   * waits, with the frame's delta in clock milliseconds. Returns the function
   * that removes it.
   */
  _onFrame(listener: (deltaMs: number) => void): () => void {
    const entry: FrameListener = { fn: listener, live: true };
    this._frameListeners.push(entry);
    return () => {
      if (!entry.live) return;
      entry.live = false;
      this._framesDirty = true;
      this._compact();
    };
  }

  /** How many tweens, timelines and delayed calls are running on this clock. */
  get activeAnimations(): number {
    let count = 0;
    for (const anim of this._anims) if (anim._owner === this) count++;
    return count;
  }

  /** How many {@link wait}s are still counting down. */
  get pendingWaits(): number {
    let count = 0;
    for (const wait of this._waits) if (!wait.done) count++;
    return count;
  }

  /** Hear every pause, resume and time-scale change. Returns the function that unsubscribes. */
  subscribe(listener: (state: ClockState) => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /**
   * Resolves every pending wait, kills every tween still on the clock (only
   * `onInterrupt` fires) and stops listening to the ticker.
   */
  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._tickerRef?.destroy();
    this._parentOff?.();
    this._parentOff = null;
    for (const off of [...this._visibilityOffs]) off();
    for (const wait of this._waits.slice()) this._finish(wait);
    for (const anim of this._anims.slice()) {
      if (anim._owner === this) {
        try {
          anim.kill();
        } catch (error) {
          noticeError('tween-callback-threw', 'an onInterrupt callback threw while the clock was destroyed:', error);
        }
      }
      if (anim._listedOn === this) anim._listedOn = null;
    }
    this._anims.length = 0;
    this._waits.length = 0;
    this._frameListeners.length = 0;
    this._listeners.clear();
  }

  /** @internal An animation on this clock completed, was killed or moved onto a timeline. */
  _remove(animation: Animation): void {
    if (animation._owner !== this) return;
    animation._owner = null;
    this._animsDirty = true;
  }

  /**
   * @internal A delayed call for the engine's own step waits, taken from the
   * calls this clock has already finished with. Only for callers that drop
   * the call once it completes or is killed: the next wait reuses it.
   */
  _call(seconds: number, fn: () => void): Animation {
    const spare = this._spareCalls;
    for (let i = 0; i < spare.length; i++) {
      const call = spare[i]!;
      if (call._owner === null) {
        call._reuse(fn, seconds);
        return this._own(call);
      }
    }
    const call = newCall(fn, seconds);
    if (spare.length < SPARE_CALLS) spare.push(call);
    return this._own(call);
  }

  /** @internal Run an animation the engine built itself (a cascade track) on this clock. */
  _run<T extends Animation>(animation: T): T {
    return this._own(animation);
  }

  /**
   * A tween with no length and no delay is applied, and its callbacks fired,
   * as it is made, as GSAP does: `duration: 0` works as a set, with no frame
   * of the old value in between.
   */
  private _ownTween(tween: Tween): Tween {
    this._own(tween);
    if (tween._instant()) tween._render(0);
    return tween;
  }

  private _own<T extends Animation>(animation: T): T {
    if (this._destroyed) {
      // A tween made on a destroyed clock would never move; say so instead of stalling.
      throw new Error('ReelClock: cannot make a tween on a destroyed clock (its reel set was destroyed).');
    }
    animation._owner = this;
    animation._bornFrame = this._frame;
    // A reused animation can still be listed here, finished or killed and not
    // swept yet: listing it twice would move it twice a frame.
    if (animation._listedOn !== this) {
      animation._listedOn = this;
      this._anims.push(animation);
    }
    return animation;
  }

  private _finish(wait: Wait): void {
    if (wait.done) return;
    wait.done = true;
    if (wait.onAbort) wait.signal?.removeEventListener('abort', wait.onAbort);
    wait.onAbort = null;
    this._waitsDirty = true;
    wait.resolve();
  }

  /** Sweep finished entries out, unless a frame is iterating the arrays. */
  private _compact(): void {
    if (this._iterating) return;
    // Three plain loops rather than one sweep with a predicate: the predicate
    // would be a closure made on every compact.
    if (this._animsDirty) {
      this._animsDirty = false;
      const list = this._anims;
      let j = 0;
      for (let i = 0; i < list.length; i++) {
        const item = list[i]!;
        if (item._owner === this) list[j++] = item;
        else if (item._listedOn === this) item._listedOn = null;
      }
      list.length = j;
    }
    if (this._waitsDirty) {
      this._waitsDirty = false;
      const list = this._waits;
      let j = 0;
      for (let i = 0; i < list.length; i++) {
        const item = list[i]!;
        if (!item.done) list[j++] = item;
      }
      list.length = j;
    }
    if (this._framesDirty) {
      this._framesDirty = false;
      const list = this._frameListeners;
      let j = 0;
      for (let i = 0; i < list.length; i++) {
        const item = list[i]!;
        if (item.live) list[j++] = item;
      }
      list.length = j;
    }
  }

  private _notify(): void {
    const state = this.state;
    for (const listener of [...this._listeners]) listener(state);
  }
}
