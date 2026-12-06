/**
 * Per-reel target shape for `ReelSet.setResult` and
 * `ReelSetBuilder.initialFrame`. One object per reel.
 *
 * Use this for every result grid that crosses a worker, network, or
 * serializer boundary. The shape survives `structuredClone`, JSON, and
 * `postMessage` round-trips.
 */
export interface ColumnTarget<Id extends string = string> {
  /** Visible-area target symbols, indexed `0 ... visibleCells-1`. */
  visible: Id[];
  /**
   * Buffer-above target symbols. `bufferStart[0]` is the slot closest to the
   * visible top cell; later indices go further above. Up to `bufferSymbols`
   * entries are honored.
   *
   * Big-symbol anchors may sit here. Place a multi-cell symbol id (one whose
   * `SymbolData.size.cells > 1`) at any `bufferStart[i]` and the coordinator
   * paints OCCUPIED stubs across the rest of the block, including any cells
   * that fall in visible. The block must fit on the strip end-to-end
   * (`anchor.cell + h <= visibleCells + bufferEnd`); the portion above
   * visible is clipped by the reel mask. This is the "tail-visible"
   * partial-landing pattern.
   */
  bufferStart?: (Id | undefined)[];
  /**
   * Buffer-below target symbols. `bufferEnd[0]` is the slot closest to the
   * visible bottom cell; later indices go further below. Up to `bufferSymbols`
   * entries are honored.
   *
   * Big-symbol stubs may sit here. A block anchored at the last visible cell
   * with `h > 1` will have its non-anchor cells spill into `bufferEnd`
   * automatically. You can also place an anchor here, but the block then
   * lies entirely off-screen (legal but invisible).
   */
  bufferEnd?: (Id | undefined)[];
  /**
   * Per-cell payload for the visible cells, indexed like `visible`: a coin's
   * value, a multiplier, anything the symbol draws besides its art. Each
   * landed symbol gets its entry as `symbol.data` (and its `onDataChange()`
   * hook); a cell with no entry has no data after the landing. Serializable
   * like the rest of the target, as long as the entries are.
   */
  data?: unknown[];
}

/**
 * Read one slot of a `ColumnTarget` by **cell**, the engine's
 * visible-relative coordinate: `0` is the first visible cell, negative cells
 * address `bufferStart` (`-1` is the slot closest to the visible top cell),
 * and cells `>= visible.length` address `bufferEnd`.
 *
 * Returns `undefined` for any cell the target does not specify.
 */
export function getTargetSlot(target: ColumnTarget, cell: number): string | undefined {
  if (cell < 0) return target.bufferStart?.[-1 - cell];
  if (cell < target.visible.length) return target.visible[cell];
  return target.bufferEnd?.[cell - target.visible.length];
}

/**
 * Write one slot of a `ColumnTarget` by cell, using the same coordinate as
 * {@link getTargetSlot}. Creates and extends `bufferStart` / `bufferEnd`
 * as needed, so a caller can address any cell on the strip without knowing
 * whether the target declared a buffer.
 *
 * Mutates `target`. Clone first if the caller must not touch the original.
 */
export function setTargetSlot(target: ColumnTarget, cell: number, id: string): void {
  if (cell < 0) {
    (target.bufferStart ??= [])[-1 - cell] = id;
  } else if (cell < target.visible.length) {
    target.visible[cell] = id;
  } else {
    (target.bufferEnd ??= [])[cell - target.visible.length] = id;
  }
}

/**
 * Unspecify one slot of a `ColumnTarget` by cell, the coordinate of
 * {@link getTargetSlot}, so the engine random-fills it. `visible` is typed
 * `string[]` for callers, but the pipeline reads a hole there the way it
 * reads a missing buffer entry.
 *
 * Mutates `target`. @internal Not exported from the package.
 */
export function clearTargetSlot(target: ColumnTarget, cell: number): void {
  if (cell < 0) {
    if (target.bufferStart) target.bufferStart[-1 - cell] = undefined;
  } else if (cell < target.visible.length) {
    (target.visible as (string | undefined)[])[cell] = undefined;
  } else if (target.bufferEnd) {
    target.bufferEnd[cell - target.visible.length] = undefined;
  }
}

/**
 * Materialize a `ColumnTarget` into **strip form**: one entry per strip
 * slot, top to bottom. Index `0` is the furthest buffer-above cell, index
 * `bufferStart` is the first visible cell, and the tail holds buffer-below
 * cells. This is the same indexing `FrameBuilder.build` returns and
 * `Reel.placeStrip` consumes.
 *
 * Entries the target does not specify come back `undefined`; the caller
 * decides what to do with them (the engine random-fills).
 *
 * `bufferStart` is the reel's buffer-above *capacity*. Target entries past
 * it cannot reach the strip and are dropped here. `assertBufferCountsInRange`
 * rejects them at the public entry points so that drop is never silent.
 */
export function columnTargetToStrip(
  target: ColumnTarget,
  bufferStart: number,
): (string | undefined)[] {
  const belowLength = target.bufferEnd?.length ?? 0;
  const strip = new Array<string | undefined>(
    bufferStart + target.visible.length + belowLength,
  );
  for (let i = 0; i < strip.length; i++) {
    strip[i] = getTargetSlot(target, i - bufferStart);
  }
  return strip;
}

