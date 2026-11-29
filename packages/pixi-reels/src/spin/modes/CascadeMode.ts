import type { SpinningMode } from './SpinningMode.js';

/**
 * The fastest a cascade reel falls, in slots per second, on every display: a
 * slot a frame at 60 Hz, which is what this mode allowed per frame before.
 */
export const MAX_CASCADE_SPEED = 60;

/**
 * Cascade/tumble spinning mode.
 * Symbols fall from above with gravity-like acceleration,
 * used for tumble/avalanche mechanics.
 */
export class CascadeMode implements SpinningMode {
  readonly name = 'cascade';

  private _gravity: number;

  /**
   * @param gravity - Gravity acceleration factor. Default: 1.5.
   */
  constructor(gravity: number = 1.5) {
    this._gravity = gravity;
  }

  computeDelta(slotPitch: number, speed: number, deltaMs: number): number {
    // Per second, not per frame, so a fall takes as long at every refresh
    // rate; see MAX_SPIN_SPEED for why the cap is what 60 Hz allowed. Cascade
    // speed is never negative.
    const slotsPerSecond = Math.min(speed * this._gravity, MAX_CASCADE_SPEED);
    return (slotPitch * slotsPerSecond * deltaMs) / 1000;
  }
}
