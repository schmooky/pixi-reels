import { Animation } from '../../utils/tween.js';
import { bakeEase, EASE_TABLE_SIZE, type BakedEase } from '../../utils/ease.js';
import type { Ease } from '../../utils/ease.js';
import type { Reel } from '../../core/Reel.js';

/**
 * A reel's `speed` moved from where it is to a target, the start phase's
 * pull and acceleration. It behaves as `tweens.to(reel, { speed, duration,
 * ease })` would (the start value is read on the first frame it plays, a
 * zero duration lands at once, `killTweensOf(reel)` kills it), but each
 * reel keeps one and reuses it spin after spin instead of making two tweens
 * per reel per spin.
 *
 * @internal
 */
export class SpeedRamp extends Animation {
  private _reel: Reel;
  private _from = 0;
  private _to = 0;
  private _dur = 0;
  private _ease: BakedEase;

  private constructor(reel: Reel) {
    super(null);
    this._reel = reel;
    this._ease = bakeEase(undefined);
  }

  /**
   * Ramp `reel.speed` to `to` over `seconds`, on the reel's clock. Reuses the
   * reel's ramp when it is free; a ramp still running (a custom step that
   * started one and left it going) is left alone and a new one made.
   */
  static run(reel: Reel, to: number, seconds: number, ease: Ease | undefined): SpeedRamp {
    let ramp = reel._speedRamp;
    if (ramp === null || ramp._owner !== null) {
      ramp = new SpeedRamp(reel);
      reel._speedRamp ??= ramp;
    } else {
      ramp._rearm();
    }
    if (!Number.isFinite(to)) throw new RangeError(`speed ramp target must be a finite number, got ${String(to)}.`);
    if (!(seconds >= 0) || !Number.isFinite(seconds)) {
      throw new RangeError(`speed ramp duration must be 0 or more seconds, got ${String(seconds)}.`);
    }
    ramp._to = to;
    ramp._dur = seconds;
    ramp._ease = bakeEase(ease);
    return reel._clock._run(ramp);
  }

  duration(): number {
    return this._dur;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    if (time < 0) return;
    if (!this._started) {
      this._from = this._reel.speed;
      this._start();
      if (this._killed) return;
    }
    const dur = this._dur;
    if (time >= dur) {
      this._reel.speed = this._to;
    } else {
      this._reel.speed = this._from + (this._to - this._from) * this._eased(time / dur);
    }
    if (this._onUpdate !== null) this._onUpdate();
    if (time >= dur) this._complete();
  }

  _killTweensOf(target: object): void {
    if (target === this._reel) this.kill();
  }

  private _eased(p: number): number {
    const table = this._ease.table;
    if (table === null) return this._ease.fn(p);
    const x = p * EASE_TABLE_SIZE;
    const i = x | 0;
    const a = table[i]!;
    return a + (table[i + 1]! - a) * (x - i);
  }
}
