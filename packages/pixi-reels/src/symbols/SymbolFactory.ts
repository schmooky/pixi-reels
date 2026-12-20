import type { ReelSymbol } from './ReelSymbol.js';
import type { SymbolRegistry } from './SymbolRegistry.js';
import { ObjectPool } from '../pool/ObjectPool.js';
import type { ReelClock } from '../utils/ReelClock.js';
import type { PerspectiveFactory } from './PerspectiveCell.js';

/**
 * Creates and pools ReelSymbol instances.
 *
 * Wraps SymbolRegistry for creation and ObjectPool for recycling.
 * Game code should not need to interact with this directly.
 * it's managed by Reel internally.
 */
export class SymbolFactory {
  private _pool: ObjectPool<ReelSymbol>;
  private _capacityPerKey: number;

  constructor(
    private _registry: SymbolRegistry,
    maxPoolPerKey: number = 20,
    mainAxis: 'x' | 'y' = 'y',
    clock?: ReelClock,
    perspective?: PerspectiveFactory,
  ) {
    this._capacityPerKey = maxPoolPerKey;
    this._pool = new ObjectPool<ReelSymbol>(
      // Bind at CREATE, not acquire: the factory belongs to one reel set for
      // its whole life, and a pooled symbol never crosses sets.
      (key: string) => {
        const symbol = this._registry.create(key);
        symbol.bindMainAxis(mainAxis);
        if (clock) symbol.bindClock(clock);
        if (perspective) symbol.bindPerspective(perspective);
        return symbol;
      },
      (item: ReelSymbol) => item.reset(),
      (item: ReelSymbol) => item.destroy(),
      maxPoolPerKey,
    );
  }

  /** Max recycled instances kept per symbol id before overflow is destroyed. */
  get capacityPerKey(): number {
    return this._capacityPerKey;
  }

  /**
   * @internal Resize the pool with the board. `ReelSet.addReels()` raises it
   * so a bigger strip does not churn; `removeReels()` lowers it, destroying
   * what the smaller board can no longer use.
   */
  setCapacityPerKey(capacity: number): void {
    this._capacityPerKey = capacity;
    this._pool.setMaxPerKey(capacity);
  }

  /**
   * Get a symbol (from pool or newly created), activated with symbolId.
   * `joiningSpin`: the reel is spinning and calls `onReelSpinStart(true)` on
   * the symbol right after placing it, so activation may skip live work the
   * spin is about to put to sleep (see `ReelSymbol._joiningSpin`).
   */
  acquire(symbolId: string, joiningSpin = false): ReelSymbol {
    const symbol = this._pool.acquire(symbolId);
    if (symbol.symbolId !== symbolId) {
      symbol._joiningSpin = joiningSpin;
      try {
        symbol.activate(symbolId);
      } finally {
        symbol._joiningSpin = false;
      }
    }
    return symbol;
  }

  /**
   * Return a symbol to the pool. Its view leaves its container and any render
   * layer (`ReelSet.promote()`): a pooled symbol belongs to no reel, so a
   * reel's teardown never reaches a view the pool will hand to another cell.
   */
  release(symbol: ReelSymbol): void {
    const id = symbol.symbolId;
    symbol.deactivate();
    symbol.view.parentRenderLayer?.detach(symbol.view);
    symbol.view.removeFromParent();
    this._pool.release(id, symbol);
  }

  destroy(): void {
    this._pool.destroy();
  }
}
