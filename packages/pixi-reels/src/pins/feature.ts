import type { ReelSet } from '../core/ReelSet.js';
import type { Reel } from '../core/Reel.js';
import type { ReelSetFeature } from '../core/features.js';
import { clearTargetSlot, setTargetSlot } from '../frame/ColumnTarget.js';
import type { PinOverlayTween } from '../spin/phases/AdjustPhase.js';
import { noticeError } from '../utils/notify.js';
import type { CellCoord, CellPin, CellPinOptions, MovePinOptions, PinExpireReason } from './CellPin.js';
import { pinKey } from './CellPin.js';
import { Z_INDEX_BUDGET } from '../config/types.js';

/**
 * zIndex applied to pin overlays so they render above the reel strip.
 *
 * **The library's z-index budget**, for reference if you author symbols
 * that need to layer above defaults:
 *
 * | Layer | zIndex | Source |
 * |---|---|---|
 * | 1×1 symbol, default | `0 * 100 + arrayIndex` (~0–10) | `symbolData.zIndex ?? 0` |
 * | 1×1 symbol, elevated (`zIndex: 1` on `symbolData`) | `1 * 100 + arrayIndex` (~100) | `symbolData.zIndex` |
 * | Big-symbol anchor, default registration | `5 * 100 + arrayIndex` (~500) | recipe convention |
 * | Pin overlay (sticky/expanding wild during spin) | `10000` | `Z_INDEX_BUDGET.pinOverlay` |
 *
 * The 100× multiplier on `symbolData.zIndex` leaves room for per-cell
 * stacking inside a layer (bottom cells render in front of top cells on
 * the same layer). The 10000 ceiling on pin overlays is set very high
 * so a consumer who sets `symbolData.zIndex: 50` (= 5000) still sits
 * below pins. If you need to stack ABOVE pin overlays. e.g. a win-
 * presenter symbol promotion. re-parent the symbol to
 * `viewport.spotlightContainer`, which is its own DisplayObject layer
 * above pin overlays.
 */
const PIN_OVERLAY_Z_INDEX = Z_INDEX_BUDGET.pinOverlay;

function pin(set: ReelSet<string>, reel: number, cell: number, symbolId: string, options?: CellPinOptions): CellPin {
  set._assertNoNudgeInFlight('pin');
  if (reel < 0 || reel >= set._reels.length) {
    throw new Error(`pin(): reel ${reel} out of range [0, ${set._reels.length})`);
  }
  const target = set._reels[reel];
  if (cell < 0 || cell >= target.visibleCells) {
    throw new Error(`pin(): cell ${cell} out of range [0, ${target.visibleCells})`);
  }
  // At rest the pin goes on the board now, so a big symbol that cannot fit
  // throws before the pin is recorded.
  if (!set._spinController.isSpinning) assertCellsFit(set, [{ reel, cell, id: symbolId }]);

  const pin: CellPin = {
    reel,
    cell,
    originCell: options?.originCell ?? cell,
    migration: options?.migration ?? 'origin',
    symbolId,
    turns: options?.turns ?? 'permanent',
    payload: options?.payload,
  };

  const key = pinKey(reel, cell);
  // If we're replacing an existing pin, drop its overlay so a fresh one
  // with the new symbolId can be created.
  if (set._pins.has(key)) {
    set._destroyPinOverlay(key);
  }
  set._pins.set(key, pin);

  if (!set._spinController.isSpinning) {
    // Reel is idle: apply the pin visually on the reel itself so
    // `getVisibleSymbols()` matches what `pins` reports.
    applyPinVisually(set, reel, cell, symbolId);
  } else {
    // Mid-spin: create an overlay so the pinned symbol is visible
    // immediately even while the reel scrolls.
    ensurePinOverlay(set, pin);
  }

  set._bus.emit('pin:placed', pin);
  return pin;
}

