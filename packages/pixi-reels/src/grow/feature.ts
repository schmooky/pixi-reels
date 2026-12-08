import type { ReelSet } from '../core/ReelSet.js';
import type { Reel } from '../core/Reel.js';
import type { ReelSetFeature } from '../core/features.js';
import type {
  AddReelsOptions,
  AddRowsOptions,
  ExpandOptions,
  ExpandResult,
  ExpandStep,
  ExpandStepLanded,
  SetColumnOptions,
} from '../core/expand.js';
import { planExpandSteps } from '../core/expand.js';
import { assertAnticipationOptions } from '../spin/SpinController.js';
import { pinKey } from '../pins/CellPin.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import { assertBufferCountsInRange, assertColumnTargets } from '../frame/ColumnTarget.js';
import { V1_OPTION_KEYS, assertNoV1Keys } from '../config/v1Renames.js';
import { applyColumn, columnGeometry } from './columns.js';

// The grow feature: `addReels()`, `removeReels()`, `addRows()`,
// `removeRows()`, `setColumn()`, `splitSymbol()`, `resetColumns()` and
// `expand()`. Each function is the body of the `ReelSet` method of the same
// name; see that method for the contract.

function addReels(set: ReelSet, count: number, options: AddReelsOptions = {}): readonly Reel[] {
  set._assertCanResize('addReels');
  return addReelsUnchecked(set, count, options);
}

function removeReels(set: ReelSet, count?: number): void {
  set._assertCanResize('removeReels');
  const total = set._reels.length;
  if (count === undefined) {
    count = total - set._builtReelCount;
    if (count <= 0) return;
  }
  if (!Number.isInteger(count) || count < 1 || count >= total) {
    throw new RangeError(
      `removeReels: count must be a whole number from 1 to ${total - 1} (the set has ${total} reels ` +
        `and keeps at least one), got ${String(count)}.`,
    );
  }
  const from = total - count;
  for (const pin of [...set._pins.values()]) {
    if (pin.reel >= from) set.unpin(pin.reel, pin.cell);
  }
  if (set._spotlight.isActive) set._spotlight.hide();

  const removed = set._reels.splice(from, count);
  for (const reel of removed) reel.destroy();
  set._baseCells.length = from;
  // A shape recorded for the next landing drops the reels that are gone.
  if (set._targetShape) set._targetShape.length = from;
  set._afterBoardChange();
  set._spinController.onReelsRemoved();
  set._bus.emit('reels:removed', { from, count });
}

function addRows(set: ReelSet, count: number, options: AddRowsOptions = {}): void {
  assertCanChangeRows(set, 'addRows');
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`addRows: count must be a whole number of rows, at least 1 (got ${String(count)}).`);
  }
  const cells = options.cells;
  const rows = set._reels.map((reel) => reel.visibleCells + count);
  if (cells) {
    if (cells.length !== set._reels.length) {
      throw new RangeError(`addRows: cells has ${cells.length} columns for ${set._reels.length} reels.`);
    }
    cells.forEach((column, r) => {
      if (column.length !== count) {
        throw new RangeError(`addRows: cells column ${r} has ${column.length} ids for ${count} new rows.`);
      }
    });
    set._assertKnownIds(cells.map((column) => ({ visible: [...column] })), 'addRows cells');
    // A big symbol in the new rows has to fit, as in a landing.
    set._spinController.coordinateBoard(
      cells.map((column, r) => ({ visible: [...new Array(rows[r] - count), ...column] })),
      (r) => rows[r],
      'land',
    );
  }
  if (set._spotlight.isActive) set._spotlight.hide();

  // Through the big-symbol coordinator, so a block stays one block. The old
  // buffer below is left out: the new rows sit between it and the window.
  const board = set._spinController.coordinateBoard(
    set._reels.map((reel, r) => {
      const { bufferStart, visible } = reel.getTarget();
      // A missing id is random-filled, which is what no `cells` asks for.
      return { bufferStart, visible: [...visible, ...(cells?.[r] ?? new Array(count))] };
    }),
    (r) => rows[r],
    'rest',
  );
  set._reels.forEach((reel, r) => {
    reel.reshape(rows[r], reel.cellMain, reel.bufferStart, reel.bufferEnd);
    reel.placeSymbols(board[r]);
  });
  set._addedRows += count;
  set._afterBoardChange();
  set._bus.emit('rows:added', { count, rows: set._reels.map((reel) => reel.visibleCells) });
}

