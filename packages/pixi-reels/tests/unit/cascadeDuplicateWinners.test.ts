/**
 * Two overlapping wins can name the same cell (a wild in two clusters, a
 * symbol on two paylines). The drop must count that cell once. Counted twice,
 * the reel refilled one cell too many: a survivor that never moved was pulled
 * up the column and slid back into the cell it already held.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { computeDropOffsets } from '../../src/cascade/tumbleAlgorithm.js';
import type { Cell } from '../../src/index.js';

/**
 * Clear cell 1 of one 4-cell reel through `refill()` or `runCascade()`.
 * Returns [cell, offsetCells] for every symbol the drop animated.
 */
async function dropAfterWin(
  winners: Cell[],
  via: 'refill' | 'runCascade',
): Promise<Array<[number, number]>> {
  const h = createTestReelSet({
    reels: 1,
    visibleCells: 4,
    symbolIds: ['a', 'b', 'c', 'd', 'n'],
    tumble: { dropIn: { duration: 100, cellStagger: 0, distance: 'perHole' } },
    initialFrame: [{ visible: ['a', 'b', 'c', 'd'] }],
  });
  const moved: Array<[number, number]> = [];
  h.reelSet.events.on('cascade:dropIn:symbol', (e) => moved.push([e.cellIndex, e.offsetCells]));
  // 'b' is gone: 'n' enters at cell 0, 'a' slides into cell 1, 'c' and 'd' stay put.
  const grid = [{ visible: ['n', 'a', 'c', 'd'] }];
  if (via === 'refill') {
    await h.run(h.reelSet.refill({ winners, grid }));
  } else {
    let stage = 0;
    await h.run(h.reelSet.runCascade({
      detectWinners: () => (stage++ === 0 ? winners : []),
      nextGrid: () => grid,
      pauseAfterDestroyMs: 0,
    }));
  }
  expect(h.reelSet.getVisibleGrid()).toEqual([['n', 'a', 'c', 'd']]);
  h.destroy();
  return moved;
}

describe('a winner cell listed twice', () => {
  for (const via of ['refill', 'runCascade'] as const) {
    it(`${via}() animates the same cells as when it is listed once`, async () => {
      const once = await dropAfterWin([{ reel: 0, cell: 1 }], via);
      expect(once).toEqual([[0, 1], [1, 1]]);
      const twice = await dropAfterWin([{ reel: 0, cell: 1 }, { reel: 0, cell: 1 }], via);
      expect(twice).toEqual(once);
    });
  }

  it('computeDropOffsets counts it once, under either gravity', () => {
    for (const gravity of ['forward', 'reverse'] as const) {
      expect(computeDropOffsets(4, [1, 1], { gravity })).toEqual(computeDropOffsets(4, [1], { gravity }));
    }
  });
});
