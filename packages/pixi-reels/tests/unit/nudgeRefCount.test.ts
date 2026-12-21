/**
 * M4 - the "nudge in flight" guard that blocks spin/setResult/pin must be
 * reference-counted, not a single boolean. With two parallel nudges, the first
 * to settle previously cleared the boolean and let spin() race the still-live
 * second nudge.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import type { TestReelSetHandle } from '../../src/testing/index.js';
import type { Tween, TweenVars } from '../../src/utils/tween.js';

/**
 * Hold every nudge tween on the set's clock paused where it was made, and let
 * the test complete them one at a time by creation index. Two parallel nudges
 * produce two independent in-flight tweens. A nudge tween is the one that
 * moves a `{ p }` progress holder; every other tween runs untouched.
 */
function deferNudgeTweens(h: TestReelSetHandle) {
  const held: Tween[] = [];
  const tweens = h.reelSet.clock.tweens;
  const to = tweens.to;
  vi.spyOn(tweens, 'to').mockImplementation((target: object, vars: TweenVars) => {
    const tween = to(target, vars);
    if ('p' in target && 'p' in vars) held.push(tween.pause());
    return tween;
  });
  return {
    fire(i: number) {
      const tween = held[i];
      if (!tween || tween.isComplete()) return;
      tween.progress(1);
    },
    count: () => held.length,
  };
}

describe('nudge in-flight guard (M4)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('keeps blocking spin() until the LAST parallel nudge settles', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c', 'wild'] });
    const deferred = deferNudgeTweens(h);
    try {
      await h.spinAndLand([ { visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] } ]);

      // Two parallel nudges across reels 1 and 2; both tweens are held.
      const before = deferred.count();
      const nA = h.reelSet.nudge(1, { distance: 1, direction: 'forward', incoming: ['wild'] });
      const nB = h.reelSet.nudge(2, { distance: 1, direction: 'forward', incoming: ['wild'] });
      expect(deferred.count() - before).toBe(2);

      // Both in flight -> spin() blocked.
      await expect(h.reelSet.spin()).rejects.toThrow(/nudge/);

      // Settle the FIRST nudge only.
      deferred.fire(before);
      await nA;

      // The old single-boolean cleared the guard here; the counter must not.
      await expect(h.reelSet.spin()).rejects.toThrow(/nudge/);

      // Settle the second nudge.
      deferred.fire(before + 1);
      await nB;

      // Guard released - a spin runs again.
      const result = await h.spinAndLand([ { visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] } ]);
      expect(result.symbols).toHaveLength(3);
    } finally {
      h.destroy();
    }
  });
});
