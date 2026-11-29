import { MarrowSpine, type MarrowAsset, type MarrowSpineOptions } from 'pixi-marrow';
import { ObjectPool } from '../pool/ObjectPool.js';
import type { Disposable } from '../utils/Disposable.js';
import type { SpineSymbolSource } from './SpineReelSymbol.js';

/**
 * The pixi-marrow options of a skeleton instance: `ticker`, `renderMode`,
 * `perf`, `bake`, `idleCache`, `offscreen`, `updateRate`, `lod`, `skinning`,
 * `instancing`, `tightMesh`, `occlusion`. Everything but `autoUpdate`: only
 * the instance a symbol shows may tick, so the symbol turns that on and off.
 */
export type SpineInstanceOptions = Omit<MarrowSpineOptions, 'autoUpdate'>;

/**
 * Where skeleton instances come from, and where they wait while no symbol
 * shows them. `SpineReelSymbol` asks nothing else of its `pool`, so a game can
 * hand it any object with these two methods: {@link SpinePool}, a subclass of
 * it, or a pool of its own.
 *
 * ```ts
 * // The whole of a pool, as the pixi-marrow guide writes it.
 * const idle = new Map<SpineSymbolSource, MarrowSpine[]>();
 * const pool: SpineInstancePool = {
 *   take: (source) => idle.get(source)?.pop() ?? createSpine(source, { perf: 'balanced' }),
 *   give: (source, instance) => {
 *     instance.removeFromParent();
 *     instance.stop();
 *     instance.setupPose();
 *     instance.autoUpdate = false;
 *     idle.set(source, [...(idle.get(source) ?? []), instance]);
 *   },
 * };
 * ```
 */
export interface SpineInstancePool {
  /**
   * An instance of `source` for a symbol to show: in its setup pose, playing
   * nothing, with no parent, and not updating itself. The symbol adds it to
   * its view, scales and places it, and turns `autoUpdate` on.
   */
  take(source: SpineSymbolSource): MarrowSpine;
  /**
   * Takes back an instance no symbol shows any more. It must leave the
   * instance off the display list, stopped, in its setup pose and with
   * `autoUpdate` off: the next `take` hands it to another symbol as it is.
   */
  give(source: SpineSymbolSource, instance: MarrowSpine): void;
}

/** Options for {@link SpinePool}. */
export interface SpinePoolOptions {
  /**
   * pixi-marrow options for every instance the pool creates, or a function
   * that picks them per source: mesh mode for the one large rig, a slower
   * `updateRate` for the low symbols.
   *
   * ```ts
   * new SpinePool({ spine: { ticker: app.ticker, perf: 'balanced' } });
   * new SpinePool({ spine: (source) => (source.skeleton === 'boss' ? { renderMode: 'mesh' } : {}) });
   * ```
   */
  spine?: SpineInstanceOptions | ((source: SpineSymbolSource) => SpineInstanceOptions);
  /**
   * How many instances of one source wait in the pool at most. One given back
   * past that is destroyed. Default 20.
   */
  maxIdle?: number;
}

/**
 * Make one skeleton instance from a source: from the loaded `asset`, or from
 * the aliases of the files Pixi `Assets` loaded, with the source's skin. It
 * does not update itself until `autoUpdate` is turned on.
 *
 * This is how `SpineReelSymbol` and {@link SpinePool} make theirs. A pool of
 * your own can call it too, with whatever pixi-marrow options it wants.
 */
export function createSpine(source: SpineSymbolSource, options: SpineInstanceOptions = {}): MarrowSpine {
  const settings: MarrowSpineOptions = { ...options, autoUpdate: false };
  const spine = source.asset
    ? new MarrowSpine(source.asset, settings)
    : MarrowSpine.from({ skeleton: source.skeleton, atlas: source.atlas, ...settings });
  // A new skin puts the slots into their setup pose by itself.
  if (source.skin) spine.skin = source.skin;
  return spine;
}

/** A number per loaded asset, to tell two assets apart in a pool key. */
const assetIds = new WeakMap<MarrowAsset, number>();
let nextAssetId = 0;

