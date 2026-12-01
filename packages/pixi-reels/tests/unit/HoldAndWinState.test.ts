import { describe, it, expect } from 'vitest';
import { HoldAndWinState } from '../../src/board/HoldAndWinState.js';
import type { HwCell, HwEffect } from '../../src/board/HwTypes.js';

// A 2x2 board -> capacity 4. Cell order is irrelevant to the reducer.
const CELLS: HwCell[] = [
  { reel: 0, cell: 0 },
  { reel: 1, cell: 0 },
  { reel: 0, cell: 1 },
  { reel: 1, cell: 1 },
];
const make = (respins = 3) => new HoldAndWinState<{ value: number }>(CELLS, respins);
const types = (fx: HwEffect[]) => fx.map((e) => e.type);

describe('HoldAndWinState', () => {
  it('starts idle and empty', () => {
    const s = make();
    expect(s.phase).toBe('idle');
    expect(s.respinsLeft).toBe(0);
    expect(s.capacity).toBe(4);
    expect(s.isFull).toBe(false);
    expect(s.lockedCoins()).toHaveLength(0);
    expect(s.freeCells()).toHaveLength(4);
  });

  describe('enter', () => {
    it('seeds the ledger, arms the counter, goes active', () => {
      const s = make(3);
      const fx = s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      expect(types(fx)).toEqual(['respins:changed', 'feature:enter']);
      expect(fx[0].payload).toMatchObject({ value: 3, reason: 'seed' });
      expect(s.phase).toBe('active');
      expect(s.respinsLeft).toBe(3);
      expect(s.lockedCoins()).toHaveLength(1);
      expect(s.freeCells()).toHaveLength(3);
      expect(s.isLocked({ reel: 0, cell: 0 })).toBe(true);
    });

    it('throws when entering while active', () => {
      const s = make();
      s.enter([]);
      expect(() => s.enter([])).toThrow(/while a feature is active/);
    });

    it('throws on a duplicate seed cell', () => {
      const s = make();
      expect(() =>
        s.enter([
          { cell: { reel: 0, cell: 0 }, id: 'coin' },
          { cell: { reel: 0, cell: 0 }, id: 'coin' },
        ]),
      ).toThrow(/twice/);
    });

    it('throws on an out-of-grid seed', () => {
      const s = make();
      expect(() => s.enter([{ cell: { reel: 9, cell: 9 }, id: 'coin' }])).toThrow(/outside the grid/);
    });

    it('writes nothing when one seed coin is bad, so a retry does not inherit the rest', () => {
      const s = make(1);
      expect(() =>
        s.enter([
          { cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 100 } },
          { cell: { reel: 9, cell: 9 }, id: 'coin', data: { value: 1 } },
        ]),
      ).toThrow(/outside the grid/);
      expect(s.phase).toBe('idle');
      expect(s.lockedCoins()).toEqual([]);

      // The retry plays out to feature:end carrying its own seed and nothing else.
      s.enter([{ cell: { reel: 1, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      s.beginWave([]);
      const end = s.endWave().effects.find((e) => e.type === 'feature:end');
      expect(end?.payload).toMatchObject({ coins: [{ cell: { reel: 1, cell: 0 }, data: { value: 5 } }] });
    });

    it('freezes the stored cell so the ledger key can not be corrupted', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      const coin = s.lockedCoins()[0];
      expect(() => {
        (coin.cell as { reel: number }).reel = 5;
      }).toThrow();
      // data stays mutable - the supported way to carry live value
      coin.data!.value = 50;
      expect(s.lockedCoins()[0].data!.value).toBe(50);
    });
  });

  describe('respin wave', () => {
    it('begins a wave from active: spins free cells, bumps the round', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      const { round, spinning, hitByKey } = s.beginWave([{ cell: { reel: 1, cell: 0 }, id: 'coin' }]);
      expect(round).toBe(1);
      expect(spinning).toHaveLength(3);
      expect(hitByKey.has('1,0')).toBe(true);
      expect(s.phase).toBe('spinning');
    });

    it('throws on respin before enter and while already spinning', () => {
      const s = make();
      expect(() => s.beginWave([])).toThrow(/before enter/);
      s.enter([]);
      s.beginWave([]);
      expect(() => s.beginWave([])).toThrow(/in flight/);
    });

    it('throws when a hit targets a locked cell', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      expect(() => s.beginWave([{ cell: { reel: 0, cell: 0 }, id: 'coin' }])).toThrow(/locked cell/);
    });

    it('throws on a duplicate hit to the same cell (no silent drop)', () => {
      const s = make();
      s.enter([]);
      expect(() =>
        s.beginWave([
          { cell: { reel: 0, cell: 0 }, id: 'coin' },
          { cell: { reel: 0, cell: 0 }, id: 'coin' },
        ]),
      ).toThrow(/twice/);
    });

    it('lands a hit (cell:landed + coin:locked) and a miss (cell:landed only)', () => {
      const s = make();
      s.enter([]);
      s.beginWave([{ cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      const hit = s.land({ reel: 0, cell: 0 }, { cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } });
      expect(types(hit)).toEqual(['cell:landed', 'coin:locked']);
      expect(hit[1].payload).toMatchObject({ locked: 1, capacity: 4 });
      const miss = s.land({ reel: 1, cell: 0 }, null);
      expect(types(miss)).toEqual(['cell:landed']);
      expect(miss[0].payload).toMatchObject({ coin: null });
    });

    it('resets the counter when a wave lands a coin', () => {
      const s = make(3);
      s.enter([]);
      s.beginWave([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      s.land({ reel: 0, cell: 0 }, { cell: { reel: 0, cell: 0 }, id: 'coin' });
      s.land({ reel: 1, cell: 0 }, null);
      const { effects } = s.endWave();
      expect(types(effects)).toEqual(['respins:changed', 'respin:end']);
      expect(effects[0].payload).toMatchObject({ value: 3, reason: 'hit-reset' });
      expect(s.phase).toBe('active');
    });

    it('decrements on a dry wave and ends the feature at zero', () => {
      const s = make(1);
      s.enter([]);
      s.beginWave([]);
      s.land({ reel: 0, cell: 0 }, null);
      const { effects } = s.endWave();
      expect(types(effects)).toEqual(['respins:changed', 'respin:end', 'feature:end']);
      expect(effects[0].payload).toMatchObject({ value: 0, reason: 'miss' });
      expect(s.phase).toBe('idle');
    });

    it('fires board:full and feature:end when the last cell locks', () => {
      const s = make(3);
      // seed 3 of 4, then land the 4th
      s.enter([
        { cell: { reel: 0, cell: 0 }, id: 'coin' },
        { cell: { reel: 1, cell: 0 }, id: 'coin' },
        { cell: { reel: 0, cell: 1 }, id: 'coin' },
      ]);
      s.beginWave([{ cell: { reel: 1, cell: 1 }, id: 'coin' }]);
      s.land({ reel: 1, cell: 1 }, { cell: { reel: 1, cell: 1 }, id: 'coin' });
      const { effects } = s.endWave();
      expect(types(effects)).toEqual(['respins:changed', 'respin:end', 'board:full', 'feature:end']);
      expect(effects[3].payload).toMatchObject({ full: true });
      expect(s.isFull).toBe(true);
      expect(s.phase).toBe('idle');
    });

    it('ends the feature on the first respin when enter() already fills the board', () => {
      const s = make(3);
      // seed all 4 cells - the board is full before any wave
      s.enter([
        { cell: { reel: 0, cell: 0 }, id: 'coin' },
        { cell: { reel: 1, cell: 0 }, id: 'coin' },
        { cell: { reel: 0, cell: 1 }, id: 'coin' },
        { cell: { reel: 1, cell: 1 }, id: 'coin' },
      ]);
      expect(s.phase).toBe('active');
      expect(s.isFull).toBe(true);
      // a respin has no free cells to spin; it must end the feature as full
      const { round, spinning } = s.beginWave([]);
      expect(round).toBe(1);
      expect(spinning).toHaveLength(0);
      const { effects, landed } = s.endWave();
      expect(types(effects)).toEqual(['respins:changed', 'respin:end', 'board:full', 'feature:end']);
      expect(effects[3].payload).toMatchObject({ full: true });
      expect(landed).toHaveLength(0);
      expect(s.phase).toBe('idle');
    });
  });

  describe('release', () => {
    it('removes locked coins and reports the remaining count', () => {
      const s = make();
      s.enter([
        { cell: { reel: 0, cell: 0 }, id: 'coin' },
        { cell: { reel: 1, cell: 0 }, id: 'coin' },
      ]);
      const { effects, released } = s.release([{ reel: 0, cell: 0 }]);
      expect(released).toHaveLength(1);
      expect(types(effects)).toEqual(['coin:released']);
      expect(effects[0].payload).toMatchObject({ remaining: 1 });
      expect(s.isLocked({ reel: 0, cell: 0 })).toBe(false);
    });

    it('ignores a free cell', () => {
      const s = make();
      s.enter([]);
      const { effects, released } = s.release([{ reel: 0, cell: 0 }]);
      expect(released).toHaveLength(0);
      expect(effects).toHaveLength(0);
    });
  });

  describe('setSymbolAt (swap)', () => {
    it('rewrites a locked coin in place', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      s.swap({ reel: 0, cell: 0 }, 'major', { value: 100 });
      expect(s.coinAt({ reel: 0, cell: 0 })).toMatchObject({ id: 'major', data: { value: 100 } });
    });

    it('keeps prior data when none is passed', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin', data: { value: 5 } }]);
      s.swap({ reel: 0, cell: 0 }, 'major', undefined);
      expect(s.coinAt({ reel: 0, cell: 0 })).toMatchObject({ id: 'major', data: { value: 5 } });
    });

    it('throws on a non-locked cell', () => {
      const s = make();
      s.enter([]);
      expect(() => s.swap({ reel: 0, cell: 0 }, 'major', undefined)).toThrow(/non-locked/);
    });
  });

  describe('reset', () => {
    it('clears to idle and fires feature:reset (never coin:released)', () => {
      const s = make(3);
      s.enter([
        { cell: { reel: 0, cell: 0 }, id: 'coin' },
        { cell: { reel: 1, cell: 0 }, id: 'coin' },
      ]);
      const fx = s.reset();
      expect(types(fx)).toEqual(['feature:reset']);
      expect(fx[0].payload).toMatchObject({ clearedCoins: 2 });
      expect(s.phase).toBe('idle');
      expect(s.respinsLeft).toBe(0);
      expect(s.lockedCoins()).toHaveLength(0);
    });
  });

  describe('mid-wave guards', () => {
    it('throws on release() while a wave is in flight', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      s.beginWave([]); // -> spinning
      expect(() => s.release([{ reel: 0, cell: 0 }])).toThrow(/wave is in flight/);
    });

    it('throws on swap() while a wave is in flight', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      s.beginWave([]); // -> spinning
      expect(() => s.swap({ reel: 0, cell: 0 }, 'major', undefined)).toThrow(/wave is in flight/);
    });
  });

  describe('abortWave', () => {
    it('restores phase from spinning to active so the board recovers', () => {
      const s = make();
      s.enter([{ cell: { reel: 1, cell: 1 }, id: 'coin' }]);
      s.beginWave([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      s.land({ reel: 0, cell: 0 }, { cell: { reel: 0, cell: 0 }, id: 'coin' });
      expect(s.phase).toBe('spinning');
      s.abortWave();
      expect(s.phase).toBe('active');
      // the cell that already landed stays locked
      expect(s.isLocked({ reel: 0, cell: 0 })).toBe(true);
      // recovery: a fresh wave begins without throwing "wave in flight",
      // and the aborted wave's landing doesn't leak into the new one
      expect(() => s.beginWave([])).not.toThrow();
      const { landed } = s.endWave();
      expect(landed).toHaveLength(0);
    });

    it('is a no-op when no wave is in flight', () => {
      const s = make();
      s.enter([]);
      expect(s.phase).toBe('active');
      s.abortWave();
      expect(s.phase).toBe('active');
    });
  });

  describe('stray-landing guards', () => {
    it('land() is a no-op outside a wave', () => {
      const s = make();
      s.enter([]); // active, not spinning
      const fx = s.land({ reel: 0, cell: 0 }, { cell: { reel: 0, cell: 0 }, id: 'coin' });
      expect(fx).toEqual([]);
      expect(s.isLocked({ reel: 0, cell: 0 })).toBe(false);
    });

    it('endWave() is a no-op outside a wave and leaves the counter untouched', () => {
      const s = make(3);
      s.enter([]); // active, not spinning
      const { effects, landed } = s.endWave();
      expect(effects).toEqual([]);
      expect(landed).toHaveLength(0);
      expect(s.respinsLeft).toBe(3);
      expect(s.phase).toBe('active');
    });

    it('reset() mid-wave is not resurrected by a stray landing or the closing endWave', () => {
      const s = make();
      s.enter([{ cell: { reel: 0, cell: 0 }, id: 'coin' }]);
      s.beginWave([{ cell: { reel: 1, cell: 0 }, id: 'coin' }]); // spinning
      s.reset(); // hard clear back to idle, even with a wave in flight
      expect(s.phase).toBe('idle');
      expect(s.lockedCoins()).toHaveLength(0);
      // a cell settling after the reset must not re-lock into the cleared ledger
      const stray = s.land({ reel: 1, cell: 0 }, { cell: { reel: 1, cell: 0 }, id: 'coin' });
      expect(stray).toEqual([]);
      expect(s.lockedCoins()).toHaveLength(0);
      // and the original wave's closing endWave must not flip back to active
      const { effects } = s.endWave();
      expect(effects).toEqual([]);
      expect(s.phase).toBe('idle');
    });
  });
});

describe('HoldAndWinState inactive cells', () => {
  const TOP: HwCell = { reel: 0, cell: 0 };
  const BOTTOM: HwCell = { reel: 0, cell: 1 };
  const dormant = () =>
    new HoldAndWinState<{ value: number }>(CELLS, 3, [{ reel: 0, cell: 1 }, { reel: 1, cell: 1 }]);

  it('keeps dormant cells out of capacity and the free set', () => {
    const s = dormant();
    expect(s.capacity).toBe(2);
    expect(s.freeCells()).toEqual([{ reel: 0, cell: 0 }, { reel: 1, cell: 0 }]);
    expect(s.inactiveCells()).toEqual([{ reel: 0, cell: 1 }, { reel: 1, cell: 1 }]);
    expect(s.isActive(TOP)).toBe(true);
    expect(s.isActive(BOTTOM)).toBe(false);
  });

  it('throws when a dormant cell is given outside the grid', () => {
    expect(() => new HoldAndWinState(CELLS, 3, [{ reel: 9, cell: 9 }])).toThrow(/outside the grid/);
  });

  it('refuses a seed or a hit on a dormant cell', () => {
    const s = dormant();
    expect(() => s.enter([{ cell: BOTTOM, id: 'coin' }])).toThrow(/inactive cell 0,1/);
    s.enter([]);
    expect(() => s.beginWave([{ cell: BOTTOM, id: 'coin' }])).toThrow(/inactive cell 0,1/);
  });

  it('spins only the active free cells and fills on the active count', () => {
    const s = dormant();
    s.enter([{ cell: TOP, id: 'coin', data: { value: 1 } }]);
    const wave = s.beginWave([{ cell: { reel: 1, cell: 0 }, id: 'coin', data: { value: 2 } }]);
    expect(wave.spinning).toEqual([{ reel: 1, cell: 0 }]);
    s.land({ reel: 1, cell: 0 }, wave.hitByKey.get('1,0') ?? null);
    const { effects } = s.endWave();
    expect(s.isFull).toBe(true);
    expect(types(effects)).toContain('board:full');
  });

  it('activate wakes cells, grows capacity and reports once', () => {
    const s = dormant();
    s.enter([]);
    const fx = s.activate([BOTTOM, { reel: 1, cell: 1 }]);
    expect(types(fx)).toEqual(['cells:activated']);
    expect(fx[0].payload).toEqual({
      cells: [{ reel: 0, cell: 1 }, { reel: 1, cell: 1 }],
      capacity: 4,
    });
    expect(s.capacity).toBe(4);
    expect(s.freeCells()).toHaveLength(4);
    // already active: nothing to report
    expect(s.activate([BOTTOM])).toEqual([]);
  });

  it('wakes none of the cells when one is outside the grid, so a retry reports them all', () => {
    const s = dormant();
    s.enter([]);
    expect(() => s.activate([BOTTOM, { reel: 9, cell: 9 }])).toThrow(/outside the grid|9,9/);
    expect(s.isActive(BOTTOM)).toBe(false);
    expect(s.capacity).toBe(2);
    const fx = s.activate([BOTTOM]);
    expect(fx[0].payload).toEqual({ cells: [{ reel: 0, cell: 1 }], capacity: 3 });
  });

  it('refuses to activate while a wave is in flight', () => {
    const s = dormant();
    s.enter([]);
    s.beginWave([]);
    expect(() => s.activate([BOTTOM])).toThrow(/wave is in flight/);
  });

  it('reset puts activated cells back to dormant', () => {
    const s = dormant();
    s.enter([]);
    s.activate([BOTTOM]);
    expect(s.capacity).toBe(3);
    s.reset();
    expect(s.capacity).toBe(2);
    expect(s.isActive(BOTTOM)).toBe(false);
  });
});

describe('HoldAndWinState resume', () => {
  // A 3-cell column, infinite respins: the server decides when the bonus ends.
  const COLUMN: HwCell[] = [0, 1, 2].map((cell) => ({ reel: 0, cell }));
  const fill = (s: HoldAndWinState<{ value: number }>) => {
    s.enter([{ cell: COLUMN[0], id: 'coin' }]);
    s.beginWave([{ cell: COLUMN[1], id: 'coin' }, { cell: COLUMN[2], id: 'mystery' }]);
    s.land(COLUMN[1], { cell: COLUMN[1], id: 'coin' });
    s.land(COLUMN[2], { cell: COLUMN[2], id: 'mystery' });
    return s.endWave();
  };

  it('continues a feature that ended on a full board once a cell is released', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, Number.POSITIVE_INFINITY);
    expect(types(fill(s).effects)).toEqual(['respins:changed', 'respin:end', 'board:full', 'feature:end']);
    expect(s.phase).toBe('idle');

    // The Mystery reveals into nothing and leaves its cell.
    s.release([COLUMN[2]]);
    expect(s.phase).toBe('idle');
    const fx = s.resume();
    expect(types(fx)).toEqual(['feature:resume']);
    expect(fx[0].payload).toEqual({ free: [COLUMN[2]], respins: Number.POSITIVE_INFINITY, round: 1 });
    expect(s.phase).toBe('active');
    expect(s.round).toBe(1);
    expect(s.lockedCoins().map((c) => c.cell)).toEqual([COLUMN[0], COLUMN[1]]);

    // The next respin spins the freed cell only, and the round goes on from 1.
    const wave = s.beginWave([]);
    expect(wave.round).toBe(2);
    expect(wave.spinning).toEqual([COLUMN[2]]);
  });

  it('keeps the counter as the full board left it', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    fill(s);
    expect(s.respinsLeft).toBe(3); // the wave hit, so it reset
    s.release([COLUMN[2]]);
    s.resume();
    expect(s.respinsLeft).toBe(3);
  });

  it('ends again, and can resume again, when the board fills again', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    fill(s);
    s.release([COLUMN[2]]);
    s.resume();
    s.beginWave([{ cell: COLUMN[2], id: 'coin' }]);
    s.land(COLUMN[2], { cell: COLUMN[2], id: 'coin' });
    const { effects } = s.endWave();
    expect(types(effects)).toContain('feature:end');
    expect(effects.find((e) => e.type === 'feature:end')?.payload).toMatchObject({ rounds: 2, full: true });
    s.release([COLUMN[0]]);
    expect(() => s.resume()).not.toThrow();
  });

  it('continues after activate() opens dormant cells on a full board', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3, [COLUMN[2]]);
    s.enter([{ cell: COLUMN[0], id: 'coin' }]);
    s.beginWave([{ cell: COLUMN[1], id: 'coin' }]);
    s.land(COLUMN[1], { cell: COLUMN[1], id: 'coin' });
    expect(types(s.endWave().effects)).toContain('board:full');
    s.activate([COLUMN[2]]);
    expect(types(s.resume())).toEqual(['feature:resume']);
    expect(s.beginWave([]).spinning).toEqual([COLUMN[2]]);
  });

  it('refuses a board that is still full', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    fill(s);
    expect(() => s.resume()).toThrow(/still full/);
    expect(s.phase).toBe('idle');
  });

  it('refuses a feature that ran out of respins', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 1);
    s.enter([{ cell: COLUMN[0], id: 'coin' }]);
    s.beginWave([]);
    expect(s.endWave().effects.find((e) => e.type === 'feature:end')?.payload).toMatchObject({ full: false });
    expect(() => s.resume()).toThrow(/ended on a full board/);
  });

  it('refuses before enter(), after reset(), and while the feature runs', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    expect(() => s.resume()).toThrow(/ended on a full board/);
    fill(s);
    s.release([COLUMN[2]]);
    s.reset();
    expect(() => s.resume()).toThrow(/ended on a full board/);
    s.enter([{ cell: COLUMN[0], id: 'coin' }]);
    expect(() => s.resume()).toThrow(/while the feature is active/);
    s.beginWave([]);
    expect(() => s.resume()).toThrow(/while the feature is spinning/);
  });

  it('only once per ended feature', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    fill(s);
    s.release([COLUMN[2]]);
    s.resume();
    expect(() => s.resume()).toThrow(/while the feature is active/);
  });

  it('leaves the collect flow alone: release() after the end does not resume by itself', () => {
    const s = new HoldAndWinState<{ value: number }>(COLUMN, 3);
    fill(s);
    s.release(COLUMN);
    expect(s.phase).toBe('idle');
    expect(() => s.enter([{ cell: COLUMN[1], id: 'coin' }])).not.toThrow();
    // A new feature started; the old full-board end no longer counts.
    s.beginWave([]);
    s.endWave();
    expect(() => s.resume()).toThrow(/while the feature is active/);
  });
});