function unpin(set: ReelSet<string>, reel: number, cell: number): void {
  const key = pinKey(reel, cell);
  const pin = set._pins.get(key);
  if (!pin) return;
  set._pins.delete(key);
  set._destroyPinOverlay(key);
  set._bus.emit('pin:expired', pin, 'explicit');
}

async function movePin(set: ReelSet<string>, from: CellCoord, to: CellCoord, opts?: MovePinOptions): Promise<void> {
  if (set._spinController.isSpinning) {
    throw new Error('movePin(): cannot move pin while spinning');
  }

  const fromKey = pinKey(from.reel, from.cell);
  const pin = set._pins.get(fromKey);
  if (!pin) {
    throw new Error(
      `movePin(): no pin at (${from.reel}, ${from.cell})`,
    );
  }

  // Validate `to` bounds (same rules as pin()).
  if (to.reel < 0 || to.reel >= set._reels.length) {
    throw new Error(
      `movePin(): to reel ${to.reel} out of range [0, ${set._reels.length})`,
    );
  }
  const toReel = set._reels[to.reel];
  if (to.cell < 0 || to.cell >= toReel.visibleCells) {
    throw new Error(
      `movePin(): to cell ${to.cell} out of range [0, ${toReel.visibleCells})`,
    );
  }

  // No-op self-move: still fire the event so callers can treat it uniformly.
  if (from.reel === to.reel && from.cell === to.cell) {
    set._bus.emit('pin:moved', pin, { reel: from.reel, cell: from.cell });
    return;
  }

  const toKey = pinKey(to.reel, to.cell);
  if (set._pins.has(toKey)) {
    throw new Error(
      `movePin(): a pin already exists at (${to.reel}, ${to.cell})`,
    );
  }

  // Update pin state first (atomic). The map now reflects the new position
  // immediately. any subsequent spin sees the pin at `to`.
  set._pins.delete(fromKey);
  const movedPin: CellPin = { ...pin, reel: to.reel, cell: to.cell, originCell: to.cell };
  set._pins.set(toKey, movedPin);

  // An overlay at the old cell (from a prior spin-interrupted state)
  // is no longer accurate. drop it; the flight symbol takes over.
  set._destroyPinOverlay(fromKey);

  // Gather viewport-local coordinates for both cells. The flight symbol
  // will be parented to `viewport.unmaskedContainer`, whose local space
  // matches `maskedContainer` (both sit at (0,0) inside viewport). so
  // `reel.container.x + symbol.view.x/y` gives us the right offset.
  const fromReel = set._reels[from.reel];
  // Viewport-space cell position from the single source of truth
  // (`_pinOverlayCellMain`), so the flight symbol - parented to
  // unmaskedContainer, i.e. viewport space - lands on the right cell for any
  // nonzero container offset and regardless of the source cell's mask state.
  // Reading `getSymbolAt(cell).view` directly would mis-place it: that is
  // reel-local for masked symbols but container-baked for unmasked ones.
  //
  // Both ends go through the axis. `_pinOverlayCellMain` returns a TRAVEL-axis
  // coordinate, which is `x` on a horizontal set, so assigning it to `.y`
  // (and the reel's main offset to `.x`) sent the flight diagonally to a
  // meaningless spot. Silent: both are numbers.
  const fromPoint = fromReel.axis.toScreen(
    fromReel.axis.getCross(fromReel.container),
    pinOverlayCellMain(set, fromReel, from.cell, fromReel.motion.slotPitch),
  );
  const toPoint = toReel.axis.toScreen(
    toReel.axis.getCross(toReel.container),
    pinOverlayCellMain(set, toReel, to.cell, toReel.motion.slotPitch),
  );

  // Backfill the vacated cell with a filler. Takes effect immediately.
  // the vacated cell visually swaps to the backfill while the flight
  // symbol is still in motion.
  const backfill =
    opts?.backfill ?? set._frameBuilder.randomProvider.next('spinning', from.reel);
  placeCellsAtRest(set, [{ reel: from.reel, cell: from.cell, id: backfill }]);

  // Spawn the flight symbol on the unmasked container so it renders above
  // the reels and can cross column boundaries.
  const flight = set._symbolFactory.acquire(pin.symbolId);
  flight.resize(fromReel.symbolWidth, fromReel.symbolHeight);
  flight.view.x = fromPoint.x;
  flight.view.y = fromPoint.y;
  set._viewport.unmaskedContainer.addChild(flight.view);

  // onFlightCreated hook. fires after the flight symbol is in place but
  // before the tween begins. This is where consumers switch a Spine
  // symbol onto a `run` animation for the flight duration.
  //
  // A throw from the hook MUST NOT abort the move: the pin map is
  // already updated and the tween needs to run for the flight symbol
  // to reach its destination. leaking a flight symbol on the unmasked
  // container is worse than a noisy console.error. Log so the bug is
  // diagnosable instead of silently eaten.
  try {
    opts?.onFlightCreated?.(flight);
  } catch (err) {
    // eslint-disable-next-line no-console
    noticeError('pin-hook-threw', 'movePin onFlightCreated hook threw. continuing the flight to avoid leaking the flight symbol:', err);
  }

  const duration = (opts?.duration ?? 400) / 1000;
  const easing = opts?.easing ?? 'power2.inOut';
  await new Promise<void>((resolve) => {
    set._reels[0].tweens.to(flight.view, {
      x: toPoint.x,
      y: toPoint.y,
      duration,
      ease: easing,
      onComplete: () => resolve(),
    });
  });

  // onFlightCompleted hook. fires before releasing the flight symbol,
  // so consumers can return a Spine to `idle` or play a landing animation.
  //
  // A throw from the hook MUST NOT prevent the rest of the cleanup
  // (apply the pin at destination, release the flight symbol to the
  // pool). otherwise we leak a flight symbol AND leave the pin map
  // out of sync with the reels. Log so the bug is diagnosable.
  try {
    opts?.onFlightCompleted?.(flight);
  } catch (err) {
    // eslint-disable-next-line no-console
    noticeError('pin-hook-threw', 'movePin onFlightCompleted hook threw. continuing cleanup:', err);
  }

  // Apply the pin visually at the destination cell.
  placeCellsAtRest(set, [{ reel: to.reel, cell: to.cell, id: pin.symbolId }]);

  set._viewport.unmaskedContainer.removeChild(flight.view);
  set._symbolFactory.release(flight);

  set._bus.emit('pin:moved', movedPin, {
    reel: from.reel,
    cell: from.cell,
  });
}

