/**
 * reelSet.resize(): a new cell size and gap at runtime, the board kept.
 * reelSet.restore(): a saved board (grid, data, pins) put back in one call.
 */
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';

const SYMBOLS = ['a', 'b', 'c', 'wild'];
const GRID = [
  { visible: ['a', 'b', 'c'] },
  { visible: ['b', 'c', 'a'], data: [undefined, 5] },
  { visible: ['c', 'a', 'b'] },
];

describe('resize()', () => {
  it('lays every cell out at the new size and gap and keeps the board', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS, symbolSize: { width: 120, height: 100 } });
    try {
      await h.spinAndLand(GRID);
      const before = h.reelSet.getVisibleGrid();
      const events: unknown[] = [];
      h.reelSet.events.on('layout:changed', (info) => events.push(info));

      h.reelSet.resize({ symbolSize: { width: 60, height: 50 }, gap: { x: 4, y: 2 } });

      expect(h.reelSet.getVisibleGrid()).toEqual(before);
      expect(h.reelSet.reels[1].getSymbolAt(1).data).toBe(5);
      expect(h.reelSet.getCellBounds(2, 1)).toMatchObject({ x: 2 * 64, y: 52, width: 60, height: 50 });
      expect(h.reelSet.reels[0].extent).toBe(3 * 50 + 2 * 2);
      expect(events).toEqual([{ symbolWidth: 60, symbolHeight: 50, gap: { x: 4, y: 2 } }]);

      // It still spins and lands, at the new pitch.
      const result = await h.spinAndLand(GRID);
      expect(result.symbols[1]).toEqual(['b', 'c', 'a']);
      expect(h.reelSet.getCellBounds(1, 2)).toMatchObject({ x: 64, y: 104 });

      // A reel added afterwards is built at the new size.
      h.reelSet.addReels(1);
      expect(h.reelSet.getCellBounds(3, 0)).toMatchObject({ x: 3 * 64, width: 60, height: 50 });
    } finally {
      h.destroy();
    }
  });

  it('scales a MultiWays reel box with the cell', async () => {
    const h = createTestReelSet({
      reels: 2,
      symbolIds: SYMBOLS,
      symbolSize: { width: 100, height: 100 },
      multiways: { minCells: 2, maxCells: 6, reelExtent: 600 },
    });
    try {
      h.reelSet.resize({ symbolSize: { width: 50, height: 50 } });
      for (const reel of h.reelSet.reels) expect(reel.extent).toBe(300);
      const spin = h.reelSet.spin();
      h.reelSet.setShape([3, 2]);
      h.reelSet.setResult([{ visible: ['a', 'b', 'c'] }, { visible: ['a', 'b'] }]);
      h.reelSet.slamStop();
      await spin;
      expect(h.reelSet.reels[0].cellMain).toBe(100);
      expect(h.reelSet.reels[1].cellMain).toBe(150);
    } finally {
      h.destroy();
    }
  });

  it('refuses mid-spin and nonsense sizes', () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      expect(() => h.reelSet.resize({ symbolSize: { width: 0, height: 10 } })).toThrow(RangeError);
      expect(() => h.reelSet.resize({ gap: { x: -1, y: 0 } })).toThrow(RangeError);
      void h.reelSet.spin().catch(() => {});
      expect(() => h.reelSet.resize({ symbolSize: { width: 10, height: 10 } })).toThrow(/while the reels spin/);
    } finally {
      h.destroy();
    }
  });
});

describe('restore()', () => {
  it('puts back a saved board: grid, data and pins', async () => {
    const first = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    const saved = await (async () => {
      try {
        await first.spinAndLand(GRID);
        first.reelSet.pin(2, 0, 'wild', { turns: 3, payload: { multiplier: 2 } });
        return JSON.parse(JSON.stringify({ grid: first.reelSet.getTargets(), pins: [...first.reelSet.pins.values()] }));
      } finally {
        first.destroy();
      }
    })();

    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      h.reelSet.pin(0, 0, 'a'); // replaced by the saved pins
      h.reelSet.restore(saved);
      expect(h.reelSet.getVisibleGrid()).toEqual([
        ['a', 'b', 'c'],
        ['b', 'c', 'a'],
        ['wild', 'a', 'b'],
      ]);
      expect(h.reelSet.reels[1].getSymbolAt(1).data).toBe(5);
      expect([...h.reelSet.pins.values()]).toEqual([
        expect.objectContaining({ reel: 2, cell: 0, symbolId: 'wild', turns: 3, payload: { multiplier: 2 } }),
      ]);
    } finally {
      h.destroy();
    }
  });

  it('brings a MultiWays shape back from the column lengths', () => {
    const h = createTestReelSet({
      reels: 2,
      symbolIds: SYMBOLS,
      multiways: { minCells: 2, maxCells: 6, reelExtent: 600 },
    });
    try {
      h.reelSet.restore({ grid: [{ visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c', 'a', 'b'] }] });
      expect(h.reelSet.reels.map((r) => r.visibleCells)).toEqual([3, 5]);
      expect(h.reelSet.getVisibleGrid()[1]).toEqual(['a', 'b', 'c', 'a', 'b']);
    } finally {
      h.destroy();
    }
  });

  it('throws on a column that does not fit, changing nothing', () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS, initialFrame: GRID.slice(0, 2) });
    try {
      h.reelSet.pin(0, 0, 'a');
      expect(() => h.reelSet.restore({ grid: [{ visible: ['a', 'b'] }, { visible: ['a', 'b', 'c'] }] })).toThrow(
        /column 0 has 2 visible cell/,
      );
      expect(h.reelSet.getVisibleGrid()[1]).toEqual(['b', 'c', 'a']);
      expect(h.reelSet.pins.size).toBe(1);
    } finally {
      h.destroy();
    }
  });
});
