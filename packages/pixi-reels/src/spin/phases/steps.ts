import type { Animation, Tweener } from '../../utils/tween.js';
import type { Container } from 'pixi.js';
import type { Reel } from '../../core/Reel.js';
import type { SpeedProfile, StepTiming } from '../../config/types.js';
import { noticeError } from '../../utils/notify.js';
import type { ReelPhase } from './ReelPhase.js';

/**
 * What every step of a phase receives. The reel and the numbers a step
 * needs, plus two ways to wait that a slam can cut: `wait` for time, `until`
 * for a condition the reel reaches on some frame.
 */
export interface StepContext<
  TConfig = unknown,
  TProfile extends SpeedProfile = SpeedProfile,
  TStep = StepTiming,
> {
  reel: Reel;
  /**
   * The profile the phase runs on, with the phase's own section folded in
   * (`phase.timing`). A `'quicken'` press that named one has swapped it in.
   */
  profile: TProfile;
  /**
   * What the profile configured for THIS step, in segment order, from
   * `profile[phase].steps[name]` and its `whenAnticipated` half. Empty when
   * the profile says nothing. A single object in the profile arrives as one
   * entry; the built-in steps read `step[0]` and a list is for a step
   * written to consume segments.
   */
  readonly step: readonly TStep[];
  /** The reel ran an anticipation tease earlier in this spin. */
  readonly anticipated: boolean;
  /** What the controller handed the phase in `run(config)`. */
  config: TConfig;
  /** Makes tweens on the set's clock; a returned tween is killed when the step is cut. */
  tweens: Tweener;
  /** `reel.container`, the thing a landing bounce moves. */
  container: Container;
  /** The container property that is the reel's travel axis: `'y'` on a vertical set, `'x'` on a horizontal one. */
  main: 'x' | 'y';
  /** The phase running the step, for `phase.land()` / `phase.bounce()` and its protected state from a subclass. */
  phase: ReelPhase<TConfig, TProfile>;
  /**
   * Aborted when a slam cuts the step, or a quicken cuts a `cut` step. A
   * step that returns a promise stops its own work on it; a returned tween or
   * bounce is cancelled for it.
   */
  signal: AbortSignal;
  /** `true` once a quicken has reached this phase, so a step can shorten itself. */
  readonly quickened: boolean;
  /** Wait `ms` on the set's clock. Resolves early, aborted, when the step is cut. */
  wait(ms: number): Promise<void>;
  /**
   * Resolve on the first frame `predicate()` is true, checked from the
   * phase's `update()`. What a spin-out waits on: not a time, a state.
   */
  until(predicate: () => boolean): Promise<void>;
}

/** What a step whose phase's profile says nothing about it receives. */
const NO_STEP_TIMING: readonly StepTiming[] = [];

/** Something a step may hand back to be waited on and cancelled. */
export interface Cancellable {
  readonly done: Promise<void>;
  cancel(): void;
}

/** A step in flight, from {@link runStep}. */
export interface RunningStep extends Cancellable {
  /** `true` once `done` has settled, so an instant step can be chained without a microtask. */
  readonly settled: boolean;
}

/**
 * What a step returns: a tween or timeline (killed on cancel), a
 * promise (told to stop through `ctx.signal`), a {@link Cancellable} such as
 * the object `phase.bounce()` returns, or nothing for a step that is instant.
 */
export type StepResult = Animation | Promise<void> | Cancellable | void;

/** One step of a phase: a name to address it by, and what it does. */
export interface PhaseStep<TCtx extends StepContext<any, any> = StepContext<any, any>> {
  readonly name: string;
  readonly run: (ctx: TCtx) => StepResult;
  /**
   * A wait rather than a landing beat: a `'quicken'` press skips it, in
   * flight or upcoming, and leaves every other step in place.
   */
  readonly cut?: boolean;
}

/** Build a {@link PhaseStep}. */
export function step<TCtx extends StepContext<any, any> = StepContext<any, any>>(
  name: string,
  run: (ctx: TCtx) => StepResult,
  options: { cut?: boolean } = {},
): PhaseStep<TCtx> {
  return { name, run, cut: options.cut };
}

/** The list a phase runs, after the game's edit. Passed the built-in list, returns the list to run. */
export type StepsEditor<TCtx extends StepContext<any, any> = StepContext<any, any>> = (
  steps: PhaseStep<TCtx>[],
) => PhaseStep<TCtx>[];

function indexOf<TCtx extends StepContext<any, any>>(steps: readonly PhaseStep<TCtx>[], name: string): number {
  const i = steps.findIndex((s) => s.name === name);
  if (i === -1) {
    throw new Error(
      `no step named '${name}' in this phase (have: ${steps.map((s) => s.name).join(', ')}).`,
    );
  }
  return i;
}

/** A copy of `steps` with `added` placed before the step called `name`. Throws on an unknown name. */
export function insertBefore<TCtx extends StepContext<any, any>>(
  steps: readonly PhaseStep<TCtx>[],
  name: string,
  ...added: PhaseStep<TCtx>[]
): PhaseStep<TCtx>[] {
  const i = indexOf(steps, name);
  return [...steps.slice(0, i), ...added, ...steps.slice(i)];
}

