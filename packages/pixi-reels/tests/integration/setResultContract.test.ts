/**
 * setResult() takes one column per reel, each as long as the reel it lands
 * on, and only while a round is in flight. Each of these used to be silent:
 * too few columns hung the spin and threw from inside the slam, a column of
 * the wrong length landed a grid the server never sent, and a result handed
 * over before spin() was dropped.
 */
import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { onNotice } from '../../src/utils/notify.js';

const SYMBOLS = ['a', 'b'];

describe('setResult() contract', () => {
  it('throws when the grid has fewer columns than the set has reels', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const spin = h.reelSet.spin();
      expect(() => h.reelSet.setResult([{ visible: ['a', 'b', 'a'] }])).toThrow(
        /grid has 1 column\(s\) but the reel set has 3 reel\(s\)/,
      );
      // The round is still open and lands normally on a well-formed grid.
      h.reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }, { visible: ['a', 'b', 'a'] }]);
      h.reelSet.slamStop();
      const result = await spin;
      expect(result.symbols).toEqual([
        ['a', 'a', 'a'],
        ['b', 'b', 'b'],
        ['a', 'b', 'a'],
      ]);
    } finally {
      h.destroy();
    }
  });

  it('throws when a column is shorter or longer than its reel', () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      void h.reelSet.spin().catch(() => {});
      expect(() => h.reelSet.setResult([{ visible: ['a'] }, { visible: ['a', 'b', 'a'] }])).toThrow(
        /column 0 has 1 visible cell\(s\) but reel 0 lands 3/,
      );
      expect(() =>
        h.reelSet.setResult([{ visible: ['a', 'b', 'a'] }, { visible: ['a', 'b', 'a', 'b', 'a'] }]),
      ).toThrow(/column 1 has 5 visible cell\(s\) but reel 1 lands 3/);
    } finally {
      h.destroy();
    }
  });

  it('checks a pyramid column against its own reel', () => {
    const h = createTestReelSet({ reels: 3, visibleCells: [3, 5, 3], symbolIds: SYMBOLS });
    try {
      void h.reelSet.spin().catch(() => {});
      expect(() =>
        h.reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }]),
      ).toThrow(/column 1 has 3 visible cell\(s\) but reel 1 lands 5/);
    } finally {
      h.destroy();
    }
  });

  it('does not read a held reel column', async () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const spin = h.reelSet.spin({ holdReels: [0] });
      h.reelSet.setResult([{ visible: [] }, { visible: ['b', 'b', 'b'] }]);
      h.reelSet.slamStop();
      const result = await spin;
      expect(result.symbols[1]).toEqual(['b', 'b', 'b']);
    } finally {
      h.destroy();
    }
  });

  it('throws when no spin is in flight', () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      expect(() => h.reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }])).toThrow(
        /no spin in flight/,
      );
    } finally {
      h.destroy();
    }
  });

  it('warns and ignores a result that arrives after its round was aborted', async () => {
    const h = createTestReelSet({ reels: 2, visibleCells: 3, symbolIds: SYMBOLS });
    const codes: string[] = [];
    const off = onNotice((n) => codes.push(n.code));
    try {
      const controller = new AbortController();
      const spin = h.reelSet.spin({ signal: controller.signal });
      controller.abort(new Error('fetch failed'));
      await expect(spin).rejects.toThrow('fetch failed');
      expect(() => h.reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }])).not.toThrow();
      expect(codes).toContain('late-result');
      // A new round clears the late window.
      const result = await h.spinAndLand([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }]);
      expect(result.symbols[0]).toEqual(['a', 'a', 'a']);
      expect(() => h.reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'b', 'b'] }])).toThrow(
        /no spin in flight/,
      );
    } finally {
      off();
      h.destroy();
    }
  });
});
