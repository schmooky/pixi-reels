/**
 * A step that throws must fail its phase wherever it sits in the list.
 *
 * The first step runs inside `run()`'s promise executor, so its throw rejects
 * the phase and the controller recovers (`phase-chain-threw`, then a slam).
 * A step after an async one starts from a promise callback instead, and its
 * throw used to become an unhandled rejection: the phase never finished, the
 * reel stayed halted and `spin()` never settled. A step after one that returned
 * `ctx.until()` starts from `tickSteps()`, inside the ticker's update, and its
 * throw must not escape the tick either. StopPhase's `land` step, which calls
 * every landed symbol's `onReelLanded()`, starts that way, after `spinOut`.
 */
import type { Ticker } from 'pixi.js';
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { StopPhase } from '../../src/spin/phases/StopPhase.js';
import { step, insertAfter, insertBefore } from '../../src/spin/phases/steps.js';
import { driveGsapWithTicker } from '../../src/utils/gsapTicker.js';
import { onNotice, type Notice } from '../../src/utils/notify.js';
import type { SpeedProfile } from '../../src/config/types.js';

const FAST: SpeedProfile = {
  name: 'fast',
  spinDelay: 0,
  spinSpeed: 30,
  stopDelay: 0,
  anticipationDelay: 0,
  bounceDistance: 0,
  bounceDuration: 20,
  accelerationDuration: 20,
  minimumSpinTime: 0,
};

describe('a throwing step', () => {
  it.each([
    ['first in the stop phase', insertBefore, 'delay'],
    ['after a ctx.until() step', insertAfter, 'spinOut'],
    ['after an async step', insertAfter, 'bounce'],
  ] as const)('%s settles the spin through phase-chain-threw', async (_, insert, anchor) => {
    const boom = new Error('step threw');
    const h = createTestReelSet({
      reels: 2,
      visibleCells: 3,
      symbolIds: ['a', 'b'],
      phases: (f) => f.register('stop', StopPhase, {
        steps: (steps) => insert(steps, anchor, step('boom', (ctx) => {
          if (ctx.reel.reelIndex === 1) throw boom;
        })),
      }),
    });
    const stopGsap = driveGsapWithTicker(h.ticker as unknown as Ticker);
    const notices: Notice[] = [];
    const offNotice = onNotice((n) => notices.push(n));
    const { reelSet } = h;
    try {
      reelSet.speed.addProfile(FAST.name, FAST);
      reelSet.setSpeed(FAST.name);
      const spin = reelSet.spin();
      let settled = false;
      void spin.then(() => { settled = true; }, () => { settled = true; });
      reelSet.setResult([{ visible: ['a', 'b', 'a'] }, { visible: ['b', 'a', 'b'] }]);
      for (let f = 0; f < 100 && !settled; f++) {
        h.ticker.tick(16);
        await new Promise((r) => setTimeout(r, 0));
      }

      expect(settled, 'spin() never settled').toBe(true);
      expect((await spin).wasSkipped).toBe(true);
      expect(reelSet.isSpinning).toBe(false);
      expect(notices.filter((n) => n.code === 'phase-chain-threw').map((n) => n.detail[0])).toEqual([boom]);
    } finally {
      offNotice();
      h.destroy();
      stopGsap();
    }
  });
});