/** Pins on a given reel, in cell order. Used by AdjustPhase migration. */
function pinsOnReel(set: ReelSet<string>, reelIndex: number): CellPin[] {
  const result: CellPin[] = [];
  for (const pin of set._pins.values()) {
    if (pin.reel === reelIndex) result.push(pin);
  }
  return result;
}

/**
 * MultiWays: relocate pins on a reel for a new visible-cell count. The new
 * cell is computed as `min(originCell, newCells - 1)`. clamped only when
 * the origin no longer fits. Returns the migrated pins so AdjustPhase
 * can build tween descriptors. Mutates the pins map in place.
 *
 * @internal
 */
function migratePinsForReel(set: ReelSet<string>, reelIndex: number, newCells: number): {
    pin: CellPin;
    fromCell: number;
    toCell: number;
    clamped: boolean;
  }[] {
  const migrations: {
    pin: CellPin;
    fromCell: number;
    toCell: number;
    clamped: boolean;
  }[] = [];

  // Process top-to-bottom so collision resolution is deterministic: the
  // first (topmost) pin to claim a clamped cell keeps it.
  const reelPins = pinsOnReel(set, reelIndex).sort((a, b) => a.cell - b.cell);

  // Rows that will be occupied after migration. Seed with pins that stay put
  // (a mover clamped onto one of these collides and is expired).
  const occupied = new Set<number>();
  const movers: {
    pin: CellPin;
    fromCell: number;
    target: number;
    clamped: boolean;
    nextOriginCell: number;
  }[] = [];

  for (const pin of reelPins) {
    const fromCell = pin.cell;

    // Compute target cell based on migration policy.
    //   'origin'  → clamp to min(originCell, newCells - 1). Restores on grow.
    //   'frozen'  → stay at current cell if it fits, else clamp to last
    //              visible cell AND update originCell so future grows
    //              don't restore. "Lock at current position" semantics.
    let target: number;
    let clamped: boolean;
    let nextOriginCell = pin.originCell;
    if (pin.migration === 'frozen') {
      if (fromCell < newCells) {
        target = fromCell;
        clamped = false;
      } else {
        target = newCells - 1;
        clamped = true;
        nextOriginCell = target; // freeze the new cell as the new "origin"
      }
    } else {
      // 'origin' (default)
      target = Math.min(pin.originCell, newCells - 1);
      clamped = target !== pin.originCell;
    }

    if (target === fromCell && nextOriginCell === pin.originCell) {
      occupied.add(fromCell); // stays put; claims its cell
      continue;
    }
    movers.push({ pin, fromCell, target, clamped, nextOriginCell });
  }

  for (const { pin, fromCell, target, clamped, nextOriginCell } of movers) {
    const fromKey = pinKey(pin.reel, fromCell);

    if (occupied.has(target)) {
      // Target cell already taken (by a stayer or an earlier mover). Expire
      // this pin deterministically instead of overwriting the other pin in
      // `_pins` and orphaning its overlay.
      set._pins.delete(fromKey);
      set._destroyPinOverlay(fromKey);
      set._bus.emit('pin:expired', pin, 'collision');
      continue;
    }
    occupied.add(target);

    const toKey = pinKey(pin.reel, target);
    set._pins.delete(fromKey);
    const moved: CellPin = { ...pin, cell: target, originCell: nextOriginCell };
    set._pins.set(toKey, moved);

    // Keep overlay map keyed by the new cell.
    const overlayEntry = set._pinOverlays.get(fromKey);
    if (overlayEntry) {
      set._pinOverlays.delete(fromKey);
      set._pinOverlays.set(toKey, { pin: moved, overlay: overlayEntry.overlay });
    }

    migrations.push({ pin: moved, fromCell, toCell: target, clamped });
    set._bus.emit('pin:migrated', moved, {
      fromCell,
      toCell: target,
      clamped,
      reelIndex,
    });
  }
  return migrations;
}

