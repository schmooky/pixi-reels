/**
 * `cellOrder` staggering, which is a GRAVITY concern, not an index one.
 *
 * A reel draining upward used to stagger from the bottom cell anyway -- the
 * one FURTHEST from the edge symbols were leaving by -- so the cell nearest
 * the drain waited for the whole column to clear ahead of it. The geometry
 * was right (`cascadeGravityAxis.test.ts` covers that); only the timing read
 * backwards, which is why nothing caught it.
 *
 * These assert the stagger OFFSET per cell, not just the tween endpoints.
 * The offset is the second argument of `CellTrack.cell`, so the recorder
 * below keeps it -- the gravity-axis recorder drops it, and an ordering bug
 * is invisible without it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { CellTrack } from '../../src/cascade/CellTrack.js';
import type { Container } from 'pixi.js';
import { resolveCellOrder } from '../../src/cascade/TumbleConfig.js';
import type { Direction } from '../../src/core/ReelAxis.js';

const CELL = 100;
const STAGGER = 60;
/** One stagger step in seconds. what the phases hand a track as a cell's start. */
const STEP = STAGGER / 1000;

/**
 * Where the track spy records each cell's start, by view. A track takes its
 * cells in the order they start, so the recorder keys them by view and the
 * test reads them back in cell order: the VALUES say who goes first. The
 * tracks themselves run on the clock as usual.
 */
let startSink = new Map<Container, number>();
const trackCell = CellTrack.prototype.cell;

beforeEach(() => {
  vi.spyOn(CellTrack.prototype, 'cell').mockImplementation(function (
    this: CellTrack,
    view: Container,
    at: number,
    to: number,
  ) {
    startSink.set(view, at);
    return trackCell.call(this, view, at, to);
  });
});

/** The recorded starts of reel 0's visible cells, top to bottom. */
function byCell(h: { reelSet: { reels: Array<{ getSymbolAt(cell: number): { view: Container } }> } }, views?: Container[]): number[] {
  const list = views ?? [0, 1, 2].map((cell) => h.reelSet.reels[0]!.getSymbolAt(cell).view);
  return list.map((view) => startSink.get(view) ?? Number.NaN);
}

afterEach(() => {
  vi.restoreAllMocks();
});

function makeSet(
  direction: Direction,
  opts: { gravity?: 'auto' | Direction; cellOrder?: 'auto' | 'endFirst' | 'startFirst' } = {},
) {
  startSink = new Map();
  return createTestReelSet({
    reels: 1,
    visibleCells: 3,
    symbolIds: ['a', 'b'],
    symbolSize: { width: CELL, height: CELL },
    direction,
    tumble: {
      gravity: opts.gravity,
      fall: { duration: 100, cellStagger: STAGGER, cellOrder: opts.cellOrder },
      dropIn: { duration: 100, cellStagger: STAGGER, cellOrder: opts.cellOrder, distance: 'perHole' },
    },
    initialFrame: [{ visible: ['a', 'a', 'a'] }],
  });
}

/** Run the fall phase (spin start) and return the per-cell stagger offsets. */
async function fallOffsets(
  direction: Direction,
  opts?: { gravity?: 'auto' | Direction; cellOrder?: 'auto' | 'endFirst' | 'startFirst' },
): Promise<number[]> {
  const h = makeSet(direction, opts);
  // The symbols that fall: the visible ones before the spin.
  const views = [0, 1, 2].map((cell) => h.reelSet.reels[0]!.getSymbolAt(cell).view);

  const spin = h.reelSet.spin();
  // One frame: the fall track is built when its start delay runs out.
  h.advance(16);
  await Promise.resolve();
  const recorded = byCell(h, views);

  h.reelSet.setResult([{ visible: ['b', 'b', 'b'] }]);
  h.reelSet.slamStop();
  await spin;
  h.destroy();
  return recorded;
}

