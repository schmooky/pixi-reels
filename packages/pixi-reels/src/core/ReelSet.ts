import { Container } from 'pixi.js';
import type { Disposable } from '../utils/Disposable.js';
import type {
  ReelSetInternalConfig,
  CellBounds,
  SymbolData,
  SpinOptions,
  AnticipationStagger,
  AnticipationOptions,
  SkipMode,
  SkipOptions,
  SlamOptions,
  SymbolPosition,
  SkipContext,
} from '../config/types.js';
import { Z_INDEX_BUDGET } from '../config/types.js';
import { EventEmitter } from '../events/EventEmitter.js';
import type { ReelSetEvents, SpinResult, SkipInfo, RunCascadeResult as RunCascadeResultBase } from '../events/ReelEvents.js';
import { skipContextOf } from '../events/ReelEvents.js';
import { Reel, } from './Reel.js';
import type { NudgeOptions } from './Reel.js';
import type { ReelCurveInput } from './ReelCurve.js';
import { ReelViewport } from './ReelViewport.js';
import type { ReelMaskRect } from './ReelViewport.js';
import type {
  AddReelsOptions,
  AddRowsOptions,
  ExpandOptions,
  ExpandResult,
  ExpandStep,
  ExpandStepLanded,
  SetColumnOptions,
} from './expand.js';
import { planExpandSteps } from './expand.js';
import { SpinController, assertAnticipationOptions } from '../spin/SpinController.js';
import { SpeedManager } from '../speed/SpeedManager.js';
import { SymbolSpotlight, } from '../spotlight/SymbolSpotlight.js';
import type { SymbolFactory } from '../symbols/SymbolFactory.js';
import type { ReelSymbol } from '../symbols/ReelSymbol.js';
import type { FrameBuilder } from '../frame/FrameBuilder.js';
import type { PhaseFactory } from '../spin/phases/PhaseFactory.js';
import type { SpinningMode } from '../spin/modes/SpinningMode.js';
import type { CellPin, CellPinOptions, PinExpireReason, MovePinOptions, CellCoord } from '../pins/CellPin.js';
import { pinKey } from '../pins/CellPin.js';

import type { FrameMiddleware } from '../frame/FrameBuilder.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import type { RandomSymbolControl } from '../frame/SymbolPool.js';
import {
  assertBufferCountsInRange,
  assertColumnTargets,
  clearTargetSlot,
  cloneColumnTarget,
  columnTargetToStrip,
  setTargetSlot,
} from '../frame/ColumnTarget.js';
import { V1_OPTION_KEYS, assertNoV1Keys } from '../config/v1Renames.js';
import type { Cell } from '../cascade/tumbleAlgorithm.js';
import { noticeError, noticeWarn, noticeWarnOnce } from '../utils/notify.js';
import type { ReelClock } from '../utils/ReelClock.js';

/**
 * How a `ReelSet` builds a reel after construction, exactly the way the
 * builder built the first ones. Made by `ReelSetBuilder.build()`.
 *
 * @internal
 */
export interface ReelFactory {
  /**
   * Main-axis extent of a reel added at `reelIndex` with `cells` visible
   * cells: the builder's `reelExtents` box when it set them (past their end,
   * the last one), else the cells' natural size.
   */
  extentFor(reelIndex: number, cells: number): number;
  /**
   * The geometry below takes `tallest`, the board's tallest strip as it is
   * now: `addRows()` can make it taller than the builder made it.
   */
  create(
    reelIndex: number,
    cells: number,
    extent: number,
    reelCount: number,
    seed: ColumnTarget | undefined,
    tallest: number,
  ): Reel;
  maskRect(reelIndex: number, extent: number, tallest: number): ReelMaskRect;
  /** The screen cell size and gaps reels are built at now. */
  readonly geometry: { symbolWidth: number; symbolHeight: number; gapX: number; gapY: number };
  /**
   * Build reels at a new cell size and gap from now on (`ReelSet.resize()`).
   * Boxes given in pixels (`reelExtents`, a MultiWays `reelExtent`) scale
   * with the main-axis cell.
   */
  setGeometry(symbolWidth: number, symbolHeight: number, gapX: number, gapY: number): void;
  /** The cross coordinate reel `reelIndex`'s perspective converges on, per `curveFocus`. */
  curveFocus(reelIndex: number): number | undefined;
  /** Where a reel of `extent` sits along the main axis, per the builder's `reelAnchor`. */
  mainOffset(extent: number, tallest: number): number;
  viewportSize(reelCount: number, tallest: number): { width: number; height: number };
  /** Pool capacity per symbol id for these reels, the builder's explicit one if set. */
  poolCapacity(reels: readonly Reel[]): number;
}

export interface ReelSetParams {
  config: ReelSetInternalConfig;
  reels: Reel[];
  reelFactory: ReelFactory;
  viewport: ReelViewport;
  symbolFactory: SymbolFactory;
  frameBuilder: FrameBuilder;
  phaseFactory: PhaseFactory;
  spinningMode: SpinningMode;
  defaultSpinMode: 'standard' | 'cascade';
  /** What a skip press does when the call does not say. See `ReelSetBuilder.skipMode`. */
  skipMode: SkipMode;
  /** When a tumble reel drops in. See `TumbleConfig.handover`. */
  tumbleHandover?: 'board' | 'reel';
  /** The set's clock, shared with its reels and symbols. */
  clock: ReelClock;
  /** Default `SpinOptions.timeoutMs`; `null` for none. See `ReelSetBuilder.spinTimeout`. */
  spinTimeout?: number | null;
}

/** The watchdog a spin gets when the builder does not say. */
export const DEFAULT_SPIN_TIMEOUT_MS = 30_000;

/**
 * The runtime-mutable frame-builder pipeline exposed on `reelSet.frame`.
 * Matches `FrameBuilder.use/remove`. the internal machinery that already
 * exists; this is the ergonomic surface.
 */
export interface FrameAPI {
  /** Add a middleware. Sorted by `priority` on next frame build. */
  use(middleware: FrameMiddleware): void;
  /** Remove a middleware by `name`. No-op if absent. */
  remove(name: string): void;
  /** Current middleware list in registration order. */
  readonly middleware: ReadonlyArray<FrameMiddleware>;
}

/** Options for {@link ReelSet.resize}. Whatever is left out stays as it is. */
export interface ResizeOptions {
  /** The cell's screen size, as `ReelSetBuilder.symbolSize(width, height)` takes it. */
  symbolSize?: { width: number; height: number };
  /** The gap between cells, as `ReelSetBuilder.symbolGap(x, y)` takes it. */
  gap?: { x: number; y: number };
}

/**
 * A saved board for {@link ReelSet.restore}: what a game stores to put the
 * reels back after a reload or a reconnect. `getTargets()` and `pins` give
 * both halves, and the whole thing survives JSON.
 */
export interface RestoreState<Id extends string = string> {
  /** One column per reel, buffers and per-cell `data` included. */
  grid: ColumnTarget<Id>[];
  /**
   * The pins to put back, replacing any the set has. A `CellPin` from
   * `reelSet.pins` goes in as it is.
   */
  pins?: ReadonlyArray<{ reel: number; cell: number; symbolId: Id } & CellPinOptions>;
}

/**
 * Options for {@link ReelSet.destroySymbols}. Every field is optional;
 * the defaults produce the canonical "winners poof" look (no stagger,
 * no viewport dim, zIndex bumped to 1000 so destroy effects render
 * above neighbouring cells).
 */
export interface DestroySymbolsOptions {
  /**
   * Per-cell start delay in seconds. Default `0` (every cell starts together).
   * Pass `(cell, i) => i * 0.03` for a per-cell stagger.
   */
  delay?: number | ((cell: Cell, index: number) => number);
  /**
   * zIndex applied to each cell's view for the duration of the animation
   * so destroy effects aren't clipped behind neighbours. Default `1000`.
   * The library does NOT restore the previous zIndex. the cell is
   * destroyed (alpha 0) and will be replaced on the next `refill()` /
   * `setResult()`. Pass `null` to skip the bump.
   */
  zIndex?: number | null;
  /**
   * Dim the viewport (`viewport.showDim(alpha)`) while the destroy
   * animation runs, restoring on completion. Pass `false` to skip,
   * a number for a custom alpha. Default: `false` (no dim).
   */
  dim?: boolean | number;
  /**
   * Abort signal. Aborting mid-destroy kills every in-flight
   * `playDestroy` tween and snaps the cells to their destroyed pose
   * (`alpha: 0`) without waiting for the natural end of the animation.
   * The returned promise still resolves normally. abort means
   * "fast-forward to the destroyed state," not "fail." Forwarded
   * automatically by `runCascade`'s own `signal`.
   */
  signal?: AbortSignal;
}

/** One cell to re-skin. See {@link ReelSet.swapSymbols}. */
export interface SymbolSwap {
  /** Reel index. */
  reel: number;
  /** Visible cell index within that reel. */
  cell: number;
  /** Registered symbol id to swap in. */
  id: string;
}

/**
 * Options for {@link ReelSet.swapSymbols}. Every field is optional; the
 * defaults play every cell out together, swap, and play every cell in
 * together.
 */
export interface SwapSymbolsOptions {
  /**
   * Per-cell start delay for the OUT beat, in seconds. Default `0`.
   * Pass `(swap, i) => i * 0.04` to peel the cells away one at a time.
   */
  outDelay?: number | ((swap: SymbolSwap, index: number) => number);
  /** Same for the IN beat. Default `0`. */
  inDelay?: number | ((swap: SymbolSwap, index: number) => number);
  /**
   * Pause between the swap and the IN beat, in ms. Default `0`. This is the
   * beat a reveal usually wants: the board is empty, the sound lands, then the
   * new symbol arrives.
   */
  holdMs?: number;
  /**
   * Called after the identities are swapped and before anything animates in,
   * with the board sitting empty. Its returned promise is awaited, so it can
   * hold the beat on a real animation rather than a guessed number of ms. Runs
   * after `holdMs`, so the two compose.
   */
  onSwapped?: () => void | Promise<void>;
  /**
   * zIndex applied to each swapping view while it animates, so an entrance that
   * overshoots its cell is not clipped behind a neighbour. Default `1000`.
   * Applied and restored per beat, and the restored value is whatever the cell
   * had before that beat - so the new symbol keeps the zIndex its own
   * registration gave it. (`destroySymbols` does not restore, because its cells
   * are consumed.) Pass `null` to skip the bump.
   */
  zIndex?: number | null;
  /**
   * Skip the OUT beat. For cells already hidden by something else - a Spine
   * track the game drove itself, a previous `swapSymbols` that left them out.
   */
  skipOut?: boolean;
  /**
   * Skip the IN beat. The swapped cells are left HIDDEN (`alpha: 0`) - the
   * midpoint of a swap is a dark board - so the caller owns the reveal. For art
   * that plays its own Spine `in` track.
   */
  skipIn?: boolean;
  /**
   * Abort signal. Aborting fast-forwards every in-flight beat to its end pose
   * and still performs the swap, so the board is never left half-changed. The
   * promise resolves normally: abort means "skip the animation", not "fail".
   */
  signal?: AbortSignal;
}

/**
 * Summary returned by {@link ReelSet.runCascade}. Re-exported from the
 * canonical definition in `events/ReelEvents.ts` so the events module
 * stays the single source of truth for shared shapes.
 */
export type RunCascadeResult = RunCascadeResultBase;

/**
 * Options for {@link ReelSet.refill}. The two required fields encode
 * what just happened (`winners`) and what the next visible state should
 * be (`grid`). Everything else is timing / cancellation / animation
 * flavor with sensible defaults.
 *
 * Use this directly when you're driving your own cascade loop. For the
 * common case of "destroy → refill → check → repeat", use
 * {@link ReelSet.runCascade} instead. it composes refill, destroySymbols,
 * and win-detection into one call with the same cancellation semantics.
 */
export interface RefillOptions {
  /** Winners that were just destroyed. Their cells will be refilled per gravity. */
  winners: ReadonlyArray<Cell>;
  /**
   * Target grid after refill. Convention: per reel, `winners.length` new
   * symbols sit at the gravity-ENTRY end and the survivors pack against the
   * gravity-EXIT end in their original order. Under the default
   * `gravity: 'auto'` that means the first cells are new for a forward reel
   * and the LAST cells are new for a reverse one. Same contract as the
   * `nextGrid` callback in `runCascade`.
   */
  grid: ColumnTarget[];
  /**
   * Pick the refill animation flavor.
   *
   *   - `'combined'` (default). survivors and new symbols animate
   *     together in one drop-in beat. The Sweet Bonanza / Sugar Rush feel.
   *   - `'gravity-then-drop'`. survivors slide down to fill holes FIRST,
   *     then a global pause (`gravityHoldMs` + `gravityHold`), then new
   *     symbols enter from above. Useful when you want a multiplier or
   *     SFX beat between the two motions.
   */
  mode?: 'combined' | 'gravity-then-drop';
  /**
   * Fixed wall-clock pause (ms) between the gravity stage and the
   * drop-in stage. Only applies when `mode === 'gravity-then-drop'`.
   * Default `250`. Combines via `Promise.all` with `gravityHold` if
   * both are provided. whichever finishes LAST gates the drop-in.
   */
  gravityHoldMs?: number;
  /**
   * Promise (or zero-arg factory) gating the drop-in stage. Only
   * applies when `mode === 'gravity-then-drop'`.
   *
   *   - `Promise<void>`. pass an already-in-flight animation / SFX /
   *     network call's completion handle when you want the drop-in to
   *     wait for it. The promise is awaited as-is.
   *   - `() => Promise<void>`. pass a factory when the *side effects*
   *     of starting the promise should fire AT gravity-end, not at
   *     refill-start.
   *
   * Combines via `Promise.all` with `gravityHoldMs`. pass both to
   * floor the hold to a minimum wall-clock duration even if the
   * promise resolves earlier.
   */
  gravityHold?: Promise<void> | (() => Promise<void>);
  /**
   * Awaitable callback fired AFTER `gravityHoldMs` + `gravityHold` both
   * resolve, BEFORE the drop-in stage. Only fires when
   * `mode === 'gravity-then-drop'`. Use for last-mile side effects that
   * need to read the post-hold state.
   */
  onGravityComplete?: () => Promise<void> | void;
  /**
   * Abort signal. Aborting mid-refill slams the in-flight animation so
   * the await unblocks immediately rather than waiting for the drop-in
   * to finish. The returned promise still resolves normally with
   * `wasSkipped: true`. Mirrors the abort contract on
   * {@link RunCascadeOptions.signal} and {@link DestroySymbolsOptions.signal}.
   */
  signal?: AbortSignal;
}

/**
 * Summary returned by {@link ReelSet.refill}. Symmetric with
 * {@link RunCascadeResult}. same vocabulary, narrower scope (one stage
 * vs. the full chain).
 */
export interface RefillResult {
  /** Number of winner cells that were refilled. Equals `winners.length`. */
  winnersRefilled: number;
  /** Visible grid after the refill landed. Matches `getVisibleGrid()`. */
  finalGrid: string[][];
  /** True if the refill was aborted via `signal` (slammed to land). */
  wasSkipped: boolean;
  /**
   * The press that ended it, as its `skip:requested` carried it (`mode`,
   * `speed`, `payload`); `null` when none did. An abort through `signal` is
   * an engine slam: `{ mode: 'slam' }`.
   */
  skipContext: SkipContext | null;
  /** Total refill duration in milliseconds. */
  duration: number;
}

/**
 * Options for {@link ReelSet.runCascade}. The two required callbacks
 * (`detectWinners`, `nextGrid`) encode game rules; everything else is
 * timing / cancellation / forwarded-to-destroy plumbing with sensible
 * defaults.
 */
export interface RunCascadeOptions {
  /**
   * Win-detection callback. Receives the current grid (a fresh copy from
   * `getVisibleGrid()`) and the chain level (0 on the first iteration).
   * Returns the cells whose symbols are "winners" that should be cleared
   * before the next refill. Return `[]` to end the chain. Sync or async.
   */
  detectWinners: (
    grid: string[][],
    chainLevel: number,
  ) => readonly Cell[] | Promise<readonly Cell[]>;
  /**
   * Next-grid callback. Given the post-destroy grid and the winners that
   * were cleared, return the grid the survivors + new symbols should
   * land on. This is your server-side gravity simulation (or the
   * fallback `cascadeNextGrid` from your client). Sync or async.
   *
   * Must follow the gravity convention: per reel, `winners.length` new
   * symbols at the gravity-entry end, survivors packed against the
   * gravity-exit end in their original order. `tumble({ gravity })` picks
   * which end is which; the engine animates your grid, it does not reorder
   * it. Same contract as `refill({ grid })`.
   *
   * Returns `ColumnTarget[]` -- one entry per reel, `{ visible }` plus any
   * `bufferStart` / `bufferEnd` anchors. A plain `string[][]` is not
   * accepted anywhere in the API; wrap it with
   * `grid.map((visible) => ({ visible }))`.
   */
  nextGrid: (
    grid: string[][],
    winners: readonly Cell[],
    chainLevel: number,
  ) => ColumnTarget[] | Promise<ColumnTarget[]>;
  /**
   * Win-presentation hook fired AFTER detection (`cascade:chain:start`)
   * and BEFORE `destroySymbols`. the beat where the winners are still on
   * the board. This is where a `WinPresenter` pass belongs: play the
   * authored win clip, dim the losers, await, and only then does the
   * library destroy the cells. A round's presentation order is
   * win → destroy → refill; `onCascade` remains the post-destroy hook.
   *
   *   - `chain`. same 1-indexed chain stage as `cascade:chain:start`.
   *   - `winners`. cells about to be destroyed. still visible.
   *   - `currentGrid`. the grid as it stood at `cascade:chain:start`.
   */
  presentWinners?: (info: {
    chain: number;
    winners: readonly Cell[];
    currentGrid: string[][];
  }) => void | Promise<void>;
  /**
   * Per-cascade hook fired AFTER `destroySymbols` and BEFORE the refill
   * starts. Use it to bump multipliers, play SFX, run "winners gone"
   * UI animations. Return a promise to delay the refill (e.g. for a
   * number-roll animation).
   *
   *   - `chain`. same 1-indexed chain stage as `cascade:chain:start`.
   *   - `winners`. cells that were just destroyed.
   *   - `currentGrid`. the grid as it stood at `cascade:chain:start`
   *     (same reference). The symbols at `winners` are visually gone but
   *     the grid array still names them. `nextGrid` will replace them.
   */
  onCascade?: (info: {
    chain: number;
    winners: readonly Cell[];
    currentGrid: string[][];
  }) => Promise<void> | void;
  /**
   * Milliseconds to wait between win-destroy completing and the next
   * refill starting. Commercial slots dial this between 150 ms (snappy)
   * and 500 ms (dramatic). Default `250`.
   */
  pauseAfterDestroyMs?: number;
  /**
   * Safety cap on cascade-chain length. Defaults to `32`. a sane
   * upper bound that protects against pathological server bugs while
   * being well above any commercial slot's natural cap. Pass `Infinity`
   * to disable.
   */
  maxChain?: number;
  /**
   * Forwarded to `destroySymbols(cells, opts)` on every cascade. Useful
   * for per-cell stagger, viewport dim, an abort signal, etc.
   */
  destroyOptions?: DestroySymbolsOptions;
  /**
   * How each refill in the chain animates.
   *
   *   - `'combined'` (default). survivors and new symbols animate
   *     together in one drop-in beat. The Sweet Bonanza / Sugar Rush feel.
   *   - `'gravity-then-drop'`. survivors slide down to fill holes FIRST,
   *     then a global pause (`gravityHoldMs`), then new symbols enter
   *     from above with the per-reel stop delay applied. The Mummyland
   *     Treasures / Reactoonz feel. gives space for an anticipation
   *     beat between gravity and new-symbol entry.
   *
   * Per-column stagger inside the new-symbol drop is controlled by
   * `setDropOrder('ltr', stepMs)` exactly as in combined mode. when the
   * step is shorter than `dropIn.duration` you get overlapping waves;
   * when it's at least as long you get strictly sequential columns.
   */
  refillMode?: 'combined' | 'gravity-then-drop';
  /**
   * Fixed wall-clock pause between gravity end and drop-in start, in ms.
   * Only used when `refillMode === 'gravity-then-drop'`. Default `250`.
   * Combines via `Promise.all` with `gravityHold` if both are provided.
   *
   * The natural place for asymmetric anticipation visuals: register a
   * listener on `cascade:gravity:end` (one per reel) and trigger your
   * mascot / multiplier roll / SFX from there. Use `gravityHold` if you
   * already have an in-flight animation promise, or `onGravityComplete`
   * if you need a post-hold callback.
   */
  gravityHoldMs?: number;
  /**
   * Per-cascade promise-builder. Invoked once per chain stage at the
   * **gravity-end boundary** (i.e. AFTER every reel's gravity stage has
   * settled, just before the global hold begins). The returned promise
   * is awaited in parallel with `gravityHoldMs` via `Promise.all`.
   * whichever finishes LAST gates the drop-in. Only fires when
   * `refillMode === 'gravity-then-drop'`.
   *
   * Use this when each cascade starts its own anticipation animation
   * (multiplier roll, mascot reaction, anticipation SFX) and you want
   * the builder's *side effects* (e.g. `multiplier.bumpTo(chain + 1)`)
   * to fire AT gravity-end. not back when the refill args were
   * assembled. The library calls your function at the right beat and
   * awaits the promise you return.
   *
   *   - `chain`. same 1-indexed chain stage as `cascade:chain:start`.
   *   - `winners`. cells cleared this cascade.
   *
   * A rejection from the returned promise is surfaced via the
   * `cascade:gravity:error` event AND logged via `console.error`; the
   * engine slams the refill so the awaited promise still settles.
   */
  gravityHold?: (info: {
    chain: number;
    winners: readonly Cell[];
  }) => Promise<void>;
  /**
   * Per-cascade callback fired AFTER `gravityHoldMs` + `gravityHold` both
   * resolve, BEFORE the drop-in stage. Only fires when
   * `refillMode === 'gravity-then-drop'`. Use for last-mile side effects
   * that need to read post-hold state (e.g. snapshot the multiplier
   * value that just finished its count-up).
   *
   *   - `chain`. same 1-indexed chain stage as `cascade:chain:start`.
   *   - `winners`. cells cleared this cascade.
   */
  onGravityComplete?: (info: {
    chain: number;
    winners: readonly Cell[];
  }) => Promise<void> | void;
  /**
   * Abort signal for caller-driven cancellation. The loop exits at the
   * next await boundary, the in-flight refill (if any) is slammed via
   * `slamStop()`, and the resolved summary reports `wasSkipped: true`.
   *
   * Use this for "player tapped SLAM mid-cascade". `reelSet.skipSpin()` is
   * a no-op when called between refills (the engine is idle), so it
   * cannot end the chain from a button handler. AbortController can.
   *
   * ```ts
   * const controller = new AbortController();
   * skipButton.addEventListener('click', () => controller.abort());
   * await reelSet.runCascade({ ..., signal: controller.signal });
   * ```
   */
  signal?: AbortSignal;
}