/**
 * Instances of each skeleton, shared by every symbol that is given this pool.
 *
 * Without a pool each `SpineReelSymbol` keeps the instances it made, one per
 * symbol id it has shown. With one, a symbol takes an instance when it enters
 * a cell and gives it back when it leaves, so the instances of a skeleton are
 * as many as were ever in cells at once (the visible ones and the buffer),
 * however many symbol ids or reel sets draw from it. This is the pool of the pixi-marrow guide
 * ([Keep instances in a pool](https://pixi-marrow.schmooky.dev/guide/assets/)),
 * ready made.
 *
 * ```ts
 * import { SpinePool, SpineReelSymbol } from 'pixi-reels/spine';
 *
 * const pool = new SpinePool({ spine: { ticker: app.ticker } });
 * builder.symbols((r) => {
 *   for (const id of ids) r.register(id, SpineReelSymbol, { spineMap, pool });
 * });
 * ```
 *
 * Instances that differ in skeleton, atlas or skin never mix: a skin is part
 * of what an instance is, and changing it makes pixi-marrow build the vertex
 * layout again.
 *
 * Every pixi-marrow setting stays yours. `spine` sets the options of the
 * instances, per source if you pass a function. A subclass overrides
 * {@link SpinePool.create} to make an instance its own way, and
 * {@link SpinePool.reset} to change what a returned instance is put back to.
 * And a symbol takes any {@link SpineInstancePool}, so a game can leave this
 * class out and write the two methods itself.
 *
 * The game owns the pool: call `destroy()` when the reel sets that use it are
 * gone. It can take and give instances for its own use too, a coin that flies
 * to a meter for one.
 */
export class SpinePool implements SpineInstancePool, Disposable {
  private readonly _options: SpinePoolOptions['spine'];
  private readonly _idle: ObjectPool<MarrowSpine>;
  /** The source behind each pool key, for the factory of the idle pool. */
  private readonly _sources = new Map<string, SpineSymbolSource>();
  private _made = 0;

  constructor(options: SpinePoolOptions = {}) {
    this._options = options.spine;
    this._idle = new ObjectPool<MarrowSpine>(
      (key) => {
        this._made += 1;
        // `take` records the source before it asks for the key.
        return this.create(this._sources.get(key)!);
      },
      undefined,
      (instance) => instance.destroy(),
      options.maxIdle ?? 20,
    );
  }

  /** How many instances the pool has created. It stops growing once the pool covers the busiest moment. */
  get made(): number {
    return this._made;
  }

  /** How many instances wait in the pool now. */
  get idle(): number {
    return this._idle.totalSize;
  }

  get isDestroyed(): boolean {
    return this._idle.isDestroyed;
  }

  take(source: SpineSymbolSource): MarrowSpine {
    const key = this._key(source);
    this._sources.set(key, source);
    return this._idle.acquire(key);
  }

  give(source: SpineSymbolSource, instance: MarrowSpine): void {
    // Destroyed with the container it was in: nothing to keep.
    if (instance.destroyed) return;
    instance.removeFromParent();
    if (this._idle.isDestroyed) {
      instance.destroy();
      return;
    }
    this.reset(instance);
    this._idle.release(this._key(source), instance);
  }

  /**
   * Make one instance of `source`. Override it to build instances another
   * way; the default is {@link createSpine} with the pool's `spine` options.
   */
  protected create(source: SpineSymbolSource): MarrowSpine {
    const options = typeof this._options === 'function' ? this._options(source) : this._options;
    return createSpine(source, options);
  }

  /**
   * Put a returned instance back to what the next taker expects: stopped, in
   * its setup pose, off the ticker, at the origin and at scale 1, with no tint
   * and full alpha. Override it to reset more (a `timeScale` your game
   * changes), and call `super.reset()`.
   */
  protected reset(instance: MarrowSpine): void {
    instance.stop();
    instance.setupPose();
    instance.autoUpdate = false;
    instance.position.set(0, 0);
    instance.scale.set(1, 1);
    instance.rotation = 0;
    instance.tint = 0xffffff;
    instance.alpha = 1;
  }

  /** Destroy the instances that wait in the pool. One given back later is destroyed too. */
  destroy(): void {
    this._idle.destroy();
    this._sources.clear();
  }

  private _key(source: SpineSymbolSource): string {
    if (!source.asset) return `${source.skeleton}\n${source.atlas}\n${source.skin ?? ''}`;
    let id = assetIds.get(source.asset);
    if (id === undefined) {
      id = nextAssetId++;
      assetIds.set(source.asset, id);
    }
    return `#${id}\n${source.skin ?? ''}`;
  }
}
