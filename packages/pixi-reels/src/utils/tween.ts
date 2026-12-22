import { bakeEase, EASE_TABLE_SIZE, type Ease, type EaseFunction } from './ease.js';

/** Callbacks an animation fires, for {@link Animation.eventCallback}. */
export type AnimationEvent = 'onStart' | 'onUpdate' | 'onComplete' | 'onInterrupt';

/** What every animation takes. Times are in seconds. */
export interface AnimationVars {
  /** Seconds to wait before starting. Default `0`. */
  delay?: number;
  /** Start paused; {@link Animation.resume} plays it. */
  paused?: boolean;
  onStart?: () => void;
  onUpdate?: () => void;
  onComplete?: () => void;
  /**
   * Fires when it is killed before it completes (by `kill()`,
   * `killTweensOf()`, its timeline's kill, or its clock's destroy), as
   * GSAP's does. Settle what waits on the animation here: a killed
   * animation's own promise never settles.
   */
  onInterrupt?: () => void;
}

/**
 * A tween's settings and the properties it moves. Every key that is not a
 * setting is a property of the target: a number to tween to, or a
 * `'+=n'` / `'-=n'` string relative to where the property starts.
 */
export interface TweenVars extends AnimationVars {
  /** Seconds one play takes. Default `0.5`. */
  duration?: number;
  /** Default `'power1.out'`. */
  ease?: Ease;
  /** Extra plays after the first; `-1` repeats forever. Default `0`. */
  repeat?: number;
  /** Play every other repeat backwards. */
  yoyo?: boolean;
  [property: string]: unknown;
}

/** Settings of a {@link Timeline}. */
export type TimelineVars = AnimationVars;

/**
 * Where a child goes on a {@link Timeline}: seconds from its start, or
 * `'<'` (where the last child starts), `'>'` (where it ends), either with
 * `+=n` / `-=n`, or `'+=n'` / `'-=n'` from the timeline's current end.
 * Leave it out to append.
 */
export type TimelinePosition = number | string;

/** The tween factory a reel set's clock hands out as `reel.tweens`, `ctx.tweens` and a symbol's `this.tweens`. */
export interface Tweener {
  /** Tween `target`'s properties to the values in `vars`. */
  to(target: object, vars: TweenVars): Tween;
  /** Set `from`'s values on `target` now, then tween them to `to`'s. */
  fromTo(target: object, from: Record<string, unknown>, to: TweenVars): Tween;
  /** An empty timeline to sequence tweens and calls on. */
  timeline(vars?: TimelineVars): Timeline;
  /** Call `callback` after `seconds`. Kill the returned animation to cancel it. */
  delayedCall<A extends unknown[]>(seconds: number, callback: (...args: A) => void, params?: A): Animation;
  /** Kill every tween on this clock that moves `target` (or any object in a list of them), timeline children included. */
  killTweensOf(target: object | readonly object[]): void;
}

/** Is `key` a setting of a tween rather than a property it moves? */
function isSetting(key: string): boolean {
  switch (key) {
    case 'duration':
    case 'delay':
    case 'ease':
    case 'repeat':
    case 'yoyo':
    case 'paused':
    case 'onStart':
    case 'onUpdate':
    case 'onComplete':
    case 'onInterrupt':
      return true;
    default:
      return false;
  }
}

/** What owns an animation: a clock's top level or a timeline. */
export interface AnimationOwner {
  /** @internal */ _remove(animation: Animation): void;
}

/**
 * A tween or a timeline, run on a reel set's clock. Time only moves
 * forward: an animation plays, can be paused, sped up, jumped to its end with
 * `progress(1)`, or killed. It is a thenable that settles when it completes;
 * a killed one never settles.
 *
 * Not for subclassing: the methods the clock calls are internal and left
 * out of the published types, so a subclass would compile and then fail at
 * run time. Make one through a {@link Tweener}.
 */
