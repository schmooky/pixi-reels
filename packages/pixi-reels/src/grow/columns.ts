import type { ReelSet } from '../core/ReelSet.js';
import type { Reel } from '../core/Reel.js';
import type { SetColumnOptions } from '../core/expand.js';
import type { CellPin } from '../pins/CellPin.js';
import { pinKey } from '../pins/CellPin.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import { columnTargetToStrip } from '../frame/ColumnTarget.js';
import { noticeWarnOnce } from '../utils/notify.js';

// Setting one reel's column at rest: what `setColumn()`, `splitSymbol()`,
// `resetColumns()` and a MultiWays `restore()` share. The grow and layout
// features both import it.

/**
 * The cell size `reel` takes at `cells` cells under `options.height`: its
 * own for `'grow'`; for `'keep'`, its height shared out, with that height
 * passed on so it does not drift by rounding through the cell size.
 */
export function columnGeometry(set: ReelSet, reel: number, cells: number, options: SetColumnOptions, method: string): { cellMain: number; extent?: number } {
  const height = options.height ?? (set._isMultiWaysSlot ? 'keep' : 'grow');
  const target = set._reels[reel];
  if (height === 'grow') {
    if (set._isMultiWaysSlot) {
      throw new Error(
        `ReelSet.${method}: a MultiWays reel's height is fixed (multiways reelExtent), so it cannot ` +
          "grow. Use height: 'keep', the default there.",
      );
    }
    return { cellMain: target.cellMain };
  }
  if (height !== 'keep') {
    throw new RangeError(`ReelSet.${method}: height must be 'grow' or 'keep', got ${String(height)}.`);
  }
  if (set._isMultiWaysSlot && (cells < set._multiwaysMinCells || cells > set._multiwaysMaxCells)) {
    throw new RangeError(
      `ReelSet.${method}: ${cells} cells is outside the MultiWays range ` +
        `[${set._multiwaysMinCells}, ${set._multiwaysMaxCells}]. Raise the builder's multiways({ maxCells }) ` +
        'to split further.',
    );
  }
  const extent = set._isMultiWaysSlot ? set._multiwaysReelExtent : target.extent;
  const cellMain = (extent - (cells - 1) * target.mainGap) / cells;
  if (!(cellMain > 0)) {
    throw new RangeError(
      `ReelSet.${method}: ${cells} cells with ${target.mainGap}px gaps do not fit reel ${reel}'s ${extent}px.`,
    );
  }
  return { cellMain, extent };
}

/**
 * `setColumn()` past its argument checks. `check` is the content that is
 * new to the board, held to a landing's rule that a big symbol fits, and
 * to the rule that a pin keeps its symbol; `shift` moves the pins at and
 * after a cell along with their symbols; `cellMain` (and `extent`, for a
 * kept height) is the reel's geometry after.
 */
export function applyColumn(set: ReelSet, reel: number, column: ColumnTarget, opts: { check?: ColumnTarget; shift?: { from: number; by: number }; cellMain: number; extent?: number }): void {
  const cells = column.visible.length;
  const rows = set._reels.map((r, i) => (i === reel ? cells : r.visibleCells));
  const cellsFor = (r: number): number => rows[r];
  const shift = opts.shift;
  const pins = [...set._pins.values()].filter((p) => p.reel === reel);
  const cellAfter = (pin: CellPin): number => (shift && pin.cell >= shift.from ? pin.cell + shift.by : pin.cell);
  if (opts.check) {
    const check = opts.check;
    set._spinController.coordinateBoard(
      set._reels.map((r, i) => (i === reel ? check : { visible: new Array<string>(r.visibleCells) })),
      cellsFor,
      'land',
    );
    for (const pin of pins) {
      const cell = cellAfter(pin);
      if (cell < cells && column.visible[cell] !== pin.symbolId) {
        throw new Error(
          `ReelSet.setColumn: (reel ${reel}, cell ${cell}) is pinned to '${pin.symbolId}', but the column ` +
            `shows '${String(column.visible[cell])}' there. Unpin it first, or keep the pinned symbol.`,
        );
      }
    }
  }

  const target = set._reels[reel];
  const fromCells = target.visibleCells;
  const moved: { pin: CellPin; from: number }[] = [];
  if (shift && shift.by !== 0) {
    const riding = pins.filter((p) => p.cell >= shift.from);
    for (const pin of riding) set._pins.delete(pinKey(reel, pin.cell));
    for (const pin of riding) {
      const next: CellPin = { ...pin, cell: pin.cell + shift.by, originCell: pin.originCell + shift.by };
      set._pins.set(pinKey(reel, next.cell), next);
      moved.push({ pin: next, from: pin.cell });
    }
  }
  for (const pin of [...set._pins.values()]) {
    if (pin.reel === reel && pin.cell >= cells) set.unpin(pin.reel, pin.cell);
  }
  if (set._spotlight.isActive) set._spotlight.hide();

  // The rest of the board is replayed through the coordinator. On this reel
  // only the cells that change are replaced; the other reels keep theirs
  // unless the replay changed them.
  const board = set._spinController.coordinateBoard(
    set._reels.map((r, i) => (i === reel ? column : r.getTarget())),
    cellsFor,
    'rest',
  );
  target.editStrip(columnTargetToStrip(board[reel], target.bufferStart), cells, opts.cellMain, opts.extent);
  set._reels.forEach((r, i) => {
    if (i !== reel && !showsTarget(set, r, board[i])) r.placeSymbols(board[i]);
  });
  set._afterBoardChange();
  if (maskShowsBuffers(set)) {
    noticeWarnOnce(
      'shared-mask-jagged',
      'ReelSet.setColumn: the reels now differ in height, but the mask covers the board as one box, so a ' +
        "shorter reel shows the buffer cells past its window. Use a per-reel mask: RectMaskStrategy, or " +
        "RoundedRectMaskStrategy({ scope: 'reel' }).",
    );
  }
  set._bus.emit('column:set', { reelIndex: reel, fromCells, toCells: cells });
  for (const { pin, from } of moved) set._bus.emit('pin:moved', pin, { reel, cell: from });
}

/**
 * Whether the mask shows anything just past a shorter reel's window, where
 * its buffer cells sit: what one box over reels of different heights does,
 * whichever strategy drew it.
 */
function maskShowsBuffers(set: ReelSet): boolean {
  const mask = set._viewport.maskGraphics;
  const tallest = set._tallestExtent();
  return set._reels.some((reel) => {
    if (tallest - reel.extent < 1) return false;
    const cross = reel.axis.getCross(reel.container) + reel.cellCross / 2;
    return [reel.mainOffset - 1, reel.mainOffset + reel.extent + 1]
      .filter((main) => main > 0 && main < tallest)
      .some((main) => mask.containsPoint(reel.axis.toScreen(cross, main)));
  });
}

/** Whether `reel` already shows `target`, slot for slot. */
function showsTarget(set: ReelSet, reel: Reel, target: ColumnTarget): boolean {
  const strip = columnTargetToStrip(target, reel.bufferStart);
  return strip.length === reel.symbols.length && strip.every((id, i) => id === reel.symbols[i].symbolId);
}
