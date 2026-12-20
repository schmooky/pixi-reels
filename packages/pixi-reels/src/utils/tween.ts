import { resolveEase, type Ease, type EaseFunction } from './ease.js';

/** Callbacks an animation fires, for {@link Animation.eventCallback}. */
export type AnimationEvent = 'onStart' | 'onUpdate' | 'onComplete';

/** What every animation takes. Times are in seconds. */
export interface AnimationVars {
  /** Seconds to wait before starting. Default `0`. */
  delay?: number;
  /** Start paused; {@link Animation.resume} plays it. */
  paused?: boolean;
  onStart?: () => void;
  onUpdate?: () => void;
  onComplete?: () => void;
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
  /** Call `callback` after `seconds`. Kill the returned tween to cancel it. */
  delayedCall<A extends unknown[]>(seconds: number, callback: (...args: A) => void, params?: A): Tween;
  /** Kill every tween on this clock that moves `target` (or any object in a list of them), timeline children included. */
  killTweensOf(target: object | readonly object[]): void;
}

const SETTINGS = new Set(['duration', 'delay', 'ease', 'repeat', 'yoyo', 'paused', 'onStart', 'onUpdate', 'onComplete']);

/** What owns an animation: a clock's top level or a timeline. */
export interface AnimationOwner {
  /** @internal */ _remove(animation: Animation): void;
}

/**
 * A tween or a timeline, run on a reel set's clock. Time only moves
 * forward: an animation plays, can be paused, sped up, jumped to its end with
 * `progress(1)`, or killed. It is a thenable that settles when it completes;
 * a killed one never settles.
 */
export abstract class Animation {
  /** @internal */ _owner: AnimationOwner | null = null;
  /** @internal Local time in seconds, delay included. */
  _time = 0;
  protected _delay: number;
  protected _scale = 1;
  protected _paused: boolean;
  protected _started = false;
  protected _done = false;
  protected _killed = false;
  protected _callbacks: Partial<Record<AnimationEvent, () => void>> = {};
  private _promise: Promise<void> | null = null;
  private _resolve: (() => void) | null = null;

  constructor(vars: AnimationVars) {
    this._delay = finite(vars.delay ?? 0, 'delay');
    this._paused = vars.paused === true;
    if (vars.onStart) this._callbacks.onStart = vars.onStart;
    if (vars.onUpdate) this._callbacks.onUpdate = vars.onUpdate;
    if (vars.onComplete) this._callbacks.onComplete = vars.onComplete;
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

  /** How fast it plays: `2` is double speed. Set it to change speed mid-play. */
  timeScale(): number;
  timeScale(value: number): this;
  timeScale(value?: number): number | this {
    if (value === undefined) return this._scale;
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new RangeError(`Animation.timeScale must be a finite number above 0, got ${String(value)}.`);
    }
    this._scale = value;
    return this;
  }

  pause(): this {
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
    if (callback === undefined) return this._callbacks[type];
    if (callback === null) delete this._callbacks[type];
    else this._callbacks[type] = callback;
    return this;
  }

  /** Stop it where it is, for good. No callback fires and its promise never settles. */
  kill(): this {
    if (this._killed) return this;
    this._killed = true;
    this._callbacks = {};
    this._owner?._remove(this);
    this._owner = null;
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
    this._callbacks.onStart?.();
  }

  protected _complete(): void {
    if (this._done || this._killed) return;
    this._done = true;
    const onComplete = this._callbacks.onComplete;
    this._owner?._remove(this);
    onComplete?.();
    this._resolve?.();
  }
}

interface Track {
  target: Record<string, unknown>;
  key: string;
  from: number;
  to: number;
}

/** One target's properties moved from where they are (or `from`) to `vars`. */
export class Tween extends Animation {
  private readonly _targets: object[];
  private readonly _vars: TweenVars;
  private readonly _from: Record<string, unknown> | null;
  private readonly _dur: number;
  private readonly _repeat: number;
  private readonly _yoyo: boolean;
  private readonly _ease: EaseFunction;
  private _tracks: Track[] | null = null;

  /** @internal Build through a {@link Tweener} or a {@link Timeline}. */
  constructor(target: object | null, vars: TweenVars, from: Record<string, unknown> | null = null) {
    super(vars);
    this._targets = target === null ? [] : Array.isArray(target) ? [...target] : [target];
    this._vars = vars;
    this._from = from;
    this._dur = Math.max(0, finite(vars.duration ?? 0.5, 'duration'));
    this._repeat = vars.repeat ?? 0;
    if (!(this._repeat === -1 || (Number.isInteger(this._repeat) && this._repeat >= 0))) {
      throw new RangeError(`tween repeat must be -1 or a whole number of 0 or more, got ${String(vars.repeat)}.`);
    }
    this._yoyo = vars.yoyo === true;
    this._ease = resolveEase(vars.ease);
    if (from) {
      // fromTo shows its start values at once, as GSAP's does.
      for (const t of this._targets) {
        for (const [key, value] of Object.entries(from)) {
          (t as Record<string, unknown>)[key] = number(value, key);
        }
      }
    }
  }

  duration(): number {
    return this._dur;
  }

  override totalDuration(): number {
    return this._repeat === -1 ? Number.POSITIVE_INFINITY : this._dur * (this._repeat + 1);
  }

