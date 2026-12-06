import type { ReelSet, ResizeOptions, RestoreState } from '../core/ReelSet.js';
import type { ReelSetFeature } from '../core/features.js';
import { applyColumn, columnGeometry } from '../grow/columns.js';

// The layout feature: `resize()` and `restore()`. Each function is the body
// of the `ReelSet` method of the same name; see that method for the contract.

function resize(set: ReelSet, options: ResizeOptions): void {
  set._assertAtRest('resize');
  const old = set._reelFactory.geometry;
  const width = options.symbolSize?.width ?? old.symbolWidth;
  const height = options.symbolSize?.height ?? old.symbolHeight;
  const gapX = options.gap?.x ?? old.gapX;
  const gapY = options.gap?.y ?? old.gapY;
  for (const [name, value] of [['symbolSize.width', width], ['symbolSize.height', height]] as const) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`ReelSet.resize: ${name} must be a finite number above 0, got ${String(value)}.`);
    }
  }
  for (const [name, value] of [['gap.x', gapX], ['gap.y', gapY]] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`ReelSet.resize: ${name} must be a finite number, 0 or more, got ${String(value)}.`);
    }
  }
  if (width === old.symbolWidth && height === old.symbolHeight && gapX === old.gapX && gapY === old.gapY) return;

  const axis = set._reels[0].axis;
  const oldMain = axis.toLocal(old.symbolWidth, old.symbolHeight).main;
  const oldGap = axis.toLocal(old.gapX, old.gapY).main;
  const newMain = axis.toLocal(width, height).main;
  const newGap = axis.toLocal(gapX, gapY).main;
  const scale = newMain / oldMain;
  const natural = (cells: number, main: number, gap: number): number => cells * main + (cells - 1) * gap;

  // Size every reel before changing any, so a gap too wide changes nothing.
  const layouts = set._reels.map((reel, i) => {
    const cells = reel.visibleCells;
    const atNatural = !set._isMultiWaysSlot && Math.abs(reel.extent - natural(cells, oldMain, oldGap)) < 1e-6;
    const extent = atNatural ? natural(cells, newMain, newGap) : reel.extent * scale;
    const cellMain = (extent - (cells - 1) * newGap) / cells;
    if (!(cellMain > 0)) {
      throw new RangeError(
        `ReelSet.resize: reel ${i} would have no room for its ${cells} cells at gap ${newGap}. Use a smaller gap.`,
      );
    }
    return { extent, cellMain };
  });

  if (set._spotlight.isActive) set._spotlight.hide();
  set._reelFactory.setGeometry(width, height, gapX, gapY);
  for (let i = 0; i < set._reels.length; i++) {
    const { extent, cellMain } = layouts[i];
    set._reels[i].relayout({
      symbolWidth: width,
      symbolHeight: height,
      gapX,
      gapY,
      cellMain,
      spinCellSize: set._isMultiWaysSlot ? newMain : cellMain,
      extent,
      curveFocus: set._reelFactory.curveFocus(i),
    });
  }
  set._multiwaysReelExtent *= scale;
  for (const base of set._baseCells) {
    base.cellMain = Math.abs(base.cellMain - oldMain) < 1e-6 ? newMain : base.cellMain * scale;
  }
  set._afterBoardChange();
  set._bus.emit('layout:changed', { symbolWidth: width, symbolHeight: height, gap: { x: gapX, y: gapY } });
}

function restore(set: ReelSet, state: RestoreState): void {
  set._assertAtRest('restore');
  const grid = state.grid;
  set._assertGrid(grid, 'restore()');
  if (grid.length !== set._reels.length) {
    throw new RangeError(
      `restore(): grid has ${grid.length} column(s) but the reel set has ${set._reels.length} reel(s).`,
    );
  }
  const cellsFor = (r: number): number => grid[r].visible.length;
  for (let r = 0; r < grid.length; r++) {
    const cells = cellsFor(r);
    if (set._isMultiWaysSlot) {
      if (cells < set._multiwaysMinCells || cells > set._multiwaysMaxCells) {
        throw new RangeError(
          `restore(): column ${r} has ${cells} cells, outside the MultiWays range ` +
            `[${set._multiwaysMinCells}, ${set._multiwaysMaxCells}].`,
        );
      }
    } else if (cells !== set._reels[r].visibleCells) {
      throw new RangeError(
        `restore(): column ${r} has ${cells} visible cell(s) but reel ${r} has ${set._reels[r].visibleCells}. ` +
          'Grow the board to the saved shape first (addReels, addRows, setColumn).',
      );
    }
    const data = grid[r].data;
    if (data && data.length > cells) {
      throw new RangeError(`restore(): column ${r} has ${data.length} data entries but ${cells} visible cell(s).`);
    }
  }
  set._assertKnownIds(grid, 'restore()');
  const pins = state.pins ?? [];
  for (const pin of pins) {
    if (pin.reel < 0 || pin.reel >= grid.length || pin.cell < 0 || pin.cell >= cellsFor(pin.reel)) {
      throw new RangeError(`restore(): pin at (${pin.reel}, ${pin.cell}) is off the board.`);
    }
  }
  // Validates every block before anything changes.
  const board = set._spinController.coordinateBoard(grid, cellsFor, 'rest');

  if (set._spotlight.isActive) set._spotlight.hide();
  for (const pin of [...set._pins.values()]) set.unpin(pin.reel, pin.cell);
  for (let r = 0; r < board.length; r++) {
    const cells = cellsFor(r);
    if (cells !== set._reels[r].visibleCells) {
      applyColumn(set, r, board[r], columnGeometry(set, r, cells, {}, 'restore'));
    }
    set._reels[r].placeSymbols(board[r]);
  }
  for (const pin of pins) {
    set.pin(pin.reel, pin.cell, pin.symbolId, {
      turns: pin.turns,
      payload: pin.payload,
      originCell: pin.originCell,
      migration: pin.migration,
    });
  }
}

/** Laying the board out again at rest (`resize()`) and putting a saved board back (`restore()`). */
export const layout: ReelSetFeature = {
  name: 'layout',
  methods: { resize, restore },
};
