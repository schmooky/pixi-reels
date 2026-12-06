import type { ReelSet } from '../core/ReelSet.js';
import type { ReelSetFeature } from '../core/features.js';
import { AdjustPhase } from '../spin/phases/AdjustPhase.js';

function setShape(set: ReelSet<string>, cellsPerReel: number[]): void {
  set._assertNoNudgeInFlight('setShape');
  if (!set._isMultiWaysSlot) {
    throw new Error('setShape(): slot was not built with .multiways(...). call ReelSetBuilder.multiways() first.');
  }
  if (set._resultSetForCurrentSpin) {
    throw new Error(
      'setShape(): must be called BEFORE setResult() in the current spin. ' +
      'Calling setShape after setResult corrupts the cached frames (pins were ' +
      'overlaid at their pre-migration cells). Reorder: spin() → setShape() → setResult().',
    );
  }
  if (cellsPerReel.length !== set._reels.length) {
    throw new Error(
      `setShape(): cellsPerReel length ${cellsPerReel.length} must equal reelCount ${set._reels.length}.`,
    );
  }
  for (let i = 0; i < cellsPerReel.length; i++) {
    const r = cellsPerReel[i];
    if (r < set._multiwaysMinCells || r > set._multiwaysMaxCells) {
      throw new Error(
        `setShape(): cellsPerReel[${i}] = ${r} out of range [${set._multiwaysMinCells}, ${set._multiwaysMaxCells}].`,
      );
    }
  }
  // Fast-path: if the requested shape matches the current shape per-reel,
  // there's nothing to do. Avoids spurious `shape:changed` events and
  // pointless migration loops in defensive callers that always invoke
  // `setShape` per spin even when the shape didn't actually change.
  let isUnchanged = true;
  for (let i = 0; i < set._reels.length; i++) {
    if (set._reels[i].visibleCells !== cellsPerReel[i]) {
      isUnchanged = false;
      break;
    }
  }
  if (isUnchanged) {
    return;
  }

  set._targetShape = [...cellsPerReel];
  set._bus.emit('shape:changed', [...cellsPerReel]);

  // Migrate pins to their post-reshape cells EAGERLY. before any
  // `setResult` overlay or frame build runs. Otherwise a pin at cell=4
  // on a 7-cell reel is silently dropped when setResult overlays it onto
  // a 3-cell grid (cell 4 is out of bounds for the new shape).
  //
  // AdjustPhase later commits the geometry; the pin map is already at
  // the post-migration cells by then, so AdjustPhase only refreshes the
  // overlays.
  for (let i = 0; i < set._reels.length; i++) {
    set._methods.migratePins?.(set, i, cellsPerReel[i]);
  }
}

/**
 * MultiWays: `builder.multiways()`, a per-spin shape set with
 * `reelSet.setShape()`, and the AdjustPhase that reshapes each reel between
 * SPIN and STOP.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { multiways } from 'pixi-reels/multiways';
 *
 * new ReelSetBuilder().use(multiways).multiways({ minCells: 2, maxCells: 7, reelExtent: 700 }); // ...
 * ```
 */
export const multiways: ReelSetFeature = {
  name: 'multiways',
  methods: { setShape },
  build({ phaseFactory, multiways: config, adjust }) {
    if (!config) return;
    phaseFactory.registerFactory('adjust', (reel, speed) => {
      const ms = typeof adjust.duration === 'function' ? adjust.duration(reel.reelIndex) : adjust.duration;
      return new AdjustPhase(reel, speed, { durationMs: ms, ease: adjust.ease });
    });
  },
};
