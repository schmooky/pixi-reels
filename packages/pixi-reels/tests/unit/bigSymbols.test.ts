import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';

describe('big symbols', () => {
  it('lands a 2x2 block, anchor cell reports anchor id, OCCUPIED cells do too', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 5,
      visibleCells: 3,
      symbolIds: ['a', 'bonus'],
      symbolData: { bonus: { weight: 0, size: { reels: 2, cells: 2 } } },
    });
    try {
      await spinAndLand([
        { visible: ['a', 'a', 'a'] },
        { visible: ['a', 'a', 'a'] },
        { visible: ['bonus', 'X', 'a'] }, // server places anchor; engine paints OCCUPIED
        { visible: ['Y', 'Z', 'a'] },     // ignored. engine paints OCCUPIED
        { visible: ['a', 'a', 'a'] },
      ]);
      // Same-reel resolution at the Reel level.
      const reel2 = reelSet.reels[2];
      expect(reel2.getVisibleSymbols()[0]).toBe('bonus'); // anchor
      expect(reel2.getVisibleSymbols()[1]).toBe('bonus'); // intra-reel OCCUPIED -> anchor

      // Cross-reel resolution via the ReelSet API.
      const grid = reelSet.getVisibleGrid();
      expect(grid[2][0]).toBe('bonus');
      expect(grid[2][1]).toBe('bonus');
      expect(grid[3][0]).toBe('bonus'); // cross-reel OCCUPIED resolved
      expect(grid[3][1]).toBe('bonus');
      expect(grid[4][0]).toBe('a');
    } finally {
      destroy();
    }
  });

  it('getSymbolFootprint reports anchor + size for cells inside a 2x2 block', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 5,
      visibleCells: 3,
      symbolIds: ['a', 'bonus'],
      symbolData: { bonus: { weight: 0, size: { reels: 2, cells: 2 } } },
    });
    try {
      await spinAndLand([ { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['bonus', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] } ]);
      const fp = reelSet.getSymbolFootprint(2, 0);
      expect(fp).toEqual({ anchor: { reel: 2, cell: 0 }, size: { reels: 2, cells: 2 } });
      const fp2 = reelSet.getSymbolFootprint(3, 0);
      expect(fp2).toEqual({ anchor: { reel: 2, cell: 0 }, size: { reels: 2, cells: 2 } });
      const fp3 = reelSet.getSymbolFootprint(2, 1);
      expect(fp3).toEqual({ anchor: { reel: 2, cell: 0 }, size: { reels: 2, cells: 2 } });
      // Normal cell: 1x1 footprint at itself.
      const fp4 = reelSet.getSymbolFootprint(0, 0);
      expect(fp4).toEqual({ anchor: { reel: 0, cell: 0 }, size: { reels: 1, cells: 1 } });
    } finally {
      destroy();
    }
  });

  it('throws when block extends past the bottom of the strip', async () => {
    const { reelSet, destroy } = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      // total strip = bufferStart(1) + visibleCells(3) + bufferEnd(1) = 5.
      // 1x6 block at cell 0 needs cells 0..5. last cell (5) is one past
      // the strip end.
      symbolIds: ['a', 'giant'],
      symbolData: { giant: { weight: 0, size: { reels: 1, cells: 6 } } },
    });
    try {
      const abort = new AbortController();
      const promise = reelSet.spin({ signal: abort.signal });
      expect(() => {
        reelSet.setResult([
          { visible: ['giant', 'a', 'a'] },
          { visible: ['a', 'a', 'a'] },
          { visible: ['a', 'a', 'a'] },
        ]);
      }).toThrow(/extends past the bottom of the strip/);
      // No result is coming for this spin: aborting it is the exit for a
      // rejected result. slamStop() throws with nothing to land on.
      abort.abort();
      await promise.catch(() => {});
    } finally {
      destroy();
    }
  });

  it('throws when block extends past last column', async () => {
    const { reelSet, destroy } = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      symbolIds: ['a', 'wide'],
      symbolData: { wide: { weight: 0, size: { reels: 4, cells: 1 } } },
    });
    try {
      const abort = new AbortController();
      const promise = reelSet.spin({ signal: abort.signal });
      expect(() => {
        reelSet.setResult([
          { visible: ['a', 'a', 'a'] },
          { visible: ['a', 'a', 'a'] },
          { visible: ['wide', 'a', 'a'] },
        ]);
      }).toThrow(/exceeds reel count/);
      // No result is coming for this spin: aborting it is the exit for a
      // rejected result. slamStop() throws with nothing to land on.
      abort.abort();
      await promise.catch(() => {});
    } finally {
      destroy();
    }
  });

  it('rejects big-symbol registration on MultiWays slots at build()', () => {
    expect(() =>
      createTestReelSet({
        reels: 5,
        multiways: { minCells: 2, maxCells: 7, reelExtent: 600 },
        symbolIds: ['a', 'bonus'],
        symbolData: { bonus: { weight: 0, size: { reels: 2, cells: 2 } } },
      }),
    ).toThrow(/big symbol .* cannot be registered on a MultiWays slot/);
  });

  it('getBlockBounds returns the pixel rect for a 2x2 block from any cell', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 5,
      visibleCells: 3,
      symbolIds: ['a', 'bonus'],
      symbolData: { bonus: { weight: 0, size: { reels: 2, cells: 2 } } },
      symbolSize: { width: 100, height: 100 },
    });
    try {
      await spinAndLand([ { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['bonus', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] } ]);
      // From the anchor cell.
      const r1 = reelSet.getBlockBounds(2, 0);
      expect(r1.width).toBe(200);
      expect(r1.height).toBe(200);
      // From a non-anchor cell. same rect.
      const r2 = reelSet.getBlockBounds(3, 1);
      expect(r2).toEqual(r1);
      // 1x1 cell. equivalent to getCellBounds.
      const r3 = reelSet.getBlockBounds(0, 0);
      expect(r3.width).toBe(100);
      expect(r3.height).toBe(100);
    } finally {
      destroy();
    }
  });

  it('rejects big symbols with non-zero weight (random fill cannot place blocks)', () => {
    expect(() =>
      createTestReelSet({
        reels: 3,
        visibleCells: 3,
        symbolIds: ['a', 'bonus'],
        symbolData: { bonus: { weight: 5, size: { reels: 2, cells: 2 } } },
      }),
    ).toThrow(/big symbol .* must have weight 0/);
  });

  // --- Buffer-cell anchors (partial visibility) ------------------------
  // A 1xH block can land with its anchor in bufferStart (tail visible at
  // the top of the window) or with stubs spilling into bufferEnd (head
  // visible at the bottom). The coordinator scans the full strip range,
  // `_finalizeFrame` sizes anchors anywhere on the strip, and
  // `getVisibleSymbols` / `getSymbolFootprint` / `getBlockBounds` all
  // resolve consistently. including via a negative `anchor.cell` for
  // buffer-above anchors.

  it('lands a 1x3 with anchor in bufferStart. visible cell 0 reads the anchor id', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 2,
      symbolIds: ['a', 'b', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 3 } } },
    });
    try {
      // ColumnTarget form. Anchor at bufferStart[1] = cell -2. Block
      // spans cells -2, -1, 0. only the bottom cell shows in visible
      // cell 0. The coordinator paints OCCUPIED at cell -1 and cell 0
      // automatically; the user's `visible[0]` is overwritten.
      await spinAndLand([
        { visible: ['a', 'a', 'a'], bufferStart: [undefined, 'tall'] },
      ]);

      // Visible cell 0 resolves to the anchor via the negative-cell
      // occupancy added by `_finalizeFrame`'s bufferStart scan.
      const grid = reelSet.getVisibleGrid();
      expect(grid[0][0]).toBe('tall');
      expect(grid[0][1]).toBe('a');
      expect(grid[0][2]).toBe('a');
    } finally {
      destroy();
    }
  });

  it('lands a 1x2 with anchor in bufferStart[0]. top two cells of the block are off-screen, bottom shows at cell 0+1', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 1,
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 2 } } },
    });
    try {
      // Anchor at bufferStart[0] = cell -1. Block spans cells -1, 0.
      // Only cell 0 is visible; cell 1 and cell 2 are the user's `a` fillers.
      await spinAndLand([
        { visible: ['x', 'a', 'a'], bufferStart: ['tall'] },
      ]);
      const grid = reelSet.getVisibleGrid();
      expect(grid[0][0]).toBe('tall');
      expect(grid[0][1]).toBe('a');
      expect(grid[0][2]).toBe('a');
    } finally {
      destroy();
    }
  });

  it('lands a 1x2 with anchor at last visible cell. stub spills into bufferEnd', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 1,
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 2 } } },
    });
    try {
      // Anchor at visible cell 2 (last). Block spans cells 2, 3. cell 3
      // is bufferEnd[0]. Pre-feature this threw (`cell + h > cells`);
      // now it's a legal partial-visibility placement.
      await spinAndLand([
        { visible: ['a', 'a', 'tall'] },
      ]);
      const grid = reelSet.getVisibleGrid();
      expect(grid[0]).toEqual(['a', 'a', 'tall']);
      // Footprint reports the anchor at its actual visible cell.
      const fp = reelSet.getSymbolFootprint(0, 2);
      expect(fp.anchor.cell).toBe(2);
      expect(fp.size).toEqual({ reels: 1, cells: 2 });
    } finally {
      destroy();
    }
  });

  it('getSymbolFootprint returns a NEGATIVE anchor.cell for blocks anchored in bufferStart', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 2,
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 3 } } },
    });
    try {
      // Anchor at bufferStart[1] = cell -2.
      await spinAndLand([
        { visible: ['a', 'a', 'a'], bufferStart: [undefined, 'tall'] },
      ]);
      const fp = reelSet.getSymbolFootprint(0, 0);
      expect(fp.anchor.cell).toBe(-2);
      expect(fp.size).toEqual({ reels: 1, cells: 3 });
      // getBlockBounds handles the negative cell. returns the full
      // block's pixel rect (the off-screen portion is clipped by mask).
      const r = reelSet.getBlockBounds(0, 0);
      expect(r.height).toBeGreaterThan(0);
      expect(r.width).toBeGreaterThan(0);
    } finally {
      destroy();
    }
  });

  it('partial-visibility block + nudge = fully reveals the block', async () => {
    const { reelSet, spinAndLand, run, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 1,
      symbolIds: ['a', 'b', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 2 } } },
    });
    try {
      // 1x2 anchor at bufferStart[0]: block spans cells -1 and 0.
      // Visible reads ['tall' (via occupancy), 'a', 'a'].
      await spinAndLand([
        { visible: ['x', 'a', 'a'], bufferStart: ['tall'] },
      ]);
      expect(reelSet.getVisibleGrid()[0]).toEqual(['tall', 'a', 'a']);
      // Nudge down by 1. the anchor slides into visible cell 0, stub
      // moves to cell 1. Block fully visible.
      const result = await run(reelSet.nudge(0, {
        distance: 1,
        direction: 'forward',
        incoming: ['b'],
      }));
      expect(result.symbols[0]).toBe('tall');
      expect(result.symbols[1]).toBe('tall');
      expect(result.symbols[2]).toBe('a');
    } finally {
      destroy();
    }
  });

  it('strip-spin landing: 1x2 block at last visible cell + stub in bufferEnd lands cleanly', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      bufferSymbols: 1,
      symbolIds: ['a', 'b', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 2 } } },
    });
    try {
      // setResult goes through `_coordinateBigSymbols`, so a 1x2 anchor
      // at cell 2 (stub spilling into bufferEnd) should be legal.
      await spinAndLand([ { visible: ['a', 'a', 'tall'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] } ]);
      const grid = reelSet.getVisibleGrid();
      expect(grid[0]).toEqual(['a', 'a', 'tall']);
      // And the anchor's footprint reports correctly.
      const fp = reelSet.getSymbolFootprint(0, 2);
      expect(fp.anchor).toEqual({ reel: 0, cell: 2 });
      expect(fp.size).toEqual({ reels: 1, cells: 2 });
    } finally {
      destroy();
    }
  });

  // ReelMotion wrap thresholds depended on the assumption bufferEnd === 1
  //. `_maxY` was hard-coded to `(visibleCells + 1) * slotH`, which collapses
  // to `strip[last].y` exactly for bufferEnd=2 and triggers a phantom wrap
  // on the first advance tick. With the fix, maxY scales with bufferEnd
  // and nudge counts wraps exactly `distance` times.
  //
  // We assert the EXACT strip layout (anchor at strip[2], stubs at strip[3..4])
  // and not just visibleSymbols. Pre-fix the visible symbols read
  // `['?', 'tall', 'tall']` because the block landed at strip[3..5] with the
  // tail spilling into bufferEnd. exactly the "tail in lower buffer"
  // regression. Asserting strip-by-index catches that even if a future bug
  // happens to also produce the right `visibleSymbols` accidentally.
  it('nudge DOWN preserves block position when bufferEnd >= 2 (pre-fix: off-by-one)', async () => {
    const { reelSet, spinAndLand, run, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 2, // bufferStart=2 AND bufferEnd=2. total strip = 7.
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 3 } } },
    });
    try {
      // 1x3 anchor at bufferStart[1] = cell -2: block at cells -2, -1, 0.
      // Tail visible: visible[0] = stub mapped to 'tall', visible[1..2] = 'a'.
      await spinAndLand([
        { visible: ['a', 'a', 'a'], bufferStart: [undefined, 'tall'] },
      ]);
      expect(reelSet.getVisibleGrid()[0]).toEqual(['tall', 'a', 'a']);

      const reel = reelSet.reels[0];
      const OCC = '__pixi_reels_occupied__';

      // Pre-nudge: anchor at strip[0], stubs at strip[1..2].
      const preStrip = reel.symbols.map((s) => s.symbolId);
      expect(preStrip[0]).toBe('tall');
      expect(preStrip[1]).toBe(OCC);
      expect(preStrip[2]).toBe(OCC);

      // DOWN by 2: anchor moves from strip[0] (cell -2) to strip[2] (cell 0).
      // Block fills all three visible cells. Pre-fix this landed at strip[3]
      // because the wrap fired one tick too early. the tail slipped into
      // bufferEnd and only the top 2/3 of the block stayed visible.
      const result = await run(reelSet.nudge(0, {
        distance: 2,
        direction: 'forward',
        incoming: ['a', 'a'],
      }));
      expect(result.symbols).toEqual(['tall', 'tall', 'tall']);

      const postStrip = reel.symbols.map((s) => s.symbolId);
      expect(postStrip[2]).toBe('tall'); // anchor at cell 0
      expect(postStrip[3]).toBe(OCC);
      expect(postStrip[4]).toBe(OCC);
      // Bufferbelow must NOT carry any block cell. that was the
      // regression: tail ended up at strip[5] (= bufferEnd[0]).
      expect(postStrip[5]).not.toBe(OCC);
      expect(postStrip[5]).not.toBe('tall');

      // UP by 2 returns to tail-visible.
      const result2 = await run(reelSet.nudge(0, {
        distance: 2,
        direction: 'reverse',
        incoming: ['a', 'a'],
      }));
      expect(result2.symbols).toEqual(['tall', 'a', 'a']);

      const finalStrip = reel.symbols.map((s) => s.symbolId);
      expect(finalStrip[0]).toBe('tall');
      expect(finalStrip[1]).toBe(OCC);
      expect(finalStrip[2]).toBe(OCC);
    } finally {
      destroy();
    }
  });

  // The user-reported regression: when the recipe runs DOWN only (no UP),
  // pre-fix the block ended in a head-visible state with the tail in
  // bufferEnd. Post-fix the block ends in fully-visible state (anchor at
  // cell 0). This test mirrors that exact scenario verbatim.
  it('DOWN-only nudge from tail-visible lands the block fully visible, not head-visible', async () => {
    const { reelSet, spinAndLand, run, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 2,
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 3 } } },
    });
    try {
      await spinAndLand([
        { visible: ['a', 'a', 'a'], bufferStart: [undefined, 'tall'] },
      ]);

      const result = await run(reelSet.nudge(0, {
        distance: 2,
        direction: 'forward',
        incoming: ['a', 'a'],
      }));

      // All three visible cells show the block.
      expect(result.symbols).toEqual(['tall', 'tall', 'tall']);

      // And specifically the block did NOT land in head-visible with the
      // tail spilling into bufferEnd. Strip layout:
      //   bufferStart(2) | visible(3) | bufferEnd(2)
      //   [0..1]         | [2..4]     | [5..6]
      // Correct: anchor strip[2], stubs strip[3..4].
      // Regression: anchor strip[3], stubs strip[4..5] (stub at bufferEnd[0]).
      const OCC = '__pixi_reels_occupied__';
      const ids = reelSet.reels[0].symbols.map((s) => s.symbolId);
      expect(ids[2]).toBe('tall');
      expect(ids[5]).not.toBe(OCC);
    } finally {
      destroy();
    }
  });

  // Cross-reel buffer-above anchor: a 2x2 block whose anchor sits at
  // bufferStart[0] on the left reel. The block covers reel 0 cells -1, 0 and
  // reel 1 cells -1, 0. On reel 1, the visible[0] OccupiedStub must resolve
  // back to the anchor on reel 0 via the cross-reel resolver, even though
  // the anchor lives at a NEGATIVE cell.
  //
  // This exercises three branches together that no other test hits:
  //   - `_coordinateBigSymbols` painting OCCUPIED at `(reel=1, cell=-1)`
  //     AND `(reel=1, cell=0)` for a w>1 block anchored above visible.
  //   - The cross-reel resolver's `symbols[bufferStart + anchor.cell]`
  //     read with a negative `anchor.cell`.
  //   - `getSymbolFootprint` walking left from a cross-reel OCCUPIED cell
  //     whose own `_getAnchorRow` returns the visible cell (no per-reel
  //     occupancy on reel 1 because Scan 2 only sees its own anchor) and
  //     finding the leftward big-symbol owner that covers it.
  it('cross-reel 2x2 with anchor in bufferStart. resolves visible cells and footprint correctly', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 2,
      visibleCells: 3,
      bufferSymbols: 2,
      symbolIds: ['a', 'big'],
      symbolData: { big: { weight: 0, size: { reels: 2, cells: 2 } } },
    });
    try {
      // Anchor at (reel=0, bufferStart[0]) = (reel=0, cell=-1). Block covers
      // (0,-1)(anchor), (1,-1)(stub), (0,0)(stub), (1,0)(stub).
      // Visible: cell 0 across both cols shows the bottom of the block;
      // cells 1, 2 are random fillers.
      await spinAndLand([
        { visible: ['a', 'a', 'a'], bufferStart: ['big'] },
        { visible: ['a', 'a', 'a'] },
      ]);

      // Visible cell 0 on BOTH columns resolves to 'big':
      //   - reel 0: via local `_occupancy[0].anchorCell = -1` (Scan 2)
      //   - reel 1: via the cross-reel resolver walking left to reel 0
      const grid = reelSet.getVisibleGrid();
      expect(grid[0][0]).toBe('big');
      expect(grid[1][0]).toBe('big');
      expect(grid[0][1]).toBe('a');
      expect(grid[1][1]).toBe('a');

      // Footprint from EITHER cell of the visible bottom cell of the block
      // points back to the same anchor at (0, -1).
      const fpLeft = reelSet.getSymbolFootprint(0, 0);
      expect(fpLeft.anchor).toEqual({ reel: 0, cell: -1 });
      expect(fpLeft.size).toEqual({ reels: 2, cells: 2 });

      const fpRight = reelSet.getSymbolFootprint(1, 0);
      expect(fpRight.anchor).toEqual({ reel: 0, cell: -1 });
      expect(fpRight.size).toEqual({ reels: 2, cells: 2 });

      // Block bounds span both reels and reach above visible cell 0.
      const r = reelSet.getBlockBounds(1, 0);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
      // 1x1 cell bounds for comparison: block height must be ~2x.
      const cell = reelSet.getCellBounds(0, 1);
      expect(r.height).toBeGreaterThan(cell.height);
      expect(r.width).toBeGreaterThan(cell.width);
    } finally {
      destroy();
    }
  });

  // Cross-reel block at the LAST visible cell with stubs spilling into
  // bufferEnd on both columns. Mirror of the cross-reel buffer-above
  // test above, but for the bottom of the strip. Exercises
  // `_coordinateBigSymbols` painting OCCUPIED into bufferEnd positions
  // (`cell >= visibleCells`) across multiple reels, and the per-Reel
  // `placeSymbols` path consuming those positions during the slamStop
  // skip-path landing.
  it('cross-reel 2x2 anchored at last visible cell. stubs spill into bufferEnd on both columns', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 2,
      visibleCells: 3,
      bufferSymbols: 1,
      symbolIds: ['a', 'big'],
      symbolData: { big: { weight: 0, size: { reels: 2, cells: 2 } } },
    });
    try {
      // Anchor at (reel=0, cell=2). Block covers (0,2)(anchor), (1,2)(stub),
      // (0,3)(stub in bufferEnd[0]), (1,3)(stub in bufferEnd[0]).
      await spinAndLand([
        { visible: ['a', 'a', 'big'] },
        { visible: ['a', 'a', 'a'] },
      ]);

      const grid = reelSet.getVisibleGrid();
      expect(grid[0][2]).toBe('big');
      expect(grid[1][2]).toBe('big'); // cross-reel resolver

      const OCC = '__pixi_reels_occupied__';
      // bufferEnd[0] lives at strip index `bufferStart + visibleCells` = 1+3 = 4.
      const reel0BufferBelow = reelSet.reels[0].symbols[4].symbolId;
      const reel1BufferBelow = reelSet.reels[1].symbols[4].symbolId;
      // Both bufferEnd slots got painted OCCUPIED by the coordinator
      // and survived the skip-path placeSymbols.
      expect(reel0BufferBelow).toBe(OCC);
      expect(reel1BufferBelow).toBe(OCC);

      // Footprint from either visible-cell cell points to the same anchor.
      const fpLeft = reelSet.getSymbolFootprint(0, 2);
      const fpRight = reelSet.getSymbolFootprint(1, 2);
      expect(fpLeft.anchor).toEqual({ reel: 0, cell: 2 });
      expect(fpRight.anchor).toEqual({ reel: 0, cell: 2 });
      expect(fpLeft.size).toEqual({ reels: 2, cells: 2 });
    } finally {
      destroy();
    }
  });

  it('throws if the buffer-anchored block extends past the bottom of the strip', async () => {
    const { reelSet, destroy } = createTestReelSet({
      reels: 1,
      visibleCells: 3,
      bufferSymbols: 1,
      // Strip layout: bufferStart(1) | visible(3) | bufferEnd(1). 5 cells.
      // The check is `anchor.cell + h > visibleCells + bufferEnd`, i.e.
      // `cell + 4 > 4`. So legal anchor cells for h=4 are {-1, 0}:
      //   cell=-1 -> -1+4 = 3 -> 3 > 4 ? no -> fits (cells -1..2).
      //   cell= 0 ->  0+4 = 4 -> 4 > 4 ? no -> fits exactly (cells 0..3,
      //                                          last cell in bufferEnd).
      //   cell= 1 ->  1+4 = 5 -> 5 > 4 ? yes -> throws.
      //   cell= 2 ->  2+4 = 6 -> 6 > 4 ? yes -> throws (what this test uses).
      symbolIds: ['a', 'tall'],
      symbolData: { tall: { weight: 0, size: { reels: 1, cells: 4 } } },
    });
    try {
      const abort = new AbortController();
      const promise = reelSet.spin({ signal: abort.signal });
      expect(() => {
        reelSet.setResult([
          { visible: ['a', 'a', 'tall'] }, // anchor at cell 2, h=4 -> past strip
        ]);
      }).toThrow(/extends past the bottom of the strip/);
      // No result is coming for this spin: aborting it is the exit for a
      // rejected result. slamStop() throws with nothing to land on.
      abort.abort();
      await promise.catch(() => {});
    } finally {
      destroy();
    }
  });
});
