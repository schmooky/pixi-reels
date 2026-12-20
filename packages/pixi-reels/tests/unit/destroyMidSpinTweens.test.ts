import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';

/**
 * `reelSet.destroy()` must leave nothing of its own running on the set's
 * clock.
 *
 * Spin phases (start ramp, anticipation, stop bounce, cascade fall/drop-in)
 * each own a timeline that mutates reel speed and symbol view positions.
 * `SpinController.destroy()` used to `_activePhases.clear()` without
 * skipping the phases first, so those timelines outlived the set and kept
 * writing to display objects that `super.destroy({ children: true })` had
 * already freed. Destroy a reel set mid-spin, keep the page alive, and
 * orphaned tweens write to freed objects.
 */

const SYMBOL_IDS = ['cherry', 'lemon', 'seven'];

describe('destroy() mid-spin', () => {
  it('leaves no tweens of its own running', () => {
    const { reelSet, advance } = createTestReelSet({
      reels: 5,
      visibleCells: 3,
      symbolIds: SYMBOL_IDS,
    });

    // Float the spin promise: it never settles here (the set dies first),
    // and an unhandled rejection would fail the run for the wrong reason.
    void reelSet.spin().catch(() => { /* set destroyed mid-spin */ });
    // Far enough in for the staggered start ramps to be live, not so far
    // that they have all completed.
    advance(50);

    const clock = reelSet.clock;
    expect(clock.activeAnimations, 'no spin tweens were running, so the test proves nothing')
      .toBeGreaterThan(0);

    reelSet.destroy();

    expect(clock.activeAnimations, "destroy() left tweens on the set's clock").toBe(0);
  });
});
