/**
 * M5 - StandardMode.computeDelta must clamp symmetrically.
 * Clamping only the positive side let the StartPhase step-back (negative speed)
 * run past the cap. The cap is on speed, per second (`MAX_SPIN_SPEED`), not on
 * one frame's step, so every refresh rate shows the same speed; see
 * spinSpeedPerSecond.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { MAX_SPIN_SPEED, StandardMode } from '../../src/spin/modes/StandardMode.js';

describe('StandardMode.computeDelta', () => {
  const mode = new StandardMode();
  const H = 100;

  it('caps positive speed at MAX_SPIN_SPEED slots a second', () => {
    expect(mode.computeDelta(H, 1000, 1000)).toBe(H * MAX_SPIN_SPEED);
  });

  it('caps negative (step-back) speed at minus MAX_SPIN_SPEED', () => {
    // Was unclamped before the fix (Math.min(-big, cap) === -big).
    expect(mode.computeDelta(H, -1000, 1000)).toBe(-H * MAX_SPIN_SPEED);
  });

  it('passes speeds under the cap through unchanged', () => {
    expect(mode.computeDelta(H, 0.3, 16)).toBeCloseTo(0.48, 5);
    expect(mode.computeDelta(H, -0.3, 16)).toBeCloseTo(-0.48, 5);
  });
});
