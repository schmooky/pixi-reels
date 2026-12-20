/**
 * A tall symbol is ONE instance behind every cell it covers: `getSymbolAt`
 * maps each covered cell to the anchor, so `destroySymbols()` on a win that
 * lists all three cells calls `playDestroy()` three times on the same symbol,
 * all at once. Each call pivots the view on its visual centre for the tween
 * and puts the original pivot back at the end. Read per call, the "original"
 * of the second call was the pivot the first had already moved, so the last
 * call to finish put the CENTRED pivot back. The reel re-derives a symbol's
 * position but never its pivot, so the instance then drew half a block up
 * and left in every cell that reused it. `playIn` / `playOut` share the pivot
 * dance, and had the same hole.
 */
import { RenderTexture, type Ticker } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { ReelSetBuilder } from '../../src/allFeatures.js';
import type { ReelSymbol } from '../../src/symbols/ReelSymbol.js';
import { SpriteSymbol } from '../../src/symbols/SpriteSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { ReelClock } from '../../src/utils/ReelClock.js';

const CELL = 100;

const pose = (sym: ReelSymbol) => ({
  pivot: { x: sym.view.pivot.x, y: sym.view.pivot.y },
  position: { x: sym.view.x, y: sym.view.y },
});

/** A 1 x 3 block's art, standing in its cell, on a clock `ticker` drives. */
function tall(ticker: FakeTicker): SpriteSymbol {
  const sym = new SpriteSymbol({ textures: { tall: RenderTexture.create({ width: 50, height: 150 }) } });
  sym.bindClock(new ReelClock(ticker as unknown as Ticker));
  sym.activate('tall');
  sym.resize(CELL, CELL * 3);
  sym.view.position.set(10, 20);
  return sym;
}

describe('overlapping presence tweens on one symbol restore its rest transform', () => {
  for (const method of ['playDestroy', 'playOut', 'playIn'] as const) {
    it(`${method}() three times at once`, async () => {
      const ticker = new FakeTicker();
      const sym = tall(ticker);
      const rest = pose(sym);
      await ticker.runUntil(Promise.all([sym[method](), sym[method](), sym[method]()]));
      expect(pose(sym)).toEqual(rest);
      sym.destroy();
    });
  }

  it('destroySymbols() on every cell of a tall block leaves the anchor where it stood', async () => {
    const ticker = new FakeTicker();
    const textures = {
      a: RenderTexture.create({ width: 50, height: 50 }),
      tall: RenderTexture.create({ width: 50, height: 150 }),
    };
    const reelSet = new ReelSetBuilder()
      .reels(1)
      .visibleCells(3)
      .symbolSize(CELL, CELL)
      .ticker(ticker as unknown as Ticker)
      .symbols((r) => {
        r.register('a', SpriteSymbol, { textures });
        r.register('tall', SpriteSymbol, { textures });
      })
      .weights({ a: 1 })
      .symbolData({ tall: { weight: 0, size: { reels: 1, cells: 3 } } })
      .initialFrame([{ visible: ['tall', 'a', 'a'] }])
      .build();
    try {
      const reel = reelSet.reels[0];
      const anchor = reel.getSymbolAt(0);
      expect(reel.getSymbolAt(2)).toBe(anchor);
      const rest = pose(anchor);

      await ticker.runUntil(reelSet.destroySymbols([0, 1, 2].map((cell) => ({ reel: 0, cell }))));

      expect(pose(anchor)).toEqual(rest);
    } finally {
      reelSet.destroy();
      ticker.destroy();
    }
  });
});
