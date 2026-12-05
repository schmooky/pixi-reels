/**
 * ColumnTarget.data: a per-cell payload (a coin's value, a multiplier) that
 * lands with the result and reaches the symbol as `symbol.data`.
 */
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';

const SYMBOLS = ['coin', 'a'];

const dataOf = (h: ReturnType<typeof createTestReelSet>, reel: number): unknown[] =>
  [0, 1, 2].map((cell) => h.reelSet.reels[reel].getSymbolAt(cell).data);

describe('per-cell data', () => {
  it('hands each landed symbol its cell payload, and none where the column has no entry', async () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      await h.spinAndLand([
        { visible: ['coin', 'a', 'coin'], data: [{ value: 5 }, undefined, { value: 20 }] },
        { visible: ['a', 'a', 'a'] },
      ]);
      expect(dataOf(h, 0)).toEqual([{ value: 5 }, undefined, { value: 20 }]);
      expect(dataOf(h, 1)).toEqual([undefined, undefined, undefined]);

      // The next round's result replaces it; a column without data clears it.
      await h.spinAndLand([{ visible: ['coin', 'a', 'coin'] }, { visible: ['coin', 'a', 'a'], data: [7] }]);
      expect(dataOf(h, 0)).toEqual([undefined, undefined, undefined]);
      expect(dataOf(h, 1)).toEqual([7, undefined, undefined]);
    } finally {
      h.destroy();
    }
  });

  it('keeps a held reel payload and round-trips through getTargets()', async () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      await h.spinAndLand([
        { visible: ['coin', 'coin', 'coin'], data: [1, 2, 3] },
        { visible: ['a', 'a', 'a'] },
      ]);
      const spin = h.reelSet.spin({ holdReels: [0] });
      h.reelSet.setResult([{ visible: [] }, { visible: ['a', 'coin', 'a'], data: [undefined, 9] }]);
      h.reelSet.slamStop();
      await spin;
      expect(dataOf(h, 0)).toEqual([1, 2, 3]);
      expect(h.reelSet.getTargets()[1].data).toEqual([undefined, 9, undefined]);
      expect(h.reelSet.getTargets()[0].data).toEqual([1, 2, 3]);
    } finally {
      h.destroy();
    }
  });

  it('rejects a data array longer than the column and data that is not an array', () => {
    const h = createTestReelSet({ reels: 1, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      void h.reelSet.spin().catch(() => {});
      expect(() => h.reelSet.setResult([{ visible: ['a', 'a', 'a'], data: [1, 2, 3, 4] }])).toThrow(
        /column 0 has 4 data entries but 3 visible cell/,
      );
      expect(() =>
        h.reelSet.setResult([{ visible: ['a', 'a', 'a'], data: 'nope' as unknown as unknown[] }]),
      ).toThrow(/'data' must be an array/);
    } finally {
      h.destroy();
    }
  });
});