/**
 * The MAIN-axis (travel-axis) coordinate of a pin overlay sitting on cell
 * `cell` of `reel`, given the cell pitch `slotPitch`. This is `y` on a
 * vertical set and `x` on a horizontal one -- callers must route it through
 * `axis.setMain` / `axis.toScreen`, never assign it to `.y` directly.
 * Single source of truth for overlay placement;
 * `axis.getMain(getSymbolAt(cell).view)` equals `cell * slotPitch` for a snapped reel
 * (ReelMotion lays symbols at that pitch), so all overlay sites agree.
 */
function pinOverlayCellMain(set: ReelSet<string>, reel: Reel, cell: number, slotPitch: number): number {
  return reel.axis.getMain(reel.container) + cell * slotPitch;
}

/**
 * Apply a pin to the idle reel's visible display immediately. Used when
 * `pin()` is called while no spin is in flight. the grid updates right
 * away so `getVisibleSymbols()` reflects the pin.
 */
function applyPinVisually(set: ReelSet<string>, reel: number, cell: number, symbolId: string): void {
  if (set._reels[reel].getVisibleSymbols()[cell] === symbolId) return; // already there
  placeCellsAtRest(set, [{ reel, cell, id: symbolId }]);
}

/**
 * Put single cells on the board at rest (`pin()`, `movePin()`). The reels
 * they touch are replayed through the big-symbol coordinator, so a block
 * that shares a reel with an edited cell stays one block. A cell inside a
 * block takes the block's place: the block goes, and the rest of its cells
 * refill at random, so the cell shows its new symbol right away.
 */
