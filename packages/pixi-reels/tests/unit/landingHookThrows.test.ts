/**
 * A symbol whose `onReelLanded()` throws does not wedge the reel set.
 *
 * The throw used to escape the landing, and the recovery slam that followed
 * called the same hook again: a hook that throws every time (a missing Spine
 * animation, say) left `spin()` pending for good. The engine now reports the
 * throw on the notice channel (`symbol-hook-threw`) and finishes the landing.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Ticker } from 'pixi.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { onNotice, resetNoticesForTest } from '../../src/utils/notify.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

class BrokenLanding extends HeadlessSymbol {
  override onReelLanded(): void {
    throw new Error('no landing animation');
  }
}

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, 'a', 'a'] }));

function build() {
  const ticker = new FakeTicker();
  const reelSet = new ReelSetBuilder()
    .reels(3)
    .visibleCells(3)
    .symbolSize(50, 50)
    .symbols((r) => {
      r.register('a', HeadlessSymbol, {});
      r.register('broken', BrokenLanding, {});
    })
    .weights({ a: 1, broken: 0 })
    .ticker(ticker as unknown as Ticker)
    .build();
  return {
    reelSet,
    advance: (ms: number) => ticker.tick(ms),
    destroy: () => { reelSet.destroy(); ticker.destroy(); },
  };
}

async function settle<T>(h: ReturnType<typeof build>, promise: Promise<T>): Promise<T | 'pending'> {
  let done = false;
  void promise.then(() => (done = true), () => (done = true));
  const started = Date.now();
  while (!done && Date.now() - started < 3000) {
    h.advance(16);
    await new Promise((r) => setTimeout(r, 1));
  }
  return done ? promise : 'pending';
}

describe('a landing hook that throws', () => {
  let off: (() => void) | null = null;
  afterEach(() => {
    off?.();
    off = null;
  });

  it('is reported, and the round lands', async () => {
    resetNoticesForTest();
    const seen: string[] = [];
    off = onNotice((n) => seen.push(n.code));
    const h = build();
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(grid('broken'));
      const result = await settle(h, spin);
      expect(result).not.toBe('pending');
      expect((result as { symbols: string[][] }).symbols[0][0]).toBe('broken');
      expect(h.reelSet.isSpinning).toBe(false);
      expect(seen).toContain('symbol-hook-threw');
    } finally {
      h.destroy();
    }
  });

  it('a slam lands it too', async () => {
    resetNoticesForTest();
    off = onNotice(() => {});
    const h = build();
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(grid('broken'));
      expect(() => h.reelSet.slamStop()).not.toThrow();
      expect(await settle(h, spin)).not.toBe('pending');
    } finally {
      h.destroy();
    }
  });
});
