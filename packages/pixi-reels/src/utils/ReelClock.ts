import type { Ticker } from 'pixi.js';
import type { Disposable } from './Disposable.js';
import { TickerRef } from './TickerRef.js';
import { Timeline, Tween, type Animation, type AnimationOwner, type TimelineVars, type Tweener, type TweenVars } from './tween.js';

/** A clock's state, as {@link ReelClock.subscribe} listeners and symbols read it. */
export interface ClockState {
  readonly paused: boolean;
  readonly timeScale: number;
}

interface Wait {
  /** Clock milliseconds still to run. */
  remaining: number;
  /** `Date.now()` when the running timer was armed. */
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  finish: () => void;
}

/**
 * One time source for a reel set: pause, resume and time scale apply to
 * everything the set animates.
 *
 * A reel set runs on three kinds of time: the ticker's frame delta (strip
 * motion, phase timing), tweens (bounces, nudges, cascades, symbol
 * animations) and plain waits (stop stagger, tumble holds, win presentation
 * pauses). The clock owns all three:
 *
 *   - the ticker delta goes through {@link delta},
 *   - every tween made with {@link tweens} (which is what `reel.tweens`, a
 *     phase's `ctx.tweens` and a symbol's `this.tweens` are) runs on the
 *     clock, advanced by the set's ticker,
 *   - waits go through {@link wait}.
 *
 * Time stops when the clock is paused and runs `timeScale` times as fast
 * otherwise. A hidden browser tab stops the ticker but not timers; pausing
 * on `visibilitychange` keeps the three in step.
 *
 * ```ts
 * document.addEventListener('visibilitychange', () => {
 *   if (document.hidden) reelSet.pause();
 *   else reelSet.resume();
 * });
 * reelSet.timeScale = 0.25; // slow motion, for a review of the feel
 * ```
 */
export class ReelClock implements Disposable, AnimationOwner {
  /** Makes tweens, timelines and delayed calls that run on this clock. */
  readonly tweens: Tweener;

  private _scale = 1;
  private _paused = false;
  private _destroyed = false;
  private readonly _anims = new Set<Animation>();
  private readonly _waits = new Set<Wait>();
  private readonly _listeners = new Set<(state: ClockState) => void>();
  private readonly _frameListeners = new Set<() => void>();
  private readonly _tickerRef: TickerRef | null;