export abstract class Animation {
  /** @internal */ _owner: AnimationOwner | null = null;
  /** @internal Local time in seconds, delay included. */
  _time = 0;
  /** @internal Where it starts on the timeline that owns it, in seconds. */
  _slot = 0;
  /**
   * @internal The clock whose list still holds this animation. It outlives
   * `_owner`: a finished or killed entry stays listed until that clock sweeps
   * it, so a reused animation must not be listed a second time.
   */
  _listedOn: object | null = null;
  /** @internal The clock frame it was put on a clock in; it moves from the next one. */
  _bornFrame = -1;
  protected _delay: number;
  protected _scale = 1;
  protected _paused: boolean;
  protected _started = false;
  protected _done = false;
  protected _killed = false;
  protected _onStart: (() => void) | null;
  protected _onUpdate: (() => void) | null;
  protected _onComplete: (() => void) | null;
  protected _onInterrupt: (() => void) | null;
  private _promise: Promise<void> | null = null;
  private _resolve: (() => void) | null = null;

  /** `vars` is `null` for a bare animation that takes only a `delay`. */
  constructor(vars: AnimationVars | null, delay = vars?.delay ?? 0) {
    if (delay !== 0) {
      finite(delay, 'delay');
      if (delay < 0) throw new RangeError(`tween delay must be 0 or more seconds, got ${delay}.`);
    }
    this._delay = delay;
    this._paused = vars !== null && vars.paused === true;
    this._onStart = vars?.onStart ?? null;
    this._onUpdate = vars?.onUpdate ?? null;
    this._onComplete = vars?.onComplete ?? null;
    this._onInterrupt = vars?.onInterrupt ?? null;
  }

  /** Seconds one play takes. */
  abstract duration(): number;

  /** Seconds every play takes together, delay left out. */
  totalDuration(): number {
    return this.duration();
  }

  /** Seconds before it starts. */
  delay(): number {
    return this._delay;
  }

  /**
   * How far it has played, `0..1`. Set it to jump forward; the jump fires
   * every callback it passes, `onComplete` included at `1`. Throws on a
   * jump backwards: time on a clock only moves forward.
   */
  progress(): number;
  progress(value: number): this;
  progress(value?: number): number | this {
    const total = this.totalDuration();
    if (value === undefined) {
      if (this._done) return 1;
      if (!(total > 0)) return 0;
      return Math.min(1, Math.max(0, (this._time - this._delay) / total));
    }
    if (this._killed || this._done) return this;
    const target = this._delay + Math.min(1, Math.max(0, value)) * (Number.isFinite(total) ? total : 0);
    if (target < this._time) {
      throw new RangeError(`Animation.progress(${value}): an animation only moves forward.`);
    }
    // A jump to the end lands there even when the delay has not run out.
    this._render(value >= 1 ? Math.max(target, this._delay) : target);
    return this;
  }

  /** Same as {@link progress}; there is one clock and no reverse. */
  totalProgress(): number {
    return this.progress();
  }