function removeRows(set: ReelSet, count?: number): void {
  assertCanChangeRows(set, 'removeRows');
  if (count === undefined) {
    count = set._addedRows;
    if (count <= 0) return;
  }
  const shortest = Math.min(...set._reels.map((reel) => reel.visibleCells));
  if (!Number.isInteger(count) || count < 1 || count >= shortest) {
    throw new RangeError(
      `removeRows: count must be a whole number from 1 to ${shortest - 1} (the shortest reel has ` +
        `${shortest} rows and keeps at least one), got ${String(count)}.`,
    );
  }
  for (const pin of [...set._pins.values()]) {
    if (pin.cell >= set._reels[pin.reel].visibleCells - count) set.unpin(pin.reel, pin.cell);
  }
  if (set._spotlight.isActive) set._spotlight.hide();

  const rows = set._reels.map((reel) => reel.visibleCells - count);
  const board = set._spinController.coordinateBoard(
    set._reels.map((reel, r) => {
      const { bufferStart, visible } = reel.getTarget();
      return { bufferStart, visible: visible.slice(0, rows[r]) };
    }),
    (r) => rows[r],
    'rest',
  );
  set._reels.forEach((reel, r) => {
    reel.reshape(rows[r], reel.cellMain, reel.bufferStart, reel.bufferEnd);
    reel.placeSymbols(board[r]);
  });
  set._addedRows = Math.max(0, set._addedRows - count);
  set._afterBoardChange();
  set._bus.emit('rows:removed', { count, rows: set._reels.map((reel) => reel.visibleCells) });
}

/** `addRows()` / `removeRows()` guard: not on MultiWays, and {@link _assertAtRest}. */
function assertCanChangeRows(set: ReelSet, method: string): void {
  if (set._isMultiWaysSlot) throwMultiWaysRows(set, method);
  set._assertAtRest(method);
}

function throwMultiWaysRows(set: ReelSet, method: string): never {
  throw new Error(
    `ReelSet.${method}: a MultiWays set's rows are its reels' shapes. Land more of them with ` +
      "setShape() on a spin, or with an expand() column's length.",
  );
}

function setColumn(set: ReelSet, reel: number, column: ColumnTarget, options: SetColumnOptions = {}): void {
  set._assertAtRest('setColumn');
  assertReelInRange(set, reel, 'setColumn');
  assertColumnTargets([column], 'setColumn()');
  assertNoV1Keys(column, V1_OPTION_KEYS['initialFrame() / setResult() column'], 'setColumn() column');
  if (column.visible.length < 1) {
    throw new RangeError('setColumn: a reel needs at least one visible cell.');
  }
  const first = set._reels[0];
  assertBufferCountsInRange([column], [first.bufferStart], [first.bufferEnd], 'setColumn');
  set._assertKnownIds([column], 'setColumn');
  assertNoWideBlock(set, reel, column, 'setColumn');
  const geometry = columnGeometry(set, reel, column.visible.length, options, 'setColumn');
  applyColumn(set, reel, column, { check: column, ...geometry });
}

