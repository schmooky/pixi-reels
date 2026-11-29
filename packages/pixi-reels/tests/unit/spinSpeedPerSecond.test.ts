/**
 * A reel spins at the same speed on every display.
 *
 * The spinning modes capped each FRAME's step: half a slot for StandardMode,
 * a whole slot for CascadeMode. The speed a player saw then depended on the
 * refresh rate. At 60 Hz every standard profile above 30 slots per second
 * (Turbo's 50, SuperTurbo's 80) spun at exactly 30, no faster than Normal; at
 * 120 Hz the same profiles reached 50 and 60; below 60 fps Normal slowed
 * down. The caps are per second now, at what 60 Hz allowed: 30 slots a second
 * for StandardMode, 60 for CascadeMode.
 */
import { describe, expect, it } from 'vitest';
import { MAX_SPIN_SPEED, StandardMode } from '../../src/spin/modes/StandardMode.js';
import { CascadeMode, MAX_CASCADE_SPEED } from '../../src/spin/modes/CascadeMode.js';
import type { SpinningMode } from '../../src/spin/modes/SpinningMode.js';

const PITCH = 100;
const RATES = [30, 50, 60, 90, 120, 144];

/** Slots travelled in one second of frames at `hz`, at a constant `speed`. */
function slotsPerSecond(mode: SpinningMode, speed: number, hz: number): number {
  let travel = 0;
  for (let f = 0; f < hz; f++) travel += mode.computeDelta(PITCH, speed, 1000 / hz);
  return travel / PITCH;
}

describe('StandardMode speed', () => {
  const mode = new StandardMode();

  it('caps at 30 slots a second', () => {
    expect(MAX_SPIN_SPEED).toBe(30);
  });

  it.each(RATES)('moves a slow profile at its own speed at %i Hz', (hz) => {
    expect(slotsPerSecond(mode, 20, hz)).toBeCloseTo(20, 6);
  });

  it.each(RATES)('moves Normal, Turbo and SuperTurbo at the cap at %i Hz', (hz) => {
    for (const speed of [30, 50, 80]) {
      expect(slotsPerSecond(mode, speed, hz)).toBeCloseTo(MAX_SPIN_SPEED, 6);
    }
  });

  it('caps the step-back the same way', () => {
    expect(slotsPerSecond(mode, -80, 120)).toBeCloseTo(-MAX_SPIN_SPEED, 6);
    expect(slotsPerSecond(mode, -10, 30)).toBeCloseTo(-10, 6);
  });
});

describe('CascadeMode speed', () => {
  const mode = new CascadeMode();

  it('caps at 60 slots a second', () => {
    expect(MAX_CASCADE_SPEED).toBe(60);
  });

  it.each(RATES)('falls at speed x gravity at %i Hz', (hz) => {
    // 30 x 1.5 = 45 slots a second, under the cap.
    expect(slotsPerSecond(mode, 30, hz)).toBeCloseTo(45, 6);
  });

  it.each(RATES)('falls at the cap above it at %i Hz', (hz) => {
    expect(slotsPerSecond(mode, 80, hz)).toBeCloseTo(MAX_CASCADE_SPEED, 6);
  });
});
