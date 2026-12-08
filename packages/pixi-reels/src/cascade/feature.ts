import type {
  DestroySymbolsOptions,
  RefillOptions,
  RefillResult,
  ReelSet,
  RunCascadeOptions,
  RunCascadeResult,
} from '../core/ReelSet.js';
import type { ReelSetFeature } from '../core/features.js';
import type { SkipContext } from '../config/types.js';
import type { SkipInfo } from '../events/ReelEvents.js';
import { skipContextOf } from '../events/ReelEvents.js';
import { noticeWarn } from '../utils/notify.js';
import { CascadeFallPhase } from '../spin/phases/CascadeFallPhase.js';
import { CascadePlacePhase } from '../spin/phases/CascadePlacePhase.js';
import { CascadeDropInPhase } from '../spin/phases/CascadeDropInPhase.js';
import { resolveTumbleConfig } from './TumbleConfig.js';
import type { Cell } from './tumbleAlgorithm.js';
import { refillReels } from './refill.js';

// The cascade feature: tumble spins (`.tumble(...)`), `refill()`,
// `destroySymbols()` and `runCascade()`. Each function is the body of the
// `ReelSet` method of the same name; see that method for the contract.

async function refill(set: ReelSet, opts: RefillOptions): Promise<RefillResult> {
  // Same gate as `setResult`. A cascade grid arrives straight off a server
  // response, so it is the LEAST type-checked input the engine takes: a
  // stale `bufferAbove` used to sail through here and get silently
  // random-filled on every stage of the chain.
  set._assertGrid(opts.grid, 'refill(): grid');
  const controller = set._spinController;
  const startTime = performance.now();
  let wasSkipped = false;
  let skipContext: SkipContext | null = null;

  const onSkip = (info: SkipInfo): void => {
    wasSkipped = true;
    skipContext = skipContextOf(info);
  };
  set._bus.on('skip:requested', onSkip);

  const onAbort = (): void => {
    wasSkipped = true;
    if (controller.isSpinning) {
      controller.abortSlam();
    }
  };
  // Start the refill first: `abortSlam()` only acts on a refill in flight, so
  // an already-aborted signal checked before this point slammed nothing and
  // the whole animation played. `refillReels()` marks the round as spinning
  // synchronously, before its first await.
  set._refilling = true;
  const refilling = refillReels(controller, opts);
  if (opts.signal) {
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const spinResult = await refilling;
    return {
      winnersRefilled: opts.winners.length,
      finalGrid: spinResult.symbols,
      wasSkipped: wasSkipped || spinResult.wasSkipped,
      skipContext: skipContext ?? spinResult.skipContext,
      duration: performance.now() - startTime,
    };
  } finally {
    // Cleared at the landing already; a refill that never lands (aborted,
    // destroyed) clears it here.
    set._refilling = false;
    set._bus.off('skip:requested', onSkip);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onAbort);
    }
  }
}

