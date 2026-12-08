import type { gsap } from 'gsap';
import type { Gsap } from './gsap.js';
import type { Disposable } from './Disposable.js';

type Animation = gsap.core.Animation;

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

/** gsap namespace methods that create a top-level animation the clock adopts. */
const CREATORS = ['to', 'from', 'fromTo', 'timeline', 'delayedCall'] as const;

/**
 * One time source for a reel set: pause, resume and time scale apply to
 * everything the set animates.
 *
 * A reel set runs on three kinds of time: the ticker's frame delta (strip
 * motion, phase timing), gsap tweens (bounces, nudges, cascades, symbol
 * animations) and plain waits (stop stagger, tumble holds, win presentation
 * pauses). The clock owns all three:
 *
 *   - the ticker delta goes through {@link delta},
 *   - every tween made with {@link gsap} (the set's own gsap, which is what
 *     `reel.gsap`, a phase's `ctx.gsap` and a symbol's `this.gsap` are) is
 *     adopted, and a tween made elsewhere can be handed to {@link adopt},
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
export class ReelClock implements Disposable {
  /** The set's gsap: the instance it was built with, with every new tween adopted by this clock. */
  readonly gsap: Gsap;

  private _scale = 1;
  private _paused = false;
  private _destroyed = false;
  private readonly _anims = new Set<Animation>();
  /** Animations this clock paused, so `resume()` leaves alone any a game paused itself. */
  private readonly _pausedByClock = new Set<Animation>();
  private readonly _waits = new Set<Wait>();
  private readonly _listeners = new Set<(state: ClockState) => void>();
  private _adoptedSinceSweep = 0;

  constructor(base: Gsap) {
    this.gsap = clockedGsap(base, this);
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
    const ratio = value / this._scale;
    this._sweep();
    for (const anim of this._anims) anim.timeScale(anim.timeScale() * ratio);
    if (!this._paused) for (const w of this._waits) this._suspend(w);
    this._scale = value;
    if (!this._paused) for (const w of this._waits) this._arm(w);
    this._notify();
  }

  /** Stop time. Returns `false` when the clock was already paused. */
  pause(): boolean {
    if (this._paused || this._destroyed) return false;
    this._paused = true;
    this._sweep();
    for (const anim of this._anims) {
      if (!anim.paused()) {
        anim.pause();
        this._pausedByClock.add(anim);
      }
    }
    for (const w of this._waits) this._suspend(w);
    this._notify();
    return true;
  }

  /** Start time again. Returns `false` when the clock was not paused. */
  resume(): boolean {
    if (!this._paused || this._destroyed) return false;
    this._paused = false;
    for (const anim of this._pausedByClock) {
      if (isAlive(anim)) anim.resume();
    }
    this._pausedByClock.clear();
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
   * Put a gsap animation on this clock: it takes the clock's time scale now,
   * follows later changes, and pauses with it. Tweens made through
   * {@link gsap} are adopted already; this is for one made with another gsap
   * reference. Returns the animation.
   */
  adopt<T>(animation: T): T {
    if (this._destroyed || !isAnimation(animation)) return animation;
    if (this._scale !== 1) animation.timeScale(animation.timeScale() * this._scale);
    if (this._paused && !animation.paused()) {
      animation.pause();
      this._pausedByClock.add(animation);
    }
    this._anims.add(animation);
    if (++this._adoptedSinceSweep >= 64) this._sweep();
    return animation;
  }

  /** Hear every pause, resume and time-scale change. Returns the function that unsubscribes. */
  subscribe(listener: (state: ClockState) => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /** Resolves every pending wait and lets go of every animation; nothing is paused or resumed. */
  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const w of [...this._waits]) w.finish();
    this._anims.clear();
    this._pausedByClock.clear();
    this._listeners.clear();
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

  /** Forget animations that finished or were killed. */
  private _sweep(): void {
    this._adoptedSinceSweep = 0;
    for (const anim of this._anims) {
      if (isAlive(anim)) continue;
      this._anims.delete(anim);
      this._pausedByClock.delete(anim);
    }
  }

  private _notify(): void {
    const state = this.state;
    for (const listener of [...this._listeners]) listener(state);
  }
}

function isAnimation(value: unknown): value is Animation {
  const a = value as Partial<Animation> | null;
  return (
    !!a &&
    typeof a.timeScale === 'function' &&
    typeof a.pause === 'function' &&
    typeof a.paused === 'function' &&
    typeof a.resume === 'function' &&
    typeof a.totalProgress === 'function'
  );
}

/** Still on a timeline and not finished. gsap unparents an animation when it completes or is killed. */
function isAlive(anim: Animation): boolean {
  return !!anim.parent && anim.totalProgress() < 1;
}

/**
 * The set's gsap: everything delegates to `base`, and the namespace methods
 * that create a top-level animation hand it to the clock on the way out.
 * Children added to a timeline ride on their parent, so only the top level
 * needs adopting.
 */
function clockedGsap(base: Gsap, clock: ReelClock): Gsap {
  const clocked = Object.create(base) as Gsap;
  for (const name of CREATORS) {
    const create = base[name] as unknown;
    if (typeof create !== 'function') continue;
    Object.defineProperty(clocked, name, {
      value: (...args: unknown[]) => clock.adopt((create as (...a: unknown[]) => unknown).apply(base, args)),
      writable: true,
      configurable: true,
    });
  }
  return clocked;
}