function placeCellsAtRest(set: ReelSet<string>, edits: readonly { reel: number; cell: number; id: string }[]): void {
  assertCellsFit(set, edits);
  const targets = set.getTargets();
  const touched = new Set<number>();
  for (const { reel, cell } of edits) {
    touched.add(reel);
    const { anchor, size } = set.getSymbolFootprint(reel, cell);
    if (size.reels === 1 && size.cells === 1) continue;
    for (let dx = 0; dx < size.reels; dx++) {
      const target = targets[anchor.reel + dx];
      if (!target) continue;
      touched.add(anchor.reel + dx);
      for (let dy = 0; dy < size.cells; dy++) clearTargetSlot(target, anchor.cell + dy);
    }
  }
  for (const { reel, cell, id } of edits) {
    setTargetSlot(targets[reel], cell, id);
    // The cell's payload belonged to the symbol it had.
    if (targets[reel].data) targets[reel].data[cell] = undefined;
  }
  const board = set._spinController.coordinateBoard(targets, (r) => set._reels[r].visibleCells, 'rest');
  for (const r of touched) set._reels[r].placeSymbols(board[r]);
}

/** A big symbol placed on the board at rest has to fit, as in a landing. */
function assertCellsFit(set: ReelSet<string>, edits: readonly { reel: number; cell: number; id: string }[]): void {
  const placed = set._reels.map((reel) => ({ visible: new Array<string>(reel.visibleCells) }));
  for (const { reel, cell, id } of edits) setTargetSlot(placed[reel], cell, id);
  set._spinController.coordinateBoard(placed, (r) => set._reels[r].visibleCells, 'land');
}

/**
 * Create an overlay ReelSymbol for a pin in the viewport's unmasked
 * container. No-op if one already exists at that cell. Fires
 * `pin:overlayCreated` after the overlay is positioned and added to the
 * display list. that's the hook consumers use to drive animation state
 * (e.g. setting a Spine track).
 */
function ensurePinOverlay(set: ReelSet<string>, pin: CellPin): void {
  const key = pinKey(pin.reel, pin.cell);
  if (set._pinOverlays.has(key)) return;

  const reel = set._reels[pin.reel];
  const overlay = set._symbolFactory.acquire(pin.symbolId);
  overlay.resize(reel.symbolWidth, reel.symbolHeight);
  // Viewport.unmaskedContainer sits at (0,0) inside the viewport. same
  // local space as maskedContainer. The reel's cross coordinate lives on
  // its container; the symbol view's main coordinate is reel-local, and
  // jagged layouts add the reel's mainOffset so overlays line up with the
  // actual cell.
  reel.axis.setCross(overlay.view, reel.axis.getCross(reel.container));
  reel.axis.setMain(
    overlay.view,
    pinOverlayCellMain(set, reel, pin.cell, reel.motion.slotPitch),
  );
  overlay.view.zIndex = PIN_OVERLAY_Z_INDEX;
  set._viewport.unmaskedContainer.addChild(overlay.view);
  set._pinOverlays.set(key, { pin, overlay });
  set._bus.emit('pin:overlayCreated', pin, overlay);
}

function refreshPinOverlaysForReel(set: ReelSet<string>, reelIndex: number): void {
  const reel = set._reels[reelIndex];
  for (const [, entry] of set._pinOverlays) {
    if (entry.pin.reel !== reelIndex) continue;
    const { pin, overlay } = entry;
    overlay.resize(reel.symbolWidth, reel.symbolHeight);
    reel.axis.setCross(overlay.view, reel.axis.getCross(reel.container));
    reel.axis.setMain(
      overlay.view,
      pinOverlayCellMain(set, reel, pin.cell, reel.motion.slotPitch),
    );
  }
}

