import type { ReelSet } from '../core/ReelSet.js';
import type { Reel } from '../core/Reel.js';
import type { ReelSetFeature } from '../core/features.js';
import type { ReelSymbol } from '../symbols/ReelSymbol.js';
import type { SymbolPosition } from '../config/types.js';

function promoteSymbols(set: ReelSet<string>, positions: SymbolPosition[]): () => void {
  const layer = set._viewport.promotedLayer;
  const raised: { reel: Reel; cell: number; symbol: ReelSymbol }[] = [];
  const seen = new Set<string>();
  for (const pos of positions) {
    const reel = set._reels[pos.reelIndex];
    if (!reel) {
      throw new RangeError(
        `promote(): reel ${pos.reelIndex} out of range [0, ${set._reels.length}).`,
      );
    }
    if (pos.cellIndex < 0 || pos.cellIndex >= reel.visibleCells) {
      throw new RangeError(
        `promote(): cell ${pos.cellIndex} out of range [0, ${reel.visibleCells}) on reel ${pos.reelIndex}.`,
      );
    }
    // A big symbol spans several positions; promote its one view once.
    const anchor = reel.getAnchorCell(pos.cellIndex);
    const key = `${pos.reelIndex}:${anchor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const symbol = reel.getSymbolAt(pos.cellIndex);
    layer.attach(symbol.view);
    raised.push({ reel, cell: pos.cellIndex, symbol });
  }

  // Drop any entry whose cell no longer holds the instance we raised. The
  // pool keeps a released view alive and `deactivate()` only hides it, so an
  // attachment left behind would raise whatever cell the pool reuses it for.
  const prune = (): void => {
    for (let i = raised.length - 1; i >= 0; i--) {
      const entry = raised[i];
      if (entry.reel.getSymbolAt(entry.cell) === entry.symbol) continue;
      if (entry.symbol.view.parentRenderLayer === layer) layer.detach(entry.symbol.view);
      raised.splice(i, 1);
    }
  };
  const watched = [...new Set(raised.map((e) => e.reel))];
  for (const reel of watched) reel.events.on('symbol:created', prune);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const reel of watched) reel.events.off('symbol:created', prune);
    for (const { symbol } of raised) {
      // Only ours: a later promote may have handed the view to another layer.
      if (symbol.view.parentRenderLayer === layer) layer.detach(symbol.view);
    }
    raised.length = 0;
    // Under `symbolLayering('grid')` a demoted view goes back to the set's layer.
    for (const reel of set._reels) reel.syncSymbolLayer();
  };
}

/**
 * `reelSet.promote()`: raise symbol views above the mask, without
 * reparenting them.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { promote } from 'pixi-reels/promote';
 *
 * new ReelSetBuilder().use(promote); // ...
 * ```
 */
export const promote: ReelSetFeature = { name: 'promote', methods: { promote: promoteSymbols } };