function splitSymbol(set: ReelSet, reel: number, cell: number, ids: readonly string[], options: SetColumnOptions = {}): { reelIndex: number; from: number; count: number } {
  set._assertAtRest('splitSymbol');
  assertReelInRange(set, reel, 'splitSymbol');
  const target = set._reels[reel];
  if (!Number.isInteger(cell) || cell < 0 || cell >= target.visibleCells) {
    throw new RangeError(`splitSymbol: cell ${String(cell)} out of range [0, ${target.visibleCells}).`);
  }
  const { anchor, size } = set.getSymbolFootprint(reel, cell);
  if (size.reels !== 1) {
    throw new Error(
      `splitSymbol: (reel ${reel}, cell ${cell}) is part of a ${size.reels}x${size.cells} block. ` +
        'Only a symbol one reel wide splits.',
    );
  }
  const end = anchor.cell + size.cells;
  if (anchor.cell < 0 || end > target.visibleCells) {
    throw new Error(
      `splitSymbol: the symbol at (reel ${reel}, cell ${anchor.cell}) runs past the reel's window; ` +
        'only a symbol in full view splits.',
    );
  }
  if (ids.length < 1) {
    throw new RangeError('splitSymbol: ids must name at least one symbol.');
  }
  set._assertKnownIds([{ visible: [...ids] }], 'splitSymbol ids');
  // Past the ids are the cells below, which keep their symbols.
  for (let k = 0; k < ids.length; ) {
    const span = set._symbolsData[ids[k]]?.size?.cells ?? 1;
    if (k + span > ids.length) {
      throw new RangeError(
        `splitSymbol: '${ids[k]}' at ids[${k}] covers ${span} cells, but the ids end ${ids.length - k} ` +
          'cells on. A big symbol in ids has to end inside them.',
      );
    }
    k += span;
  }
  for (let c = anchor.cell; c < end; c++) {
    const pin = set._pins.get(pinKey(reel, c));
    if (pin) {
      throw new Error(
        `splitSymbol: (reel ${reel}, cell ${c}) is pinned to '${pin.symbolId}'. Unpin it before it ` +
          'splits, or pin the new cells after.',
      );
    }
  }

  const { bufferStart, visible, bufferEnd } = target.getTarget();
  const after = visible.length - end;
  const column: ColumnTarget = {
    bufferStart,
    visible: [...visible.slice(0, anchor.cell), ...ids, ...visible.slice(end)],
    bufferEnd,
  };
  assertNoWideBlock(set, reel, column, 'splitSymbol');
  applyColumn(set, reel, column, {
    // Only the new cells are new: what the reel already shows fit as it was.
    check: { visible: [...new Array<string>(anchor.cell), ...ids, ...new Array<string>(after)] },
    shift: { from: end, by: ids.length - size.cells },
    ...columnGeometry(set, reel, column.visible.length, options, 'splitSymbol'),
  });
  return { reelIndex: reel, from: anchor.cell, count: ids.length };
}

function resetColumns(set: ReelSet): void {
  assertCanChangeRows(set, 'resetColumns');
  set._reels.forEach((reel, r) => {
    const base = set._baseCells[r];
    // A reel added after addRows() was built with those rows; they go too.
    const cells = base.cells - base.rows;
    if (reel.visibleCells === cells && Math.abs(reel.cellMain - base.cellMain) < 1e-9) return;
    const { bufferStart, visible, bufferEnd } = reel.getTarget();
    const kept = visible.length > cells ? visible.slice(0, cells) : [...visible, ...new Array<string>(cells - visible.length)];
    applyColumn(set, r, { bufferStart, visible: kept, bufferEnd }, { cellMain: base.cellMain });
  });
  set._addedRows = 0;
}

/**
 * A block wider than one reel spans reels that share one cell size and one
 * offset; one of them changing alone would cut it out of line with the rest.
 */
function assertNoWideBlock(set: ReelSet, reel: number, column: ColumnTarget, method: string): void {
  for (let cell = 0; cell < set._reels[reel].visibleCells; cell++) {
    const { anchor, size } = set.getSymbolFootprint(reel, cell);
    if (size.reels > 1) {
      throw new Error(
        `ReelSet.${method}: reel ${reel} is covered by a ${size.reels}x${size.cells} block anchored at ` +
          `(reel ${anchor.reel}, cell ${anchor.cell}). A reel a block spans cannot change on its own, ` +
          "or the block's reels stop lining up.",
      );
    }
  }
  for (const id of [...(column.bufferStart ?? []), ...column.visible, ...(column.bufferEnd ?? [])]) {
    const size = id === undefined ? undefined : set._symbolsData[id]?.size;
    if (size && size.reels > 1) {
      throw new Error(
        `ReelSet.${method}: '${id}' (${size.reels}x${size.cells}) spans ${size.reels} reels; a column ` +
          'set on one reel holds only symbols one reel wide.',
      );
    }
  }
}

