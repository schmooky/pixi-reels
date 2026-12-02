/**
 * `HoldAndWinBoard.resume()`: a board whose symbols can leave their cell after
 * landing (a Mystery revealing into nothing) fills, ends the feature, frees a
 * cell, and the server sends one more respin. Before `resume()` the board sat
 * idle and `respin()` threw "respin() before enter()".
 */
import type { Ticker } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { HoldAndWinBuilder } from '../../src/board/HoldAndWinBuilder.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import type { HwCell } from '../../src/board/HwTypes.js';

function make() {
  const ticker = new FakeTicker();
  const board = new HoldAndWinBuilder()
    .grid(1, 3)
    .cellSize(40)
    .symbols((r) => {
      r.register('coin', HeadlessSymbol, {});
      r.register('mystery', HeadlessSymbol, {});
      r.register('empty', HeadlessSymbol, {});
    })
    .respins(Number.POSITIVE_INFINITY)
    .ticker(ticker as unknown as Ticker)
    .build();
  /** Slam the wave and pump frames until the respin resolves. */
  const respin = async (hits: Parameters<typeof board.respin>[0]) => {
    const p = board.respin(hits);
    let done = false;
    void p.then(() => { done = true; }, () => { done = true; });
    board.skip();
    for (let i = 0; i < 400 && !done; i++) {
      ticker.tick(16);
      await new Promise((r) => setTimeout(r, 0));
    }
    return p;
  };
  return { board, respin, destroy: () => { board.destroy(); ticker.destroy(); } };
}

const cell = (n: number): HwCell => ({ reel: 0, cell: n });

describe('HoldAndWinBoard.resume', () => {
  it('lets the server-driven respin after a full board and a release go through', async () => {
    const { board, respin, destroy } = make();
    try {
      const seen: string[] = [];
      for (const name of ['feature:end', 'coin:released', 'feature:resume', 'respin:start'] as const) {
        board.events.on(name, () => seen.push(name));
      }
      board.enter([{ cell: cell(0), id: 'coin' }]);
      const full = await respin([{ cell: cell(1), id: 'coin' }, { cell: cell(2), id: 'mystery' }]);
      expect(full).toMatchObject({ full: true, done: true });
      expect(board.phase).toBe('idle');

      board.release([cell(2)]);
      expect(board.symbolAt(cell(2)).symbolId).toBe('empty');
      await expect(board.respin([])).rejects.toThrow(/respin\(\) before enter\(\)/);

      board.resume();
      expect(board.phase).toBe('active');
      const next = await respin([{ cell: cell(2), id: 'coin' }]);
      expect(next).toMatchObject({ round: 2, full: true, done: true });
      expect(board.lockedCoins.map((c) => c.cell)).toEqual([cell(0), cell(1), cell(2)]);
      expect(seen).toEqual([
        'respin:start', 'feature:end', 'coin:released', 'feature:resume', 'respin:start', 'feature:end',
      ]);
    } finally {
      destroy();
    }
  });

  it('throws, and changes nothing, on a board that is still full', async () => {
    const { board, respin, destroy } = make();
    try {
      board.enter([{ cell: cell(0), id: 'coin' }]);
      await respin([{ cell: cell(1), id: 'coin' }, { cell: cell(2), id: 'coin' }]);
      expect(() => board.resume()).toThrow(/still full/);
      expect(board.phase).toBe('idle');
    } finally {
      destroy();
    }
  });
});