/**
 * Internal: build AdjustPhase pin-overlay tween descriptors for a reel.
 * Captures the overlays' CURRENT on-screen main coordinate + size as the tween's
 * `from` state, then computes the post-reshape `to` state from the
 * pin's already-migrated cell + the upcoming cell height. Called BEFORE
 * AdjustPhase commits the reshape, so the snapshot reflects what the
 * player actually sees.
 */
function buildPinOverlayTweens(set: ReelSet<string>, reelIndex: number, targetCellMain: number): PinOverlayTween[] {
  const reel = set._reels[reelIndex];
  const out: PinOverlayTween[] = [];
  // The reel's OWN main gap, not symbolGap.y: under horizontal the strip
  // is spaced by the X gap (ADR 016 section 6.6).
  const newSlot = targetCellMain + reel.mainGap;
  for (const [, entry] of set._pinOverlays) {
    if (entry.pin.reel !== reelIndex) continue;
    const { pin, overlay } = entry;
    out.push({
      symbol: overlay,
      cellCross: reel.cellCross,
      oldCellMain: reel.cellMain,
      newCellMain: targetCellMain,
      fromMain: reel.axis.getMain(overlay.view),
      toMain: pinOverlayCellMain(set, reel, pin.cell, newSlot),
      cross: reel.axis.getCross(reel.container),
    });
  }
  return out;
}

/**
 * Fires on `spin:start` while the set holds pins. Clears every `'eval'` pin
 * from the previous round, then creates a visual overlay for every remaining
 * pin so its symbol stays visible while the reel scrolls underneath.
 */
function pinsSpinStart(set: ReelSet<string>): void {
  // 'eval' pins last until the next ROUND; an expansion step or a cascade
  // refill continues one.
  if (!set._expanding && !set._refilling) {
    const expired: CellPin[] = [];
    for (const pin of set._pins.values()) {
      if (pin.turns === 'eval') expired.push(pin);
    }

    for (const pin of expired) {
      set._pins.delete(pinKey(pin.reel, pin.cell));
      set._bus.emit('pin:expired', pin, 'eval' as PinExpireReason);
    }
  }

  // Create overlays for all remaining pins. The overlay is what the player
  // sees during the spin motion phase. the underlying reel cell scrolls
  // normally but is visually covered.
  for (const pin of set._pins.values()) {
    ensurePinOverlay(set, pin);
  }
}

/**
 * Fires on `spin:allLanded` at the end of a round that holds pins:
 * decrements numeric-turns pins and expires pins that hit zero.
 */
function pinsLanded(set: ReelSet<string>): void {
  const expired: CellPin[] = [];
  for (const pin of set._pins.values()) {
    if (typeof pin.turns === 'number') {
      // turns is readonly on the public interface; the engine owns the
      // mutation here. cast to the mutable internal representation.
      (pin as { turns: number }).turns -= 1;
      if (pin.turns <= 0) expired.push(pin);
    }
  }

  for (const pin of expired) {
    set._pins.delete(pinKey(pin.reel, pin.cell));
    set._bus.emit('pin:expired', pin, 'turns' as PinExpireReason);
  }
}

/**
 * Pins: `reelSet.pin()`, `unpin()`, `movePin()` and
 * `refreshPinOverlaysForReel()`, the overlays that keep a pinned symbol on
 * screen while its reel spins, turn expiry, and pin migration on a MultiWays
 * reshape. Reading pins (`reelSet.pins`, `getPin()`) works without it.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { pins } from 'pixi-reels/pins';
 *
 * const reelSet = new ReelSetBuilder().use(pins). // ...
 * reelSet.pin(2, 1, 'wild', { turns: 3 });
 * ```
 */
export const pins: ReelSetFeature = {
  name: 'pins',
  methods: {
    pin,
    unpin,
    movePin,
    refreshPinOverlaysForReel,
    migratePins: migratePinsForReel,
    pinOverlayTweens: buildPinOverlayTweens,
    pinsSpinStart,
    pinsLanded,
  },
};