/** A copy of `steps` with `added` placed after the step called `name`. Throws on an unknown name. */
export function insertAfter<TCtx extends StepContext<any, any>>(
  steps: readonly PhaseStep<TCtx>[],
  name: string,
  ...added: PhaseStep<TCtx>[]
): PhaseStep<TCtx>[] {
  const i = indexOf(steps, name);
  return [...steps.slice(0, i + 1), ...added, ...steps.slice(i + 1)];
}

/** A copy of `steps` with the step called `name` swapped for `replacement`. Throws on an unknown name. */
export function replaceStep<TCtx extends StepContext<any, any>>(
  steps: readonly PhaseStep<TCtx>[],
  name: string,
  replacement: PhaseStep<TCtx>,
): PhaseStep<TCtx>[] {
  const i = indexOf(steps, name);
  return [...steps.slice(0, i), replacement, ...steps.slice(i + 1)];
}

/** A copy of `steps` without the step called `name`. Throws on an unknown name. */
export function removeStep<TCtx extends StepContext<any, any>>(
  steps: readonly PhaseStep<TCtx>[],
  name: string,
): PhaseStep<TCtx>[] {
  const i = indexOf(steps, name);
  return [...steps.slice(0, i), ...steps.slice(i + 1)];
}

const isAnimation = (value: unknown): value is Animation =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Animation).kill === 'function' &&
  typeof (value as Animation).then === 'function';

const isCancellable = (value: unknown): value is Cancellable =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Cancellable).cancel === 'function' &&
  (value as Cancellable).done instanceof Promise;

/**
 * Run one step with the cancel semantics the built-in phases use: a returned
 * animation is killed on cancel, a cancellable is cancelled, a promise is
 * aborted through `ctx.signal`, and `done` settles either way. Public so a
 * custom phase can run a step of its own the same way. Pass `controller`
 * when `ctx.wait` / `ctx.until` must abort on the same signal.
 *
 * `step` and `anticipated` may be left out: a caller that knows nothing
 * about the profile's sections gets an empty step config and a reel that has
 * not teased, which is what a hand-rolled step saw before sections existed.
 */
export function runStep<TCtx extends StepContext<any, any>>(
  run: (ctx: TCtx) => StepResult,
  ctx: Omit<TCtx, 'signal' | 'step' | 'anticipated'> &
    Partial<Pick<StepContext, 'step' | 'anticipated'>>,
  controller: AbortController = new AbortController(),
): RunningStep {
  const full = {
    step: NO_STEP_TIMING,
    anticipated: false,
    ...ctx,
    signal: controller.signal,
  } as TCtx;
  return startStep(run, full, {
    abort: () => controller.abort(),
    get aborted() {
      return controller.signal.aborted;
    },
  });
}

/** @internal How a step's context is aborted when the step is cancelled. */
export interface StepAbort {
  abort(): void;
  readonly aborted: boolean;
}

const SETTLED: Promise<void> = Promise.resolve();

/**
 * @internal A step in flight. One object: no promise until someone reads
 * `done`, and no closure per step for cancel.
 */
export class StepHandle implements RunningStep {
  settled = false;
  /** What the step's `run` returned. */
  readonly result: StepResult;
  private _done: Promise<void> | null = null;
  private _resolve: (() => void) | null = null;
  private _inner: Animation | Cancellable | null = null;

  constructor(
    run: (ctx: any) => StepResult,
    ctx: StepContext<any, any>,
    private readonly _abort: StepAbort,
  ) {
    const result = run(ctx);
    this.result = result;
    if (isCancellable(result)) {
      this._inner = result;
      void result.done.then(() => this.settle());
    } else if (isAnimation(result)) {
      this._inner = result;
      // A killed animation never resolves its own promise; `cancel` settles.
      void result.then(() => this.settle());
    } else if (result && typeof (result as Promise<void>).then === 'function') {
      (result as Promise<void>).then(
        () => this.settle(),
        (error: unknown) => {
          // A step cancelled through `ctx.signal` may end by rejecting; that is
          // its abort. Any other rejection is a step that failed: report it, and
          // let the phase go on as it always has.
          if (!_abort.aborted) {
            noticeError('phase-step-rejected', "a phase step's promise rejected; the phase goes on:", error);
          }
          this.settle();
        },
      );
    } else {
      this.settled = true;
    }
  }

  get done(): Promise<void> {
    if (!this._done) {
      this._done = this.settled
        ? SETTLED
        : new Promise<void>((resolve) => {
            this._resolve = resolve;
          });
    }
    return this._done;
  }

  settle(): void {
    if (this.settled) return;
    this.settled = true;
    const resolve = this._resolve;
    this._resolve = null;
    resolve?.();
  }

  cancel(): void {
    const inner = this._inner;
    this._inner = null;
    if (inner) {
      if (isAnimation(inner)) inner.kill();
      else inner.cancel();
    }
    if (!this._abort.aborted) this._abort.abort();
    this.settle();
  }
}

/** @internal {@link runStep} for a context that is already whole: no copy of it. */
export function startStep<TCtx extends StepContext<any, any>>(
  run: (ctx: TCtx) => StepResult,
  ctx: TCtx,
  abort: StepAbort,
): StepHandle {
  return new StepHandle(run as (ctx: any) => StepResult, ctx, abort);
}
