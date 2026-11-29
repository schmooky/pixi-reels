/**
 * A phase step whose promise rejects is reported.
 *
 * `runStep()` settles a step either way, so a cancelled step (aborted through
 * `ctx.signal`) can end by rejecting. Any other rejection is a step that
 * failed, and it vanished without a trace: the round went on as if the step
 * had worked. It is reported as `phase-step-rejected` now, and the round
 * still goes on.
 */
import type { Ticker } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { StopPhase } from '../../src/spin/phases/StopPhase.js';
import { insertAfter, step } from '../../src/spin/phases/steps.js';
import { driveGsapWithTicker } from '../../src/utils/gsapTicker.js';
import { onNotice, type Notice } from '../../src/utils/notify.js';

describe('a step whose promise rejects', () => {
  it('is reported, and the round lands', async () => {
    const failure = new Error('step rejected');
    const h = createTestReelSet({
      reels: 2,
      visibleCells: 3,
      symbolIds: ['a', 'b'],
      phases: (f) => f.register('stop', StopPhase, {
        steps: (steps) => insertAfter(steps, 'spinOut', step('fails', (ctx) =>
          ctx.reel.reelIndex === 1 ? Promise.reject(failure) : undefined)),
      }),
    });
    const stopGsap = driveGsapWithTicker(h.ticker as unknown as Ticker);
    const notices: Notice[] = [];
    const off = onNotice((n) => notices.push(n));
    try {
      const spin = h.reelSet.spin();
      let settled = false;
      void spin.then(() => { settled = true; }, () => { settled = true; });
      h.reelSet.setResult([{ visible: ['a', 'b', 'a'] }, { visible: ['b', 'a', 'b'] }]);
      for (let f = 0; f < 400 && !settled; f++) {
        h.ticker.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }
      expect(settled).toBe(true);
      expect(notices.filter((n) => n.code === 'phase-step-rejected').map((n) => n.detail[0])).toEqual([failure]);
    } finally {
      off();
      stopGsap();
      h.destroy();
    }
  });
});