/**
 * The whole slot board as one object.
 *
 * A `ReelSet` is a PixiJS `Container` that owns every reel, the spin
 * controller, the speed manager, and the win spotlight. You `addChild` it
 * to your stage and then drive it from the four public verbs below:
 *
 *   - `spin()`. start the reels moving, returns a promise that resolves
 *     when every reel has landed (or been slam-stopped)
 *   - `setResult(grid)`. tell the reels what to land on; the spin
 *     controller consumes this and each reel queues its target symbols
 *   - `setAnticipation(reelIndices)`. slow the given reels before they
 *     stop, for "will the third scatter land?" tension
 *   - `skipSpin()` lands the in-flight spin immediately. The slam-stop button calls this.
 *
 * Everything else is subsystems: `speed`, `spotlight`, `events`, `viewport`.
 * Construction goes through {@link ReelSetBuilder}, never `new ReelSet()`
 * directly. the builder enforces that every required piece is wired.
 *
 * ```ts
 * const reelSet = new ReelSetBuilder()
 *   .reels(5).visibleCells(3).symbolSize(140, 140)
 *   .symbols((r) => r.register('cherry', SpriteSymbol, { textures }))
 *   .ticker(app.ticker)
 *   .build();
 * app.stage.addChild(reelSet);
 *
 * const spin = reelSet.spin();
 * reelSet.setResult(await server.spin());
 * await spin;
 * ```
 *
 * Teardown cascades: one `reelSet.destroy()` disposes every child.
 */
export class ReelSet<Id extends string = string> extends Container implements Disposable {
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
  private static readonly PIN_OVERLAY_Z_INDEX = Z_INDEX_BUDGET.pinOverlay;

  // Not `_events`: that is the PixiJS Container's own listener store, and
  // `super.destroy()` resets it, so a `finally` that unsubscribed from a
  // field of that name after `destroy()` threw.
  private _bus = new EventEmitter<ReelSetEvents>();
  private _spinTimeout: number | null;
  private _reels: Reel[];
  private _viewport: ReelViewport;
  private _spinController: SpinController;
  private _speedManager: SpeedManager;
  private _spotlight: SymbolSpotlight;
  private _symbolFactory: SymbolFactory;
  private _frameBuilder: FrameBuilder;
  private _frameAPI: FrameAPI;
  private _isDestroyed = false;
  private _pins = new Map<string, CellPin>();
  /**
   * Visual overlays rendered above the reel viewport while a spin is in
   * motion. Each overlay is a pooled ReelSymbol sitting in the viewport's
   * unmaskedContainer at the pin's cell position. it keeps the pinned
   * symbol visible while the underlying reel scrolls. Created on
   * spin:start, destroyed on spin:allLanded. The pin is co-stored so
   * _destroyPinOverlay always has it available even after the pin is
   * removed from `_pins` (e.g. during unpin()).
   */
  private _pinOverlays = new Map<string, { pin: CellPin; overlay: ReelSymbol }>();

  /**
   * MultiWays: target cell counts for the next AdjustPhase. Recorded by
   * `setShape()`, consumed by `SpinController` when it builds AdjustPhase
   * configs. `null` means "no shape change pending".
   */
  private _targetShape: number[] | null = null;

  /**
   * True once `setResult()` has been called for the current spin. Reset on
   * every `spin:start`. Used to enforce the contract that `setShape()`
   * must be called BEFORE `setResult()`. calling it after corrupts the
   * cached frames (pins were applied at their pre-migration cells; a later
   * setShape would migrate them but the frames are already built).
   */
  private _resultSetForCurrentSpin = false;

  /** Set at construction by the builder when `.multiways(...)` was called. */
  private _isMultiWaysSlot: boolean;

  /**
   * Number of `nudge()` calls currently in flight. Reference-counted (not a
   * boolean) so parallel nudges across reels don't clear the guard early: the
   * first to settle would otherwise let spin/setResult/pin/setShape race a
   * still-live nudge. Used by those methods to throw while any nudge runs.
   */
  private _nudgesInFlight = 0;
  private _multiwaysMinCells = 0;
  private _multiwaysMaxCells = 0;
  private _multiwaysReelExtent = 0;

  /** Resolved per-symbol metadata (size, zIndex, etc). */
  private _symbolsData: Record<string, SymbolData>;

  /** Builds reels after construction. See `addReels()`. */
  private _reelFactory: ReelFactory;
  /** True while `expand()` runs: the board is mid-chain, so nothing else may resize it. */
  private _expanding = false;
  /**
   * True from a `refill()` call until its landing: a refill is a stage of the
   * round its spin started, so it spends no pin turns and keeps `'eval'` pins.
   */
  private _refilling = false;
  /**
   * True from the moment an `expand()` step adds its reels until they land:
   * the step's columns were sized for the rows the board had, so the rows may
   * only change between steps.
   */
  private _expandStepPending = false;
  /** Rows `addRows()` added since `build()`, net of `removeRows()`. */
  private _addedRows = 0;
  /** Reels the builder made. `removeReels()` with no count goes back to it. */
  private _builtReelCount: number;
  /**
   * Each reel's cells and cell size as built or added, and the rows
   * `addRows()` had added by then; `resetColumns()` goes back to them.
   */
  private _baseCells: { cells: number; cellMain: number; rows: number }[];
  /** The last `setCurve()`, which reels added after it take instead of the builder's curve. */
  private _runtimeCurve: ReelCurveInput | ReelCurveInput[] | null = null;

  private readonly _clock: ReelClock;

  constructor(params: ReelSetParams) {
    super();

    this._clock = params.clock;
    this._reels = params.reels;
    this._builtReelCount = params.reels.length;
    this._baseCells = params.reels.map((reel) => ({ cells: reel.visibleCells, cellMain: reel.cellMain, rows: 0 }));
    this._reelFactory = params.reelFactory;
    this._viewport = params.viewport;
    this._symbolFactory = params.symbolFactory;
    this._frameBuilder = params.frameBuilder;
    this._symbolsData = params.config.symbols;
    this._isMultiWaysSlot = !!params.config.grid.multiways;
    if (params.config.grid.multiways) {
      this._multiwaysMinCells = params.config.grid.multiways.minCells;
      this._multiwaysMaxCells = params.config.grid.multiways.maxCells;
      this._multiwaysReelExtent = params.config.grid.multiways.reelExtent;
    }

    this._spinTimeout = params.spinTimeout === undefined ? DEFAULT_SPIN_TIMEOUT_MS : params.spinTimeout;
    this._bus.setErrorHandler((error, event) => this._onListenerError(error, event));
    for (const reel of this._reels) {
      this._wireCrossReelResolver(reel);
      this._wireListenerErrors(reel);
    }

    const fb = this._frameBuilder;
    this._frameAPI = {
      use(mw: FrameMiddleware): void { fb.use(mw); },
      remove(name: string): void { fb.remove(name); },
      get middleware(): ReadonlyArray<FrameMiddleware> { return fb.middleware; },
    };

    this._speedManager = new SpeedManager(
      params.config.speeds,
      params.config.initialSpeed,
    );

    this._spinController = new SpinController(
      params.reels,
      this._speedManager,
      params.frameBuilder,
      params.phaseFactory,
      this._bus,
      params.config.ticker,
      params.spinningMode,
      params.defaultSpinMode,
      {
        isMultiWaysSlot: this._isMultiWaysSlot,
        symbolsData: this._symbolsData,
        peekTargetShape: () => this.peekTargetShape(),
        clearTargetShape: () => this.clearTargetShape(),
        boardTargets: () => this.getTargets(),
        multiwaysReelExtent: () => this._multiwaysReelExtent,
        getPinsOnReel: (reelIndex) => this._pinsOnReel(reelIndex),
        migratePinsForReel: (reelIndex, newCells) => this._migratePinsForReel(reelIndex, newCells),
        refreshPinOverlaysForReel: (reelIndex) => this.refreshPinOverlaysForReel(reelIndex),
        buildPinOverlayTweens: (reelIndex, targetCellMain) =>
          this._buildPinOverlayTweens(reelIndex, targetCellMain),
      },
      this._clock,
    );
    this._spinController.defaultSkipMode = params.skipMode;
    this._spinController.tumbleHandover = params.tumbleHandover ?? 'board';

    this._spotlight = new SymbolSpotlight(params.reels, params.viewport, this._bus, this._clock);
    this._clock.subscribe((state) => this._bus.emit('clock:changed', state));

    this.addChild(this._viewport);

    // Pin lifecycle: decrement numeric turns when the spin lands; clear 'eval'
    // pins when the next spin starts.
    this._bus.on('spin:allLanded', () => this._onSpinLanded());
    this._bus.on('spin:start', () => this._onSpinStart());
    this._bus.on('spin:complete', () => {
      for (const reel of this._reels) reel.notifyIdle();
    });
  }

  // ─── Event system ──────────────────────────────────────────
  // Uses a dedicated emitter to avoid collision with PixiJS Container events.

  /** The event emitter for reel-specific events. */
  get events(): EventEmitter<ReelSetEvents> {
    return this._bus;
  }

  // ─── Spin API ─────────────────────────────────────────────

  /**
   * Start spinning. Returns a promise that resolves when all (non-held)
   * reels land.
   *
   * Pass `{ holdReels: [i, ...] }` to keep specific columns frozen for
   * this spin. they skip START / SPIN / STOP entirely and stay on
   * whatever symbols they're currently showing. The use cases are
   * Hold & Win respins, sticky / expanding wilds, and "the trigger
   * column stays in place" bonus rounds.
   *
   * Pass `{ mode: 'standard' | 'cascade' }` to override the builder-time
   * default for a single spin (e.g. classic strip-spin on the first round,
   * drop-in on the cascade waves). `'cascade'` requires `.tumble(...)`
   * on the builder.
   *
   * @example
   * // Plain spin. every reel animates.
   * await reelSet.spin();
   *
   * @example
   * // Hold reels 0 and 4; only the middle three reroll.
   * const spin = reelSet.spin({ holdReels: [0, 4] });
   * reelSet.setResult(serverGrid); // entries at 0/4 are ignored
   * await spin;
   *
   * @example
   * // Per-spin cascade override.
   * await reelSet.spin({ mode: 'cascade' });
   *
   * See {@link SpinOptions} for the full contract (event behaviour,
   * setResult interaction, setAnticipation filtering).
   */
  async spin(options?: SpinOptions): Promise<SpinResult<Id>> {
    this._assertNoNudgeInFlight('spin');
    this._assertNotExpanding('spin');
    const withTimeout =
      this._spinTimeout !== null && options?.timeoutMs === undefined
        ? { ...options, timeoutMs: this._spinTimeout }
        : options;
    return this._spinController.spin(withTimeout) as Promise<SpinResult<Id>>;
  }

  /**
   * End the round in flight because the game cannot finish it: the server
   * request failed, the connection dropped. With no result yet the round is
   * void and the reels go back to the board they started from, never onto
   * symbols no server sent; with a result they land on it at once. Either
   * way `spin:aborted` fires and `spin()` rejects with `reason` (an `Error`
   * as is, anything else wrapped in an `AbortError`).
   *
   * The same recovery runs when the spin's `signal` aborts or its watchdog
   * (`ReelSetBuilder.spinTimeout`, `SpinOptions.timeoutMs`) runs out. A result
   * that arrives afterwards is dropped with a `late-result` warning. Returns
   * `false`, doing nothing, when no round is in flight.
   *
   * @example
   * const round = reelSet.spin();
   * try {
   *   reelSet.setResult(await server.spin());
   * } catch (error) {
   *   reelSet.abortSpin(error);
   * }
   * await round.catch(() => ui.showError());
   */
  abortSpin(reason?: unknown): boolean {
    return this._spinController.abortSpin(reason);
  }

  /**
   * Set the target result symbols. Triggers the stop sequence.
   *
   * One `ColumnTarget` per reel. `visible` is the visible-window target;
   * optional `bufferStart` / `bufferEnd` target cells outside it.
   *
   * If any pins are active (`reelSet.pin(...)`), their symbols are overlaid
   * onto the result before it reaches the stop sequencer, so pinned cells
   * always land on the pin's `symbolId` regardless of what the server sent.
   *
   * @example
   * reelSet.setResult([
   *   { visible: ['A','B','C'] },
   *   { visible: ['A','B','C'] },
   *   { visible: ['A','B','C'], bufferStart: ['COIN'] },
   *   { visible: ['A','B','C'] },
   *   { visible: ['A','B','C'] },
   * ]);
   */
  setResult(symbols: ColumnTarget<Id>[]): void {
    this._assertNoNudgeInFlight('setResult');
    this._assertGrid(symbols, 'setResult()');
    this._assertGridShape(symbols, 'setResult()');
    if (!this._spinController.isSpinning) {
      if (this._spinController.lastRoundAborted) {
        noticeWarn(
          'late-result',
          'setResult(): the round this result was for was aborted (signal or timeoutMs) before it ' +
            'arrived. Ignored; call spin() for a new round.',
        );
        return;
      }
      throw new Error(
        'setResult(): no spin in flight. Call spin() first, then setResult() with that round\'s grid.',
      );
    }
    const withPins = this._applyPinsToGrid(this._cloneTargets(symbols));
    this._resultSetForCurrentSpin = true;
    this._spinController.setResult(withPins);
  }