  /** The objects this tween moves. */
  targets(): object[] {
    return [...this._targets];
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    const t = time - this._delay;
    if (t < 0) return;
    if (!this._started) {
      this._tracks = this._init();
      this._start();
      if (this._killed) return;
    }
    const total = this.totalDuration();
    if (this._dur === 0) {
      this._apply(this._yoyo && this._repeat % 2 === 1 ? 0 : 1);
    } else {
      const clamped = Math.min(t, total);
      let iteration = Math.floor(clamped / this._dur);
      let local = clamped - iteration * this._dur;
      if (clamped >= total) {
        iteration = this._repeat;
        local = this._dur;
      }
      const forward = !(this._yoyo && iteration % 2 === 1);
      const p = local / this._dur;
      this._apply(this._ease(forward ? p : 1 - p));
    }
    this._callbacks.onUpdate?.();
    if (t >= total) this._complete();
  }

  _killTweensOf(target: object): void {
    if (this._targets.includes(target)) this.kill();
  }

  private _init(): Track[] {
    const tracks: Track[] = [];
    for (const target of this._targets) {
      const props = target as Record<string, unknown>;
      for (const [key, end] of Object.entries(this._vars)) {
        if (SETTINGS.has(key)) continue;
        const from = this._from && key in this._from ? number(this._from[key], key) : number(props[key], key, target);
        let to: number;
        if (typeof end === 'string' && /^[+-]=/.test(end)) {
          const delta = Number(end.slice(2));
          if (!Number.isFinite(delta)) throw new TypeError(`tween value for '${key}' is not a number: '${end}'.`);
          to = end[0] === '+' ? from + delta : from - delta;
        } else {
          to = number(end, key);
        }
        tracks.push({ target: props, key, from, to });
      }
    }
    return tracks;
  }

  private _apply(ratio: number): void {
    for (const track of this._tracks!) {
      track.target[track.key] = ratio === 1 ? track.to : track.from + (track.to - track.from) * ratio;
    }
  }
}

interface Child {
  animation: Animation;
  start: number;
  order: number;
}

/** Tweens and calls placed in time, played as one animation. */
export class Timeline extends Animation implements AnimationOwner {
  // Kept sorted by start, then insertion order. Iterated in place: a child
  // killed mid-render is swept out once the render ends.
  private readonly _children: Child[] = [];
  private _last: Child | null = null;
  private _order = 0;
  private _end = 0;
  private _endDirty = false;
  private _sweepDue = false;
  private _iterating = 0;

  /** @internal Build through a {@link Tweener}. */
  constructor(vars: TimelineVars = {}) {
    super(vars);
    const extra = Object.keys(vars).filter((k) => !SETTINGS.has(k) || k === 'duration' || k === 'ease');
    if (extra.length > 0 || 'repeat' in vars || 'yoyo' in vars) {
      throw new TypeError(
        `timeline() takes delay, paused, onStart, onUpdate and onComplete; got ${Object.keys(vars).join(', ')}.`,
      );
    }
  }

  /** Where the last child ends: the timeline's length. */
  duration(): number {
    if (this._endDirty) {
      this._endDirty = false;
      let end = 0;
      for (const child of this._children) {
        if (child.animation._owner !== this) continue;
        end = Math.max(end, child.start + child.animation.delay() + child.animation.totalDuration());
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
    const args = (params ?? []) as A;
    return this.add(new Tween(null, { duration: 0, onComplete: () => callback(...args) }), position);
  }

  /** Add an animation, or a callback, at `position`. */
  add(child: Animation | (() => void), position?: TimelinePosition): this {
    if (typeof child === 'function') return this.call(child, [], position);
    if (child._owner) child._owner._remove(child);
    const start = this._position(position);
    const entry: Child = { animation: child, start, order: this._order++ };
    child._owner = this;
    const children = this._children;
    const n = children.length;
    if (n === 0 || children[n - 1]!.start <= start) {
      children.push(entry);
    } else {
      // After every child that starts at or before `start`: equal starts keep insertion order.
      let lo = 0;
      let hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (children[mid]!.start <= start) lo = mid + 1;
        else hi = mid;
      }
      children.splice(lo, 0, entry);
    }
    this._last = entry;
    const end = start + child.delay() + child.totalDuration();
    if (end > this._end) this._end = end;
    this._durationChanged();
    // A child added to a timeline already past its slot catches up on the next render.
    return this;
  }

  /** The animations on it, in time order. */
  getChildren(): Animation[] {
    return this._children.map((c) => c.animation);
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
    const local = Math.min(t, this.duration());
    const children = this._children;
    this._iterating++;
    try {
      // Bounded by the length at the start: a child a callback adds renders next frame.
      for (let i = 0, n = children.length; i < n; i++) {
        if (this._killed) return;
        const child = children[i]!;
        if (child.animation._owner !== this) continue;
        child.animation._render(local - child.start);
      }
    } finally {
      this._iterating--;
      this._sweep();
    }
    if (this._killed) return;
    this._callbacks.onUpdate?.();
    if (t >= this.duration()) this._complete();
  }

  override kill(): this {
    if (this.isKilled()) return this;
    const children = this._children.splice(0);
    super.kill();
    for (const child of children) {
      child.animation._owner = null;
      child.animation.kill();
    }
    return this;
  }

  _killTweensOf(target: object): void {
    const children = this._children;
    this._iterating++;
    try {
      for (let i = 0, n = children.length; i < n; i++) {
        const child = children[i]!;
        if (child.animation._owner === this) child.animation._killTweensOf(target);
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
    if (this._last?.animation === animation) this._last = null;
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
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (child.animation._owner === this) children[j++] = child;
    }
    children.length = j;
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
    let base: number;
    if (anchor === '<') base = this._last ? this._last.start + this._last.animation.delay() : 0;
    else if (anchor === '>') base = this._last ? this._last.start + this._last.animation.delay() + this._last.animation.totalDuration() : 0;
    else base = this.duration();
    const offset = sign ? Number(amount) * (sign === '-' ? -1 : 1) : 0;
    return base + finite(offset, 'position');
  }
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