/**
 * Run a refill that replaces the whole column (every cell is a mover, so
 * every cell gets a stagger slot) and return the per-cell offsets.
 */
async function dropOffsets(
  direction: Direction,
  opts?: { gravity?: 'auto' | Direction; cellOrder?: 'auto' | 'endFirst' | 'startFirst' },
): Promise<number[]> {
  const h = makeSet(direction, opts);

  await h.run(
    h.reelSet.refill({
      winners: [{ reel: 0, cell: 0 }, { reel: 0, cell: 1 }, { reel: 0, cell: 2 }],
      grid: [{ visible: ['b', 'b', 'b'] }],
    }),
  );
  // The symbols that dropped: the visible ones after the refill.
  const recorded = byCell(h);
  h.destroy();
  return recorded;
}

describe('resolveCellOrder', () => {
  it("'auto' picks the gravity-exit end", () => {
    expect(resolveCellOrder('auto', 'forward')).toBe('endFirst');
    expect(resolveCellOrder('auto', 'reverse')).toBe('startFirst');
  });

  it('explicit values are geometric and ignore gravity', () => {
    expect(resolveCellOrder('endFirst', 'forward')).toBe('endFirst');
    expect(resolveCellOrder('endFirst', 'reverse')).toBe('endFirst');
    expect(resolveCellOrder('startFirst', 'forward')).toBe('startFirst');
    expect(resolveCellOrder('startFirst', 'reverse')).toBe('startFirst');
  });
});

describe('cascade cell stagger follows gravity', () => {
  // Offsets index by cell (0 = top). Value 0 means "starts first".
  const BOTTOM_FIRST = [2 * STEP, STEP, 0];
  const TOP_FIRST = [0, STEP, 2 * STEP];

  it('forward reel: the bottom cell falls first', async () => {
    expect(await fallOffsets('forward')).toEqual(BOTTOM_FIRST);
  });

  it('forward reel: the bottom cell lands first', async () => {
    expect(await dropOffsets('forward')).toEqual(BOTTOM_FIRST);
  });

  it('reverse reel drains upward, so the TOP cell falls first', async () => {
    expect(await fallOffsets('reverse')).toEqual(TOP_FIRST);
  });

  it('reverse reel drains upward, so the TOP cell lands first', async () => {
    expect(await dropOffsets('reverse')).toEqual(TOP_FIRST);
  });

  it("gravity: 'forward' on a reverse reel keeps the bottom cell first", async () => {
    // The recipe case: travel and settling deliberately disagree. Settling
    // wins, because that is the edge the column is draining by.
    expect(await fallOffsets('reverse', { gravity: 'forward' })).toEqual(BOTTOM_FIRST);
    expect(await dropOffsets('reverse', { gravity: 'forward' })).toEqual(BOTTOM_FIRST);
  });

  it("gravity: 'reverse' on a forward reel puts the top cell first", async () => {
    expect(await fallOffsets('forward', { gravity: 'reverse' })).toEqual(TOP_FIRST);
    expect(await dropOffsets('forward', { gravity: 'reverse' })).toEqual(TOP_FIRST);
  });
});

describe('explicit cellOrder pins a geometric end', () => {
  const BOTTOM_FIRST = [2 * STEP, STEP, 0];
  const TOP_FIRST = [0, STEP, 2 * STEP];

  it("'endFirst' stays the bottom cell even when the reel drains upward", async () => {
    expect(await fallOffsets('reverse', { cellOrder: 'endFirst' })).toEqual(BOTTOM_FIRST);
    expect(await dropOffsets('reverse', { cellOrder: 'endFirst' })).toEqual(BOTTOM_FIRST);
  });

  it("'startFirst' stays the top cell on an ordinary downward reel", async () => {
    expect(await fallOffsets('forward', { cellOrder: 'startFirst' })).toEqual(TOP_FIRST);
    expect(await dropOffsets('forward', { cellOrder: 'startFirst' })).toEqual(TOP_FIRST);
  });
});
