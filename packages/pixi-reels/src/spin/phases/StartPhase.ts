import type { Reel } from '../../core/Reel.js';
import type { SkipContext, SpeedProfile } from '../../config/types.js';
import { ReelPhase, respeedRate } from './ReelPhase.js';
import { step } from './steps.js';
import type { PhaseStep, StepContext, StepsEditor } from './steps.js';
import type { SpinningMode } from '../modes/SpinningMode.js';

export interface StartPhaseConfig {
  /** Spinning mode to set on enter. */
  spinningMode: SpinningMode;
  /** Delay before this reel starts (for staggered start). */
  delay?: number;
}

/** What a game hands `StartPhase` through `f.register('start', StartPhase, options)`. */
export interface StartPhaseOptions<TProfile extends SpeedProfile = SpeedProfile> {
  /**
   * Edit the built-in steps (`delay`, `launch`, `pull`, `accelerate`,
   * `announce`) before they run: insert one, replace one, drop one. Gets the
   * default list, returns the list to run. See `insertAfter` and friends.
   */
  steps?: StepsEditor<StartStepContext<TProfile>>;
}

export type StartStepContext<TProfile extends SpeedProfile = SpeedProfile> = StepContext<StartPhaseConfig, TProfile>;

/** The step-back pull, px/frame backwards and for how long. */
const PULL_SPEED = -2;
const PULL_MS = 50;

/**
 * Accelerates the reel from rest to full spin speed.
 *
 * Optionally performs a brief step-back (reel reverses a tiny amount) before
 * accelerating upward, giving the classic slot machine "pull" feel.
 *
 * Steps, in order: `delay` (the stagger, cut by a quicken), `launch`
 * (re-mask lifted symbols), `pull` (only on a profile that bounces),
 * `accelerate`, `announce` (`notifySpinStart`). Under the tween model the
 * pull and the acceleration are tweens of `reel.speed`; under the drive
 * model they name a `targetSpeed` and wait, letting the drive's bounds shape
 * the ramp.
 */
export class StartPhase<TProfile extends SpeedProfile = SpeedProfile> extends ReelPhase<StartPhaseConfig, TProfile> {
  readonly name = 'start';
  readonly skippable = true;
  override readonly quickenable = true;

  protected readonly _options: StartPhaseOptions<TProfile>;
  /** A live `setSpeed` landed while the ramp was running toward the old top speed. */
  private _respedRamp = false;

  constructor(reel: Reel, speed: TProfile, options: StartPhaseOptions<TProfile> = {}) {
    super(reel, speed);
    this._options = options;
  }

  /** The built-in list. A subclass overrides this to change the flow; a game edits it through `options.steps`. */
  defaultSteps(): PhaseStep<StartStepContext<TProfile>>[] {
    const reel = this._reel;
    const speed = this.timing;
    const steps: PhaseStep<StartStepContext<TProfile>>[] = [
      step(
        'delay',
        (ctx) => {
          const wait = ctx.step.at(0)?.duration ?? ctx.config.delay ?? 0;
          return wait > 0 ? ctx.wait(wait) : undefined;
        },
        { cut: true },
      ),
      // Re-mask any lifted unmask symbols the instant this reel starts to
      // move. notifySpinStart only fires at accel-end, which would leave an
      // unmasked symbol floating above the mask for the whole ramp.
      step('launch', () => reel.beginMotion()),
    ];
    // Step-back: brief reverse to give a "pull" before launch. This tweens
    // reel.speed, not a position, so it needs no axis routing: the negative
    // speed is direction-relative and ReelMotion.advance multiplies travel by
    // axis.polarity, making it read as "backwards for this reel" in any
    // orientation/direction.
    if (speed.bounceDistance > 0) {
      steps.push(
        step('pull', (ctx) => {
          const timing = ctx.step.at(0);
          const duration = timing?.duration ?? PULL_MS;
          if (reel.hasDrive) {
            reel.targetSpeed = PULL_SPEED;
            return ctx.wait(duration);
          }
          return ctx.tweens.to(reel, {
            speed: PULL_SPEED,
            duration: duration / 1000,
            ease: timing?.ease ?? 'power1.out',
          });
        }),
      );
    }
    steps.push(
      step('accelerate', (ctx) => {
        const timing = ctx.step.at(0);
        // Read when the step starts, not when the list was built: a live
        // `setSpeed` before it has already swapped the profile.
        const live = this.timing;
        const duration = timing?.duration ?? live.accelerationDuration ?? 300;
        if (reel.hasDrive) {
          // Under the drive model the ramp shape belongs to the acceleration
          // bounds, not to an ease. The phase only names the destination and
          // gives the drive the same time budget the tween would have had.
          reel.targetSpeed = live.spinSpeed;
          return ctx.wait(duration);
        }
        return ctx.tweens.to(reel, {
          speed: live.spinSpeed,
          duration: duration / 1000,
          ease: timing?.ease ?? live.accelerationEase ?? 'power2.in',
        });
      }),
      step('announce', () => {
        // A live `setSpeed` during the ramp sped it up but left its target:
        // end on the speed the profile now in use spins at. Only then: a
        // ramp a game edited to its own target speed is left alone.
        if (this._respedRamp && !reel.hasDrive) reel.forceSpeed(this.timing.spinSpeed);
        this._respedRamp = false;
        reel.notifySpinStart();
      }),
    );
    return steps;
  }

  protected onEnter(config: StartPhaseConfig): void {
    this._reel.spinningMode = config.spinningMode;
    this._reel.haltDrive();
    const steps = this.defaultSteps();
    this.runSteps(this._options.steps ? this._options.steps(steps) : steps);
  }

  update(_deltaMs: number): void {
    this.tickSteps();
  }

  /**
   * A live `setSpeed`: the stagger wait and the ramp play out at the new
   * profile's pace. A drive ramp takes the new top speed as its target now.
   */
  protected override onRespeed(previous: TProfile): void {
    const before = this.timingFor(previous);
    const after = this.timing;
    const step = this.currentStep;
    if (step === 'delay') {
      this.retimeStep(respeedRate(before.spinDelay, after.spinDelay));
    } else if (step === 'pull' || step === 'accelerate') {
      if (step === 'accelerate') this._respedRamp = true;
      if (step === 'accelerate' && this._reel.hasDrive) this._reel.targetSpeed = after.spinSpeed;
      this.retimeStep(respeedRate(before.accelerationDuration ?? 300, after.accelerationDuration ?? 300));
    }
  }

  /**
   * Both modes end the same way: at full spin speed, with the spin announced.
   * The pose IS the natural end, so a `'quicken'` completes here as well.
   */
  protected onSkip(ctx: SkipContext = { mode: 'slam' }): void {
    this._reel.forceSpeed(this.timing.spinSpeed);
    // The accel step died before `announce` could run, but the reel keeps
    // spinning through StopPhase. symbols must still learn they're in a spin
    // (blur / static-spin presentations). Safe if it already fired: the hook
    // is idempotent.
    this._reel.notifySpinStart();
    if (ctx.mode === 'quicken') this._complete();
  }
}