  /**
   * How fast it plays: `2` is double speed. Set it to change speed mid-play.
   * Throws on a child of a timeline, which plays on its timeline's time: set
   * the timeline's instead.
   */
  timeScale(): number;
  timeScale(value: number): this;
  timeScale(value?: number): number | this {
    if (value === undefined) return this._scale;
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new RangeError(`Animation.timeScale must be a finite number above 0, got ${String(value)}.`);
    }
    if (value !== 1 && this._owner instanceof Timeline) throw onTimeline('timeScale()');
    this._scale = value;
    return this;
  }

  /** Stops it where it is. Throws on a child of a timeline: pause the timeline instead. */
  pause(): this {
    if (this._owner instanceof Timeline) throw onTimeline('pause()');
    this._paused = true;
    return this;
  }

  resume(): this {
    this._paused = false;
    return this;
  }

  /** Same as {@link resume}. */
  play(): this {
    return this.resume();
  }

  paused(): boolean {
    return this._paused;
  }

  /** Started, not finished, not paused, not killed. */
  isActive(): boolean {
    return this._started && !this._done && !this._paused && !this._killed;
  }

  /** `true` once it has played to its end. */
  isComplete(): boolean {
    return this._done;
  }

  /**
   * Read or replace one callback. Replacing `onComplete` replaces the one
   * `vars` gave; pass `null` to clear it.
   */
  eventCallback(type: AnimationEvent): (() => void) | undefined;
  eventCallback(type: AnimationEvent, callback: (() => void) | null): this;
  eventCallback(type: AnimationEvent, callback?: (() => void) | null): (() => void) | undefined | this {
    if (callback === undefined) {
      const current =
        type === 'onStart'
          ? this._onStart
          : type === 'onUpdate'
            ? this._onUpdate
            : type === 'onInterrupt'
              ? this._onInterrupt
              : this._onComplete;
      return current ?? undefined;
    }
    if (type === 'onStart') this._onStart = callback;
    else if (type === 'onUpdate') this._onUpdate = callback;
    else if (type === 'onInterrupt') this._onInterrupt = callback;
    else this._onComplete = callback;
    return this;
  }

  /**
   * Stop it where it is, for good. Its promise never settles; only
   * `onInterrupt` fires, and only if it had not completed.
   */
  kill(): this {
    if (this._killed) return this;
    this._killed = true;
    const interrupt = this._done ? null : this._onInterrupt;
    this._onStart = null;
    this._onUpdate = null;
    this._onComplete = null;
    this._onInterrupt = null;
    this._owner?._remove(this);
    this._owner = null;
    if (interrupt !== null) interrupt();
    return this;
  }

  /** `true` once {@link kill} ran. */
  isKilled(): boolean {
    return this._killed;
  }

  /** Settles when it completes. A killed animation never settles. */
  then<R1 = void, R2 = never>(
    onFulfilled?: ((value: void) => R1 | PromiseLike<R1>) | null,
    onRejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): Promise<R1 | R2> {
    if (!this._promise) {
      this._promise = new Promise<void>((resolve) => {
        this._resolve = resolve;
      });
      if (this._done) this._resolve!();
    }
    return this._promise.then(onFulfilled, onRejected);
  }

  /** @internal Advance by `seconds` of the owner's time. */
  _advance(seconds: number): void {
    if (this._paused || this._done || this._killed) return;
    this._render(this._time + seconds * this._scale);
  }

  /** @internal Render at local `time`, delay included. Forward only. */
  abstract _render(time: number): void;

  /** @internal Does this animation, or a child of it, move `target`? Kills what does. */
  abstract _killTweensOf(target: object): void;

  protected _start(): void {
    if (this._started) return;
    this._started = true;
    if (this._onStart !== null) this._onStart();
  }

  protected _complete(): void {
    if (this._done || this._killed) return;
    this._done = true;
    const onComplete = this._onComplete;
    if (this._owner !== null) this._owner._remove(this);
    // Settle even when onComplete throws: whatever awaits it still moves on.
    try {
      if (onComplete !== null) onComplete();
    } finally {
      this._settle();
    }
  }

  /** Back to a fresh, unstarted state, for an animation reused run after run. Only off every owner. */
  protected _rearm(): void {
    if (this._owner !== null) throw new Error('Animation: cannot rearm an animation that is still on a clock or timeline.');
    this._time = 0;
    this._slot = 0;
    this._delay = 0;
    this._scale = 1;
    this._paused = false;
    this._started = false;
    this._done = false;
    this._killed = false;
    this._onStart = null;
    this._onUpdate = null;
    this._onComplete = null;
    this._onInterrupt = null;
    this._promise = null;
    this._resolve = null;
  }

  /** Settle the promise of anyone awaiting it. */
  protected _settle(): void {
    if (this._resolve !== null) this._resolve();
  }
}

/** A property past the first that a tween moves. */
interface Track {
  target: Record<string, unknown>;
  key: string;
  from: number;
  to: number;
}

/**
 * One target's properties moved from where they are (or `from`) to `vars`.
 *
 * Built for the hot loop: the first property lives in fields of the tween
 * itself (most tweens move one: a main-axis position, an alpha), the ease is
 * a baked table, and a tween that plays once takes a path with no repeat
 * arithmetic.
 */
