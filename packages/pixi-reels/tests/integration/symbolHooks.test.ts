/**
 * Symbol hooks: `onReelIdle()` when the round is over, `onReelAnticipationEnd()`
 * when a reel's tease ends, and `applyDim()` for the win presenter's dim.
 *
 * GSAP self-ticks in node, so phases complete on their own; the FakeTicker is
 * pumped in real time so `reel.update` runs (as in anticipationCurve.test.ts).
 */
import { describe, it, expect } from 'vitest';
import type { Ticker } from 'pixi.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { WinPresenter } from '../../src/wins/WinPresenter.js';
import type { SpeedProfile } from '../../src/config/types.js';

const calls: string[] = [];

class RecordingSymbol extends HeadlessSymbol {
  override onReelIdle(): void {
    calls.push('idle');
  }
  override onReelAnticipationEnd(): void {
    calls.push('anticipationEnd');
  }
  override applyDim(alpha: number): void {
    calls.push(`dim:${alpha}`);
  }
}

const FAST: SpeedProfile = {
  name: 'fast',
  spinDelay: 0,
  spinSpeed: 30,
  stopDelay: 0,
  anticipationDelay: 60,
  bounceDistance: 0,
  bounceDuration: 20,
  accelerationDuration: 20,
  minimumSpinTime: 0,
};

function make() {
  calls.length = 0;
  const ticker = new FakeTicker();
  const reelSet = new ReelSetBuilder()
    .reels(2)
    .visibleCells(3)
    .symbolSize(100, 100)
    .ticker(ticker as unknown as Ticker)
    .symbols((r) => {
      r.register('a', RecordingSymbol, {});
      r.register('b', RecordingSymbol, {});
    })
    .speed('fast', FAST)
    .initialSpeed('fast')
    .build();
  const pump = setInterval(() => ticker.tick(16), 16);
  return {
    reelSet,
    destroy: () => {
      clearInterval(pump);
      reelSet.destroy();
    },
  };
}

const GRID = [{ visible: ['a', 'b', 'a'] }, { visible: ['b', 'a', 'b'] }];
const count = (name: string): number => calls.filter((c) => c === name).length;

describe('symbol hooks', () => {
  it('tells every visible symbol it is idle when the round completes', async () => {
    const h = make();
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(GRID);
      h.reelSet.slamStop();
      await spin;
      expect(count('idle')).toBe(6);
    } finally {
      h.destroy();
    }
  });

  it('ends the tease on the reel that teased, and only there', async () => {
    const h = make();
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(GRID);
      h.reelSet.setAnticipation([1]);
      await spin;
      // Reel 1's strip: 3 visible + its buffers.
      expect(count('anticipationEnd')).toBe(h.reelSet.reels[1].symbols.length);
    } finally {
      h.destroy();
    }
  });

  it('dims through applyDim and hands the board back as idle', async () => {
    const h = make();
    try {
      const spin = h.reelSet.spin();
      h.reelSet.setResult(GRID);
      h.reelSet.slamStop();
      await spin;
      calls.length = 0;
      const presenter = new WinPresenter(h.reelSet, { cycleGap: 0 });
      await presenter.show([{ cells: [{ reelIndex: 0, cellIndex: 0 }] }]);
      expect(count('dim:0.35')).toBe(5);
      expect(count('dim:1')).toBe(1 + 6);
      expect(count('idle')).toBe(6);
      presenter.destroy();
    } finally {
      h.destroy();
    }
  });
});