function assertReelInRange(set: ReelSet, reel: number, method: string): void {
  if (!Number.isInteger(reel) || reel < 0 || reel >= set._reels.length) {
    throw new RangeError(`${method}: reel ${String(reel)} out of range [0, ${set._reels.length}).`);
  }
}

async function expand(set: ReelSet, options: ExpandOptions): Promise<ExpandResult> {
  set._assertCanResize('expand');
  const columns = options.columns as ColumnTarget[];
  assertColumnTargets(columns, 'expand() columns');
  const columnKeys = V1_OPTION_KEYS['initialFrame() / setResult() column'];
  for (let i = 0; i < columns.length; i++) {
    assertNoV1Keys(columns[i], columnKeys, `expand() column ${i}`);
  }
  const bufferStart = set._reels[0].bufferStart;
  const bufferEnd = set._reels[0].bufferEnd;
  assertBufferCountsInRange(
    columns,
    columns.map(() => bufferStart),
    columns.map(() => bufferEnd),
    'expand() columns',
  );
  const shapes = columns.map((c) => c.visible.length);
  const start = set._reels.length;
  // Heights are checked again per step, against the board as it is then: an
  // `addRows()` between steps makes room for a taller column.
  shapes.forEach((cells, i) => assertAddableCells(set, start + i, cells, `expand() column ${i}`, false));
  set._assertKnownIds(columns, 'expand()');
  // An options object is the same for every step: check it before any reel
  // exists. A function's answer is checked per step, before that step's reels.
  const anticipation = options.anticipation;
  if (typeof anticipation === 'object') assertAnticipationOptions(anticipation, 'expand() anticipation');
  const plan = planExpandSteps(columns, options.step, set._symbolsData, bufferStart, bufferEnd, start);
  set._spinController.resolveSpinMode(options.mode);

  const result: ExpandResult = {
    from: start,
    reelCount: start,
    steps: 0,
    symbols: set.getVisibleGrid(),
    wasSkipped: false,
  };
  if (columns.length === 0) return result;

  const signal = options.signal;
  // Lands the step in flight when the caller aborts. Never on a destroyed
  // set: the caller's own teardown may abort after destroying it.
  const slam = (): void => {
    if (!set._isDestroyed && set._spinController.isSpinning) set.slamStop();
  };
  // A set destroyed mid-step rejects that step's spin, and the `finally`
  // below runs on a torn-down set: let go of the caller's signal here.
  const onDestroyed = (): void => signal?.removeEventListener('abort', slam);
  if (signal) set._bus.on('destroyed', onDestroyed);
  set._expanding = true;
  let completed = false;
  // An expansion is a round of its own; its steps continue it.
  set._spinController.startRound();
  set._bus.emit('expand:start', { from: start, to: start + columns.length, steps: plan.length });
  try {
    for (let k = 0, index = 0; k < columns.length; index++) {
      // A hook may have started a nudge and not awaited it. Say so here,
      // not from inside the setResult() this step makes on its behalf.
      if (set._nudgesInFlight > 0) {
        throw new Error(
          'expand(): a nudge() is still running as the next step starts. Await the ' +
            'nudge() promise inside the onStepAdded / onStepLanded hook that started it.',
        );
      }
      const fastForward = signal?.aborted === true;
      const count = fastForward ? columns.length - k : plan[index];
      const from = set._reels.length;
      const step: ExpandStep = { index, from, count, reelCount: from + count, fastForward };
      // The step's tease is decided before its reels exist, so a bad answer
      // from an `anticipation` function throws on the board as it stands.
      const tease = fastForward ? false : typeof anticipation === 'function' ? anticipation(step) : anticipation;
      if (typeof anticipation === 'function' && typeof tease === 'object') {
        assertAnticipationOptions(tease, `expand() anticipation for step ${index}`);
      }
      // Reels are added at the spin-time geometry; a MultiWays reel takes
      // its landed shape from the step's setShape() like any other reel.
      set._expandStepPending = true;
      addReelsUnchecked(
        set,
        count,
        set._isMultiWaysSlot ? {} : { visibleCells: shapes.slice(k, k + count) },
        (i) => `expand() column ${k + i}`,
      );
      set._bus.emit('expand:stepAdded', step);
      await options.onStepAdded?.(step);

      const held = Array.from({ length: from }, (_, i) => i);
      // Everything below was validated up front, so nothing should throw
      // between starting the spin and handing it its result. If something
      // does, abort the spin rather than leave the new reels spinning.
      const failsafe = new AbortController();
      const spinDone = set._spinController.spin(
        { holdReels: held, mode: options.mode, signal: failsafe.signal },
        { continueRound: true, stagger: 'spinning' },
      );
      try {
        if (set._isMultiWaysSlot) {
          set.setShape(set._reels.map((r, i) => (i < from ? r.visibleCells : shapes[k + i - from])));
        }
        if (tease) {
          set.setAnticipation(Array.from({ length: count }, (_, i) => from + i), tease === true ? 0 : tease);
        }
        // Held columns are never read; the board's own targets keep the grid
        // valid for the big-symbol coordinator and the pin overlay.
        set.setResult([...set.getTargets().slice(0, from), ...(columns.slice(k, k + count) as ColumnTarget[])]);
      } catch (err) {
        failsafe.abort(err);
        await spinDone.catch(() => undefined);
        throw err;
      }

      // Checked again here: the signal may have aborted while `onStepAdded` ran.
      if (fastForward || signal?.aborted) slam();
      else signal?.addEventListener('abort', slam, { once: true });
      // Removed however the step ends, so a rejected step leaves nothing on
      // the caller's signal to slam a later, unrelated spin.
      const spun = await spinDone.finally(() => signal?.removeEventListener('abort', slam));
      set._expandStepPending = false;

      if (spun.wasSkipped || fastForward || signal?.aborted) result.wasSkipped = true;
      const landed: ExpandStepLanded = { ...step, result: spun };
      set._bus.emit('expand:stepLanded', landed);
      await options.onStepLanded?.(landed);
      result.steps++;
      k += count;
    }
    completed = true;
  } finally {
    set._bus.off('destroyed', onDestroyed);
    set._expanding = false;
    set._expandStepPending = false;
    // A press during the last step's `onStepLanded` has no step left to land.
    set._spinController.clearCarriedSkip();
    if (!completed) set._bus.emit('expand:end', 'failed');
  }
  result.reelCount = set._reels.length;
  result.symbols = set.getVisibleGrid();
  set._bus.emit('expand:complete', result);
  set._bus.emit('expand:end', 'complete');
  return result;
}

