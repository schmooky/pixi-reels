import type { SpinningMode } from './SpinningMode.js';

/**
 * The fastest a standard reel moves, in slots per second, on every display.
 *
 * It is half a slot a frame at 60 Hz: past that the strip strobes, and the eye
 * reads the symbols standing still or stepping backwards. The limit is per
 * second rather than per frame, so a reel spins at the same speed at 30, 60 or
 * 144 Hz. A profile with a higher `spinSpeed` (Turbo's 50, SuperTurbo's 80)
 * spins at this speed; it is faster through its delays and its stop.
 */
export const MAX_SPIN_SPEED = 30;

/**
 * Standard top-to-bottom reel spinning.
 * Symbols scroll downward at constant speed, wrapping around.
 */
export class StandardMode implements SpinningMode {
  readonly name = 'standard';

  computeDelta(slotPitch: number, speed: number, deltaMs: number): number {
    // Per second, not per frame, so every refresh rate shows the same speed.
    // A long frame is bounded where the reel reads the ticker (`Reel.update`
    // clamps it to 100 ms), and ReelMotion wraps any number of slots in one
    // advance. The sign carries StartPhase's step-back pull unchanged.
    const slotsPerSecond = Math.max(Math.min(speed, MAX_SPIN_SPEED), -MAX_SPIN_SPEED);
    return (slotPitch * slotsPerSecond * deltaMs) / 1000;
  }
}