/** Deep-clone a `ColumnTarget` one level down, so slots can be rewritten safely. */
export function cloneColumnTarget(target: ColumnTarget): ColumnTarget {
  return {
    visible: [...target.visible],
    bufferStart: target.bufferStart ? [...target.bufferStart] : undefined,
    bufferEnd: target.bufferEnd ? [...target.bufferEnd] : undefined,
    ...(target.data ? { data: [...target.data] } : {}),
  };
}

/**
 * Throw a readable error when a caller hands `setResult` / `initialFrame`
 * the pre-v2 `string[][]` instead of `ColumnTarget[]`.
 *
 * Without this the first thing to touch the value is a spread of
 * `target.visible`, so the caller gets `TypeError: target.visible is not
 * iterable` from deep inside the frame pipeline -- and, worse, the spin
 * promise never settles, because the throw happens after the reels are
 * already moving. The symptom is a reel that spins forever with no clue
 * why. A recipe on the docs site shipped exactly that.
 */
export function assertColumnTargets(grid: unknown, callerLabel: string): asserts grid is ColumnTarget[] {
  if (!Array.isArray(grid)) {
    throw new TypeError(`${callerLabel}: expected ColumnTarget[], got ${typeof grid}.`);
  }
  for (let c = 0; c < grid.length; c++) {
    const item = grid[c];
    if (Array.isArray(item)) {
      throw new TypeError(
        `${callerLabel}: column ${c} is a plain string[]. ${callerLabel} takes ColumnTarget[] ` +
        `- wrap each column: grid.map((visible) => ({ visible })).`,
      );
    }
    if (item === null || typeof item !== 'object' || !Array.isArray((item as ColumnTarget).visible)) {
      throw new TypeError(
        `${callerLabel}: column ${c} has no 'visible' array. Each column is ` +
        `{ visible: string[], bufferStart?: string[], bufferEnd?: string[], data?: unknown[] }.`,
      );
    }
    const data = (item as ColumnTarget).data;
    if (data !== undefined && !Array.isArray(data)) {
      throw new TypeError(`${callerLabel}: column ${c} 'data' must be an array, one entry per visible cell.`);
    }
  }
}

/**
 * Validate that a target grid does not carry more `bufferStart` / `bufferEnd`
 * entries than the engine can consume. Throws a `RangeError` with a
 * column-pointing message if it does; otherwise a no-op.
 *
 * Without this check the failure is silent: `columnTargetToStrip` only lays
 * down as many buffer slots as the reel has, so an entry past that capacity
 * never reaches the strip.
 *
 * `callerLabel` shows up in the thrown message so the caller knows which
 * public API surfaced the error.
 */
export function assertBufferCountsInRange(
  grid: ColumnTarget[],
  bufferStartPerReel: ReadonlyArray<number>,
  bufferEndPerReel: ReadonlyArray<number>,
  callerLabel: string,
): void {
  for (let c = 0; c < grid.length; c++) {
    const maxAbove = bufferStartPerReel[c] ?? 0;
    const maxBelow = bufferEndPerReel[c] ?? 0;
    const item = grid[c];
    // Validate by the highest DEFINED index, not raw `.length`. A sparse array
    // (e.g. ['X', undefined, undefined], as serializers that pre-size arrays
    // produce) materializes only its defined entries, so its length must not
    // trip the guard. A defined entry at index >= max IS dropped downstream
    // (only slots 0..max-1 are consumed), so that index is the real ceiling.
    const aboveMax = highestDefinedIndex(item.bufferStart);
    const belowMax = highestDefinedIndex(item.bufferEnd);
    // `highestDefinedIndex` returns -1 for "no entries at all", so a bare
    // `max >= capacity` test fires on an EMPTY buffer whenever capacity is
    // negative -- which a reel reports transiently mid-cascade, when its
    // strip is shorter than bufferStart + visibleCells. A column that
    // specifies nothing can never have an entry dropped, so it is always
    // in range.
    if (aboveMax >= 0 && aboveMax >= maxAbove) {
      throw new RangeError(
        `${callerLabel} column ${c}: bufferStart has a symbol at index ${aboveMax}, ` +
        `beyond engine bufferSymbols=${maxAbove}; it would be silently dropped. ` +
        `Increase bufferSymbols(...) on the builder or remove the extra entry.`,
      );
    }
    if (belowMax >= 0 && belowMax >= maxBelow) {
      throw new RangeError(
        `${callerLabel} column ${c}: bufferEnd has a symbol at index ${belowMax}, ` +
        `beyond engine bufferSymbols=${maxBelow}; it would be silently dropped. ` +
        `Increase bufferSymbols(...) on the builder or remove the extra entry.`,
      );
    }
  }
}

/** Highest index holding a defined value, or -1 if the array is empty/undefined. */
function highestDefinedIndex(arr: (string | undefined)[] | undefined): number {
  if (!arr) return -1;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== undefined) return i;
  }
  return -1;
}