/** `addReels()` without the idle guard, for `expand()`, which names its columns. */
function addReelsUnchecked(set: ReelSet, count: number, options: AddReelsOptions, label: (k: number) => string = (k) => `addReels: reel ${k}`): Reel[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`addReels: count must be a whole number of reels, at least 1 (got ${String(count)}).`);
  }
  const cellsOption = options.visibleCells;
  if (Array.isArray(cellsOption) && cellsOption.length !== count) {
    throw new RangeError(
      `addReels: visibleCells has ${cellsOption.length} entries for ${count} new reel${count > 1 ? 's' : ''}.`,
    );
  }
  // The last reel's cells as built or added, with the rows addRows() added
  // since: a split or setColumn() on it does not change what a new reel gets.
  const last = set._baseCells[set._baseCells.length - 1];
  const lastCells = last.cells + set._addedRows - last.rows;
  const cellsFor = (k: number): number =>
    cellsOption === undefined
      ? set._isMultiWaysSlot
        ? set._multiwaysMaxCells
        : lastCells
      : typeof cellsOption === 'number'
        ? cellsOption
        : (cellsOption as readonly number[])[k];
  const from = set._reels.length;
  for (let k = 0; k < count; k++) assertAddableCells(set, from + k, cellsFor(k), label(k));
  const seeds = options.initialFrame as ColumnTarget[] | undefined;
  if (seeds) {
    assertColumnTargets(seeds, 'addReels initialFrame');
    if (seeds.length !== count) {
      throw new RangeError(`addReels: initialFrame has ${seeds.length} columns for ${count} new reels.`);
    }
    const columnKeys = V1_OPTION_KEYS['initialFrame() / setResult() column'];
    seeds.forEach((seed, k) => assertNoV1Keys(seed, columnKeys, `addReels initialFrame column ${k}`));
    const b = set._reels[0];
    assertBufferCountsInRange(
      seeds,
      seeds.map(() => b.bufferStart),
      seeds.map(() => b.bufferEnd),
      'addReels initialFrame',
    );
    // Checked here, not left to the reel being built: a throw half-way
    // through the loop below would leave the set with some of its reels.
    set._assertKnownIds(seeds, 'addReels initialFrame');
  }
  // Seeded the way a landing places a result: a big symbol gets its whole
  // block, and one that does not fit on the new reels throws here.
  const placed = seeds
    ? set._spinController.coordinateBoard(
        seeds,
        (k) => (set._isMultiWaysSlot ? set._multiwaysMaxCells : cellsFor(k)),
        'land',
      )
    : undefined;

  const total = from + count;
  const tallest = set._tallestExtent();
  const added: Reel[] = [];
  for (let k = 0; k < count; k++) {
    const reelIndex = from + k;
    // MultiWays reels share one spin-time geometry and reshape at land.
    const cells = set._isMultiWaysSlot ? set._multiwaysMaxCells : cellsFor(k);
    const extent = set._reelFactory.extentFor(reelIndex, cells);
    const reel = set._reelFactory.create(reelIndex, cells, extent, total, placed?.[k], tallest);
    // A curve set at runtime is the board's curve now, not the builder's. A
    // per-reel one covers the reels it named; past its end, its last entry.
    const curve = set._runtimeCurve;
    if (curve !== null) reel.setCurve(Array.isArray(curve) ? curve[Math.min(reelIndex, curve.length - 1)] : curve);
    set._wireCrossReelResolver(reel);
    set._wireListenerErrors(reel);
    set._spinController.attachReel(reel);
    set._reels.push(reel);
    added.push(reel);
  }
  set._afterBoardChange();
  set._spinController.onReelsAdded(from);
  if (set._isMultiWaysSlot && cellsOption !== undefined) {
    for (let k = 0; k < count; k++) set._spinController.reshapeReel(from + k, cellsFor(k));
  }
  // A shape `setShape()` recorded for the next landing names every reel the
  // board had then. The new reels land at the shape they have now.
  if (set._targetShape) set._targetShape.push(...added.map((r) => r.visibleCells));
  set._baseCells.push(...added.map((r) => ({ cells: r.visibleCells, cellMain: r.cellMain, rows: set._addedRows })));
  set._bus.emit('reels:added', { from, count });
  return added;
}

