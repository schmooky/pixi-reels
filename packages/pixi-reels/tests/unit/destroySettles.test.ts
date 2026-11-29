/**
 * `destroy()` in the middle of a round settles the round's promise.
 *
 * A game that tears a set down while a round is in flight (a feature board
 * closing, a scene change) awaits that round somewhere. The promise used to
 * stay pending for good, so the code after the `await` never ran. It rejects
 * now with an `AbortError`, the way `nudge()` already did.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, id, id] }));

/** The outcome of `promise`, or `'pending'` when it has not settled in `ms`. */
async function outcome<T>(promise: Promise<T>, ms = 200): Promise<{ value?: T; error?: Error } | 'pending'> {
  return Promise.race([
    promise.then(
      (value) => ({ value }),
      (error: Error) => ({ error }),
    ),
    new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms)),
  ]);
}

describe('destroy() settles the round in flight', () => {
  it('a spin waiting for its result rejects with an AbortError', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'] });
    const spin = h.reelSet.spin();
    h.reelSet.destroy();
    const settled = await outcome(spin);
    expect(settled).not.toBe('pending');
    expect((settled as { error?: Error }).error?.name).toBe('AbortError');
    expect(h.reelSet.isSpinning).toBe(false);
  });

  it('a spin that is landing rejects with an AbortError', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'] });
    const spin = h.reelSet.spin();
    h.reelSet.setResult(grid('a'));
    h.advance(200);
    h.reelSet.destroy();
    const settled = await outcome(spin);
    expect(settled).not.toBe('pending');
    expect((settled as { error?: Error }).error?.name).toBe('AbortError');
  });

  it('a refill in flight rejects with an AbortError', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'], tumble: {} });
    await h.spinAndLand(grid('a'));
    const refill = h.reelSet.refill({ winners: [{ reel: 0, cell: 0 }], grid: grid('b') });
    h.advance(32);
    h.reelSet.destroy();
    const settled = await outcome(refill);
    expect(settled).not.toBe('pending');
    expect((settled as { error?: Error }).error?.name).toBe('AbortError');
  });

  it('a cascade whose refill is in flight settles', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'], tumble: {} });
    await h.spinAndLand(grid('a'));
    let step = 0;
    const cascade = h.reelSet.runCascade({
      detectWinners: () => (step++ === 0 ? [{ reel: 0, cell: 0 }] : []),
      nextGrid: (prev) => prev.map((reel) => ({ visible: [...reel] })),
    });
    for (let i = 0; i < 40 && step === 0; i++) {
      h.advance(16);
      await new Promise((r) => setTimeout(r, 1));
    }
    h.advance(32);
    h.reelSet.destroy();
    expect(await outcome(cascade)).not.toBe('pending');
  });
});
