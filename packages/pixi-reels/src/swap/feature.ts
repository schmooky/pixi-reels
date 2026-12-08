import type { ReelSet, SwapSymbolsOptions, SymbolSwap } from '../core/ReelSet.js';
import type { ReelSetFeature } from '../core/features.js';
import type { ReelSymbol } from '../symbols/ReelSymbol.js';

async function swapSymbols(set: ReelSet<string>, swaps: ReadonlyArray<SymbolSwap>, opts?: SwapSymbolsOptions): Promise<void> {
  if (swaps.length === 0) return;

  for (const swap of swaps) {
    if (swap.reel < 0 || swap.reel >= set._reels.length) {
      throw new RangeError(
        `swapSymbols: reel ${swap.reel} out of range [0, ${set._reels.length})`,
      );
    }
    const reel = set._reels[swap.reel];
    if (swap.cell < 0 || swap.cell >= reel.visibleCells) {
      throw new RangeError(
        `swapSymbols: cell ${swap.cell} out of range [0, ${reel.visibleCells}) ` +
          `for reel ${swap.reel}`,
      );
    }
  }

  const signal = opts?.signal;
  const z = opts?.zIndex === undefined ? 1000 : opts.zIndex;
  const resolveDelay = (
    spec: number | ((swap: SymbolSwap, index: number) => number) | undefined,
    swap: SymbolSwap,
    i: number,
  ): number => (typeof spec === 'function' ? spec(swap, i) : (spec ?? 0));

  const symbolFor = (swap: SymbolSwap): ReelSymbol => {
    const reel = set._reels[swap.reel];
    const sym = reel.getSymbolAt(swap.cell);
    if (!sym) {
      throw new Error(
        `swapSymbols: reel ${swap.reel} has no symbol at visible cell ${swap.cell} ` +
          `(strip length ${reel.symbols.length}, visibleCells ${reel.visibleCells}). ` +
          'The reel was torn down or reshaped while a swap was in flight.',
      );
    }
    return sym;
  };

  // Bumped and restored PER BEAT, not once around the whole call. The swap
  // recycles the view: `setSymbolAt` may hand the cell a different pooled
  // instance, and re-activation assigns the new symbol's own zIndex from the
  // registry. A single restore at the end would push the OLD instance's value
  // onto the new symbol and quietly override what the registry said.
  //
  // Captured rather than assumed to be 0, because a game may have promoted a
  // symbol itself and a reveal should not silently demote it.
  const promote = (): Array<[ReelSymbol, number]> => {
    if (z === null) return [];
    return swaps.map((swap) => {
      const sym = symbolFor(swap);
      const prev = sym.view.zIndex;
      sym.view.zIndex = z;
      return [sym, prev] as [ReelSymbol, number];
    });
  };
  const demote = (saved: Array<[ReelSymbol, number]>): void => {
    for (const [sym, prev] of saved) {
      if (!sym.isDestroyed) sym.view.zIndex = prev;
    }
  };

  let saved: Array<[ReelSymbol, number]> = [];
  try {
    if (!opts?.skipOut) {
      saved = promote();
      await Promise.all(
        swaps.map((swap, i) =>
          symbolFor(swap).playOut({ delay: resolveDelay(opts?.outDelay, swap, i), signal }),
        ),
      );
      demote(saved);
      saved = [];
    }

    // The swap itself is NOT skippable and NOT abortable. An aborted reveal
    // still has to land on the new symbols, or the board disagrees with the
    // result the server sent.
    for (const swap of swaps) {
      set.setSymbolAt(swap.reel, swap.cell, swap.id);
    }
    // `setSymbolAt` re-activates the view, which resets it to fully visible.
    // Hide it again, always: the midpoint of a swap is a dark board, and the
    // IN beat is what brings it back. Without this the new art pops for a
    // frame before its entrance begins. Under `skipIn` the board stays dark
    // and revealing it is the caller's job, which is the point of the flag.
    for (const swap of swaps) symbolFor(swap).view.alpha = 0;

    if (opts?.holdMs && opts.holdMs > 0 && !signal?.aborted) {
      await set._clock.wait(opts.holdMs);
    }
    if (opts?.onSwapped) await opts.onSwapped();

    if (!opts?.skipIn) {
      saved = promote();
      await Promise.all(
        swaps.map((swap, i) =>
          symbolFor(swap).playIn({ delay: resolveDelay(opts?.inDelay, swap, i), signal }),
        ),
      );
    }
  } finally {
    demote(saved);
  }
}

/**
 * `reelSet.swapSymbols()`: re-skin landed cells in place, with out and in
 * animations.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { swap } from 'pixi-reels/swap';
 *
 * new ReelSetBuilder().use(swap); // ...
 * ```
 */
export const swap: ReelSetFeature = { name: 'swap', methods: { swapSymbols } };
