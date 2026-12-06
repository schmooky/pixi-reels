/**
 * ReelSetLink: several reel sets playing one round (a grid and a multiplier
 * reel beside it).
 */
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { ReelSetLink } from '../../src/core/ReelSetLink.js';

const GRID = [{ visible: ['a', 'b', 'a'] }, { visible: ['b', 'a', 'b'] }];
const MULTIPLIER = [{ visible: ['x5'] }];

function make() {
  const grid = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: ['a', 'b'] });
  const multiplier = createTestReelSet({ reels: 1, visibleCells: 1, symbolIds: ['x2', 'x5'] });
  return {
    grid,
    multiplier,
    destroy: () => {
      grid.destroy();
      multiplier.destroy();
    },
  };
}

describe('ReelSetLink', () => {
  it('spins every set and resolves with each result in link order', async () => {
    const h = make();
    const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet]);
    try {
      const round = link.spin();
      expect(h.grid.reelSet.isSpinning && h.multiplier.reelSet.isSpinning).toBe(true);
      link.setResult([GRID, MULTIPLIER]);
      link.skip();
      const [g, m] = await round;
      expect(g.symbols).toEqual([
        ['a', 'b', 'a'],
        ['b', 'a', 'b'],
      ]);
      expect(m.symbols).toEqual([['x5']]);
    } finally {
      link.destroy();
      h.destroy();
    }
  });

  it("stops in sequence: a set gets its grid only once the one before it landed", async () => {
    const h = make();
    const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet], { stop: 'sequence' });
    const order: string[] = [];
    h.grid.reelSet.events.on('spin:allLanded', () => order.push('grid'));
    h.multiplier.reelSet.events.on('spin:allLanded', () => order.push('multiplier'));
    try {
      const round = link.spin();
      link.setResult([GRID, MULTIPLIER]);
      // The multiplier is still waiting: a slam on it alone has nothing to land on.
      expect(() => h.multiplier.reelSet.slamStop()).toThrow();
      // One press lands the whole sequence.
      link.skip();
      const [, m] = await round;
      expect(m.symbols).toEqual([['x5']]);
      expect(order).toEqual(['grid', 'multiplier']);
    } finally {
      link.destroy();
      h.destroy();
    }
  });

  it('aborts every set when one set fails', async () => {
    const h = make();
    const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet]);
    try {
      const controller = new AbortController();
      const round = link.spin([{ signal: controller.signal }, undefined]);
      controller.abort(new Error('server down'));
      await expect(round).rejects.toThrow('server down');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(h.multiplier.reelSet.isSpinning).toBe(false);
      expect(link.isSpinning).toBe(false);
    } finally {
      link.destroy();
      h.destroy();
    }
  });

  it('abortSpin() voids the round on every set', async () => {
    const h = make();
    const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet]);
    try {
      const before = [h.grid.reelSet.getVisibleGrid(), h.multiplier.reelSet.getVisibleGrid()];
      const round = link.spin();
      expect(link.abortSpin(new Error('server down'))).toBe(true);
      await expect(round).rejects.toThrow('server down');
      expect([h.grid.reelSet.getVisibleGrid(), h.multiplier.reelSet.getVisibleGrid()]).toEqual(before);
      expect(link.isSpinning).toBe(false);
    } finally {
      link.destroy();
      h.destroy();
    }
  });

  it('pauses and scales time on every set', () => {
    const h = make();
    const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet]);
    try {
      link.pause();
      expect(h.grid.reelSet.isPaused && h.multiplier.reelSet.isPaused).toBe(true);
      link.resume();
      link.timeScale = 0.5;
      expect(h.multiplier.reelSet.timeScale).toBe(0.5);
    } finally {
      link.destroy();
      h.destroy();
    }
  });

  it('refuses one set, a set linked twice and results before a spin', () => {
    const h = make();
    try {
      expect(() => new ReelSetLink([h.grid.reelSet])).toThrow(RangeError);
      expect(() => new ReelSetLink([h.grid.reelSet, h.grid.reelSet])).toThrow(/linked twice/);
      const link = new ReelSetLink([h.grid.reelSet, h.multiplier.reelSet]);
      expect(() => link.setResult([GRID, MULTIPLIER])).toThrow(/no round in flight/);
      link.destroy();
    } finally {
      h.destroy();
    }
  });
});