export class Tween extends Animation {
  private readonly _target: object | null;
  private readonly _targets: object[] | null;
  private readonly _vars: TweenVars;
  private readonly _from: Record<string, unknown> | null;
  private readonly _dur: number;
  private readonly _total: number;
  private readonly _repeat: number;
  private readonly _yoyo: boolean;
  private readonly _table: Float64Array | null;
  private readonly _ease: EaseFunction;
  // The first property, inline.
  private _o0: Record<string, unknown> | null = null;
  private _k0 = '';
  private _f0 = 0;
  private _t0 = 0;
  private _more: Track[] | null = null;

  /** @internal Build through a {@link Tweener} or a {@link Timeline}. */
  constructor(target: object | null, vars: TweenVars, from: Record<string, unknown> | null = null) {
    super(vars);
    if (target !== null && Array.isArray(target)) {
      this._target = null;
      this._targets = target.slice();
    } else {
      this._target = target;
      this._targets = null;
    }
    this._vars = vars;
    this._from = from;
    const duration = vars.duration ?? 0.5;
    if (duration !== 0.5) finite(duration, 'duration');
    this._dur = duration > 0 ? duration : 0;
    const repeat = vars.repeat ?? 0;
    if (repeat !== 0 && !(repeat === -1 || (Number.isInteger(repeat) && repeat > 0))) {
      throw new RangeError(`tween repeat must be -1 or a whole number of 0 or more, got ${String(vars.repeat)}.`);
    }
    if (repeat === -1 && this._dur === 0) {
      throw new RangeError('tween repeat -1 needs a duration above 0: a zero-length tween cannot loop.');
    }
    this._repeat = repeat;
    this._total = repeat === -1 ? Number.POSITIVE_INFINITY : this._dur * (repeat + 1);
    this._yoyo = vars.yoyo === true;
    const ease = bakeEase(vars.ease);
    this._table = ease.table;
    this._ease = ease.fn;
    // Check every end value now, not on the first frame: a throw there would
    // come out of the ticker and stop it.
    // The targets are checked too, so a misspelt key fails where it is written.
    for (const key in vars) {
      if (isSetting(key)) continue;
      checkEnd(key, vars[key]);
      if (from !== null && key in from) continue;
      if (this._target !== null) number((this._target as Record<string, unknown>)[key], key, this._target);
      else if (this._targets !== null) for (const t of this._targets) number((t as Record<string, unknown>)[key], key, t);
    }
    if (from) {
      // fromTo shows its start values at once, as GSAP's does.
      if (this._target !== null) applyFrom(this._target, from);
      else if (this._targets !== null) for (const t of this._targets) applyFrom(t, from);
    }
  }

  duration(): number {
    return this._dur;
  }

  override totalDuration(): number {
    return this._total;
  }

  /** @internal No length, no delay, not paused: done the moment it is made. */
  _instant(): boolean {
    return this._total === 0 && this._delay === 0 && !this._paused;
  }

  /** The objects this tween moves. */
  targets(): object[] {
    if (this._targets !== null) return this._targets.slice();
    return this._target === null ? [] : [this._target];
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    const t = time - this._delay;
    if (t < 0) return;
    if (!this._started) {
      this._init();
      this._start();
      if (this._killed) return;
    }
    const total = this._total;
    let ratio: number;
    if (t >= total) {
      ratio = this._yoyo && this._repeat % 2 === 1 ? this._eased(0) : this._eased(1);
    } else if (this._repeat === 0) {
      ratio = this._eased(t / this._dur);
    } else {
      const iteration = Math.floor(t / this._dur);
      const p = (t - iteration * this._dur) / this._dur;
      ratio = this._eased(this._yoyo && iteration % 2 === 1 ? 1 - p : p);
    }
    const o0 = this._o0;
    if (o0 !== null) {
      o0[this._k0] = ratio === 1 ? this._t0 : this._f0 + (this._t0 - this._f0) * ratio;
      const more = this._more;
      if (more !== null) {
        for (let i = 0; i < more.length; i++) {
          const track = more[i]!;
          track.target[track.key] = ratio === 1 ? track.to : track.from + (track.to - track.from) * ratio;
        }
      }
    }
    if (this._onUpdate !== null) this._onUpdate();
    if (t >= total) this._complete();
  }

  _killTweensOf(target: object): void {
    if (this._target === target || (this._targets !== null && this._targets.includes(target))) this.kill();
  }