async function destroySymbols(
  set: ReelSet,
  cells: ReadonlyArray<Cell>,
  opts?: DestroySymbolsOptions,
): Promise<void> {
  if (cells.length === 0) return;
  const reels = set._reels;

  const resolveDelay = (cell: Cell, i: number): number => {
    const d = opts?.delay;
    if (typeof d === 'function') return d(cell, i);
    return d ?? 0;
  };

  // Validate up-front so partial work doesn't leave the grid in a half-
  // destroyed state. Cheap O(n) walk; fails loud with the bad coord.
  for (const cell of cells) {
    if (cell.reel < 0 || cell.reel >= reels.length) {
      throw new RangeError(
        `destroySymbols: cell.reel ${cell.reel} out of range [0, ${reels.length})`,
      );
    }
    const reel = reels[cell.reel];
    if (cell.cell < 0 || cell.cell >= reel.visibleCells) {
      throw new RangeError(
        `destroySymbols: cell.cell ${cell.cell} out of range [0, ${reel.visibleCells}) ` +
        `for reel ${cell.reel}`,
      );
    }
  }

  const dim = opts?.dim;
  if (dim) {
    set._viewport.showDim(typeof dim === 'number' ? dim : 0.35);
  }

  const z = opts?.zIndex === undefined ? 1000 : opts.zIndex;

  const signal = opts?.signal;
  set._bus.emit('cascade:destroy:start', { cells });
  try {
    // allSettled (not all) so a single misbehaving playDestroy doesn't
    // strand its siblings mid-animation. Failed cells are surfaced via
    // the `failed` field on `cascade:destroy:end` so listeners can log
    // / replay-mark / alarm; the cell stays at whatever pose its tween
    // left it in (typically still visible). the next `refill()` resets
    // it via `_replaceSymbol` regardless.
    const results = await Promise.allSettled(cells.map((cell, i) => {
      const reel = reels[cell.reel];
      const sym = reel.getSymbolAt(cell.cell);
      // The range check above proves `cell.cell` is a legal visible cell, so
      // a miss here means the strip itself is short or holed - a torn-down
      // reel still being driven, not a bad coordinate from the caller.
      // Without this it surfaced as `Cannot read properties of undefined
      // (reading 'view')` from inside an Array.map, naming neither the cell
      // nor the reel.
      if (!sym) {
        throw new Error(
          `destroySymbols: reel ${cell.reel} has no symbol at visible cell ` +
          `${cell.cell} (strip length ${reel.symbols.length}, bufferStart ` +
          `${reel.bufferStart}, visibleCells ${reel.visibleCells}). The reel ` +
          'was torn down or reshaped while a cascade was in flight.',
        );
      }
      if (z !== null) sym.view.zIndex = z;
      return sym.playDestroy({
        delay: resolveDelay(cell, i),
        signal,
      });
    }));
    const failed: Cell[] = [];
    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        failed.push(cells[i]);
        noticeWarn(
          'destroy-rejected',
          `destroySymbols: cell (${cells[i].reel}, ${cells[i].cell}) playDestroy rejected:`,
          (results[i] as PromiseRejectedResult).reason,
        );
      }
    }
    set._bus.emit('cascade:destroy:end',
      failed.length > 0 ? { cells, failed } : { cells });
  } finally {
    if (dim) set._viewport.hideDim();
  }
}