/**
 * Validate the visible-cell count of a reel about to be added at
 * `reelIndex`. `height: false` leaves out the check against the board's
 * tallest reel, for a column whose step may come after an `addRows()`.
 */
function assertAddableCells(set: ReelSet, reelIndex: number, cells: number, context: string, height = true): void {
  if (!Number.isInteger(cells) || cells < 1) {
    throw new RangeError(`${context}: a reel needs a whole number of visible cells, at least 1 (got ${String(cells)}).`);
  }
  if (set._isMultiWaysSlot) {
    if (cells < set._multiwaysMinCells || cells > set._multiwaysMaxCells) {
      throw new RangeError(
        `${context}: ${cells} cells is outside multiways [${set._multiwaysMinCells}, ${set._multiwaysMaxCells}].`,
      );
    }
    return;
  }
  if (!height) return;
  const extent = set._reelFactory.extentFor(reelIndex, cells);
  const tallest = set._tallestExtent();
  // A float tolerance: extents are sums of cell sizes and gaps.
  if (extent > tallest + 1e-6) {
    throw new RangeError(
      `${context}: ${cells} cells (${extent}px) is taller than the board's tallest reel ` +
        `(${tallest}px). Grow the board first with addRows(), between expand() steps in onStepLanded.`,
    );
  }
}

/**
 * Growing and reshaping the board at rest: `addReels()`, `removeReels()`,
 * `addRows()`, `removeRows()`, `setColumn()`, `splitSymbol()`,
 * `resetColumns()`, and `expand()` (infinity reels).
 */
export const grow: ReelSetFeature = {
  name: 'grow',
  methods: { addReels, removeReels, addRows, removeRows, setColumn, splitSymbol, resetColumns, expand },
};