  private _eased(p: number): number {
    const table = this._table;
    if (table === null) return this._ease(p);
    // Linear interpolation between baked samples; the spare last sample covers p === 1.
    const x = p * EASE_TABLE_SIZE;
    const i = x | 0;
    const a = table[i]!;
    return a + (table[i + 1]! - a) * (x - i);
  }

  private _init(): void {
    if (this._target !== null) this._track(this._target);
    else if (this._targets !== null) for (const t of this._targets) this._track(t);
  }

  private _track(target: object): void {
    const props = target as Record<string, unknown>;
    const vars = this._vars;
    const from = this._from;
    for (const key in vars) {
      if (isSetting(key)) continue;
      const end = vars[key];
      const start = from !== null && key in from ? number(from[key], key) : number(props[key], key, target);
      let to: number;
      if (typeof end === 'number' && !Number.isNaN(end)) {
        to = end;
      } else if (typeof end === 'string' && (end.startsWith('+=') || end.startsWith('-='))) {
        const delta = Number(end.slice(2));
        if (!Number.isFinite(delta)) throw new TypeError(`tween value for '${key}' is not a number: '${end}'.`);
        to = end.charCodeAt(0) === 43 ? start + delta : start - delta;
      } else {
        to = number(end, key);
      }
      if (this._o0 === null) {
        this._o0 = props;
        this._k0 = key;
        this._f0 = start;
        this._t0 = to;
      } else {
        (this._more ??= []).push({ target: props, key, from: start, to });
      }
    }
  }
}

/** Throws for an end value a tween cannot reach, with the settings it does take when the key looks like one. */
function checkEnd(key: string, end: unknown): void {
  if (typeof end === 'number' && !Number.isNaN(end)) return;
  if (typeof end === 'string' && (end.startsWith('+=') || end.startsWith('-='))) {
    if (Number.isFinite(Number(end.slice(2)))) return;
    throw new TypeError(`tween value for '${key}' is not a number: '${end}'.`);
  }
  throw new TypeError(
    `cannot tween '${key}' to ${JSON.stringify(end)}: tween values are numbers or '+=n' / '-=n'. ` +
      'The only settings a tween takes are duration, delay, ease, repeat, yoyo, paused, onStart, onUpdate, onComplete and onInterrupt.',
  );
}

function applyFrom(target: object, from: Record<string, unknown>): void {
  for (const key in from) (target as Record<string, unknown>)[key] = number(from[key], key);
}

/**
 * A callback at a point in time: what a delayed call and a timeline's
 * `call()` make. No properties, no ease, no settings object.
 */
class Call extends Animation {
  private _fn: ((...args: never[]) => void) | null;
  private _args: readonly unknown[] | null;

  constructor(fn: (...args: never[]) => void, args: readonly unknown[] | undefined, delay: number) {
    super(null, delay);
    this._fn = fn;
    this._args = args === undefined || args.length === 0 ? null : args;
  }

  duration(): number {
    return 0;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    if (time < this._delay) return;
    this._start();
    if (this._killed) return;
    const fn = this._fn!;
    const args = this._args;
    const onComplete = this._onComplete;
    this._fn = null;
    this._args = null;
    this._done = true;
    if (this._owner !== null) this._owner._remove(this);
    // As GSAP's: the callback is the call's completion, run before any onComplete.
    try {
      if (args === null) (fn as () => void)();
      else (fn as (...a: unknown[]) => void)(...args);
      if (onComplete !== null) onComplete();
    } finally {
      this._settle();
    }
  }

  override kill(): this {
    this._fn = null;
    this._args = null;
    return super.kill();
  }

  _killTweensOf(_target: object): void {}

  /** @internal Make a finished or killed call fire `fn` after `seconds`, as if new. */
  _reuse(fn: () => void, seconds: number): void {
    this._rearm();
    if (seconds !== 0) {
      finite(seconds, 'delay');
      if (seconds < 0) throw new RangeError(`tween delay must be 0 or more seconds, got ${seconds}.`);
    }
    this._delay = seconds;
    this._fn = fn;
  }
}