  /**
   * Tumble cascade: cascade refill (Moment B). Call this AFTER you've faded
   * out the winning symbols in your own code, with the list of winner cells
   * and the next grid the server returned.
   *
   *   - Untouched survivors don't animate.
   *   - Survivors behind a hole slide toward the gravity-exit edge to fill it.
   *   - New symbols enter from the gravity-entry edge into the
   *     `winners.length` cells left at that end.
   *
   * The new grid must follow the gravity convention: per reel, the
   * `winnerCells.length` cells nearest the gravity-ENTRY edge are the new
   * symbols and the rest are survivors in their original order. On the
   * default vertical/forward reel that is the familiar "top N are new";
   * on a reverse reel it is the last N. This matches what server-side
   * gravity simulations emit.
   *
   * Resolves with a {@link RefillResult} (mirror of {@link RunCascadeResult}.
   * one stage's worth). Requires the builder to have been configured with
   * `.tumble(...)`.
   *
   * For the common destroy → refill → check → repeat loop, prefer
   * {@link ReelSet.runCascade}. it composes refill, destroySymbols, and
   * win-detection with the same cancellation semantics.
   *
   * @example
   * const winners = detectWins(currentGrid);
   * await reelSet.destroySymbols(winners);
   * const next = await server.cascade(winners);
   * const result = await reelSet.refill({ winners, grid: next });
   * console.log(result.finalGrid, result.wasSkipped);
   *
   * @example
   * // Abort mid-refill: slams the in-flight animation, resolves with wasSkipped.
   * const ac = new AbortController();
   * skipButton.onclick = () => ac.abort();
   * const result = await reelSet.refill({
   *   winners, grid: next, signal: ac.signal,
   * });
   */
  async refill(opts: RefillOptions): Promise<RefillResult> {
    // Same gate as `setResult`. A cascade grid arrives straight off a server
    // response, so it is the LEAST type-checked input the engine takes: a
    // stale `bufferAbove` used to sail through here and get silently
    // random-filled on every stage of the chain.
    this._assertGrid(opts.grid, 'refill(): grid');
    const startTime = performance.now();
    let wasSkipped = false;
    let skipContext: SkipContext | null = null;

    const onSkip = (info: SkipInfo): void => {
      wasSkipped = true;
      skipContext = skipContextOf(info);
    };
    this._bus.on('skip:requested', onSkip);

    const onAbort = (): void => {
      wasSkipped = true;
      if (this._spinController.isSpinning) {
        this._spinController.abortSlam();
      }
    };
    // Start the refill first: `abortSlam()` only acts on a refill in flight, so
    // an already-aborted signal checked before this point slammed nothing and
    // the whole animation played. `refill()` marks the round as spinning
    // synchronously, before its first await.
    this._refilling = true;
    const refilling = this._spinController.refill(opts);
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
      this._refilling = false;
      this._bus.off('skip:requested', onSkip);
      if (opts.signal) {
        opts.signal.removeEventListener('abort', onAbort);
      }
    }
  }

  /**
   * Destroy a batch of cells in parallel, deferring to each symbol's own
   * `playDestroy()` so subclasses (Spine, particles, custom sprites) can
   * provide art-appropriate disintegration without the spin handler caring.
   *
   * This is the canonical "fade out the winners" step in a cascade chain:
   * call it between win-detection and `refill()`. Every cell's view is
   * lifted with a high zIndex so the destroy animation isn't clipped by
   * neighbours. The default `playDestroy` is a brief scale/fade implode;
   * override it per symbol class for art-appropriate destruction.
   *
   *   - Empty `cells` resolves immediately, no work.
   *   - Out-of-range cells throw. the contract is that you've already
   *     run win detection on the visible grid, so coords must be valid.
   *
   * @example
   * const winners = detectWinners(reelSet.getVisibleGrid());
   * await reelSet.destroySymbols(winners);
   * await reelSet.refill({ winners, grid: nextGrid });
   *
   * @example
   * // Per-cell stagger. disintegrate left-to-right with a 30 ms beat.
   * await reelSet.destroySymbols(winners, {
   *   delay: (cell, i) => i * 0.03,
   * });
   */
  /**
   * Re-skin cells in place: animate the current symbols out, swap their
   * identities, animate the new ones in.
   *
   * The mystery-reveal beat, and the upgrade beat, as one call. `setSymbolAt`
   * already swaps an identity, but it swaps it INSTANTLY - so a game that wants
   * "the reel dissolves, the symbol underneath changes, the reveal arrives" has
   * to hand-roll the ordering, the stagger, the zIndex bump so the entrance is
   * not clipped, and the abort handling, every time.
   *
   * The three beats are separately skippable, because the middle one is the
   * only one the engine has to own. A game whose art plays its own Spine `out`
   * track passes `skipOut: true` and keeps the rest.
   *
   * Cells are validated up front, so a bad coordinate fails before anything has
   * animated rather than half way through. Single-cell symbols only: a big
   * symbol spans cells the frame layer has to reserve, so revealing one is a
   * `setResult` / `setShape` job and `setSymbolAt` says so.
   *
   * Only valid at rest - `setSymbolAt` throws mid-motion.
   *
   * @example
   * // Mystery reveal: the reel peels away, then one symbol arrives late.
   * await reelSet.swapSymbols(
   *   [0, 1, 2].map((cell) => ({ reel: 2, cell, id: 'WILD' })),
   *   { outDelay: (_, i) => i * 0.05, holdMs: 220, inDelay: (_, i) => i * 0.08 },
   * );
   *
   * @example
   * // Upgrade in place, art driving its own exit.
   * await reelSet.swapSymbols([{ reel: 1, cell: 1, id: 'GOLD_K' }], { skipOut: true });
   */
  async swapSymbols(swaps: ReadonlyArray<SymbolSwap>, opts?: SwapSymbolsOptions): Promise<void> {
    if (swaps.length === 0) return;

    for (const swap of swaps) {
      if (swap.reel < 0 || swap.reel >= this._reels.length) {
        throw new RangeError(
          `swapSymbols: reel ${swap.reel} out of range [0, ${this._reels.length})`,
        );
      }
      const reel = this._reels[swap.reel];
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
      const reel = this._reels[swap.reel];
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
        this.setSymbolAt(swap.reel, swap.cell, swap.id as Id);
      }
      // `setSymbolAt` re-activates the view, which resets it to fully visible.
      // Hide it again, always: the midpoint of a swap is a dark board, and the
      // IN beat is what brings it back. Without this the new art pops for a
      // frame before its entrance begins. Under `skipIn` the board stays dark
      // and revealing it is the caller's job, which is the point of the flag.
      for (const swap of swaps) symbolFor(swap).view.alpha = 0;

      if (opts?.holdMs && opts.holdMs > 0 && !signal?.aborted) {
        await this._clock.wait(opts.holdMs);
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

  async destroySymbols(
    cells: ReadonlyArray<Cell>,
    opts?: DestroySymbolsOptions,
  ): Promise<void> {
    if (cells.length === 0) return;

    const resolveDelay = (cell: Cell, i: number): number => {
      const d = opts?.delay;
      if (typeof d === 'function') return d(cell, i);
      return d ?? 0;
    };

    // Validate up-front so partial work doesn't leave the grid in a half-
    // destroyed state. Cheap O(n) walk; fails loud with the bad coord.
    for (const cell of cells) {
      if (cell.reel < 0 || cell.reel >= this._reels.length) {
        throw new RangeError(
          `destroySymbols: cell.reel ${cell.reel} out of range [0, ${this._reels.length})`,
        );
      }
      const reel = this._reels[cell.reel];
      if (cell.cell < 0 || cell.cell >= reel.visibleCells) {
        throw new RangeError(
          `destroySymbols: cell.cell ${cell.cell} out of range [0, ${reel.visibleCells}) ` +
          `for reel ${cell.reel}`,
        );
      }
    }

    const dim = opts?.dim;
    if (dim) {
      this._viewport.showDim(typeof dim === 'number' ? dim : 0.35);
    }

    const z = opts?.zIndex === undefined ? 1000 : opts.zIndex;

    const signal = opts?.signal;
    this._bus.emit('cascade:destroy:start', { cells });
    try {
      // allSettled (not all) so a single misbehaving playDestroy doesn't
      // strand its siblings mid-animation. Failed cells are surfaced via
      // the `failed` field on `cascade:destroy:end` so listeners can log
      // / replay-mark / alarm; the cell stays at whatever pose its tween
      // left it in (typically still visible). the next `refill()` resets
      // it via `_replaceSymbol` regardless.
      const results = await Promise.allSettled(cells.map((cell, i) => {
        const reel = this._reels[cell.reel];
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
      this._bus.emit('cascade:destroy:end',
        failed.length > 0 ? { cells, failed } : { cells });
    } finally {
      if (dim) this._viewport.hideDim();
    }
  }

  /**
   * Run the canonical cascade chain on top of `refill()`. Loops:
   * detect winners → destroy → pause → refill → emit. until
   * `detectWinners` returns an empty list (or `maxChain` is hit, or the
   * player slammed via `skipSpin()` / abort). Resolves with the final grid
   * and a summary.
   *
   * The orchestration is library-owned; the **game rules** (what counts
   * as a winner, how the next grid is computed) stay in your callbacks.
   * This is the cascade equivalent of `spin()` + `setResult()`. three
   * lines instead of fifteen, and the slam path is handled for you.
   *
   * Typical usage:
   *
   * ```ts
   * await reelSet.spin();
   * reelSet.setResult(await server.spin());
   * const summary = await reelSet.runCascade({
   *   detectWinners: (grid) => detectClusters(grid),
   *   nextGrid: async (grid, winners) => server.cascade(winners),
   *   onCascade: ({ chain, winners }) => bumpMultiplier(chain),
   * });
   * console.log(summary.chainLength, summary.totalWinners);
   * ```
   *
   * Composes with everything else in the library:
   *  - `setDropOrder(...)` is honoured on every refill in the chain. set
   *    it before `runCascade` and the same order applies to every drop.
   *  - `cascade:fall:symbol`, `cascade:place:end`, `cascade:dropIn:symbol`
   *    fire on each refill.
   *  - `reelSet.skipSpin()` ends the chain immediately; the returned summary
   *    reports `wasSkipped: true`.
   *
   * Event order per stage with winners: `cascade:chain:start` →
   *   `cascade:destroy:start` → (destroy tweens) → `cascade:destroy:end` →
   *   `onCascade` → pause → refill (`cascade:place:end` +
   *   `cascade:dropIn:*` per reel) → `cascade:chain:end`. The chain itself
   *   is delimited by the returned `Promise`. `await` the call to know
   *   when it's done.
   *
   * Requires `.tumble(...)` on the builder (same as `refill()`).
   */
  async runCascade(opts: RunCascadeOptions): Promise<RunCascadeResult> {
    const pauseMs = opts.pauseAfterDestroyMs ?? 250;
    const maxChain = opts.maxChain ?? 32;
    let wasSkipped = false;
    let skipContext: SkipContext | null = null;
    const onSkip = (info: SkipInfo): void => {
      // A refill landing at once for a press made before the chain began (in
      // the opening spin) is that press carried forward, not a new one: the
      // cascade fast-forwards instead of ending.
      if (this._spinController.isAutoSlamming) return;
      wasSkipped = true;
      skipContext = skipContextOf(info);
    };
    this._bus.on('skip:requested', onSkip);

    const onAbort = (): void => {
      wasSkipped = true;
      // If a refill is currently animating, slam it so the await unblocks
      // immediately rather than after the full drop-in. slamStop is a no-op
      // when the engine is idle (between refills), so we only need this
      // guard for in-flight cancellation.
      if (this._spinController.isSpinning) {
        this._spinController.abortSlam();
      }
    };
    if (opts.signal) {
      if (opts.signal.aborted) onAbort();
      else opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    let chainLength = 0;
    let totalWinners = 0;
    let current = this.getVisibleGrid();
    // A skip press ends the chain, and so does `destroy()`: every await below
    // can settle after the set is gone (a symbol's exit settles when it is
    // destroyed), and the next step would move reels that no longer exist.
    const stopped = (): boolean => wasSkipped || this._isDestroyed;

    try {
      while (chainLength < maxChain && !stopped()) {
        const winners = await opts.detectWinners(current, chainLength);
        if (stopped() || winners.length === 0) break;
        totalWinners += winners.length;

        const stage = chainLength + 1;
        this._bus.emit('cascade:chain:start', {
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
        await this.destroySymbols(winners, destroyOpts);
        if (stopped()) break;

        if (opts.onCascade) {
          await opts.onCascade({ chain: stage, winners, currentGrid: current });
          if (stopped()) break;
        }

        if (pauseMs > 0) {
          // Abort-cancellable, so an abort mid-pause leaves the loop at once.
          await this._clock.wait(pauseMs, opts.signal);
          if (stopped()) break;
        }

        const next = await opts.nextGrid(current, winners, chainLength);
        if (stopped()) break;

        const refillMode = opts.refillMode ?? 'combined';
        // Wrap `opts.gravityHold` in a FACTORY so the user's builder is
        // invoked at gravity-end (inside `_refillTwoStage`), not at
        // refill-start. This matters when the builder has side effects.
        // e.g. `multiplier.bumpTo(chain + 1); return multiplier.done`.
        // that the player should see synchronized with the gravity-end
        // beat. Without the wrapping the bump would fire ~the duration
        // of the gravity stage too early.
        // Checked here so a bad `nextGrid` names ITSELF rather than surfacing
        // as a `refill()` error two frames later. `nextGrid` is the callback
        // that returns a raw server response, so it is where v1 keys arrive.
        this._assertGrid(next, 'runCascade(): nextGrid');
        await this.refill({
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
        current = this.getVisibleGrid();

        this._bus.emit('cascade:chain:end', {
          chain: stage,
          winners,
          nextGrid: current,
        });
      }
    } finally {
      this._bus.off('skip:requested', onSkip);
      if (opts.signal) {
        opts.signal.removeEventListener('abort', onAbort);
      }
    }

    const summary: RunCascadeResult = {
      chainLength,
      totalWinners,
      finalGrid: current,
      wasSkipped,
      skipContext,
    };
    return summary;
  }

  /**
   * Set which reels should show anticipation before stopping, and how their
   * slow-downs are spaced via `stagger`:
   *
   *   - `0` (default): every anticipation reel begins slowing at once (the
   *     historical parallel behaviour).
   *   - `number`: reel at tease-order `k` starts its slow-down `k * stagger`
   *     ms after the first, so the tease sweeps across the reels.
   *   - `number[]`: explicit per-tease-order offset in ms.
   *   - `'sequential'`: each reel waits until the previous anticipation reel
   *     has fully landed before it starts. maximal one-at-a-time tension.
   *
   * Offsets are by tease-order (position in `reelIndices`), not raw reel
   * index. Reset at the start of every `spin()`.
   *
   * Pass a `{ stagger, slowdown, duration }` object to shape the tease more:
   *   - `slowdown` interpolates across the tease sequence so each successive
   *     reel slows to a lower speed (`from` → `to`) and/or holds longer
   *     (`holdFrom` → `holdTo`) — the escalating "each reel crawls slower than
   *     the last" build-up. See {@link AnticipationSlowdown}.
   *   - `duration` (ms) overrides the profile's `anticipationDelay`, so the
   *     tease plays even in Turbo / SuperTurbo (whose profiles use
   *     `anticipationDelay: 0` and would otherwise skip anticipation).
   *   - `protect` keeps a skip press from ending the tease before the player
   *     has seen it. `'once'` lands every non-tease reel on the first press
   *     and leaves the tease running (a second press ends it); `'always'`
   *     never lets a press end a tease. See {@link AnticipationProtect}.
   *   - `curve` replaces the built-in decelerate-then-hold with an explicit
   *     list of speed legs, so a tease can surge before it crawls and its
   *     transitions ramp instead of stepping. See {@link AnticipationCurve}.
   *     Mutually exclusive with `slowdown`, which is sugar for a two-leg curve.
   *   - `cells` ends the tease after that many symbol pitches of travel rather
   *     than after a fixed time — cut the tease to symbols going past the
   *     window instead of to a clock.
   *
   * Listen to `anticipation:reel` ({ reelIndex, order, total }) to drive
   * per-step tension SFX / a pitch ramp, and `anticipation:reelEnd` to stop it.
   * For a pitch ramp that tracks the actual slow-down rather than just its
   * start and end, sample `reelSet.reels[i].speedNormalized` from your ticker.
   *
   * @example
   * // Classic "2 scatters showing" sweep across the last three reels:
   * reelSet.setResult(grid);
   * reelSet.setAnticipation([2, 3, 4], 450);          // 450ms apart
   * reelSet.setAnticipation([2, 3, 4], 'sequential');  // strict one-by-one
   *
   * // Keep the tease alive in turbo (profile anticipationDelay is 0):
   * reelSet.setAnticipation([2, 3, 4], { duration: 350, stagger: 200 });
   *
   * // Escalating slow-down: later reels crawl slower and hold longer.
   * reelSet.setAnticipation([2, 3, 4], {
   *   stagger: 400,
   *   slowdown: { from: 0.45, to: 0.12, holdTo: 2 },
   * });
   *
   * // Drive which reels tease straight from the result grid:
   * const reels = anticipationForScatters(grid, { symbol: 'SCAT', trigger: 2 });
   * reelSet.setAnticipation(reels, { stagger: 'sequential', slowdown: { from: 0.4, to: 0.1 } });
   *
   * // Skip must not hide the tease: the first press lands reels 0-1 instantly
   * // so the two scatters are on screen, and reels 2-4 keep teasing. The next
   * // press ends the tease.
   * reelSet.setAnticipation([2, 3, 4], { stagger: 400, protect: 'once' });
   *
   * // Surge, then crawl. The reel speeds UP before it slows, and both
   * // transitions ramp rather than stepping.
   * reelSet.setAnticipation([2, 3, 4], {
   *   stagger: 'sequential',
   *   curve: [
   *     { speed: 1.8,  duration: 220, ease: 'power2.in' },
   *     { speed: 0.12, duration: 700, ease: 'power3.inOut', hold: 400 },
   *   ],
   * });
   *
   * // Tease for exactly four symbols of travel, however long that takes.
   * reelSet.setAnticipation([4], { curve: [{ speed: 0.25, duration: 300 }], cells: 4 });
   */
  setAnticipation(
    reelIndices: number[],
    options: AnticipationStagger | AnticipationOptions = 0,
  ): void {
    this._spinController.setAnticipation(reelIndices, options);
  }

  /**
   * Override the per-reel stop delay (in ms). Pass one value per reel.
   *
   * **Sticky.** The override persists indefinitely. it survives across
   * `spin()` AND `refill()` boundaries until you call `setStopDelays()`
   * (or `setDropOrder()`) again. The persistence is deliberate: cascade
   * recipes that set `setDropOrder('all')` once before `runCascade(...)`
   * want every internal `refill()` to honor it. If your rounds use
   * different patterns, re-set explicitly per round.
   *
   * Pass `null` to CLEAR the override and restore the default
   * `i * speed.stopDelay` stagger. this is distinct from `[]` / all-zeros
   * (which lands every reel simultaneously). Use it to undo a one-off
   * per-round pattern without hard-coding the default back in.
   *
   * @example
   * // Stagger the last two reels more than the default for dramatic effect:
   * reelSet.setStopDelays([0, 140, 280, 600, 1100]);
   * // ...later, go back to the profile default:
   * reelSet.setStopDelays(null);
   */
  setStopDelays(delays: number[] | null): void {
    this._spinController.setStopDelays(delays);
  }

  /**
   * Group the reels, so they stop and skip as blocks instead of individually.
   *
   * Without groups the engine's only ordering is reel index: stop delays are
   * one flat `reelIndex * stopDelay` stagger across the whole board, and a skip
   * press lands "everything outside the tease" at once. That breaks down the
   * moment a reel's job is not tied to its neighbours - a filler reel meant to
   * outlast a tease on the reels before it will still land in the middle of it,
   * because index 4 comes after index 3 and nothing else is being said.
   *
   * A group is a barrier in both directions:
   *
   * - **Stopping.** No reel in a group starts its stop sequence (anticipation
   *   included) until every reel in the earlier groups has LANDED. A reel
   *   waiting its turn keeps spinning at full speed, so the wait reads as
   *   "still going", not as a pause.
   * - **Skipping.** A press releases the next un-landed group, not the whole
   *   board. Tease protection still applies inside a group: with
   *   `protect: 'stepwise'` a group of teasing reels comes down one press at a
   *   time, in tease order.
   *
   * Stop delays become group-relative, so the profile's `stopDelay` staggers
   * reels WITHIN a group instead of re-adding a whole-board offset on top of
   * the barrier. An explicit {@link setStopDelays} is still taken as given.
   *
   * Every reel must appear exactly once - listing some and leaving the rest to
   * an implicit trailing group would make the barrier depend on something the
   * caller never wrote down. Pass `null` to clear.
   *
   * **Sticky**, like {@link setStopDelays}: a layout survives `spin()` and
   * `refill()` until changed, so a fixed board is configured once.
   *
   * **Per round, from the server response.** The barrier is read as each reel's
   * SpinPhase resolves - which is exactly when `setResult()` lands - so a layout
   * set any time up to that point is honoured in full, including between
   * `spin()` and `setResult()`. Group each round however that round's response
   * says to. Changing the layout after reels have begun landing throws: a reel
   * that already passed the barrier cannot un-pass it, so the new layout would
   * apply to some reels and not others, silently.
   *
   * @example
   * // Reels 1-2 land together; 3-4 tease, one press each; 5 outlasts them all.
   * reelSet.setReelGroups([[0, 1], [2, 3], [4]]);
   * reelSet.setAnticipation([2, 3], { stagger: 400, protect: 'stepwise' });
   *
   * // Presses walk the board: [0,1] -> 2 -> 3 -> [4].
   *
   * @example
   * // A different shape every round, decided by the server response.
   * const res = await api.spin();
   * const p = reelSet.spin();
   * reelSet.setReelGroups(res.teasing.length ? [[0, 1], res.teasing, [4]] : [[0, 1, 2, 3, 4]]);
   * reelSet.setResult(res.grid);
   * await p;
   */
  setReelGroups(groups: number[][] | null): void {
    this._spinController.setReelGroups(groups);
  }

  /** The reel groups in force, or `null`. A copy; mutating it changes nothing. */
  get reelGroups(): number[][] | null {
    return this._spinController.reelGroups;
  }

  /**
   * Round-aware spin skip. The button-press entry point. The first press
   * in a round slams the current drop AND applies a round-scoped side
   * effect:
   *
   *   - Standard mode: boost the active speed profile to the fastest
   *     registered one (emits `skip:boosted`). Restored on the next
   *     `spin()` (unless the app manually changed speed in between).
   *   - Cascade/tumble mode: flag every subsequent `refill()` to
   *     auto-slam with no animation. One press ends a multi-drop cascade.
   *
   * Subsequent presses also slam each current drop.
   *
   * When the spin set a protected tease (`setAnticipation(reels, { protect })`),
   * a press that would otherwise end the tease instead lands only the reels
   * around it, holds the round side effect back, and parks `skipStage` at `1`.
   * The next press does the full slam.
   *
   * Throws if called before `setResult()` arrives (nothing to land on:
   * slamming now would land on random spin-buffer content). The universal
   * "spin/skip" button pattern should call `requestSkip()` in that window
   * (or wrap `skipSpin()` in a try/catch that routes to `requestSkip()`
   * in the catch). Callers that want a slam without the round-scoped side
   * effects (tests, anti-cheat) should use `slamStop()`.
   *
   * Pairs with `skipNudge()` (skip an in-flight `nudge()`) and `slamStop()`
   * (unconditional land-now, no boost). Three distinct actions:
   *
   *   - `skipSpin()` lands the in-flight spin and applies the round-scoped
   *     boost / auto-slam-refills side effect.
   *   - `skipNudge()` fast-forwards an in-flight `nudge()` to its landed
   *     position. Spin state is unrelated.
   *   - `slamStop()` lands every un-landed reel unconditionally. No boost.
   *
   * Between two `expand()` steps the round is still running but nothing
   * spins: the press is carried to the next step instead of being dropped.
   */
  skipSpin(options?: SkipOptions): void {
    // Between two `expand()` steps nothing spins, but the round is not over:
    // the press carries to the next step instead of being dropped.
    if (this._expanding && !this._spinController.isSpinning) {
      this._spinController.carrySkip(options, true);
      return;
    }
    this._spinController.skip(options);
  }

  /**
   * A skip press safe before `setResult()` arrives: queues until then, and
   * fires the moment the result lands. Bypasses the two-stage `skipSpin()`
   * machine: no speed boost, no cascade auto-slam.
   *
   * `options.mode` is what the press does to the reels it frees. `'slam'`
   * places them on the result now; `'quicken'` asks each for its landing
   * sooner without changing what the landing looks like: a tease ends, a stop
   * delay is cut, the spin-out and bounce still play, and `speed` names a
   * registered profile to finish on (the turbo bounce for a pressed reel, say).
   * Which reels a press frees (tease protection, `'stepwise'`, reel groups) is
   * the same either way; a quicken press treats the reels it already
   * quickened as down and walks on to the next group, a slam press cuts them.
   * Omit `mode` for the builder's `skipMode()`, `'slam'` unless set. In
   * cascade mode a quicken slams and warns once with code `quicken-cascade`:
   * a tumble reel lands by placing, there is nothing to spin out.
   *
   * Either mode is a skip: `skipStage` advances, `wasSkipped` is `true`,
   * `SpinResult.skipMode` says which. `payload` reaches every phase the press
   * touches as `ctx.payload`.
   *
   * Note on `skipStage`: when this call queues a press (pre-`setResult`)
   * rather than firing one, `skipStage` stays at `0` until `setResult()`
   * arrives and the queued press actually runs. If your UI labels the
   * button off `skipStage`, expect a beat of "Skip" still shown while
   * the queued intent is in flight; the queued state is not exposed as
   * its own stage on purpose (kept the `0 | 1 | 2` shape stable).
   *
   * Between two `expand()` steps it queues for the next step the same way.
   *
   * @example
   * reelSet.requestSkip({ mode: 'quicken', speed: 'turbo' });
   */
  requestSkip(options?: SkipOptions): void {
    if (this._expanding && !this._spinController.isSpinning) {
      this._spinController.carrySkip(options, false);
      return;
    }
    this._spinController.requestSkip(options);
  }

  /**
   * Hard slam-stop. Lands un-landed reels immediately, bypassing the
   * two-stage `skipSpin()` machine, any speed boost, and tease protection.
   * For tests, anti-cheat flows, or any caller with unambiguous
   * "end now" intent.
   *
   * With no argument it lands EVERY un-landed reel and ends the round.
   * Pass `{ reels }` or `{ except }` (not both) for a PARTIAL slam: those
   * reels land now, every other reel keeps running its phase chain to a
   * natural landing, and `skipStage` is left alone. This is the raw lever
   * under `setAnticipation(..., { protect })` — reach for it directly when
   * you want your own skip granularity rather than the tease rule.
   *
   * Throws before `setResult()`, like `skipSpin()`: there is nothing to land
   * on yet. Use `requestSkip()` in that window.
   *
   * Pairs with `skipSpin()` (round-aware land + boost) and `skipNudge()`
   * (fast-forward an in-flight `nudge()`).
   *
   * @example
   * // Land everything except the two reels still teasing.
   * reelSet.slamStop({ except: [3, 4] });
   */
  slamStop(options?: SlamOptions): void {
    this._spinController.slamStop(options);
  }

  /**
   * Override the minimum spin time (ms) every reel must accumulate before it
   * may start stopping. This replaces the active speed profile's
   * `minimumSpinTime`, which is one value shared by every reel and therefore
   * a floor no single reel can land below — the reason `setStopDelays()`
   * alone can't make one reel land instantly while another keeps spinning.
   *
   * Pass a number for a uniform floor, one value per reel for a per-reel
   * floor (entries past the end fall back to the profile), or `null` to
   * clear. Like `setStopDelays()`, the override persists across `spin()` and
   * `refill()` until it is cleared.
   *
   * @example
   * reelSet.setMinimumSpinTime([0, 0, 0, 900, 900]); // last two hold longer
   * reelSet.setMinimumSpinTime(null);                // back to the profile
   */
  setMinimumSpinTime(ms: number | number[] | null): void {
    this._spinController.setMinimumSpinTime(ms);
  }

  /**
   * Current `skipSpin()` position within the active round. `0` until the
   * player presses the slam button, `2` after. Read this to drive button
   * labels (e.g. "Skip" to "Skipped"). `1` means a press landed the reels
   * around a protected tease and left the tease running — the button should
   * stay live, because the next press is the one that ends it.
   *
   * `requestSkip()` that gets queued pre-`setResult()` does NOT advance
   * the stage until the queued slam actually fires (i.e. once
   * `setResult()` arrives). If you need a "queued" UI state, track that
   * yourself alongside `skipStage`.
   *
   * The stage is ROUND-scoped and only resets on the next `spin()`, which is
   * what lets it survive the `refill()` calls of a cascade round. So gate a
   * button on `isSpinning` before reading it: a `protect: 'always'` round
   * never reaches `2` (no press can end the tease), and therefore ends parked
   * at `1` for the whole idle window.
   */
  get skipStage(): 0 | 1 | 2 {
    return this._spinController.skipStage;
  }

  /**
   * Swap the symbol at a single grid cell in-place, at rest.
   *
   * Caller-facing wrapper over `Reel.setSymbolAt` that ALSO refuses
   * pinned cells (since `Reel` itself can't see the pin map). Use this
   * for live presentation effects. sticky-after-win, mid-feature
   * rewrites. without going through `setResult()`.
   *
   * Throws (in addition to the per-reel guards documented on
   * `Reel.setSymbolAt`) if `(reel, cell)` currently has an active pin.
   * Use `unpin(reel, cell)` first if you intentionally want to overwrite it.
   *
   * @example
   * await reelSet.spin(); // landed
   * reelSet.setSymbolAt(2, 1, 'wild'); // swap centre cell to wild
   */
  setSymbolAt(reel: number, cell: number, symbolId: Id): void {
    if (reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`setSymbolAt: reel ${reel} out of range [0, ${this._reels.length})`);
    }
    if (this._pins.has(pinKey(reel, cell))) {
      throw new Error(
        `setSymbolAt: cell (${reel}, ${cell}) has an active pin. Call unpin(reel, cell) ` +
        `first if you intend to overwrite it.`,
      );
    }
    this._reels[reel].setSymbolAt(cell, symbolId);
  }

  /**
   * Shift a single reel by `distance` positions after it has landed, revealing
   * caller-supplied symbols.
   *
   * Per-reel by design. multi-reel sync is via `Promise.all([...])` of
   * independent calls. Each call emits its own `nudge:start` / `nudge:complete`
   * pair on the ReelSet bus and `phase:enter('nudge')` / `phase:exit('nudge')`
   * on the per-reel bus.
   *
   * Big-symbol blocks on the target reel are nudged through as a unit as
   * long as they fit on the strip post-rotation. Use case: a 1xH block
   * lands with stubs in bufferEnd; nudge up to reveal it fully.
   *
   * `nudge:start` fires AFTER pre-placement so listeners observe the
   * about-to-tween state, mirroring `nudge:complete` which fires after
   * the strip has snapped. To capture the pre-nudge state, snapshot the
   * grid in your call site before awaiting.
   *
   * Throws (synchronously) if:
   *   - the reel set is currently spinning (avoid races with the spin pipeline),
   *   - `reel` is out of range,
   *   - any visible cell on the target reel has an active pin,
   *   - `Reel.nudge` itself rejects (bad distance / direction / incoming /
   *     incompatible big-symbol layout).
   *
   * While `nudge()` is in flight, calling `spin()`, `setResult()`, `pin()`,
   * or `setShape()` throws. Await the returned promise before calling any
   * of those methods.
   *
   * Rejects with an `AbortError` if `options.signal` aborts or the reel
   * is destroyed mid-tween. `nudge:cancelled` fires on the bus in that case.
   *
   * @example
   * await reelSet.spin(); // landed
   * await reelSet.nudge(2, { distance: 1, direction: 'forward', incoming: ['wild'] });
   *
   * @example Parallel nudges across two reels:
   * await Promise.all([
   *   reelSet.nudge(2, { distance: 1, direction: 'forward', incoming: ['wild'] }),
   *   reelSet.nudge(3, { distance: 1, direction: 'forward', incoming: ['wild'] }),
   * ]);
   *
   * @example Staggered parallel via `startDelay`:
   * await Promise.all(
   *   [1, 2, 3].map((reel, i) =>
   *     reelSet.nudge(reel, { ...opts, startDelay: i * 80 }),
   *   ),
   * );
   *
   * @example Abortable nudge:
   * const controller = new AbortController();
   * skipButton.onclick = () => controller.abort();
   * await reelSet.nudge(2, { ...opts, signal: controller.signal })
   *   .catch((e) => { if (e.name !== 'AbortError') throw e; });
   */
  async nudge(reel: number, options: NudgeOptions): Promise<{ symbols: string[] }> {
    if (this._spinController.isSpinning) {
      throw new Error('nudge: cannot nudge while a spin or refill is in progress.');
    }
    if (!Number.isInteger(reel) || reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`nudge: reel ${reel} out of range [0, ${this._reels.length}).`);
    }
    if (this._reels[reel].bufferEnd === 0) {
      throw new Error(
        'nudge: requires bufferEnd >= 1. a downward nudge shifts the bottom ' +
          'visible symbol through the below-window buffer. This reel set was ' +
          'built with bufferSymbols({ end: 0 }) for tumble-only use.',
      );
    }
    // Pin overlap detection lives at the ReelSet layer (Reel can't see pins).
    // Nudges would shift symbols out from under a pinned cell visually but
    // leave the pin record stale: fail loudly instead.
    for (const pin of this._pins.values()) {
      if (pin.reel === reel) {
        throw new Error(
          `nudge: reel ${reel} has an active pin at cell ${pin.cell}. ` +
          `Call unpin(${reel}, ${pin.cell}) first if you intend to nudge through it.`,
        );
      }
    }

    this._nudgesInFlight++;
    try {
      const result = await this._reels[reel].nudge(options, () => {
        // Fires after Reel.nudge has validated, pre-placed, and snapped:
        // right before the GSAP tween starts. Now the bus event matches
        // observable state.
        this._bus.emit('nudge:start', {
          reelIndex: reel,
          distance: options.distance,
          direction: options.direction,
        });
      });
      this._bus.emit('nudge:complete', {
        reelIndex: reel,
        distance: options.distance,
        direction: options.direction,
        symbols: result.symbols,
      });
      return result;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      // A set destroyed mid-nudge has already emptied its bus; nobody is left
      // to hear the cancel. The consumer's `nudge()` await still sees the
      // AbortError via the re-throw below.
      if (isAbort && !this._isDestroyed) {
        this._bus.emit('nudge:cancelled', {
          reelIndex: reel,
          distance: options.distance,
          direction: options.direction,
          reason: err.message,
        });
      }
      throw err;
    } finally {
      this._nudgesInFlight--;
    }
  }

  /**
   * The one gate every caller-supplied grid goes through: shape, v1 option
   * keys, and buffer counts that fit the reels. `context` names the entry
   * point so the throw points at the call the consumer actually made.
   *
   * Shared by `setResult()`, `refill()` and `runCascade()`'s `nextGrid`.
   * Those last two used to skip it entirely, which let a v1 `bufferAbove`
   * reach `columnTargetToStrip`, come back `undefined`, and get silently
   * random-filled on every stage of a cascade.
   */
  private _assertGrid(grid: ColumnTarget[], context: string): void {
    assertColumnTargets(grid, context);
    const columnKeys = V1_OPTION_KEYS['initialFrame() / setResult() column'];
    for (let i = 0; i < grid.length; i++) {
      assertNoV1Keys(grid[i], columnKeys, `${context} column ${i}`);
    }
    assertBufferCountsInRange(
      grid,
      this._reels.map((r) => r.bufferStart),
      this._reels.map((r) => r.bufferEnd),
      context,
    );
  }

  /**
   * One column per reel, each as long as the reel it lands on: the shape
   * `setShape()` asked for on a MultiWays round, the reel's own cells
   * otherwise. A held reel keeps its symbols, so its column is not read.
   */
  private _assertGridShape(grid: ColumnTarget[], context: string): void {
    if (grid.length !== this._reels.length) {
      throw new RangeError(
        `${context}: grid has ${grid.length} column(s) but the reel set has ${this._reels.length} reel(s). ` +
          'Pass one ColumnTarget per reel.',
      );
    }
    for (let i = 0; i < grid.length; i++) {
      if (this._spinController.isSpinning && this._spinController.isHeld(i)) continue;
      const expected = this._targetShape?.[i] ?? this._reels[i].visibleCells;
      if (grid[i].visible.length !== expected) {
        throw new RangeError(
          `${context}: column ${i} has ${grid[i].visible.length} visible cell(s) but reel ${i} lands ` +
            `${expected}.`,
        );
      }
      const data = grid[i].data;
      if (data && data.length > expected) {
        throw new RangeError(
          `${context}: column ${i} has ${data.length} data entries but ${expected} visible cell(s). ` +
            'data is indexed like visible.',
        );
      }
    }
  }

  private _assertNotExpanding(method: string): void {
    if (this._expanding) {
      throw new Error(
        `ReelSet.${method}: cannot be called while expand() is running. ` +
          `Await the expand() promise first; its onStepAdded / onStepLanded hooks run mid-chain.`,
      );
    }
  }

  private _assertCanResize(method: string): void {
    if (this._spinController.isSpinning) {
      throw new Error(`ReelSet.${method}: cannot change the reel count while the reels spin. Await the spin first.`);
    }
    this._assertNoNudgeInFlight(method);
    this._assertNotExpanding(method);
  }

  /**
   * Wire a reel's cross-reel resolver so `Reel.getVisibleSymbols()` returns
   * the anchor's id even when the OCCUPIED cell's anchor lives on a
   * different reel. Without this, per-reel surface returns the sentinel for
   * cross-reel cells. making it inconsistent with `ReelSet.getVisibleGrid()`.
   */
  /** A throwing listener on this reel's events reports through the set. */
  private _wireListenerErrors(reel: Reel): void {
    reel.events.setErrorHandler((error, event) => this._onListenerError(error, event, reel.reelIndex));
  }

  private _onListenerError(error: unknown, event: string, reelIndex?: number): void {
    // Nobody listening, or a `listener:error` listener threw: the log.
    const own = event === 'listener:error' && reelIndex === undefined;
    if (own || this._bus.listenerCount('listener:error') === 0) {
      const where = reelIndex === undefined ? '' : ` on reel ${reelIndex}`;
      noticeError('listener-threw', `a "${event}" listener${where} threw; the engine carried on:`, error);
      return;
    }
    this._bus.emit('listener:error', reelIndex === undefined ? { event, error } : { event, error, reelIndex });
  }

  private _wireCrossReelResolver(reel: Reel): void {
    reel.setCrossReelResolver((reelIndex, cell) => {
      const fp = this.getSymbolFootprint(reelIndex, cell);
      const anchorReel = this._reels[fp.anchor.reel];
      // Anchor cell is on its OWN reel. read its symbolId directly to
      // avoid recursing back through this resolver.
      return anchorReel.symbols[anchorReel.bufferStart + fp.anchor.cell].symbolId;
    });
  }

  private _assertNoNudgeInFlight(method: string): void {
    if (this._nudgesInFlight > 0) {
      throw new Error(
        `ReelSet.${method}: cannot be called while nudge() is in flight. ` +
        `Await the nudge() promise before calling ${method}.`,
      );
    }
  }

  /**
   * Fast-forward an in-flight `nudge()` to its landed state. No-op if the
   * given reel is not currently nudging.
   *
   * The tween's `onComplete` fires synchronously, the strip snaps to the
   * final position, and the original `nudge()` promise resolves on the
   * next microtask. `nudge:complete` fires normally. From a listener's
   * POV the nudge just landed fast.
   *
   * Pairs with `skipSpin()` (round-aware spin land + boost) and
   * `slamStop()` (unconditional spin land-now). These three are distinct:
   * spin actions do not affect a nudge in flight, and `skipNudge` does
   * not touch spin state.
   *
   * @param reel Reel index, or `undefined` to skip all in-flight nudges.
   */
  skipNudge(reel?: number): void {
    if (reel === undefined) {
      for (const reel of this._reels) {
        if (reel.isNudging) reel.skipNudge();
      }
      return;
    }
    if (!Number.isInteger(reel) || reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`skipNudge: reel ${reel} out of range [0, ${this._reels.length}).`);
    }
    this._reels[reel].skipNudge();
  }

  /**
   * Set the per-reel drop order for the next stop / refill sequence.
   *
   * Convenience wrapper over `setStopDelays()` for common patterns. The
   * stagger step defaults to the active speed profile's stopDelay (or
   * 150 ms if stopDelay is 0).
   *
   * **Sticky.** The override persists indefinitely. until another
   * `setDropOrder()` / `setStopDelays()` call overwrites it (a `null` /
   * absent override falls back to the default `i * speed.stopDelay`
   * stagger). It survives across `spin()` AND `refill()` boundaries by
   * design, because `runCascade(...)` calls `refill()` in a loop and the
   * order set once before the chain must apply to every iteration.
   *
   * The canonical cascade pattern resets it per phase:
   *
   *   - `setDropOrder('ltr')` before `spin()`. left-to-right reveal on
   *     the initial drop.
   *   - `setDropOrder('all')` before `runCascade()`. every refill in the
   *     chain drops all columns simultaneously (the commercial-cascade
   *     pattern).
   *
   * If you leave the order set between rounds and don't re-set before the
   * next `spin()`, the previous value carries over. Re-set explicitly per
   * round if your rounds use different patterns.
   *
   * Call again with a different value to change it; the previous value
   * is replaced, not stacked.
   *
   * `'ltr'`, `'rtl'` and `'all'` are kept by name and counted over the reels
   * that spin, so they cover reels `addReels()` adds later, and an `expand()`
   * step is ordered by each reel's place in it. A `number[]` covers the reels
   * it names; a reel past its end stops with no delay, as `setStopDelays()`
   * reads it.
   *
   * @example
   * reelSet.setDropOrder('ltr');  // left-to-right
   * reelSet.setDropOrder('rtl');  // right-to-left
   * reelSet.setDropOrder('all');  // all columns simultaneously
   * reelSet.setDropOrder([0, 0, 200, 200, 400]); // custom per-reel delays
   * reelSet.setDropOrder(null);   // clear the override, restore the default
   */
  setDropOrder(order: 'ltr' | 'rtl' | 'all' | number[] | null, stepMs?: number): void {
    if (order === null) {
      this._spinController.setStopDelays(null);
      return;
    }
    if (Array.isArray(order)) {
      this._spinController.setStopDelays(order);
      return;
    }

    const step = stepMs ?? Math.max(this._speedManager.active.stopDelay, 150);
    this._spinController.setDropOrder(order, step);
  }

  get isSpinning(): boolean {
    return this._spinController.isSpinning;
  }

  /** Whether this slot was built with `.multiways(...)`. */
  get isMultiWaysSlot(): boolean {
    return this._isMultiWaysSlot;
  }

  // ─── Layout and saved boards ───────────────────────────────

  /**
   * Lay the board out at a new cell size and gap, without rebuilding it: the
   * symbols, pins, per-cell data and big-symbol blocks stay, every cell is
   * resized and re-placed, and the mask and viewport follow. For a game that
   * changes layout with the screen (portrait and landscape) instead of
   * scaling the whole set.
   *
   * A reel at its natural height takes the natural height of the new cell.
   * A reel the game sized in pixels (`reelExtents()`, a MultiWays
   * `reelExtent`, a `setColumn()` with `height: 'keep'`) scales with the
   * cell along the strip. Reels added later are built at the new size.
   * Emits `layout:changed`. Throws while the reels spin, a nudge runs or
   * `expand()` runs, and on a size that is not above zero or a negative gap.
   *
   * @example
   * window.addEventListener('resize', () => {
   *   const portrait = innerHeight > innerWidth;
   *   reelSet.resize({ symbolSize: portrait ? { width: 120, height: 120 } : { width: 160, height: 140 } });
   * });
   */
  resize(options: ResizeOptions): void {
    this._assertAtRest('resize');
    const old = this._reelFactory.geometry;
    const width = options.symbolSize?.width ?? old.symbolWidth;
    const height = options.symbolSize?.height ?? old.symbolHeight;
    const gapX = options.gap?.x ?? old.gapX;
    const gapY = options.gap?.y ?? old.gapY;
    for (const [name, value] of [['symbolSize.width', width], ['symbolSize.height', height]] as const) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`ReelSet.resize: ${name} must be a finite number above 0, got ${String(value)}.`);
      }
    }
    for (const [name, value] of [['gap.x', gapX], ['gap.y', gapY]] as const) {
      if (!Number.isFinite(value) || value < 0) {
        throw new RangeError(`ReelSet.resize: ${name} must be a finite number, 0 or more, got ${String(value)}.`);
      }
    }
    if (width === old.symbolWidth && height === old.symbolHeight && gapX === old.gapX && gapY === old.gapY) return;

    const axis = this._reels[0].axis;
    const oldMain = axis.toLocal(old.symbolWidth, old.symbolHeight).main;
    const oldGap = axis.toLocal(old.gapX, old.gapY).main;
    const newMain = axis.toLocal(width, height).main;
    const newGap = axis.toLocal(gapX, gapY).main;
    const scale = newMain / oldMain;
    const natural = (cells: number, main: number, gap: number): number => cells * main + (cells - 1) * gap;

    // Size every reel before changing any, so a gap too wide changes nothing.
    const layouts = this._reels.map((reel, i) => {
      const cells = reel.visibleCells;
      const atNatural = !this._isMultiWaysSlot && Math.abs(reel.extent - natural(cells, oldMain, oldGap)) < 1e-6;
      const extent = atNatural ? natural(cells, newMain, newGap) : reel.extent * scale;
      const cellMain = (extent - (cells - 1) * newGap) / cells;
      if (!(cellMain > 0)) {
        throw new RangeError(
          `ReelSet.resize: reel ${i} would have no room for its ${cells} cells at gap ${newGap}. Use a smaller gap.`,
        );
      }
      return { extent, cellMain };
    });

    if (this._spotlight.isActive) this._spotlight.hide();
    this._reelFactory.setGeometry(width, height, gapX, gapY);
    for (let i = 0; i < this._reels.length; i++) {
      const { extent, cellMain } = layouts[i];
      this._reels[i].relayout({
        symbolWidth: width,
        symbolHeight: height,
        gapX,
        gapY,
        cellMain,
        spinCellSize: this._isMultiWaysSlot ? newMain : cellMain,
        extent,
        curveFocus: this._reelFactory.curveFocus(i),
      });
    }
    this._multiwaysReelExtent *= scale;
    for (const base of this._baseCells) {
      base.cellMain = Math.abs(base.cellMain - oldMain) < 1e-6 ? newMain : base.cellMain * scale;
    }
    this._afterBoardChange();
    this._bus.emit('layout:changed', { symbolWidth: width, symbolHeight: height, gap: { x: gapX, y: gapY } });
  }

  /**
   * Put a saved board back in one call, at rest: every column (buffers and
   * per-cell `data` included) and the pins, which replace any the set has.
   * What a game does after a reload or a reconnect, before the next spin.
   *
   * Save with `{ grid: reelSet.getTargets(), pins: [...reelSet.pins.values()] }`.
   * On MultiWays each column's length is its reel's shape, so the shape comes
   * back too. Elsewhere each column must be as long as its reel: grow the
   * board first (`addReels()`, `addRows()`, `setColumn()`) if the save is of
   * a grown one. A big symbol gets its whole block.
   *
   * Throws, changing nothing, while the reels spin, a nudge runs or
   * `expand()` runs, and on a grid or pin that does not fit the board.
   *
   * @example
   * const saved = JSON.parse(localStorage.board);
   * reelSet.restore(saved);
   */
  restore(state: RestoreState<Id>): void {
    this._assertAtRest('restore');
    const grid = state.grid;
    this._assertGrid(grid, 'restore()');
    if (grid.length !== this._reels.length) {
      throw new RangeError(
        `restore(): grid has ${grid.length} column(s) but the reel set has ${this._reels.length} reel(s).`,
      );
    }
    const cellsFor = (r: number): number => grid[r].visible.length;
    for (let r = 0; r < grid.length; r++) {
      const cells = cellsFor(r);
      if (this._isMultiWaysSlot) {
        if (cells < this._multiwaysMinCells || cells > this._multiwaysMaxCells) {
          throw new RangeError(
            `restore(): column ${r} has ${cells} cells, outside the MultiWays range ` +
              `[${this._multiwaysMinCells}, ${this._multiwaysMaxCells}].`,
          );
        }
      } else if (cells !== this._reels[r].visibleCells) {
        throw new RangeError(
          `restore(): column ${r} has ${cells} visible cell(s) but reel ${r} has ${this._reels[r].visibleCells}. ` +
            'Grow the board to the saved shape first (addReels, addRows, setColumn).',
        );
      }
      const data = grid[r].data;
      if (data && data.length > cells) {
        throw new RangeError(`restore(): column ${r} has ${data.length} data entries but ${cells} visible cell(s).`);
      }
    }
    this._assertKnownIds(grid, 'restore()');
    const pins = state.pins ?? [];
    for (const pin of pins) {
      if (pin.reel < 0 || pin.reel >= grid.length || pin.cell < 0 || pin.cell >= cellsFor(pin.reel)) {
        throw new RangeError(`restore(): pin at (${pin.reel}, ${pin.cell}) is off the board.`);
      }
    }
    // Validates every block before anything changes.
    const board = this._spinController.coordinateBoard(grid, cellsFor, 'rest');

    if (this._spotlight.isActive) this._spotlight.hide();
    for (const pin of [...this._pins.values()]) this.unpin(pin.reel, pin.cell);
    for (let r = 0; r < board.length; r++) {
      const cells = cellsFor(r);
      if (cells !== this._reels[r].visibleCells) {
        this._setColumn(r, board[r], this._columnGeometry(r, cells, {}, 'restore'));
      }
      this._reels[r].placeSymbols(board[r]);
    }
    for (const pin of pins) {
      this.pin(pin.reel, pin.cell, pin.symbolId, {
        turns: pin.turns,
        payload: pin.payload,
        originCell: pin.originCell,
        migration: pin.migration,
      });
    }
  }

  // ─── Growing the board ─────────────────────────────────────

  /**
   * Add `count` reels after the last one. They are laid out where the next
   * reel would have been (one cell pitch further along the cross axis:
   * rightward on a vertical set, downward on a horizontal one), masked like
   * the others and ready to spin, and `reelSet.reels` grows in place. The
   * viewport grows with them, so the set's bounds grow too: frame them with
   * your own camera.
   *
   * Every reel-indexed API covers the new reels from here on (`setResult`
   * takes one more column per reel, `getVisibleGrid()` returns them, and so
   * on). The reels added by one call join a `setReelGroups()` layout as one
   * trailing group. A per-reel builder array (`directionPerReel`,
   * `curvePerReel`, `reelExtents`) extends with its last entry, a curve set
   * with `setCurve()` covers them, and `curveFocus('set')` keeps converging
   * on the board's centre at build time. A pending `setShape()` lands them at
   * the shape they are added with.
   *
   * For a chain of "add, spin, land, repeat" driven by a server result, use
   * {@link ReelSet.expand}; this is the primitive under it. Spinning added
   * reels yourself with `spin({ holdReels })` works, but every such spin is
   * a round of its own: it spends pin turns, resets the skip stage, and
   * staggers by reel index, so reel 40 waits forty delays. `expand()` spins
   * its steps as one round, staggered by each reel's place in its step.
   * Shrink back with {@link ReelSet.removeReels}.
   *
   * Throws while the reels spin, a nudge runs, or `expand()` runs.
   *
   * @example
   * reelSet.addReels(2);                      // two reels at the set's cell count
   * reelSet.addReels(1, { visibleCells: 3 }); // a short reel on a jagged set
   */
  addReels(count: number, options: AddReelsOptions = {}): readonly Reel[] {
    this._assertCanResize('addReels');
    return this._addReels(count, options);
  }

  /**
   * Remove the last `count` reels and destroy them. Without `count`, remove
   * every reel added since `build()`: the board is back to the one the
   * builder made, and a call with nothing to remove does nothing, so it is
   * safe at the start of every round. Pins on removed reels are removed
   * (`pin:expired` with reason `'explicit'`), a spotlight is hidden, the
   * group layout drops them, and the viewport, mask and symbol pool shrink
   * back, so a board that grew for one round costs nothing in the next.
   * At least one reel always stays.
   *
   * A big symbol anchored on a kept reel and reaching into a removed one is
   * cut at the new edge. Remove whole expansions at a time and that cannot
   * happen: `expand()` never anchors a block across its own boundary.
   *
   * Throws while the reels spin, a nudge runs, or `expand()` runs.
   *
   * @example
   * // Start of a round on an Infinity Reels board: back to the built five.
   * reelSet.removeReels();
   * // Or drop just the last two.
   * reelSet.removeReels(2);
   */
  removeReels(count?: number): void {
    this._assertCanResize('removeReels');
    const total = this._reels.length;
    if (count === undefined) {
      count = total - this._builtReelCount;
      if (count <= 0) return;
    }
    if (!Number.isInteger(count) || count < 1 || count >= total) {
      throw new RangeError(
        `removeReels: count must be a whole number from 1 to ${total - 1} (the set has ${total} reels ` +
          `and keeps at least one), got ${String(count)}.`,
      );
    }
    const from = total - count;
    for (const pin of [...this._pins.values()]) {
      if (pin.reel >= from) this.unpin(pin.reel, pin.cell);
    }
    if (this._spotlight.isActive) this._spotlight.hide();

    const removed = this._reels.splice(from, count);
    for (const reel of removed) reel.destroy();
    this._baseCells.length = from;
    // A shape recorded for the next landing drops the reels that are gone.
    if (this._targetShape) this._targetShape.length = from;
    this._afterBoardChange();
    this._spinController.onReelsRemoved();
    this._bus.emit('reels:removed', { from, count });
  }

  /**
   * Add `count` rows below the last one, on every reel: the board grows
   * taller, each reel showing `count` more cells at its own cell size, and the
   * viewport, mask and symbol pool grow with it. What the new rows show comes
   * from `options.cells` (one array per reel), else random fill.
   *
   * The rows a reel had keep their symbols and pins. A big symbol cut at the
   * old bottom shows more of itself, in place of the new cells under it. A
   * reel added later with `addReels()` or `expand()` may be as tall as the
   * board is now. Inside
   * an expansion, grow the rows between steps, in `onStepLanded`: a step's
   * columns are sized for the rows the board has when the step starts.
   *
   * Not on MultiWays: there a reel's rows are its shape, set per spin with
   * `setShape()` or by an `expand()` column's length. Throws while the reels
   * spin, a nudge runs, or an `expand()` step is in flight.
   *
   * @example
   * reelSet.addRows(1, { cells: res.newRow.map((id) => [id]) }); // 5x3 becomes 5x4
   */
  addRows(count: number, options: AddRowsOptions = {}): void {
    this._assertCanChangeRows('addRows');
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError(`addRows: count must be a whole number of rows, at least 1 (got ${String(count)}).`);
    }
    const cells = options.cells;
    const rows = this._reels.map((reel) => reel.visibleCells + count);
    if (cells) {
      if (cells.length !== this._reels.length) {
        throw new RangeError(`addRows: cells has ${cells.length} columns for ${this._reels.length} reels.`);
      }
      cells.forEach((column, r) => {
        if (column.length !== count) {
          throw new RangeError(`addRows: cells column ${r} has ${column.length} ids for ${count} new rows.`);
        }
      });
      this._assertKnownIds(cells.map((column) => ({ visible: [...column] })), 'addRows cells');
      // A big symbol in the new rows has to fit, as in a landing.
      this._spinController.coordinateBoard(
        cells.map((column, r) => ({ visible: [...new Array(rows[r] - count), ...column] })),
        (r) => rows[r],
        'land',
      );
    }
    if (this._spotlight.isActive) this._spotlight.hide();

    // Through the big-symbol coordinator, so a block stays one block. The old
    // buffer below is left out: the new rows sit between it and the window.
    const board = this._spinController.coordinateBoard(
      this._reels.map((reel, r) => {
        const { bufferStart, visible } = reel.getTarget();
        // A missing id is random-filled, which is what no `cells` asks for.
        return { bufferStart, visible: [...visible, ...(cells?.[r] ?? new Array(count))] };
      }),
      (r) => rows[r],
      'rest',
    );
    this._reels.forEach((reel, r) => {
      reel.reshape(rows[r], reel.cellMain, reel.bufferStart, reel.bufferEnd);
      reel.placeSymbols(board[r]);
    });
    this._addedRows += count;
    this._afterBoardChange();
    this._bus.emit('rows:added', { count, rows: this._reels.map((reel) => reel.visibleCells) });
  }

  /**
   * Remove the last `count` rows from every reel. Without `count`, remove
   * every row `addRows()` added since `build()`, a no-op when there are none,
   * so it is safe at the start of every round. Pins on removed rows expire
   * (`pin:expired` with reason `'explicit'`), a spotlight is hidden, and the
   * viewport, mask and pool shrink back. Every reel keeps at least one row.
   *
   * A big symbol reaching into a removed row is cut at the new edge when its
   * block still fits the buffer below; a taller one is replaced by random
   * symbols. Throws where `addRows()` does.
   *
   * @example
   * reelSet.removeRows(); // next round: back to the rows the builder made
   */
  removeRows(count?: number): void {
    this._assertCanChangeRows('removeRows');
    if (count === undefined) {
      count = this._addedRows;
      if (count <= 0) return;
    }
    const shortest = Math.min(...this._reels.map((reel) => reel.visibleCells));
    if (!Number.isInteger(count) || count < 1 || count >= shortest) {
      throw new RangeError(
        `removeRows: count must be a whole number from 1 to ${shortest - 1} (the shortest reel has ` +
          `${shortest} rows and keeps at least one), got ${String(count)}.`,
      );
    }
    for (const pin of [...this._pins.values()]) {
      if (pin.cell >= this._reels[pin.reel].visibleCells - count) this.unpin(pin.reel, pin.cell);
    }
    if (this._spotlight.isActive) this._spotlight.hide();

    const rows = this._reels.map((reel) => reel.visibleCells - count);
    const board = this._spinController.coordinateBoard(
      this._reels.map((reel, r) => {
        const { bufferStart, visible } = reel.getTarget();
        return { bufferStart, visible: visible.slice(0, rows[r]) };
      }),
      (r) => rows[r],
      'rest',
    );
    this._reels.forEach((reel, r) => {
      reel.reshape(rows[r], reel.cellMain, reel.bufferStart, reel.bufferEnd);
      reel.placeSymbols(board[r]);
    });
    this._addedRows = Math.max(0, this._addedRows - count);
    this._afterBoardChange();
    this._bus.emit('rows:removed', { count, rows: this._reels.map((reel) => reel.visibleCells) });
  }

  /** `addRows()` / `removeRows()` guard: not on MultiWays, and {@link _assertAtRest}. */
  private _assertCanChangeRows(method: string): void {
    if (this._isMultiWaysSlot) this._throwMultiWaysRows(method);
    this._assertAtRest(method);
  }

  /** At rest, and only between `expand()` steps. */
  private _assertAtRest(method: string): void {
    if (this._spinController.isSpinning) {
      throw new Error(`ReelSet.${method}: cannot change the board while the reels spin. Await the spin first.`);
    }
    this._assertNoNudgeInFlight(method);
    if (this._expandStepPending) {
      throw new Error(
        `ReelSet.${method}: an expand() step is in flight, and its columns were sized for the rows ` +
          'the board had when it started. Change the rows between steps, in onStepLanded.',
      );
    }
  }

  private _throwMultiWaysRows(method: string): never {
    throw new Error(
      `ReelSet.${method}: a MultiWays set's rows are its reels' shapes. Land more of them with ` +
        "setShape() on a spin, or with an expand() column's length.",
    );
  }

  /**
   * Show `column` on one reel, at rest: the reel shows `column.visible.length`
   * cells. With `height: 'grow'` (the default) its cells keep their size and
   * the reel grows or shrinks; the board re-anchors around it per the
   * builder's `reelAnchor` (the default `'center'` grows it both ways, so on
   * a board kept centred the other reels stay put), and the viewport, mask and
   * pool follow. With `height: 'keep'` the reel keeps its height and its cells
   * resize to share it, so nothing else moves. Only the cells that change are
   * replaced: every other symbol keeps its instance, and whatever it is
   * animating, and only moves to its new cell.
   *
   * Big symbols in `column` get their whole block, as in a landing, and one
   * that does not fit throws before anything changes. A pin keeps its cell, so
   * `column` has to show the pinned symbol there; a pin past the new length
   * expires.
   *
   * On MultiWays a reel's height is fixed: `'keep'` is the default there,
   * `'grow'` throws, and the count stays within the set's
   * `[minCells, maxCells]`. Also throws when a big symbol wider than one reel
   * covers the reel or is in `column` (the reels a block spans share one
   * geometry), while the reels spin, a nudge runs, or an `expand()` step is
   * in flight; between steps, in `onStepLanded`, is fine.
   *
   * @example
   * reelSet.setColumn(0, { visible: ['Q', 'Q', 'Q', 'Q', 'Q', 'Q', 'wheat'] }); // reel 0 grows to 7
   * reelSet.setColumn(2, { visible: ['A', 'K', 'K', 'J', 'A'] }, { height: 'keep' }); // 5 smaller cells
   */
  setColumn(reel: number, column: ColumnTarget<Id>, options: SetColumnOptions = {}): void {
    this._assertAtRest('setColumn');
    this._assertReelInRange(reel, 'setColumn');
    assertColumnTargets([column], 'setColumn()');
    assertNoV1Keys(column, V1_OPTION_KEYS['initialFrame() / setResult() column'], 'setColumn() column');
    if (column.visible.length < 1) {
      throw new RangeError('setColumn: a reel needs at least one visible cell.');
    }
    const first = this._reels[0];
    assertBufferCountsInRange([column], [first.bufferStart], [first.bufferEnd], 'setColumn');
    this._assertKnownIds([column], 'setColumn');
    this._assertNoWideBlock(reel, column, 'setColumn');
    const geometry = this._columnGeometry(reel, column.visible.length, options, 'setColumn');
    this._setColumn(reel, column, { check: column, ...geometry });
  }

  /**
   * Split the symbol covering `(reel, cell)` into `ids.length` cells of their
   * own. Any symbol one reel wide splits, in full view: a 1x1, or a stacked
   * big symbol. The cells above and below keep their symbols, and a pin below
   * moves down with its symbol (`pin:moved`). A big symbol in `ids` gets its
   * whole block, which has to end inside `ids`. A pinned symbol does not
   * split: unpin it first.
   *
   * `height` says what gives, as in `setColumn()`: with `'grow'` (the
   * default) the reel grows by the difference (a 1x3 split into six adds
   * three cells); with `'keep'` (the default on MultiWays) the reel keeps its
   * height and every cell on it shrinks to fit. It goes through
   * `setColumn()`, so `column:set` fires, and it throws where `setColumn()`
   * does.
   *
   * The server decides the ids; this places them. The new cells are `from`
   * to `from + count - 1` on the reel, for animating the split.
   *
   * @example
   * const { from, count } = reelSet.splitSymbol(0, 0, ['Q', 'Q', 'Q', 'Q', 'Q', 'Q']); // a 1x3 Q into six
   * reelSet.splitSymbol(3, 2, ['A', 'A'], { height: 'keep' }); // one A into two, the reel as tall as before
   */
  splitSymbol(
    reel: number,
    cell: number,
    ids: readonly string[],
    options: SetColumnOptions = {},
  ): { reelIndex: number; from: number; count: number } {
    this._assertAtRest('splitSymbol');
    this._assertReelInRange(reel, 'splitSymbol');
    const target = this._reels[reel];
    if (!Number.isInteger(cell) || cell < 0 || cell >= target.visibleCells) {
      throw new RangeError(`splitSymbol: cell ${String(cell)} out of range [0, ${target.visibleCells}).`);
    }
    const { anchor, size } = this.getSymbolFootprint(reel, cell);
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
    this._assertKnownIds([{ visible: [...ids] }], 'splitSymbol ids');
    // Past the ids are the cells below, which keep their symbols.
    for (let k = 0; k < ids.length; ) {
      const span = this._symbolsData[ids[k]]?.size?.cells ?? 1;
      if (k + span > ids.length) {
        throw new RangeError(
          `splitSymbol: '${ids[k]}' at ids[${k}] covers ${span} cells, but the ids end ${ids.length - k} ` +
            'cells on. A big symbol in ids has to end inside them.',
        );
      }
      k += span;
    }
    for (let c = anchor.cell; c < end; c++) {
      const pin = this._pins.get(pinKey(reel, c));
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
    this._assertNoWideBlock(reel, column, 'splitSymbol');
    this._setColumn(reel, column, {
      // Only the new cells are new: what the reel already shows fit as it was.
      check: { visible: [...new Array<string>(anchor.cell), ...ids, ...new Array<string>(after)] },
      shift: { from: end, by: ids.length - size.cells },
      ...this._columnGeometry(reel, column.visible.length, options, 'splitSymbol'),
    });
    return { reelIndex: reel, from: anchor.cell, count: ids.length };
  }

  /**
   * Every reel back to the cells it was built or added with, at their size,
   * keeping each reel's top cells: undoes `setColumn()`, `splitSymbol()` and
   * `addRows()`. A pin past a reel's cells then expires (`'explicit'`), as on
   * `removeRows()`: re-pin a sticky symbol a split moved down that far. A
   * no-op when no reel changed, so it is safe at the start of every round,
   * after `removeReels()`. Not on MultiWays, where the next `setShape()` sets
   * every reel's cells; otherwise throws where `setColumn()` does.
   *
   * @example
   * reelSet.removeReels();  // next round: back to the builder's reels
   * reelSet.resetColumns(); // and to their cells
   */
  resetColumns(): void {
    this._assertCanChangeRows('resetColumns');
    this._reels.forEach((reel, r) => {
      const base = this._baseCells[r];
      // A reel added after addRows() was built with those rows; they go too.
      const cells = base.cells - base.rows;
      if (reel.visibleCells === cells && Math.abs(reel.cellMain - base.cellMain) < 1e-9) return;
      const { bufferStart, visible, bufferEnd } = reel.getTarget();
      const kept = visible.length > cells ? visible.slice(0, cells) : [...visible, ...new Array<string>(cells - visible.length)];
      this._setColumn(r, { bufferStart, visible: kept, bufferEnd }, { cellMain: base.cellMain });
    });
    this._addedRows = 0;
  }

  /**
   * The cell size `reel` takes at `cells` cells under `options.height`: its
   * own for `'grow'`; for `'keep'`, its height shared out, with that height
   * passed on so it does not drift by rounding through the cell size.
   */
  private _columnGeometry(
    reel: number,
    cells: number,
    options: SetColumnOptions,
    method: string,
  ): { cellMain: number; extent?: number } {
    const height = options.height ?? (this._isMultiWaysSlot ? 'keep' : 'grow');
    const target = this._reels[reel];
    if (height === 'grow') {
      if (this._isMultiWaysSlot) {
        throw new Error(
          `ReelSet.${method}: a MultiWays reel's height is fixed (multiways reelExtent), so it cannot ` +
            "grow. Use height: 'keep', the default there.",
        );
      }
      return { cellMain: target.cellMain };
    }
    if (height !== 'keep') {
      throw new RangeError(`ReelSet.${method}: height must be 'grow' or 'keep', got ${String(height)}.`);
    }
    if (this._isMultiWaysSlot && (cells < this._multiwaysMinCells || cells > this._multiwaysMaxCells)) {
      throw new RangeError(
        `ReelSet.${method}: ${cells} cells is outside the MultiWays range ` +
          `[${this._multiwaysMinCells}, ${this._multiwaysMaxCells}]. Raise the builder's multiways({ maxCells }) ` +
          'to split further.',
      );
    }
    const extent = this._isMultiWaysSlot ? this._multiwaysReelExtent : target.extent;
    const cellMain = (extent - (cells - 1) * target.mainGap) / cells;
    if (!(cellMain > 0)) {
      throw new RangeError(
        `ReelSet.${method}: ${cells} cells with ${target.mainGap}px gaps do not fit reel ${reel}'s ${extent}px.`,
      );
    }
    return { cellMain, extent };
  }

  /**
   * `setColumn()` past its argument checks. `check` is the content that is
   * new to the board, held to a landing's rule that a big symbol fits, and
   * to the rule that a pin keeps its symbol; `shift` moves the pins at and
   * after a cell along with their symbols; `cellMain` (and `extent`, for a
   * kept height) is the reel's geometry after.
   */
  private _setColumn(
    reel: number,
    column: ColumnTarget,
    opts: { check?: ColumnTarget; shift?: { from: number; by: number }; cellMain: number; extent?: number },
  ): void {
    const cells = column.visible.length;
    const rows = this._reels.map((r, i) => (i === reel ? cells : r.visibleCells));
    const cellsFor = (r: number): number => rows[r];
    const shift = opts.shift;
    const pins = [...this._pins.values()].filter((p) => p.reel === reel);
    const cellAfter = (pin: CellPin): number => (shift && pin.cell >= shift.from ? pin.cell + shift.by : pin.cell);
    if (opts.check) {
      const check = opts.check;
      this._spinController.coordinateBoard(
        this._reels.map((r, i) => (i === reel ? check : { visible: new Array<string>(r.visibleCells) })),
        cellsFor,
        'land',
      );
      for (const pin of pins) {
        const cell = cellAfter(pin);
        if (cell < cells && column.visible[cell] !== pin.symbolId) {
          throw new Error(
            `ReelSet.setColumn: (reel ${reel}, cell ${cell}) is pinned to '${pin.symbolId}', but the column ` +
              `shows '${String(column.visible[cell])}' there. Unpin it first, or keep the pinned symbol.`,
          );
        }
      }
    }

    const target = this._reels[reel];
    const fromCells = target.visibleCells;
    const moved: { pin: CellPin; from: number }[] = [];
    if (shift && shift.by !== 0) {
      const riding = pins.filter((p) => p.cell >= shift.from);
      for (const pin of riding) this._pins.delete(pinKey(reel, pin.cell));
      for (const pin of riding) {
        const next: CellPin = { ...pin, cell: pin.cell + shift.by, originCell: pin.originCell + shift.by };
        this._pins.set(pinKey(reel, next.cell), next);
        moved.push({ pin: next, from: pin.cell });
      }
    }
    for (const pin of [...this._pins.values()]) {
      if (pin.reel === reel && pin.cell >= cells) this.unpin(pin.reel, pin.cell);
    }
    if (this._spotlight.isActive) this._spotlight.hide();

    // The rest of the board is replayed through the coordinator. On this reel
    // only the cells that change are replaced; the other reels keep theirs
    // unless the replay changed them.
    const board = this._spinController.coordinateBoard(
      this._reels.map((r, i) => (i === reel ? column : r.getTarget())),
      cellsFor,
      'rest',
    );
    target.editStrip(columnTargetToStrip(board[reel], target.bufferStart), cells, opts.cellMain, opts.extent);
    this._reels.forEach((r, i) => {
      if (i !== reel && !this._showsTarget(r, board[i])) r.placeSymbols(board[i]);
    });
    this._afterBoardChange();
    if (this._maskShowsBuffers()) {
      noticeWarnOnce(
        'shared-mask-jagged',
        'ReelSet.setColumn: the reels now differ in height, but the mask covers the board as one box, so a ' +
          "shorter reel shows the buffer cells past its window. Use a per-reel mask: RectMaskStrategy, or " +
          "RoundedRectMaskStrategy({ scope: 'reel' }).",
      );
    }
    this._bus.emit('column:set', { reelIndex: reel, fromCells, toCells: cells });
    for (const { pin, from } of moved) this._bus.emit('pin:moved', pin, { reel, cell: from });
  }

  /**
   * Whether the mask shows anything just past a shorter reel's window, where
   * its buffer cells sit: what one box over reels of different heights does,
   * whichever strategy drew it.
   */
  private _maskShowsBuffers(): boolean {
    const mask = this._viewport.maskGraphics;
    const tallest = this._tallestExtent();
    return this._reels.some((reel) => {
      if (tallest - reel.extent < 1) return false;
      const cross = reel.axis.getCross(reel.container) + reel.cellCross / 2;
      return [reel.mainOffset - 1, reel.mainOffset + reel.extent + 1]
        .filter((main) => main > 0 && main < tallest)
        .some((main) => mask.containsPoint(reel.axis.toScreen(cross, main)));
    });
  }

  /**
   * A block wider than one reel spans reels that share one cell size and one
   * offset; one of them changing alone would cut it out of line with the rest.
   */
  private _assertNoWideBlock(reel: number, column: ColumnTarget, method: string): void {
    for (let cell = 0; cell < this._reels[reel].visibleCells; cell++) {
      const { anchor, size } = this.getSymbolFootprint(reel, cell);
      if (size.reels > 1) {
        throw new Error(
          `ReelSet.${method}: reel ${reel} is covered by a ${size.reels}x${size.cells} block anchored at ` +
            `(reel ${anchor.reel}, cell ${anchor.cell}). A reel a block spans cannot change on its own, ` +
            "or the block's reels stop lining up.",
        );
      }
    }
    for (const id of [...(column.bufferStart ?? []), ...column.visible, ...(column.bufferEnd ?? [])]) {
      const size = id === undefined ? undefined : this._symbolsData[id]?.size;
      if (size && size.reels > 1) {
        throw new Error(
          `ReelSet.${method}: '${id}' (${size.reels}x${size.cells}) spans ${size.reels} reels; a column ` +
            'set on one reel holds only symbols one reel wide.',
        );
      }
    }
  }

  /** Whether `reel` already shows `target`, slot for slot. */
  private _showsTarget(reel: Reel, target: ColumnTarget): boolean {
    const strip = columnTargetToStrip(target, reel.bufferStart);
    return strip.length === reel.symbols.length && strip.every((id, i) => id === reel.symbols[i].symbolId);
  }

  private _assertReelInRange(reel: number, method: string): void {
    if (!Number.isInteger(reel) || reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`${method}: reel ${String(reel)} out of range [0, ${this._reels.length}).`);
    }
  }

  /**
   * Grow the board by a server-decided number of reels, a step at a time:
   * add the step's reels, spin only them, land them on their columns, then
   * the next step. The "infinity reels" mechanic: the base spin lands, the
   * result says the board grows to N reels, and they reveal one (or two)
   * at a time sideways.
   *
   * ```ts
   * const spin = reelSet.spin();
   * const res = await server.spin();          // { columns: ColumnTarget[] } of any length
   * reelSet.setResult(res.columns.slice(0, 5));
   * await spin;
   * await reelSet.expand({
   *   columns: res.columns.slice(5),          // one per reel to add
   *   step: 1,                                // reels per step
   *   onStepAdded: () => camera.panTo(reelSet.viewport.maskWidth), // the board's new width
   *   onStepLanded: (step) => showWays(step.result.symbols),
   * });
   * // ...next round: back to the board the builder made
   * reelSet.removeReels();
   * ```
   *
   * Each step is a spin of the new reels with every earlier reel held, so it
   * fires the usual `spin:*` events, plus `reels:added` and
   * `expand:stepAdded` / `expand:stepLanded`. The steps are one round, not one
   * round each, and pin turns and `'eval'` pins are not spent per step.
   * Start and stop delays stagger by a reel's place in its step, not by its
   * index, so reel 40 does not wait forty delays.
   *
   * Skip works as it does in any round, a step at a time:
   *
   *   - `skipSpin()` during a step frees that step's reels (`skipMode()`
   *     decides slam or quicken) and speeds up the rest of the round, once:
   *     the fastest profile in standard mode; in cascade mode every later
   *     step lands the moment it has its result, as refills do.
   *   - A press between steps, while a hook runs and nothing spins, is not
   *     dropped: `skipSpin()` and `requestSkip()` carry it to the next step,
   *     which it frees the moment its result is set (`skip:queued` fires).
   *   - Reel groups: the reels one step adds join `setReelGroups()` as one
   *     trailing group, so a press frees the step whole. Set groups in
   *     `onStepAdded` to free a wide step a group per press.
   *   - Tease protection: `anticipation: { protect: 'once' }` keeps a
   *     step's tease through the first press.
   *   - `slamStop()` and `slamStop({ reels })` land the step in flight, all
   *     or part of it; between steps there is nothing for them to land.
   *   - To land everything still to come at once, abort `signal`.
   *
   * On a MultiWays set each column's `visible.length` is that reel's shape
   * (validated against `minCells`..`maxCells`), applied with `setShape()` as
   * in a normal spin. Ways counts multiply as the board grows: seven reels
   * of seven cells is 823,543 ways, eight is 5,764,801. On a jagged set it
   * is the reel's height, which may not exceed the tallest reel.
   *
   * Big symbols anchor in the columns as in `setResult()`. A step that a
   * block would straddle is widened to take the block whole, so a 2-wide
   * block arriving in a one-reel step makes that step add two reels. All of
   * this is validated before the first reel is added: a throw leaves the
   * board untouched.
   *
   * Resolves with the final board. Throws while the reels spin, a nudge runs
   * or another `expand()` runs, and `spin()`, `addReels()`, `removeReels()`
   * throw while it runs.
   */
  async expand(options: ExpandOptions): Promise<ExpandResult> {
    this._assertCanResize('expand');
    const columns = options.columns as ColumnTarget[];
    assertColumnTargets(columns, 'expand() columns');
    const columnKeys = V1_OPTION_KEYS['initialFrame() / setResult() column'];
    for (let i = 0; i < columns.length; i++) {
      assertNoV1Keys(columns[i], columnKeys, `expand() column ${i}`);
    }
    const bufferStart = this._reels[0].bufferStart;
    const bufferEnd = this._reels[0].bufferEnd;
    assertBufferCountsInRange(
      columns,
      columns.map(() => bufferStart),
      columns.map(() => bufferEnd),
      'expand() columns',
    );
    const shapes = columns.map((c) => c.visible.length);
    const start = this._reels.length;
    // Heights are checked again per step, against the board as it is then: an
    // `addRows()` between steps makes room for a taller column.
    shapes.forEach((cells, i) => this._assertAddableCells(start + i, cells, `expand() column ${i}`, false));
    this._assertKnownIds(columns, 'expand()');
    // An options object is the same for every step: check it before any reel
    // exists. A function's answer is checked per step, before that step's reels.
    const anticipation = options.anticipation;
    if (typeof anticipation === 'object') assertAnticipationOptions(anticipation, 'expand() anticipation');
    const plan = planExpandSteps(columns, options.step, this._symbolsData, bufferStart, bufferEnd, start);
    this._spinController.resolveSpinMode(options.mode);

    const result: ExpandResult = {
      from: start,
      reelCount: start,
      steps: 0,
      symbols: this.getVisibleGrid(),
      wasSkipped: false,
    };
    if (columns.length === 0) return result;

    const signal = options.signal;
    // Lands the step in flight when the caller aborts. Never on a destroyed
    // set: the caller's own teardown may abort after destroying it.
    const slam = (): void => {
      if (!this._isDestroyed && this._spinController.isSpinning) this.slamStop();
    };
    // A set destroyed mid-step rejects that step's spin, and the `finally`
    // below runs on a torn-down set: let go of the caller's signal here.
    const onDestroyed = (): void => signal?.removeEventListener('abort', slam);
    if (signal) this._bus.on('destroyed', onDestroyed);
    this._expanding = true;
    let completed = false;
    // An expansion is a round of its own; its steps continue it.
    this._spinController.startRound();
    this._bus.emit('expand:start', { from: start, to: start + columns.length, steps: plan.length });
    try {
      for (let k = 0, index = 0; k < columns.length; index++) {
        // A hook may have started a nudge and not awaited it. Say so here,
        // not from inside the setResult() this step makes on its behalf.
        if (this._nudgesInFlight > 0) {
          throw new Error(
            'expand(): a nudge() is still running as the next step starts. Await the ' +
              'nudge() promise inside the onStepAdded / onStepLanded hook that started it.',
          );
        }
        const fastForward = signal?.aborted === true;
        const count = fastForward ? columns.length - k : plan[index];
        const from = this._reels.length;
        const step: ExpandStep = { index, from, count, reelCount: from + count, fastForward };
        // The step's tease is decided before its reels exist, so a bad answer
        // from an `anticipation` function throws on the board as it stands.
        const tease = fastForward ? false : typeof anticipation === 'function' ? anticipation(step) : anticipation;
        if (typeof anticipation === 'function' && typeof tease === 'object') {
          assertAnticipationOptions(tease, `expand() anticipation for step ${index}`);
        }
        // Reels are added at the spin-time geometry; a MultiWays reel takes
        // its landed shape from the step's setShape() like any other reel.
        this._expandStepPending = true;
        this._addReels(
          count,
          this._isMultiWaysSlot ? {} : { visibleCells: shapes.slice(k, k + count) },
          (i) => `expand() column ${k + i}`,
        );
        this._bus.emit('expand:stepAdded', step);
        await options.onStepAdded?.(step);

        const held = Array.from({ length: from }, (_, i) => i);
        // Everything below was validated up front, so nothing should throw
        // between starting the spin and handing it its result. If something
        // does, abort the spin rather than leave the new reels spinning.
        const failsafe = new AbortController();
        const spinDone = this._spinController.spin(
          { holdReels: held, mode: options.mode, signal: failsafe.signal },
          { continueRound: true, stagger: 'spinning' },
        );
        try {
          if (this._isMultiWaysSlot) {
            this.setShape(this._reels.map((r, i) => (i < from ? r.visibleCells : shapes[k + i - from])));
          }
          if (tease) {
            this.setAnticipation(Array.from({ length: count }, (_, i) => from + i), tease === true ? 0 : tease);
          }
          // Held columns are never read; the board's own targets keep the grid
          // valid for the big-symbol coordinator and the pin overlay.
          this.setResult([...this.getTargets().slice(0, from), ...(columns.slice(k, k + count) as ColumnTarget<Id>[])]);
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
        this._expandStepPending = false;

        if (spun.wasSkipped || fastForward || signal?.aborted) result.wasSkipped = true;
        const landed: ExpandStepLanded = { ...step, result: spun };
        this._bus.emit('expand:stepLanded', landed);
        await options.onStepLanded?.(landed);
        result.steps++;
        k += count;
      }
      completed = true;
    } finally {
      this._bus.off('destroyed', onDestroyed);
      this._expanding = false;
      this._expandStepPending = false;
      // A press during the last step's `onStepLanded` has no step left to land.
      this._spinController.clearCarriedSkip();
      if (!completed) this._bus.emit('expand:end', 'failed');
    }
    result.reelCount = this._reels.length;
    result.symbols = this.getVisibleGrid();
    this._bus.emit('expand:complete', result);
    this._bus.emit('expand:end', 'complete');
    return result;
  }

  /**
   * `true` while `expand()` runs, from `expand:start` on: the `spin:*` events
   * a step fires are an expansion step's, not a new round's. It is `false`
   * again by `expand:complete` and `expand:end`, so a listener there can
   * start the next round.
   */
  get isExpanding(): boolean {
    return this._expanding;
  }

  /** `addReels()` without the idle guard, for `expand()`, which names its columns. */
  private _addReels(
    count: number,
    options: AddReelsOptions,
    label: (k: number) => string = (k) => `addReels: reel ${k}`,
  ): Reel[] {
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
    const last = this._baseCells[this._baseCells.length - 1];
    const lastCells = last.cells + this._addedRows - last.rows;
    const cellsFor = (k: number): number =>
      cellsOption === undefined
        ? this._isMultiWaysSlot
          ? this._multiwaysMaxCells
          : lastCells
        : typeof cellsOption === 'number'
          ? cellsOption
          : (cellsOption as readonly number[])[k];
    const from = this._reels.length;
    for (let k = 0; k < count; k++) this._assertAddableCells(from + k, cellsFor(k), label(k));
    const seeds = options.initialFrame as ColumnTarget[] | undefined;
    if (seeds) {
      assertColumnTargets(seeds, 'addReels initialFrame');
      if (seeds.length !== count) {
        throw new RangeError(`addReels: initialFrame has ${seeds.length} columns for ${count} new reels.`);
      }
      const columnKeys = V1_OPTION_KEYS['initialFrame() / setResult() column'];
      seeds.forEach((seed, k) => assertNoV1Keys(seed, columnKeys, `addReels initialFrame column ${k}`));
      const b = this._reels[0];
      assertBufferCountsInRange(
        seeds,
        seeds.map(() => b.bufferStart),
        seeds.map(() => b.bufferEnd),
        'addReels initialFrame',
      );
      // Checked here, not left to the reel being built: a throw half-way
      // through the loop below would leave the set with some of its reels.
      this._assertKnownIds(seeds, 'addReels initialFrame');
    }
    // Seeded the way a landing places a result: a big symbol gets its whole
    // block, and one that does not fit on the new reels throws here.
    const placed = seeds
      ? this._spinController.coordinateBoard(
          seeds,
          (k) => (this._isMultiWaysSlot ? this._multiwaysMaxCells : cellsFor(k)),
          'land',
        )
      : undefined;

    const total = from + count;
    const tallest = this._tallestExtent();
    const added: Reel[] = [];
    for (let k = 0; k < count; k++) {
      const reelIndex = from + k;
      // MultiWays reels share one spin-time geometry and reshape at land.
      const cells = this._isMultiWaysSlot ? this._multiwaysMaxCells : cellsFor(k);
      const extent = this._reelFactory.extentFor(reelIndex, cells);
      const reel = this._reelFactory.create(reelIndex, cells, extent, total, placed?.[k], tallest);
      // A curve set at runtime is the board's curve now, not the builder's. A
      // per-reel one covers the reels it named; past its end, its last entry.
      const curve = this._runtimeCurve;
      if (curve !== null) reel.setCurve(Array.isArray(curve) ? curve[Math.min(reelIndex, curve.length - 1)] : curve);
      this._wireCrossReelResolver(reel);
      this._wireListenerErrors(reel);
      this._spinController.attachReel(reel);
      this._reels.push(reel);
      added.push(reel);
    }
    this._afterBoardChange();
    this._spinController.onReelsAdded(from);
    if (this._isMultiWaysSlot && cellsOption !== undefined) {
      for (let k = 0; k < count; k++) this._spinController.reshapeReel(from + k, cellsFor(k));
    }
    // A shape `setShape()` recorded for the next landing names every reel the
    // board had then. The new reels land at the shape they have now.
    if (this._targetShape) this._targetShape.push(...added.map((r) => r.visibleCells));
    this._baseCells.push(...added.map((r) => ({ cells: r.visibleCells, cellMain: r.cellMain, rows: this._addedRows })));
    this._bus.emit('reels:added', { from, count });
    return added;
  }

  /** Throw on an id no symbol is registered under, before anything is built from it. */
  private _assertKnownIds(columns: readonly ColumnTarget[], context: string): void {
    columns.forEach((column, i) => {
      for (const id of [...(column.bufferStart ?? []), ...column.visible, ...(column.bufferEnd ?? [])]) {
        if (id !== undefined && !Object.prototype.hasOwnProperty.call(this._symbolsData, id)) {
          throw new Error(
            `${context} column ${i}: symbol '${id}' is not registered. Register it with builder.symbols(...).`,
          );
        }
      }
    });
  }

  /**
   * Validate the visible-cell count of a reel about to be added at
   * `reelIndex`. `height: false` leaves out the check against the board's
   * tallest reel, for a column whose step may come after an `addRows()`.
   */
  private _assertAddableCells(reelIndex: number, cells: number, context: string, height = true): void {
    if (!Number.isInteger(cells) || cells < 1) {
      throw new RangeError(`${context}: a reel needs a whole number of visible cells, at least 1 (got ${String(cells)}).`);
    }
    if (this._isMultiWaysSlot) {
      if (cells < this._multiwaysMinCells || cells > this._multiwaysMaxCells) {
        throw new RangeError(
          `${context}: ${cells} cells is outside multiways [${this._multiwaysMinCells}, ${this._multiwaysMaxCells}].`,
        );
      }
      return;
    }
    if (!height) return;
    const extent = this._reelFactory.extentFor(reelIndex, cells);
    const tallest = this._tallestExtent();
    // A float tolerance: extents are sums of cell sizes and gaps.
    if (extent > tallest + 1e-6) {
      throw new RangeError(
        `${context}: ${cells} cells (${extent}px) is taller than the board's tallest reel ` +
          `(${tallest}px). Grow the board first with addRows(), between expand() steps in onStepLanded.`,
      );
    }
  }

  /** The board's tallest strip as it is now, which the viewport's main extent is sized to. */
  private _tallestExtent(): number {
    if (this._isMultiWaysSlot) return this._multiwaysReelExtent;
    let tallest = 0;
    for (const reel of this._reels) tallest = Math.max(tallest, reel.extent);
    return tallest;
  }

  /**
   * Re-sync everything sized from the board, after its reel count or its rows
   * changed: each reel's count and place, the viewport, the mask, the pool.
   */
  private _afterBoardChange(): void {
    const total = this._reels.length;
    const tallest = this._tallestExtent();
    const rects = this._reels.map((reel, i) => {
      reel.setReelCount(total);
      reel.setMainOffset(this._reelFactory.mainOffset(reel.extent, tallest));
      return this._reelFactory.maskRect(i, reel.extent, tallest);
    });
    const size = this._reelFactory.viewportSize(total, tallest);
    this._viewport.updateMaskSize(size.width, size.height, rects);
    this._symbolFactory.setCapacityPerKey(this._reelFactory.poolCapacity(this._reels));
  }

  // ─── MultiWays API ─────────────────────────────────────────

  /**
   * MultiWays: record the cell count each reel should land on this spin. The
   * AdjustPhase between SPIN and STOP will reshape reels (resize symbols,
   * reshape motion) before the stop sequence runs.
   *
   * Must be called between `spin()` and `setResult()`. The shape stays in
   * effect for the current spin only. call again on every spin.
   *
   * Throws if:
   *  - this slot was not built with `.multiways(...)`
   *  - `cellsPerReel.length !== reelCount`
   *  - any entry falls outside `[multiways.minCells, multiways.maxCells]`
   */
  setShape(cellsPerReel: number[]): void {
    this._assertNoNudgeInFlight('setShape');
    if (!this._isMultiWaysSlot) {
      throw new Error('setShape(): slot was not built with .multiways(...). call ReelSetBuilder.multiways() first.');
    }
    if (this._resultSetForCurrentSpin) {
      throw new Error(
        'setShape(): must be called BEFORE setResult() in the current spin. ' +
        'Calling setShape after setResult corrupts the cached frames (pins were ' +
        'overlaid at their pre-migration cells). Reorder: spin() → setShape() → setResult().',
      );
    }
    if (cellsPerReel.length !== this._reels.length) {
      throw new Error(
        `setShape(): cellsPerReel length ${cellsPerReel.length} must equal reelCount ${this._reels.length}.`,
      );
    }
    for (let i = 0; i < cellsPerReel.length; i++) {
      const r = cellsPerReel[i];
      if (r < this._multiwaysMinCells || r > this._multiwaysMaxCells) {
        throw new Error(
          `setShape(): cellsPerReel[${i}] = ${r} out of range [${this._multiwaysMinCells}, ${this._multiwaysMaxCells}].`,
        );
      }
    }
    // Fast-path: if the requested shape matches the current shape per-reel,
    // there's nothing to do. Avoids spurious `shape:changed` events and
    // pointless migration loops in defensive callers that always invoke
    // `setShape` per spin even when the shape didn't actually change.
    let isUnchanged = true;
    for (let i = 0; i < this._reels.length; i++) {
      if (this._reels[i].visibleCells !== cellsPerReel[i]) {
        isUnchanged = false;
        break;
      }
    }
    if (isUnchanged) {
      return;
    }

    this._targetShape = [...cellsPerReel];
    this._bus.emit('shape:changed', [...cellsPerReel]);

    // Migrate pins to their post-reshape cells EAGERLY. before any
    // `setResult` overlay or frame build runs. Otherwise a pin at cell=4
    // on a 7-cell reel is silently dropped when setResult overlays it onto
    // a 3-cell grid (cell 4 is out of bounds for the new shape).
    //
    // AdjustPhase later commits the geometry; the pin map is already at
    // the post-migration cells by then, so AdjustPhase only refreshes the
    // overlays.
    for (let i = 0; i < this._reels.length; i++) {
      this._migratePinsForReel(i, cellsPerReel[i]);
    }
  }

  /** Wired internally by SpinController. Consumers do not call this directly. */
  private peekTargetShape(): number[] | null {
    return this._targetShape;
  }

  /** Wired internally by SpinController. Consumers do not call this directly. */
  private clearTargetShape(): void {
    this._targetShape = null;
  }

  /**
   * Resolved grid, with all OCCUPIED cells (same-reel and cross-reel)
   * replaced by their anchor's symbol id. A 2×2 bonus reads as four
   * `'bonus'` cells.
   *
   * Equivalent to `reelSet.reels.map(r => r.getVisibleSymbols())` because
   * each reel has a cross-reel resolver wired in by ReelSet's constructor.
   * the per-reel surface and the grid surface are the same.
   */
  getVisibleGrid(): Id[][] {
    return this._reels.map((r) => r.getVisibleSymbols()) as Id[][];
  }

  /**
   * The whole board as `ColumnTarget[]` -- buffers included, big-symbol
   * anchors at their true positions, so it can be handed straight back:
   * `reelSet.setResult(reelSet.getTargets())` reproduces what is on screen.
   *
   * `getVisibleGrid()` cannot do that, and its `string[][]` type says so. It
   * reports the visible window only, so a block anchored in `bufferStart`
   * with just its tail showing reads as that id at visible cell 0; replaying
   * that re-anchors the block there and it expands over the cells below.
   * Use `getVisibleGrid()` to read the board for win logic, and this to
   * capture and replay one.
   */
  getTargets(): ColumnTarget<Id>[] {
    return this._reels.map((r) => r.getTarget()) as ColumnTarget<Id>[];
  }

  /**
   * Footprint of the symbol at `(reel, cell)`.
   *
   *   - 1×1 symbols: `{ anchor: { reel, cell }, size: { reels: 1, cells: 1 } }`.
   *   - Big symbols: returns the anchor cell and block size.
   *   - OCCUPIED cells: resolves transparently to the anchor.
   *
   * Useful for win presenters that need to highlight a whole NxM block.
   */
  getSymbolFootprint(
    reel: number,
    cell: number,
  ): { anchor: { reel: number; cell: number }; size: { reels: number; cells: number } } {
    if (reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`getSymbolFootprint: reel ${reel} out of range [0, ${this._reels.length})`);
    }
    const target = this._reels[reel];
    if (cell < 0 || cell >= target.visibleCells) {
      throw new RangeError(`getSymbolFootprint: cell ${cell} out of range [0, ${target.visibleCells})`);
    }

    // Resolve OCCUPIED -> anchor cell on this reel. Cross-reel OCCUPIED
    // requires walking left to find the anchoring reel with size.reels > the
    // distance back to it.
    const anchorCell = target.getAnchorCell(cell);
    const anchorSym = target.getSymbolAt(cell);
    const meta = this._symbolsData[anchorSym.symbolId];
    const size = meta?.size && (meta.size.reels > 1 || meta.size.cells > 1)
      ? meta.size
      : { reels: 1, cells: 1 };

    // Resolve cross-reel anchor column: if the anchor symbol on THIS reel
    // is itself an OCCUPIED stub painted by a big symbol on a leftward
    // reel, walk left until we find a column where the cell matches a big
    // symbol whose width covers our column.
    let anchorReelIndex = reel;
    for (let c = reel - 1; c >= 0; c--) {
      const leftReel = this._reels[c];
      if (anchorCell >= leftReel.visibleCells) break;
      const leftAnchorCell = leftReel.getAnchorCell(anchorCell);
      const leftSym = leftReel.getSymbolAt(anchorCell);
      const leftMeta = this._symbolsData[leftSym.symbolId];
      if (leftMeta?.size && leftMeta.size.reels > reel - c) {
        anchorReelIndex = c;
        return {
          anchor: { reel: anchorReelIndex, cell: leftAnchorCell },
          size: leftMeta.size,
        };
      }
    }

    return { anchor: { reel: anchorReelIndex, cell: anchorCell }, size };
  }

  /**
   * Pixel rectangle covering a big symbol's whole `N×M` block, in
   * ReelSet-local coordinates. Returns the anchor cell's bounds for 1×1
   * symbols. Pass any cell of a block. anchor or non-anchor. and you
   * get the same rect.
   *
   * Useful for win presenters drawing an outline around a whole bonus, or
   * any overlay aligned to the visible footprint of a big symbol:
   *
   * ```ts
   * const rect = reelSet.getBlockBounds(2, 1);
   * gfx.rect(rect.x, rect.y, rect.width, rect.height)
   *    .stroke({ color: 0xff6b35, width: 4 });
   * reelSet.addChild(gfx);
   * ```
   *
   * For 1×1 cells this is equivalent to `getCellBounds(reel, cell)`. For
   * big-symbol cells it multiplies width/height by the block size and
   * starts from the anchor cell's bounds.
   */
  getBlockBounds(reel: number, cell: number): CellBounds {
    const fp = this.getSymbolFootprint(reel, cell);
    const anchorReel = this._reels[fp.anchor.reel];
    const axis = anchorReel.axis;
    const slotPitch = anchorReel.motion.slotPitch;
    // `size.reels` spans the CROSS axis and `size.cells` the MAIN axis in
    // every orientation (ADR 016 section 6.7). The screen width and height
    // they map to therefore INVERT under horizontal, even though this
    // method's name and return shape do not move.
    const blockCross =
      fp.size.reels * anchorReel.cellCross + (fp.size.reels - 1) * anchorReel.crossGap;
    const blockMain =
      fp.size.cells * anchorReel.cellMain + (fp.size.cells - 1) * anchorReel.mainGap;

    // For anchors that sit in bufferStart (`fp.anchor.cell < 0`), the block
    // extends outside the visible window at the start edge. Coordinates are
    // derived directly from the cell offset (negative values land before
    // visible cell 0). The returned rect is the FULL block footprint,
    // including the clipped-by-mask portion. consumers drawing overlays can
    // intersect with the visible viewport themselves if they need a clipped
    // rect.
    const anchorCellOffset = fp.anchor.cell; // may be negative
    // Same treatment as `getCellBounds`, over the block's full main extent:
    // project its two main-axis edges and take the bounding box. `scaleAt` on
    // the near edge sets the cross extent, which is the widest the block gets.
    // a block spanning several cells tapers, and one rect cannot say "taper".
    const curve = anchorReel.curve;
    const flatMain = anchorCellOffset * slotPitch;
    const curvedMain = curve ? curve.mapMain(flatMain) : flatMain;
    const curvedBlockMain = curve
      ? curve.mapMain(flatMain + blockMain) - curvedMain
      : blockMain;
    const crossScale = curve ? curve.scaleAt(flatMain) : 1;
    const origin = axis.toScreen(
      axis.getCross(anchorReel.container) + (blockCross * (1 - crossScale)) / 2,
      anchorReel.mainOffset + curvedMain,
    );
    const size = axis.toScreen(blockCross * crossScale, curvedBlockMain);
    return {
      x: this._viewport.x + origin.x,
      y: this._viewport.y + origin.y,
      width: size.x,
      height: size.y,
    };
  }

  /**
   * The mode of the spin running now, or of the last one: `'standard'` or
   * `'cascade'` (a cascade refill counts as `'cascade'`). What a sound cue
   * reads to stay quiet on a tumble.
   */
  get spinMode(): 'standard' | 'cascade' {
    return this._spinController.currentSpinMode;
  }

  // ─── Speed API ────────────────────────────────────────────

  /** Speed profile manager. */
  get speed(): SpeedManager {
    return this._speedManager;
  }

  /**
   * Change speed and emit `speed:changed`.
   *
   * By default the round in flight finishes on the profile it started with
   * and the next `spin()` takes the new one. With `{ live: true }` the round
   * in flight moves too: every phase still to come runs on the new profile,
   * and the running ones retime what they have left (the stagger waits, the
   * ramp, the spin speed, the bounce, a tumble's fall and drop-in). That is
   * the turbo button a player presses mid-spin.
   *
   * Which direction is allowed is the game's call. To keep turbo once it is
   * pressed, change speed live only towards turbo, and change back without
   * `live`.
   *
   * @example
   * ```ts
   * turbo.on('pointerdown', () => reelSet.setSpeed('turbo', { live: true }));
   * turbo.on('pointerup', () => reelSet.setSpeed('normal')); // from the next spin
   * ```
   */
  setSpeed(name: string, options: { live?: boolean } = {}): void {
    const { previous, current } = this._speedManager.set(name);
    if (options.live) this._spinController.respeed(current);
    this._bus.emit('speed:changed', current, previous);
    // Tell the spin controller this was a user-driven change (not the
    // internal `skip()` boost), so the next `spin()`'s restore path
    // leaves the choice alone even if the name happens to match the
    // value we boosted into.
    this._spinController.notifyManualSpeedChange();
  }

  // ─── Clock API ────────────────────────────────────────────

  /**
   * The set's clock: the one time source its strips, tweens and waits run
   * on. Hand a tween made with another gsap reference to `clock.adopt()` to
   * put it on the set's time too.
   */
  get clock(): ReelClock {
    return this._clock;
  }

  /** Whether {@link pause} stopped the set's time. */
  get isPaused(): boolean {
    return this._clock.paused;
  }

  /**
   * Stop the set's time. The strips, every tween on the set's gsap and every
   * wait (stop stagger, tumble holds, win presentation pauses, the
   * `timeoutMs` watchdog) hold where they are until {@link resume}. A round
   * in flight stays in flight; `setResult()` and `skip()` still work and
   * take effect on resume. Emits `clock:changed`; does nothing when the set
   * is already paused.
   *
   * @example
   * ```ts
   * document.addEventListener('visibilitychange', () => {
   *   if (document.hidden) reelSet.pause();
   *   else reelSet.resume();
   * });
   * ```
   */
  pause(): void {
    this._clock.pause();
  }

  /** Start the set's time again after {@link pause}. Emits `clock:changed`. */
  resume(): void {
    this._clock.resume();
  }

  /**
   * How fast the set's time runs: `1` is normal, `0.25` slow motion, `2`
   * double. Applies at once, to the round in flight too. Must be a finite
   * number above zero; use {@link pause} to stop time. Emits `clock:changed`.
   */
  get timeScale(): number {
    return this._clock.timeScale;
  }

  set timeScale(value: number) {
    this._clock.setTimeScale(value);
  }

  // ─── Spotlight API ────────────────────────────────────────

  get spotlight(): SymbolSpotlight {
    return this._spotlight;
  }

  /**
   * Draw the symbols at these positions above every other symbol in the set,
   * and above the mask, until the returned function is called. The bare
   * promotion the spotlight does as one step of a bigger presentation: no
   * dim, no `playWin()`, nothing to await.
   *
   * Unlike `spotlight.show()` this does not reparent. the views are attached
   * to `viewport.promotedLayer`, which changes render order only, so their
   * transforms are untouched and there is no stale-parent hazard when the
   * symbol pool recycles an instance.
   *
   * The promotion covers the symbol INSTANCES currently at those positions.
   * A swap under a promoted symbol - a spin, a cascade, a `setResult` - hands
   * the cell a different instance, and that symbol's promotion ends with it:
   * the raised view goes back to the pool, so leaving it attached would raise
   * whatever cell the pool hands it to next. Promote at rest, or re-promote
   * after the swap. The release stays safe to call either way, and calling it
   * twice is a no-op.
   *
   * For the board-level equivalent - promote a whole cell, surviving swaps -
   * see `BoardGrid.lift`.
   *
   * @example
   * ```ts
   * const drop = reelSet.promote([{ reelIndex: 2, cellIndex: 1 }]);
   * await reelSet.getReel(2).getSymbolAt(1).playWin();
   * drop();
   * ```
   */
  promote(positions: SymbolPosition[]): () => void {
    const layer = this._viewport.promotedLayer;
    const raised: { reel: Reel; cell: number; symbol: ReelSymbol }[] = [];
    const seen = new Set<string>();
    for (const pos of positions) {
      const reel = this._reels[pos.reelIndex];
      if (!reel) {
        throw new RangeError(
          `promote(): reel ${pos.reelIndex} out of range [0, ${this._reels.length}).`,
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
      for (const reel of this._reels) reel.syncSymbolLayer();
    };
  }

  /** Symbol views currently raised by {@link promote}. Debug / assertion surface. */
  get promotedViews(): readonly Container[] {
    return this._viewport.promotedLayer.renderLayerChildren as readonly Container[];
  }

  // ─── Curve API ────────────────────────────────────────────

  /**
   * Re-curve the whole set at runtime, the same way `builder.curve(...)` does
   * at build time. Takes effect immediately on reels at rest and on the next
   * frame for reels in motion.
   *
   * Mostly a tuning affordance: dial the curvature live against the real art
   * instead of rebuilding the set on every guess. Pass `0` to flatten. Reels
   * `addReels()` adds later take this curve too (a per-reel one's last entry
   * past its end).
   *
   * @param curve one value for every reel, or one entry per reel (length must
   *   equal the reel count).
   *
   * @example
   * reelSet.setCurve(0.4);
   * reelSet.setCurve([0.2, 0.35, 0.5, 0.35, 0.2]);
   */
  setCurve(curve: ReelCurveInput | ReelCurveInput[]): void {
    if (Array.isArray(curve) && curve.length !== this._reels.length) {
      throw new Error(
        `setCurve(): per-reel array length (${curve.length}) must equal the reel count (${this._reels.length}).`,
      );
    }
    for (let i = 0; i < this._reels.length; i++) {
      this._reels[i].setCurve(Array.isArray(curve) ? curve[i] : curve);
    }
    this._runtimeCurve = Array.isArray(curve) ? [...curve] : curve;
  }

  // ─── Random symbol pools ──────────────────────────────────

  /**
   * Control over what the engine may draw when it fills a cell the game
   * did not name: the strip streaming past during a spin, and the buffer
   * cells parked either side of the visible window.
   *
   * ```ts
   * reelSet.randomSymbols.set({ exclude: ['EMPTY'] });
   * reelSet.randomSymbols.set({ weights: { WILD: 40 } }, { reel: 2 });
   * reelSet.randomSymbols.set({ exclude: ['COIN'] }, { slots: 'buffer' });
   * ```
   *
   * Build-time equivalent: `builder.randomSymbols(pool, scope)`.
   */
  get randomSymbols(): RandomSymbolControl {
    return this._frameBuilder.randomProvider;
  }

  // ─── Reel access ──────────────────────────────────────────

  /** Get all reels. */
  get reels(): readonly Reel[] {
    return this._reels;
  }

  /** Get a reel by index. */
  getReel(index: number): Reel {
    return this._reels[index];
  }

  /**
   * Returns the bounding box of a visible grid cell in ReelSet-local
   * coordinates (i.e. relative to this Container, before any parent
   * transforms). Row 0 is the top visible cell.
   *
   * Use this to place payline graphics, hit areas, or debug overlays
   * that must align with a specific symbol cell:
   *
   * ```ts
   * const b = reelSet.getCellBounds(2, 1);
   * gfx.rect(b.x, b.y, b.width, b.height).stroke({ color: 0xff6b35 });
   * reelSet.addChild(gfx);
   * ```
   *
   * To convert to stage / global coordinates use PixiJS:
   * ```ts
   * const global = reelSet.toGlobal({ x: b.x, y: b.y });
   * ```
   */
  getCellBounds(reel: number, cell: number): CellBounds {
    if (reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`getCellBounds: reel ${reel} out of range [0, ${this._reels.length})`);
    }
    const target = this._reels[reel];
    if (cell < 0 || cell >= target.visibleCells) {
      throw new RangeError(`getCellBounds: cell ${cell} out of range [0, ${target.visibleCells})`);
    }
    // Project the cell's cross (reel marching) + main (cell along the strip)
    // coordinates to screen. For vertical this is (x = column, y = mainOffset +
    // cell * pitch), unchanged; for horizontal the axes swap.
    const axis = target.axis;
    // A curved reel bends the cell away from where the flat arithmetic puts
    // it and resizes it, so paylines and overlays have to be measured through
    // the same map the symbols were placed with. Flat reels take the `?:`
    // fallbacks and come out at exactly the pre-curve numbers.
    const flatMain = cell * target.motion.slotPitch;
    const origin = axis.toScreen(
      axis.getCross(target.container),
      axis.getMain(target.container) + flatMain,
    );
    const flat = axis.toScreen(target.cellCross, target.cellMain);
    // A projected cell is a TRAPEZOID and `CellBounds` is a rectangle, so the
    // honest answer is the quad's bounding box: the smallest axis-aligned rect
    // that still contains the whole cell. A payline drawn through its centre
    // tracks the curve; an outline drawn on it is a hair loose on the narrow
    // edge, which is the price of the shape not being a rectangle any more.
    const quad = target.curve?.quadFor(flatMain);
    if (!quad) {
      return {
        x: this._viewport.x + origin.x,
        y: this._viewport.y + origin.y,
        width: flat.x,
        height: flat.y,
      };
    }
    const minX = Math.min(quad.x0, quad.x1, quad.x2, quad.x3);
    const maxX = Math.max(quad.x0, quad.x1, quad.x2, quad.x3);
    const minY = Math.min(quad.y0, quad.y1, quad.y2, quad.y3);
    const maxY = Math.max(quad.y0, quad.y1, quad.y2, quad.y3);
    return {
      x: this._viewport.x + origin.x + minX,
      y: this._viewport.y + origin.y + minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  /**
   * The four corners of a visible cell as the drum actually draws it, in
   * ReelSet-local pixels, clockwise from top-left. `null` when the reel is
   * flat, in which case {@link ReelSet.getCellBounds} already describes it
   * exactly.
   *
   * `getCellBounds` has to return a rectangle, so on a curved reel it widens
   * to the trapezoid's bounding box. Use this instead to draw anything that
   * should sit ON the curve rather than around it - a cell outline, a payline
   * that follows the bend, a debug overlay.
   *
   * @example
   * const q = reelSet.getCellQuad(2, 0);
   * if (q) gfx.poly(q).stroke({ color: 0xff6b35 });
   */
  getCellQuad(reel: number, cell: number): { x: number; y: number }[] | null {
    if (reel < 0 || reel >= this._reels.length) {
      throw new RangeError(`getCellQuad: reel ${reel} out of range [0, ${this._reels.length})`);
    }
    const target = this._reels[reel];
    if (cell < 0 || cell >= target.visibleCells) {
      throw new RangeError(`getCellQuad: cell ${cell} out of range [0, ${target.visibleCells})`);
    }
    const flatMain = cell * target.motion.slotPitch;
    const quad = target.curve?.quadFor(flatMain);
    if (!quad) return null;
    const axis = target.axis;
    const origin = axis.toScreen(
      axis.getCross(target.container),
      axis.getMain(target.container) + flatMain,
    );
    // Quad corners are view-local; lift them into ReelSet space.
    const ox = this._viewport.x + origin.x;
    const oy = this._viewport.y + origin.y;
    return [
      { x: ox + quad.x0, y: oy + quad.y0 },
      { x: ox + quad.x1, y: oy + quad.y1 },
      { x: ox + quad.x2, y: oy + quad.y2 },
      { x: ox + quad.x3, y: oy + quad.y3 },
    ];
  }

  /** Get the viewport. */
  get viewport(): ReelViewport {
    return this._viewport;
  }

  // ─── Pins (persistent cell claims) ────────────────────────
  //
  // A `CellPin` claims a grid cell: the strip cannot overwrite it, and
  // `setResult()` overlays the pin's symbolId at that cell before the
  // stop sequence runs. Pins persist across spins according to their
  // `turns` field. See `CellPin` for the full semantics.

  /**
   * Pin a symbol to a grid cell. Applied immediately if the reel is idle;
   * applied at the next `setResult()` otherwise. Fires `pin:placed`.
   *
   * Passing the same `(reel, cell)` replaces the previous pin. The old one
   * is replaced silently (no `pin:expired` fires for replacement).
   *
   * Negative cells are rejected. Place buffer-cell anchors via `setResult()`
   * with `bufferStart` / `bufferEnd` on the column's `ColumnTarget`.
   *
   * At rest, a pin on a cell of a big symbol replaces the block: the block
   * goes and its other cells refill, so the pin shows at once. A block that
   * only shares the reel stays whole. A big symbol pinned at rest has to
   * fit, as in a landing.
   *
   * @example
   * // Sticky wild for 3 spins
   * reelSet.pin(2, 1, 'wild', { turns: 3 })
   *
   * // Hold & Win coin with a payout value
   * reelSet.pin(reel, cell, 'coin', { turns: 'permanent', payload: { value: 50 } })
   *
   * // Expanding wild: fill column for the current spin's evaluation only
   * for (let r = 0; r < 3; r++) reelSet.pin(2, r, 'wild', { turns: 'eval' })
   */
  pin(reel: number, cell: number, symbolId: Id, options?: CellPinOptions): CellPin {
    this._assertNoNudgeInFlight('pin');
    if (reel < 0 || reel >= this._reels.length) {
      throw new Error(`pin(): reel ${reel} out of range [0, ${this._reels.length})`);
    }
    const target = this._reels[reel];
    if (cell < 0 || cell >= target.visibleCells) {
      throw new Error(`pin(): cell ${cell} out of range [0, ${target.visibleCells})`);
    }
    // At rest the pin goes on the board now, so a big symbol that cannot fit
    // throws before the pin is recorded.
    if (!this._spinController.isSpinning) this._assertCellsFit([{ reel, cell, id: symbolId }]);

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
    if (this._pins.has(key)) {
      this._destroyPinOverlay(key);
    }
    this._pins.set(key, pin);

    if (!this._spinController.isSpinning) {
      // Reel is idle: apply the pin visually on the reel itself so
      // `getVisibleSymbols()` matches what `pins` reports.
      this._applyPinVisually(reel, cell, symbolId);
    } else {
      // Mid-spin: create an overlay so the pinned symbol is visible
      // immediately even while the reel scrolls.
      this._ensurePinOverlay(pin);
    }

    this._bus.emit('pin:placed', pin);
    return pin;
  }

  /**
   * Remove a pin at `(reel, cell)`. If no pin exists at that cell, this is a
   * no-op. Fires `pin:expired` with reason `'explicit'`.
   */
  unpin(reel: number, cell: number): void {
    const key = pinKey(reel, cell);
    const pin = this._pins.get(key);
    if (!pin) return;
    this._pins.delete(key);
    this._destroyPinOverlay(key);
    this._bus.emit('pin:expired', pin, 'explicit');
  }

  /**
   * All active pins, keyed by `"reel:cell"`.
   *
   * Reads are safe at any time. during a spin the map reflects pins that
   * will apply to the NEXT `setResult()`, not the one already in flight.
   */
  get pins(): ReadonlyMap<string, CellPin> {
    return this._pins;
  }

  /** Convenience: get the pin at `(reel, cell)` or `undefined`. */
  getPin(reel: number, cell: number): CellPin | undefined {
    return this._pins.get(pinKey(reel, cell));
  }

  /**
   * Move an existing pin from one cell to another. Animates a flight symbol
   * between the two cells, updates pin state atomically, and resolves when
   * the animation completes.
   *
   * This is the engine-native replacement for ghost sprites in walking-wild
   * recipes. The flight symbol is a pooled `ReelSymbol` acquired from the
   * factory, parented briefly to the viewport's `unmaskedContainer` so it
   * can travel across reel boundaries without being clipped.
   *
   * Constraints:
   *  - Only callable at rest (throws if `isSpinning === true`).
   *  - `to` must be within the grid; no pin may already exist there.
   *  - Calling with `from === to` is a no-op that still fires `pin:moved`.
   *
   * @example
   * // Walking wild. move the pinned wild one column left each spin
   * reelSet.events.on('spin:complete', async () => {
   *   for (const pin of [...reelSet.pins.values()]) {
   *     if (pin.reel > 0) {
   *       await reelSet.movePin(
   *         { reel: pin.reel, cell: pin.cell },
   *         { reel: pin.reel - 1, cell: pin.cell },
   *       );
   *     } else {
   *       reelSet.unpin(pin.reel, pin.cell);
   *     }
   *   }
   * });
   */
  async movePin(
    from: CellCoord,
    to: CellCoord,
    opts?: MovePinOptions,
  ): Promise<void> {
    if (this._spinController.isSpinning) {
      throw new Error('movePin(): cannot move pin while spinning');
    }

    const fromKey = pinKey(from.reel, from.cell);
    const pin = this._pins.get(fromKey);
    if (!pin) {
      throw new Error(
        `movePin(): no pin at (${from.reel}, ${from.cell})`,
      );
    }

    // Validate `to` bounds (same rules as pin()).
    if (to.reel < 0 || to.reel >= this._reels.length) {
      throw new Error(
        `movePin(): to reel ${to.reel} out of range [0, ${this._reels.length})`,
      );
    }
    const toReel = this._reels[to.reel];
    if (to.cell < 0 || to.cell >= toReel.visibleCells) {
      throw new Error(
        `movePin(): to cell ${to.cell} out of range [0, ${toReel.visibleCells})`,
      );
    }

    // No-op self-move: still fire the event so callers can treat it uniformly.
    if (from.reel === to.reel && from.cell === to.cell) {
      this._bus.emit('pin:moved', pin, { reel: from.reel, cell: from.cell });
      return;
    }

    const toKey = pinKey(to.reel, to.cell);
    if (this._pins.has(toKey)) {
      throw new Error(
        `movePin(): a pin already exists at (${to.reel}, ${to.cell})`,
      );
    }

    // Update pin state first (atomic). The map now reflects the new position
    // immediately. any subsequent spin sees the pin at `to`.
    this._pins.delete(fromKey);
    const movedPin: CellPin = { ...pin, reel: to.reel, cell: to.cell, originCell: to.cell };
    this._pins.set(toKey, movedPin);

    // An overlay at the old cell (from a prior spin-interrupted state)
    // is no longer accurate. drop it; the flight symbol takes over.
    this._destroyPinOverlay(fromKey);

    // Gather viewport-local coordinates for both cells. The flight symbol
    // will be parented to `viewport.unmaskedContainer`, whose local space
    // matches `maskedContainer` (both sit at (0,0) inside viewport). so
    // `reel.container.x + symbol.view.x/y` gives us the right offset.
    const fromReel = this._reels[from.reel];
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
      this._pinOverlayCellMain(fromReel, from.cell, fromReel.motion.slotPitch),
    );
    const toPoint = toReel.axis.toScreen(
      toReel.axis.getCross(toReel.container),
      this._pinOverlayCellMain(toReel, to.cell, toReel.motion.slotPitch),
    );

    // Backfill the vacated cell with a filler. Takes effect immediately.
    // the vacated cell visually swaps to the backfill while the flight
    // symbol is still in motion.
    const backfill =
      opts?.backfill ?? this._frameBuilder.randomProvider.next('spinning', from.reel);
    this._placeCellsAtRest([{ reel: from.reel, cell: from.cell, id: backfill }]);

    // Spawn the flight symbol on the unmasked container so it renders above
    // the reels and can cross column boundaries.
    const flight = this._symbolFactory.acquire(pin.symbolId);
    flight.resize(fromReel.symbolWidth, fromReel.symbolHeight);
    flight.view.x = fromPoint.x;
    flight.view.y = fromPoint.y;
    this._viewport.unmaskedContainer.addChild(flight.view);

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
      this._reels[0].gsap.to(flight.view, {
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
    this._placeCellsAtRest([{ reel: to.reel, cell: to.cell, id: pin.symbolId }]);

    this._viewport.unmaskedContainer.removeChild(flight.view);
    this._symbolFactory.release(flight);

    this._bus.emit('pin:moved', movedPin, {
      reel: from.reel,
      cell: from.cell,
    });
  }

  // ─── Frame pipeline (strip generation) ────────────────────
  //
  // Exposes the runtime-mutable FrameBuilder middleware pipeline on ReelSet
  // so recipes can add/remove frame middleware after build. the entry
  // point for mode-specific strip changes (feature weights, mystery
  // injection, positional overrides) without a full rebuild.
  //
  // The internal machinery was already present on FrameBuilder; this is
  // pure exposure. no behaviour change for recipes that don't call it.

  /**
   * Runtime-mutable middleware pipeline for symbol-frame generation.
   *
   * @example
   * // Feature entry. swap to a middleware that injects more wilds
   * reelSet.frame.use(moreWildsMiddleware);
   *
   * // Feature exit
   * reelSet.frame.remove('more-wilds');
   */
  get frame(): FrameAPI {
    return this._frameAPI;
  }

  // ─── Lifecycle ────────────────────────────────────────────

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  destroy(): void {
    if (this._isDestroyed) return;
    this._isDestroyed = true;

    this._spotlight.destroy();
    this._spinController.destroy();

    for (const reel of this._reels) {
      reel.destroy();
    }
    this._clock.destroy();

    this._destroyAllPinOverlays();
    this._symbolFactory.destroy();
    this._viewport.destroy();
    this._pins.clear();
    this._bus.emit('destroyed');
    this._bus.removeAllListeners();

    super.destroy({ children: true });
  }

  // ─── Pin internals ────────────────────────────────────────

  /**
   * Overlay active pins onto `symbols`. Mutates the input in place; call
   * `_cloneTargets` first if the caller needs to keep the original
   * unmodified.
   */
  private _applyPinsToGrid(symbols: ColumnTarget[]): ColumnTarget[] {
    for (const pin of this._pins.values()) {
      const reel = symbols[pin.reel];
      if (!reel) continue;
      if (pin.cell < reel.visible.length) {
        reel.visible[pin.cell] = pin.symbolId;
      }
    }
    return symbols;
  }

  /**
   * Deep clone a `ColumnTarget[]` so the caller can mutate the result
   * without touching the original. Inner arrays are spread (one level deep);
   * cells are strings, so further depth is not needed.
   */
  private _cloneTargets(grid: ColumnTarget[]): ColumnTarget[] {
    return grid.map(cloneColumnTarget);
  }

  /** Pins on a given reel, in cell order. Used by AdjustPhase migration. */
  private _pinsOnReel(reelIndex: number): CellPin[] {
    const result: CellPin[] = [];
    for (const pin of this._pins.values()) {
      if (pin.reel === reelIndex) result.push(pin);
    }
    return result;
  }

  /**
   * MultiWays: relocate pins on a reel for a new visible-cell count. The new
   * cell is computed as `min(originCell, newCells - 1)`. clamped only when
   * the origin no longer fits. Returns the migrated pins so AdjustPhase
   * can build tween descriptors. Mutates the pins map in place.
   */
  private _migratePinsForReel(reelIndex: number, newCells: number): {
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
    const reelPins = this._pinsOnReel(reelIndex).sort((a, b) => a.cell - b.cell);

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
        this._pins.delete(fromKey);
        this._destroyPinOverlay(fromKey);
        this._bus.emit('pin:expired', pin, 'collision');
        continue;
      }
      occupied.add(target);

      const toKey = pinKey(pin.reel, target);
      this._pins.delete(fromKey);
      const moved: CellPin = { ...pin, cell: target, originCell: nextOriginCell };
      this._pins.set(toKey, moved);

      // Keep overlay map keyed by the new cell.
      const overlayEntry = this._pinOverlays.get(fromKey);
      if (overlayEntry) {
        this._pinOverlays.delete(fromKey);
        this._pinOverlays.set(toKey, { pin: moved, overlay: overlayEntry.overlay });
      }

      migrations.push({ pin: moved, fromCell, toCell: target, clamped });
      this._bus.emit('pin:migrated', moved, {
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
  private _pinOverlayCellMain(reel: Reel, cell: number, slotPitch: number): number {
    return reel.axis.getMain(reel.container) + cell * slotPitch;
  }

  /**
   * Apply a pin to the idle reel's visible display immediately. Used when
   * `pin()` is called while no spin is in flight. the grid updates right
   * away so `getVisibleSymbols()` reflects the pin.
   */
  private _applyPinVisually(reel: number, cell: number, symbolId: string): void {
    if (this._reels[reel].getVisibleSymbols()[cell] === symbolId) return; // already there
    this._placeCellsAtRest([{ reel, cell, id: symbolId }]);
  }

  /**
   * Put single cells on the board at rest (`pin()`, `movePin()`). The reels
   * they touch are replayed through the big-symbol coordinator, so a block
   * that shares a reel with an edited cell stays one block. A cell inside a
   * block takes the block's place: the block goes, and the rest of its cells
   * refill at random, so the cell shows its new symbol right away.
   */
  private _placeCellsAtRest(edits: readonly { reel: number; cell: number; id: string }[]): void {
    this._assertCellsFit(edits);
    const targets = this.getTargets();
    const touched = new Set<number>();
    for (const { reel, cell } of edits) {
      touched.add(reel);
      const { anchor, size } = this.getSymbolFootprint(reel, cell);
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
    const board = this._spinController.coordinateBoard(targets, (r) => this._reels[r].visibleCells, 'rest');
    for (const r of touched) this._reels[r].placeSymbols(board[r]);
  }

  /** A big symbol placed on the board at rest has to fit, as in a landing. */
  private _assertCellsFit(edits: readonly { reel: number; cell: number; id: string }[]): void {
    const placed = this._reels.map((reel) => ({ visible: new Array<string>(reel.visibleCells) }));
    for (const { reel, cell, id } of edits) setTargetSlot(placed[reel], cell, id);
    this._spinController.coordinateBoard(placed, (r) => this._reels[r].visibleCells, 'land');
  }

  /**
   * Fires on `spin:allLanded`. Destroys visual pin overlays (the actual reel
   * cells now show the pinned symbols via setResult overlay), then
   * decrements numeric-turns pins and expires pins that hit zero.
   */
  private _onSpinLanded(): void {
    // Overlays are only needed during spin motion. destroy them all.
    this._destroyAllPinOverlays();

    // An expansion step or a cascade refill is part of the round its first
    // spin started, not a round of its own: a 3-turn sticky wild must not lose
    // a turn per step. The refill ends here, so a spin started from a
    // `spin:complete` listener is a round again.
    const refill = this._refilling;
    this._refilling = false;
    if (this._pins.size === 0 || this._expanding || refill) return;

    const expired: CellPin[] = [];
    for (const pin of this._pins.values()) {
      if (typeof pin.turns === 'number') {
        // turns is readonly on the public interface; the engine owns the
        // mutation here. cast to the mutable internal representation.
        (pin as { turns: number }).turns -= 1;
        if (pin.turns <= 0) expired.push(pin);
      }
    }

    for (const pin of expired) {
      this._pins.delete(pinKey(pin.reel, pin.cell));
      this._bus.emit('pin:expired', pin, 'turns' as PinExpireReason);
    }
  }

  /**
   * Fires on `spin:start`. Clears every `'eval'` pin from the previous spin,
   * then creates a visual overlay for every remaining pin so its symbol
   * stays visible while the reel scrolls underneath.
   */
  private _onSpinStart(): void {
    // Fresh spin. setResult hasn't been called yet, so setShape() is
    // allowed again until setResult() flips this back.
    this._resultSetForCurrentSpin = false;

    // 'eval' pins last until the next ROUND; an expansion step or a cascade
    // refill continues one.
    if (this._pins.size > 0 && !this._expanding && !this._refilling) {
      const expired: CellPin[] = [];
      for (const pin of this._pins.values()) {
        if (pin.turns === 'eval') expired.push(pin);
      }

      for (const pin of expired) {
        this._pins.delete(pinKey(pin.reel, pin.cell));
        this._bus.emit('pin:expired', pin, 'eval' as PinExpireReason);
      }
    }

    // Create overlays for all remaining pins. The overlay is what the player
    // sees during the spin motion phase. the underlying reel cell scrolls
    // normally but is visually covered.
    for (const pin of this._pins.values()) {
      this._ensurePinOverlay(pin);
    }
  }

  /**
   * Create an overlay ReelSymbol for a pin in the viewport's unmasked
   * container. No-op if one already exists at that cell. Fires
   * `pin:overlayCreated` after the overlay is positioned and added to the
   * display list. that's the hook consumers use to drive animation state
   * (e.g. setting a Spine track).
   */
  private _ensurePinOverlay(pin: CellPin): void {
    const key = pinKey(pin.reel, pin.cell);
    if (this._pinOverlays.has(key)) return;

    const reel = this._reels[pin.reel];
    const overlay = this._symbolFactory.acquire(pin.symbolId);
    overlay.resize(reel.symbolWidth, reel.symbolHeight);
    // Viewport.unmaskedContainer sits at (0,0) inside the viewport. same
    // local space as maskedContainer. The reel's cross coordinate lives on
    // its container; the symbol view's main coordinate is reel-local, and
    // jagged layouts add the reel's mainOffset so overlays line up with the
    // actual cell.
    reel.axis.setCross(overlay.view, reel.axis.getCross(reel.container));
    reel.axis.setMain(
      overlay.view,
      this._pinOverlayCellMain(reel, pin.cell, reel.motion.slotPitch),
    );
    overlay.view.zIndex = ReelSet.PIN_OVERLAY_Z_INDEX;
    this._viewport.unmaskedContainer.addChild(overlay.view);
    this._pinOverlays.set(key, { pin, overlay });
    this._bus.emit('pin:overlayCreated', pin, overlay);
  }

  /**
   * Reposition + resize every pin overlay on the given reel.
   *
   * The engine calls this automatically after every MultiWays AdjustPhase
   * reshape (and from the skip path), so applications that just use
   * `setShape()` / `setResult()` never need to invoke it. **Call it
   * yourself only if** you mutate `Reel.symbolWidth`, `Reel.symbolHeight`,
   * or a pin's cell outside the normal MultiWays flow. e.g. a custom
   * mid-spin layout swap that bypasses `AdjustPhase`.
   *
   * No-op for reels with no active pin overlays.
   */
  refreshPinOverlaysForReel(reelIndex: number): void {
    const reel = this._reels[reelIndex];
    for (const [, entry] of this._pinOverlays) {
      if (entry.pin.reel !== reelIndex) continue;
      const { pin, overlay } = entry;
      overlay.resize(reel.symbolWidth, reel.symbolHeight);
      reel.axis.setCross(overlay.view, reel.axis.getCross(reel.container));
      reel.axis.setMain(
        overlay.view,
        this._pinOverlayCellMain(reel, pin.cell, reel.motion.slotPitch),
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
  private _buildPinOverlayTweens(
    reelIndex: number,
    targetCellMain: number,
  ): import('../spin/phases/AdjustPhase.js').PinOverlayTween[] {
    const reel = this._reels[reelIndex];
    const out: import('../spin/phases/AdjustPhase.js').PinOverlayTween[] = [];
    // The reel's OWN main gap, not symbolGap.y: under horizontal the strip
    // is spaced by the X gap (ADR 016 section 6.6).
    const newSlot = targetCellMain + reel.mainGap;
    for (const [, entry] of this._pinOverlays) {
      if (entry.pin.reel !== reelIndex) continue;
      const { pin, overlay } = entry;
      out.push({
        symbol: overlay,
        cellCross: reel.cellCross,
        oldCellMain: reel.cellMain,
        newCellMain: targetCellMain,
        fromMain: reel.axis.getMain(overlay.view),
        toMain: this._pinOverlayCellMain(reel, pin.cell, newSlot),
        cross: reel.axis.getCross(reel.container),
      });
    }
    return out;
  }

  /**
   * Destroy a single pin's overlay, if present. Fires
   * `pin:overlayDestroyed` BEFORE the overlay is released to the pool, so
   * consumers can stop animations / remove listeners on a still-valid
   * instance.
   */
  private _destroyPinOverlay(key: string): void {
    const entry = this._pinOverlays.get(key);
    if (!entry) return;
    const { pin, overlay } = entry;
    this._bus.emit('pin:overlayDestroyed', pin, overlay);
    this._viewport.unmaskedContainer.removeChild(overlay.view);
    this._symbolFactory.release(overlay);
    this._pinOverlays.delete(key);
  }

  /** Destroy every active pin overlay. Called on spin land and on destroy. */
  private _destroyAllPinOverlays(): void {
    const keys = [...this._pinOverlays.keys()];
    for (const key of keys) this._destroyPinOverlay(key);
  }
}