async function runCascade(set: ReelSet, opts: RunCascadeOptions): Promise<RunCascadeResult> {
  const controller = set._spinController;
  const pauseMs = opts.pauseAfterDestroyMs ?? 250;
  const maxChain = opts.maxChain ?? 32;
  let wasSkipped = false;
  let skipContext: SkipContext | null = null;
  const onSkip = (info: SkipInfo): void => {
    // A refill landing at once for a press made before the chain began (in
    // the opening spin) is that press carried forward, not a new one: the
    // cascade fast-forwards instead of ending.
    if (controller.isAutoSlamming) return;
    wasSkipped = true;
    skipContext = skipContextOf(info);
  };
  set._bus.on('skip:requested', onSkip);

  const onAbort = (): void => {
    wasSkipped = true;
    // If a refill is currently animating, slam it so the await unblocks
    // immediately rather than after the full drop-in. slamStop is a no-op
    // when the engine is idle (between refills), so we only need this
    // guard for in-flight cancellation.
    if (controller.isSpinning) {
      controller.abortSlam();
    }
  };
  if (opts.signal) {
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  let chainLength = 0;
  let totalWinners = 0;
  let current = set.getVisibleGrid();
  // A skip press ends the chain, and so does `destroy()`: every await below
  // can settle after the set is gone (a symbol's exit settles when it is
  // destroyed), and the next step would move reels that no longer exist.
  const stopped = (): boolean => wasSkipped || set._isDestroyed;

  try {
    while (chainLength < maxChain && !stopped()) {
      const winners = await opts.detectWinners(current, chainLength);
      if (stopped() || winners.length === 0) break;
      totalWinners += winners.length;

      const stage = chainLength + 1;
      set._bus.emit('cascade:chain:start', {
        chain: stage,
        winners,
        currentGrid: current,
      });

      // Win presentation FIRST. the winners are still on the board.
      // Awaited so the destroy waits for the presenter pass.
      if (opts.presentWinners) {
        await opts.presentWinners({ chain: stage, winners, currentGrid: current });
        if (stopped()) break;
      }

      // Forward the round-level abort signal into destroySymbols so a
      // mid-destroy abort kills the in-flight tweens immediately instead
      // of letting them run their full ~300 ms. The opts.destroyOptions
      // signal (if any) takes precedence to honor explicit per-batch
      // overrides; otherwise we use the cascade-level one.
      const destroyOpts = opts.destroyOptions?.signal
        ? opts.destroyOptions
        : { ...opts.destroyOptions, signal: opts.signal };
      await set.destroySymbols(winners, destroyOpts);
      if (stopped()) break;

      if (opts.onCascade) {
        await opts.onCascade({ chain: stage, winners, currentGrid: current });
        if (stopped()) break;
      }

      if (pauseMs > 0) {
        // Abort-cancellable, so an abort mid-pause leaves the loop at once.
        await set._clock.wait(pauseMs, opts.signal);
        if (stopped()) break;
      }

      const next = await opts.nextGrid(current, winners, chainLength);
      if (stopped()) break;

      const refillMode = opts.refillMode ?? 'combined';
      // Wrap `opts.gravityHold` in a FACTORY so the user's builder is
      // invoked at gravity-end (inside the two-stage refill), not at
      // refill-start. This matters when the builder has side effects.
      // e.g. `multiplier.bumpTo(chain + 1); return multiplier.done`.
      // that the player should see synchronized with the gravity-end
      // beat. Without the wrapping the bump would fire ~the duration
      // of the gravity stage too early.
      // Checked here so a bad `nextGrid` names ITSELF rather than surfacing
      // as a `refill()` error two frames later. `nextGrid` is the callback
      // that returns a raw server response, so it is where v1 keys arrive.
      set._assertGrid(next, 'runCascade(): nextGrid');
      await set.refill({
        winners: [...winners],
        grid: next,
        mode: refillMode,
        gravityHoldMs: opts.gravityHoldMs,
        gravityHold: opts.gravityHold
          ? () => opts.gravityHold!({ chain: stage, winners })
          : undefined,
        onGravityComplete: opts.onGravityComplete
          ? () => opts.onGravityComplete!({ chain: stage, winners })
          : undefined,
      });
      chainLength += 1;
      current = set.getVisibleGrid();

      set._bus.emit('cascade:chain:end', {
        chain: stage,
        winners,
        nextGrid: current,
      });
    }
  } finally {
    set._bus.off('skip:requested', onSkip);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onAbort);
    }
  }

  return {
    chainLength,
    totalWinners,
    finalGrid: current,
    wasSkipped,
    skipContext,
  };
}

/**
 * Tumble cascades: `.tumble(...)` on the builder, `spin({ mode: 'cascade' })`,
 * and `reelSet.refill()`, `destroySymbols()` and `runCascade()`.
 *
 * @example
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { cascade } from 'pixi-reels/cascade';
 *
 * const reelSet = new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }) // ...
 */
export const cascade: ReelSetFeature = {
  name: 'cascade',
  // The three tumble phases, registered under their named keys. These are
  // DEFAULTS: the builder runs the game's `.phases(...)` configurators after
  // this, so any of them can still be replaced. Gravity stays UNRESOLVED
  // here: `'auto'` has to be read against each reel's own axis, and
  // `directionPerReel` lets those differ inside one set. The phases resolve
  // it per reel at run time.
  build({ phaseFactory, tumble }) {
    if (!tumble) return;
    const { fall, dropIn, gravity } = resolveTumbleConfig(tumble);
    phaseFactory.registerFactory('cascade:fall', (reel, speed) => new CascadeFallPhase(reel, speed, fall, gravity));
    phaseFactory.registerFactory('cascade:place', (reel, speed) => new CascadePlacePhase(reel, speed, gravity));
    phaseFactory.registerFactory('cascade:dropIn', (reel, speed) => new CascadeDropInPhase(reel, speed, dropIn, gravity));
  },
  methods: { refill, destroySymbols, runCascade },
};