/** @internal A call the clock keeps and reuses, for the engine's own step waits. */
export type ReusableCall = Call;

/** @internal A bare call, for the clock's pool of step-wait timers. */
export function newCall(fn: () => void, seconds: number): Call {
  return new Call(fn, undefined, seconds);
}

/** @internal A delayed call, for {@link Tweener.delayedCall}. */
export function delayedCall<A extends unknown[]>(seconds: number, callback: (...args: A) => void, params?: A): Animation {
  return new Call(callback as unknown as (...args: never[]) => void, params, seconds);
}

/** Tweens and calls placed in time, played as one animation. */
export class Timeline extends Animation implements AnimationOwner {
  // Kept sorted by slot; equal slots keep the order they were added in.
  // Iterated in place: a child killed mid-render is swept out once the
  // render ends.
  private readonly _children: Animation[] = [];
  private _last: Animation | null = null;
  /** Children before this index have all finished: a render starts here. */
  private _head = 0;
  private _end = 0;
  private _endDirty = false;
  private _sweepDue = false;
  private _iterating = 0;

  /** @internal Build through a {@link Tweener}. */
  constructor(vars: TimelineVars = {}) {
    super(vars);
    for (const key in vars) {
      if (key === 'duration' || key === 'ease' || key === 'repeat' || key === 'yoyo' || !isSetting(key)) {
        throw new TypeError(
          `timeline() takes delay, paused, onStart, onUpdate, onComplete and onInterrupt; got ${Object.keys(vars).join(', ')}.`,
        );
      }
    }
  }

  /** Where the last child ends: the timeline's length. */
  duration(): number {
    if (this._endDirty) {
      this._endDirty = false;
      let end = 0;
      for (const child of this._children) {
        if (child._owner !== this) continue;
        const childEnd = child._slot + child.delay() + child.totalDuration();
        if (childEnd > end) end = childEnd;
      }
      this._end = end;
    }
    return this._end;
  }

  /** Add a tween of `target`. */
  to(target: object, vars: TweenVars, position?: TimelinePosition): this {
    return this.add(new Tween(target, vars), position);
  }

  /** Add a tween of `target` from `from`'s values to `to`'s. */
  fromTo(target: object, from: Record<string, unknown>, to: TweenVars, position?: TimelinePosition): this {
    return this.add(new Tween(target, to, from), position);
  }

  /** Call `callback` at `position`. */
  call<A extends unknown[]>(callback: (...args: A) => void, params?: A, position?: TimelinePosition): this {
    return this.add(new Call(callback as unknown as (...args: never[]) => void, params, 0), position);
  }