  /**
   * @param ticker - Advances the clock's tweens every frame (a reel set
   *   passes its own). Without one, call {@link advance} yourself.
   */
  constructor(ticker?: Ticker) {
    this.tweens = {
      to: (target: object, vars: TweenVars) => this._own(new Tween(target, vars)),
      fromTo: (target: object, from: Record<string, unknown>, to: TweenVars) => this._own(new Tween(target, to, from)),
      timeline: (vars?: TimelineVars) => this._own(new Timeline(vars)),
      delayedCall: <A extends unknown[]>(seconds: number, callback: (...args: A) => void, params?: A) => {
        const args = (params ?? []) as A;
        return this._own(new Tween(null, { duration: 0, delay: seconds, onComplete: () => callback(...args) }));
      },
      killTweensOf: (target: object | readonly object[]) => {
        const targets = Array.isArray(target) ? target : [target];
        for (const t of targets) for (const anim of [...this._anims]) anim._killTweensOf(t);
      },
    };
    this._tickerRef = ticker ? new TickerRef(ticker) : null;
    this._tickerRef?.add((t) => this.advance(t.deltaMS));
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

  get isDestroyed(): boolean {
    return this._destroyed;
  }

  /** The current state, for a listener or a symbol that drives its own animation. */
  get state(): ClockState {
    return { paused: this._paused, timeScale: this._scale };
  }

  /**
   * Run time `value` times as fast: `0.5` is half speed, `2` double. Applies
   * at once, to tweens and waits already running. Throws on anything but a
   * finite number above zero (pause for zero).
   */
  setTimeScale(value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`ReelClock.timeScale must be a finite number above 0 (use pause() to stop time), got ${String(value)}.`);
    }
    if (value === this._scale || this._destroyed) return;
    if (!this._paused) for (const w of this._waits) this._suspend(w);
    this._scale = value;
    if (!this._paused) for (const w of this._waits) this._arm(w);
    this._notify();
  }

  /** Stop time. Returns `false` when the clock was already paused. */
  pause(): boolean {
    if (this._paused || this._destroyed) return false;
    this._paused = true;
    for (const w of this._waits) this._suspend(w);
    this._notify();
    return true;
  }

  /** Start time again. Returns `false` when the clock was not paused. */
  resume(): boolean {
    if (!this._paused || this._destroyed) return false;
    this._paused = false;
    for (const w of this._waits) this._arm(w);
    this._notify();
    return true;
  }

  /** A ticker delta in clock time: `0` while paused, scaled otherwise. */
  delta(ms: number): number {
    return this._paused ? 0 : ms * this._scale;
  }

  /**
   * Resolve after `ms` of clock time. Resolves early when `signal` aborts
   * (callers that need the abort tell it apart by reading the signal), and
   * when the clock is destroyed.
   */
  wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (!(ms > 0) || signal?.aborted || this._destroyed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const onAbort = (): void => wait.finish();
      const wait: Wait = {
        remaining: ms,
        startedAt: 0,
        timer: null,
        finish: () => {
          if (!this._waits.delete(wait)) return;
          if (wait.timer !== null) clearTimeout(wait.timer);
          wait.timer = null;
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      this._waits.add(wait);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (!this._paused) this._arm(wait);
    });
  }

  /**
   * Move every tween on this clock forward by `ms` of ticker time, scaled by
   * {@link timeScale}; nothing moves while paused. A clock built with a
   * ticker (every reel set's is) calls this each frame itself: call it only
   * on a clock you built without one, or tweens run twice as fast.
   */
  advance(ms: number): void {
    if (this._paused || this._destroyed || !(ms > 0)) return;
    const seconds = (ms * this._scale) / 1000;
    for (const anim of [...this._anims]) anim._advance(seconds);
    for (const listener of [...this._frameListeners]) listener();
  }

  /**
   * @internal Run `listener` after the clock's tweens move, every frame time
   * moves. Returns the function that removes it.
   */
  _onFrame(listener: () => void): () => void {
    this._frameListeners.add(listener);
    return () => {
      this._frameListeners.delete(listener);
    };
  }

  /** How many tweens, timelines and delayed calls are running on this clock. */
  get activeAnimations(): number {
    return this._anims.size;
  }

  /** Hear every pause, resume and time-scale change. Returns the function that unsubscribes. */
  subscribe(listener: (state: ClockState) => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /**
   * Resolves every pending wait, kills every tween still on the clock (no
   * callback fires) and stops listening to the ticker.
   */
  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._tickerRef?.destroy();
    for (const w of [...this._waits]) w.finish();
    for (const anim of [...this._anims]) anim.kill();
    this._anims.clear();
    this._listeners.clear();
    this._frameListeners.clear();
  }

  /** @internal An animation on this clock completed or was killed. */
  _remove(animation: Animation): void {
    this._anims.delete(animation);
  }

  private _own<T extends Animation>(animation: T): T {
    if (this._destroyed) {
      // A tween made on a destroyed clock would never move; say so instead of stalling.
      throw new Error('ReelClock: cannot make a tween on a destroyed clock (its reel set was destroyed).');
    }
    animation._owner = this;
    this._anims.add(animation);
    return animation;
  }

  private _arm(wait: Wait): void {
    if (wait.timer !== null) return;
    wait.startedAt = Date.now();
    wait.timer = setTimeout(wait.finish, wait.remaining / this._scale);
  }

  private _suspend(wait: Wait): void {
    if (wait.timer === null) return;
    clearTimeout(wait.timer);
    wait.timer = null;
    wait.remaining = Math.max(0, wait.remaining - (Date.now() - wait.startedAt) * this._scale);
  }

  private _notify(): void {
    const state = this.state;
    for (const listener of [...this._listeners]) listener(state);
  }
}
