import type { Sprite } from 'pixi.js';
import { Animation } from '../utils/tween.js';
import { bakeEase, EASE_TABLE_SIZE } from '../utils/ease.js';
import type { ReelClock } from '../utils/ReelClock.js';

/** @internal A symbol whose blur a {@link BlurRamp} fades: told when its fade has ended. */
export interface BlurRampMember {
  /** @internal */ _blurRampDone(fadeIn: boolean): void;
}

const FADE_IN = bakeEase('power1.in').table!;
const FADE_OUT = bakeEase('power1.out').table!;

/** Ramps a clock keeps for reuse; more running at once are made fresh. */
const KEPT = 8;

const kept = new WeakMap<ReelClock, BlurRamp[]>();

/**
 * One crossfade of the blurred snapshot for every `StaticSpinSymbol` that
 * starts the same fade at the same instant of clock time: every symbol on a
 * reel at spin start, and every reel that starts on the same frame. Each
 * symbol used to make its own tween, about 42 per spin start on a 6x5 board
 * with buffer cells; a ramp moves them all from one clock entry, and a
 * clock reuses its finished ramps.
 *
 * Fades in to alpha 1 on `power1.in`, out to 0 on `power1.out`, from each
 * sprite's alpha when the ramp first plays, as the tweens it replaces did.
 *
 * @internal
 */
export class BlurRamp extends Animation {
  private _fadeIn = true;
  private _dur = 0;
  private readonly _members: (BlurRampMember | null)[] = [];
  private readonly _sprites: (Sprite | null)[] = [];
  private readonly _from: number[] = [];
  private _live = 0;

  private constructor() {
    super(null);
  }

  /**
   * Fade `sprite` with the ramp on `clock` that starts this instant with the
   * same direction and length, or a new one. Returns the ramp; the member's
   * slot in it is {@link lastIndex}, for {@link leave}.
   */
  static join(clock: ReelClock, member: BlurRampMember, sprite: Sprite, fadeIn: boolean, seconds: number): BlurRamp {
    let list = kept.get(clock);
    if (!list) {
      list = [];
      kept.set(clock, list);
    }
    let free: BlurRamp | null = null;
    for (let i = 0; i < list.length; i++) {
      const ramp = list[i]!;
      if (ramp._owner === null) {
        free ??= ramp;
      } else if (!ramp._started && ramp._time === 0 && ramp._fadeIn === fadeIn && ramp._dur === seconds) {
        // Not played yet: no clock time has passed since it began, so the
        // sprite joins at the same point of the same fade.
        ramp._add(member, sprite);
        return ramp;
      }
    }
    let ramp = free;
    if (ramp === null) {
      ramp = new BlurRamp();
      if (list.length < KEPT) list.push(ramp);
    } else {
      ramp._rearm();
      ramp._members.length = 0;
      ramp._sprites.length = 0;
      ramp._from.length = 0;
      ramp._live = 0;
    }
    ramp._fadeIn = fadeIn;
    ramp._dur = seconds;
    ramp._add(member, sprite);
    return clock._run(ramp);
  }

  /** The slot of the member that joined last. */
  get lastIndex(): number {
    return this._members.length - 1;
  }

  /** `true` while `member` is still fading in this ramp at `index`. */
  fading(member: BlurRampMember, index: number): boolean {
    return this._owner !== null && this._members[index] === member;
  }

  /**
   * Stop fading `member` where it is, with no callback. Kills the ramp once
   * nobody is left in it, which frees it for reuse.
   */
  leave(member: BlurRampMember, index: number): void {
    if (this._members[index] !== member) return;
    this._members[index] = null;
    this._sprites[index] = null;
    if (--this._live === 0) this.kill();
  }

  duration(): number {
    return this._dur;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    if (time < 0) return;
    const sprites = this._sprites;
    const n = sprites.length;
    if (!this._started) {
      const from = this._from;
      for (let i = 0; i < n; i++) from[i] = sprites[i]?.alpha ?? 0;
      this._start();
      if (this._killed) return;
    }
    const to = this._fadeIn ? 1 : 0;
    const end = time >= this._dur;
    let eased = 1;
    if (!end) {
      const x = (time / this._dur) * EASE_TABLE_SIZE;
      const j = x | 0;
      const table = this._fadeIn ? FADE_IN : FADE_OUT;
      const a = table[j]!;
      eased = a + (table[j + 1]! - a) * (x - j);
    }
    const from = this._from;
    for (let i = 0; i < n; i++) {
      const sprite = sprites[i];
      if (sprite == null) continue;
      sprite.alpha = end ? to : from[i]! + (to - from[i]!) * eased;
    }
    if (this._onUpdate !== null) this._onUpdate();
    if (!end) return;
    const members = this._members;
    const fadeIn = this._fadeIn;
    for (let i = 0; i < members.length; i++) {
      const member = members[i];
      if (member == null) continue;
      members[i] = null;
      sprites[i] = null;
      member._blurRampDone(fadeIn);
    }
    this._live = 0;
    this._complete();
  }

  _killTweensOf(target: object): void {
    const sprites = this._sprites;
    for (let i = 0; i < sprites.length; i++) {
      if (sprites[i] === target) {
        const member = this._members[i];
        if (member) this.leave(member, i);
      }
    }
  }

  private _add(member: BlurRampMember, sprite: Sprite): void {
    this._members.push(member);
    this._sprites.push(sprite);
    this._from.push(0);
    this._live++;
  }
}