  /** Add an animation, or a callback, at `position`. */
  add(child: Animation | (() => void), position?: TimelinePosition): this {
    if (typeof child === 'function') return this.call(child, undefined, position);
    // A child plays on the timeline's time, so its own pause and speed would be ignored.
    if (child.paused()) throw onTimeline('paused');
    if (child.timeScale() !== 1) throw onTimeline('timeScale()');
    if (child._owner) child._owner._remove(child);
    const start = this._position(position);
    child._slot = start;
    child._owner = this;
    const children = this._children;
    const n = children.length;
    if (n === 0 || children[n - 1]!._slot <= start) {
      children.push(child);
    } else {
      // After every child that starts at or before `start`: equal slots keep insertion order.
      let lo = this._head;
      let hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (children[mid]!._slot <= start) lo = mid + 1;
        else hi = mid;
      }
      children.splice(lo, 0, child);
      // A child added before the finished head plays from where it was put.
      if (lo < this._head) this._head = lo;
    }
    this._last = child;
    const end = start + child.delay() + child.totalDuration();
    if (end > this._end) this._end = end;
    this._durationChanged();
    // A child added to a timeline already past its slot catches up on the next render.
    return this;
  }

  /** The animations on it, in time order. */
  getChildren(): Animation[] {
    const out: Animation[] = [];
    for (const child of this._children) if (child._owner === this) out.push(child);
    return out;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    const t = time - this._delay;
    if (t < 0) return;
    if (!this._started) {
      this._start();
      if (this._killed) return;
    }
    // A microsecond past the end: a child takes its slot and delay off this again,
    // and (0.7 + 0.1) - 0.7 is less than 0.1, so the exact end can leave it unfinished.
    const local = t < this.duration() ? t : this._end + 1e-6;
    const children = this._children;
    this._iterating++;
    try {
      // Bounded by the length at the start: a child a callback adds renders next frame.
      const n = children.length;
      let head = this._head;
      let leading = true;
      for (let i = head; i < n; i++) {
        if (this._killed) return;
        const child = children[i]!;
        // Children are sorted by slot and no delay is negative: none past here has started.
        if (child._slot > local) break;
        if (child._owner === this) child._render(local - child._slot);
        if (leading) {
          if (child._owner !== this || child.isComplete()) head = i + 1;
          else leading = false;
        }
      }
      this._head = head;
    } finally {
      this._iterating--;
      this._sweep();
    }
    if (this._killed) return;
    if (this._onUpdate !== null) this._onUpdate();
    if (t >= this.duration()) this._complete();
  }

  override kill(): this {
    if (this.isKilled()) return this;
    const children = this._children.splice(0);
    this._head = 0;
    super.kill();
    for (const child of children) {
      child._owner = null;
      child.kill();
    }
    return this;
  }

  _killTweensOf(target: object): void {
    const children = this._children;
    this._iterating++;
    try {
      for (let i = 0, n = children.length; i < n; i++) {
        const child = children[i]!;
        if (child._owner === this) child._killTweensOf(target);
      }
    } finally {
      this._iterating--;
      this._sweep();
    }
  }

  /** @internal */
  _remove(animation: Animation): void {
    // A finished child keeps its slot so the timeline's length holds; only a killed one leaves.
    if (!animation.isKilled() || animation._owner !== this) return;
    animation._owner = null;
    if (this._last === animation) this._last = null;
    this._endDirty = true;
    this._durationChanged();
    this._sweepDue = true;
    this._sweep();
  }

  /** A nested timeline's length changed: so may this one's, and its parent's. */
  private _durationChanged(): void {
    const owner = this._owner;
    if (owner instanceof Timeline) {
      owner._endDirty = true;
      owner._durationChanged();
    }
  }

  private _sweep(): void {
    if (!this._sweepDue || this._iterating > 0) return;
    this._sweepDue = false;
    const children = this._children;
    let j = 0;
    let head = this._head;
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (child._owner === this) children[j++] = child;
      else if (i < this._head) head--;
    }
    children.length = j;
    this._head = head < 0 ? 0 : head;
  }

  private _position(position: TimelinePosition | undefined): number {
    if (position === undefined) return this.duration();
    if (typeof position === 'number') return finite(position, 'position');
    const m = /^([<>])?(?:([+-])=(-?[\d.]+))?$/.exec(position.trim());
    if (!m || (!m[1] && !m[2])) {
      throw new TypeError(
        `timeline position '${position}' is not supported: use seconds, '<', '>', '<+=n', '>-=n', '+=n' or '-=n'.`,
      );
    }
    const [, anchor, sign, amount] = m;
    const last = this._last;
    let base: number;
    if (anchor === '<') base = last ? last._slot + last.delay() : 0;
    else if (anchor === '>') base = last ? last._slot + last.delay() + last.totalDuration() : 0;
    else base = this.duration();
    const offset = sign ? Number(amount) * (sign === '-' ? -1 : 1) : 0;
    return base + finite(offset, 'position');
  }
}

function onTimeline(what: string): Error {
  return new Error(
    `a tween on a timeline plays on the timeline's time, so its own ${what} would be ignored: ` +
      'pause or time-scale the timeline, or run the tween on the clock.',
  );
}

function finite(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`tween ${name} must be a finite number of seconds, got ${String(value)}.`);
  }
  return value;
}

function number(value: unknown, key: string, target?: object): number {
  if (typeof value === 'number' && !Number.isNaN(value)) return value;
  throw new TypeError(
    target
      ? `cannot tween '${key}': the target's value is ${typeof value}, not a number.`
      : `cannot tween '${key}' to ${JSON.stringify(value)}: tween values are numbers or '+=n' / '-=n'.`,
  );
}
