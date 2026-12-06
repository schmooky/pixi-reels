import type { Ticker } from 'pixi.js';
import { OCCUPIED_SENTINEL, type Reel } from '../core/Reel.js';
import type {
  AnticipationCurve,
  AnticipationOptions,
  AnticipationProtect,
  AnticipationSegment,
  AnticipationCells,
  AnticipationSlowdown,
  AnticipationStagger,
  SkipContext,
  SkipMode,
  SkipOptions,
  SlamOptions,
  SpeedProfile,
  SpinOptions,
  SymbolData,
} from '../config/types.js';
import type { SpeedManager } from '../speed/SpeedManager.js';
import type { FrameBuilder } from '../frame/FrameBuilder.js';
import type { SpinResult, SkipInfo, SpinAbortCause } from '../events/ReelEvents.js';
import { skipContextOf } from '../events/ReelEvents.js';
import { EventEmitter } from '../events/EventEmitter.js';
import type { ReelSetEvents } from '../events/ReelEvents.js';
import { PhaseFactory } from './phases/PhaseFactory.js';
import type { SpinPhase, SpinPhaseConfig } from './phases/SpinPhase.js';
import type { PhaseCreateContext, ReelPhase } from './phases/ReelPhase.js';
import type { StartPhaseConfig } from './phases/StartPhase.js';
import type { StopPhaseConfig } from './phases/StopPhase.js';
import type { AnticipationPhaseConfig } from './phases/AnticipationPhase.js';
import type { AdjustPhaseConfig } from './phases/AdjustPhase.js';
import type { CascadeFallPhaseConfig } from './phases/CascadeFallPhase.js';
import type { CascadePlacePhaseConfig } from './phases/CascadePlacePhase.js';
import type { CascadeDropInPhaseConfig } from './phases/CascadeDropInPhase.js';
import type { SpinningMode } from './modes/SpinningMode.js';
import { StandardMode } from './modes/StandardMode.js';
import type { Disposable } from '../utils/Disposable.js';
import { TickerRef } from '../utils/TickerRef.js';
import { ReelClock } from '../utils/ReelClock.js';
import { DEFAULT_GSAP } from '../utils/gsap.js';
import { coordinateBigSymbols } from './bigSymbolBlocks.js';
import { noticeError, noticeWarn, noticeWarnOnce } from '../utils/notify.js';
import type { CellPin } from '../pins/CellPin.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import type { Cell } from '../cascade/tumbleAlgorithm.js';


/**
 * Reject nonsense inside a curve at the CALL, not three phases later.
 *
 * A curve is authored by trial and error, and every one of these failures is
 * silent otherwise: a negative speed runs the reel backwards through the tease,
 * a zero duration is a leg that does nothing (under a drive it assigns a target
 * and overwrites it the same tick), and a NaN puts NaN into `reel.speed` and
 * freezes the board with a clean console.
 */
function assertSegments(segments: AnticipationSegment[], where: string): void {
  segments.forEach((seg, i) => {
    const at = `${where} segment ${i}`;
    if (!seg || typeof seg !== 'object') {
      throw new Error(`setAnticipation(): ${at} is not a segment object.`);
    }
    if (!Number.isFinite(seg.speed) || seg.speed < 0) {
      throw new Error(
        `setAnticipation(): ${at} - \`speed\` must be a non-negative multiple of spinSpeed, ` +
          `got ${String(seg.speed)}.`,
      );
    }
    if (!Number.isFinite(seg.duration) || seg.duration <= 0) {
      throw new Error(
        `setAnticipation(): ${at} - \`duration\` must be a positive number of ms, ` +
          `got ${String(seg.duration)}.`,
      );
    }
    if (seg.hold != null && (!Number.isFinite(seg.hold) || seg.hold < 0)) {
      throw new Error(
        `setAnticipation(): ${at} - \`hold\` must be a non-negative number of ms, ` +
          `got ${String(seg.hold)}.`,
      );
    }
  });
}

/**
 * The checks an anticipation options object can take before any reel is
 * involved. `setAnticipation()` runs them, and `ReelSet.expand()` runs them
 * before it adds a reel, so a bad tease throws on an unchanged board.
 */
export function assertAnticipationOptions(opts: AnticipationOptions, context: string): void {
  // `slowdown` is sugar for a two-leg curve, so accepting both would mean
  // silently picking one. Say which one is redundant instead.
  if (opts.curve && opts.slowdown) {
    throw new Error(
      `${context}: pass either \`slowdown\` or \`curve\`, not both. \`slowdown\` is ` +
        'shorthand for a two-segment curve; express the whole tease in `curve`.',
    );
  }
  if (opts.cells != null && typeof opts.cells !== 'function' && !(opts.cells > 0)) {
    throw new Error(
      `${context}: \`cells\` must be a positive number of symbol pitches, got ${String(opts.cells)}.`,
    );
  }
  if (Array.isArray(opts.curve)) {
    if (opts.curve.length === 0) {
      throw new Error(`${context}: \`curve\` must have at least one segment.`);
    }
    assertSegments(opts.curve, '`curve`');
  }
}

/**
 * A travel anchor measures the FINAL leg, so a final leg that asks for speed
 * `0` can never reach it and the tease always falls through to its time
 * backstop. Legal, and the backstop is there precisely so it cannot hang - but
 * it means `cells` is doing nothing, which is worth saying out loud.
 */
function warnIfTravelUnreachable(
  segments: AnticipationSegment[],
  cells: AnticipationCells | null | undefined,
): void {
  if (cells == null) return;
  const last = segments[segments.length - 1];
  if (!last || last.speed > 0) return;
  noticeWarn(
    'anticipation-cells-unreachable',
    'setAnticipation(): the last curve segment holds at speed 0, so the `cells` travel ' +
      'target can never be reached and the tease will always end on its time backstop. ' +
      'Give the final leg a non-zero speed, or drop `cells`.',
  );
}

/**
 * MultiWays/big-symbol coordination hook injected by `ReelSet` into
 * `SpinController`. All callbacks are no-ops (and `isMultiWaysSlot=false`)
 * for non-MultiWays slots, so the standard chain is unchanged.
 */
export interface SpinControllerHooks {
  isMultiWaysSlot: boolean;
  symbolsData: Record<string, SymbolData>;
  /** Read pending MultiWays shape. Returns null when no shape is pending. */
  peekTargetShape(): number[] | null;
  /** Clear pending shape after AdjustPhase runs. */
  clearTargetShape(): void;
  /** The board as `ColumnTarget[]`, for putting it back when a round is voided. */
  boardTargets(): ColumnTarget[];
  /** Reel pixel-box height for MultiWays cell-height derivation. */
  multiwaysReelExtent: () => number;
  /** Reel-scoped pin lookup. Used to build AdjustPhase tween descriptors. */
  getPinsOnReel(reelIndex: number): CellPin[];
  /**
   * Migrate pins on a reel to a new visible-cell count, returning the
   * resulting moves. Mutates the pin map directly inside ReelSet.
   */
  migratePinsForReel(reelIndex: number, newCells: number): {
    pin: CellPin;
    fromCell: number;
    toCell: number;
    clamped: boolean;
  }[];
  /**
   * Reposition + resize every pin overlay on the given reel. Called after
   * AdjustPhase commits a MultiWays reshape so overlays move to their new
   * (post-migration) cell at the new cell size.
   */
  refreshPinOverlaysForReel(reelIndex: number): void;
  /**
   * Build AdjustPhase pin-overlay tween descriptors for a reel. one per
   * active pin overlay. Captures pre-reshape (current) Y/size from the
   * overlay and computes post-reshape target. Called BEFORE the reshape
   * commits so the "from" state reflects what's actually on screen.
   */
  buildPinOverlayTweens(
    reelIndex: number,
    targetCellMain: number,
  ): import('./phases/AdjustPhase.js').PinOverlayTween[];
}

/**
 * The conductor of a spin.
 *
 * A reel set has many moving parts; the `SpinController` is the single
 * brain that drives them in time. On `spin()` it walks every reel through
 * its phase state machine (`StartPhase` → `SpinPhase` → optional
 * `AnticipationPhase` → `StopPhase`), applies the per-reel staggered
 * delays from the `SpeedProfile`, and resolves a promise when the last
 * reel lands (or the spin is skipped).
 *
 * It does not draw anything. drawing lives on `Reel` and `ReelSymbol`.
 * It does not decide outcomes. that's `setResult(grid)` coming in from
 * your game code. Its one job is timing.
 *
 * Every interesting moment fires on the event bus:
 *   `spin:start`, `spin:allStarted`, `spin:stopping`, `spin:reelLanded`,
 *   `spin:allLanded`, `spin:complete`, `skip:requested`, `skip:completed`.
 */
/** A skip press with its options resolved: the mode decided, the profile looked up. */
interface ResolvedSkip {
  mode: SkipMode;
  speed: SpeedProfile | null;
  payload: unknown;
}

/** The context the engine's own slams hand to phases: abort, timeout, error recovery, `slamStop()`. */
const SLAM_CTX: SkipContext = { mode: 'slam' };

function skipInfo(reels: number[], partial: boolean, ctx: SkipContext): SkipInfo {
  return { reels, partial, ...skipContextOf(ctx) };
}

export class SpinController implements Disposable {
  private _reels: Reel[];
  private _speedManager: SpeedManager;
  private _frameBuilder: FrameBuilder;
  private _phaseFactory: PhaseFactory;
  private _events: EventEmitter<ReelSetEvents>;
  private _tickerRef: TickerRef;
  private _spinningMode: SpinningMode;
  private _defaultSpinMode: 'standard' | 'cascade';
  private _currentSpinMode: 'standard' | 'cascade' = 'standard';
  private _hooks: SpinControllerHooks;

  private _isSpinning = false;
  private _spinStartTime = 0;
  private _resultSymbols: ColumnTarget[] | null = null;
  private _anticipationReels: number[] = [];
  /**
   * How the START of each anticipation reel's slow-down is spaced. See
   * {@link setAnticipation}. `0` (or a single tease reel) reproduces the
   * legacy behaviour where every anticipation reel begins slowing at once.
   */
  private _anticipationStagger: AnticipationStagger = 0;
  /**
   * Progressive slow-down curve applied across the tease sequence, or `null`
   * for the flat default (every anticipation reel drops to the phase default
   * of 30% spin speed). See {@link setAnticipation}. Cleared per spin.
   */
  private _anticipationSlowdown: AnticipationSlowdown | null = null;
  /**
   * Explicit tease shape from `setAnticipation(reels, { curve })`, replacing
   * the built-in decelerate-then-hold. `null` for the legacy shape. Cleared
   * per spin.
   */
  private _anticipationCurve: AnticipationCurve | null = null;
  /**
   * Travel anchor from `setAnticipation(reels, { cells })`: end the tease after
   * this many symbol pitches rather than after the scripted hold. `null` for a
   * time-anchored tease. Cleared per spin.
   */
  private _anticipationCells: AnticipationCells | null = null;
  /** Per-reel curve after the function form is resolved. Keyed by reel index. */
  private readonly _resolvedCurves = new Map<number, AnticipationSegment[]>();
  /** Per-reel travel target after the function form is resolved. */
  private readonly _resolvedCells = new Map<number, number>();
  /**
   * Explicit anticipation hold (ms) that OVERRIDES the active speed profile's
   * `anticipationDelay`. Set via `setAnticipation(reels, { duration })`. `null`
   * means "use the profile". A positive value also lets the tease play when the
   * profile's `anticipationDelay` is `0` (Turbo / SuperTurbo). Cleared per spin.
   */
  private _anticipationDuration: number | null = null;
  /**
   * Tease-protect mode for this spin, or `null` for none. Set via
   * `setAnticipation(reels, { protect })`; see {@link AnticipationProtect}.
   * Decides whether a `skip()` / `requestSkip()` press is allowed to end a
   * tease or only lands the reels around it. Cleared per spin.
   */
  private _anticipationProtect: AnticipationProtect = false;
  /**
   * `true` once a protected press has spent `'once'` protection, so the next
   * press slams everything. Never set under `'always'` (which is unspendable).
   * Cleared per spin.
   */
  private _protectSpent = false;
  /**
   * Reels that actually entered a tease this spin. populated when
   * `anticipation:reel` fires, drained in `_markLanded` to fire
   * `anticipation:reelEnd` only for reels that teased. Cleared per spin.
   */
  private _teasingReels = new Set<number>();
  /**
   * Reels that finished an anticipation tease this spin. Read into every
   * later `PhaseCreateContext` for that reel, so a phase picks up its
   * profile's `whenAnticipated` section and a registered factory can build a
   * different phase for a reel that teased. Cleared per spin.
   */
  private _anticipatedReels = new Set<number>();
  /**
   * `'sequential'` anticipation chaining state: one deferred per anticipation
   * reel, resolved when that reel lands (in `_markLanded`). Reel at tease-order
   * `k` awaits the deferred of the reel at order `k-1` before starting its
   * tease. Rebuilt each `setAnticipation('sequential')`; cleared per spin.
   */
  private _reelLandedResolvers: Map<number, () => void> = new Map();
  private _reelLandedPromises: Map<number, Promise<void>> = new Map();
  private _stopDelayOverride: number[] | null = null;
  /**
   * A named drop order (`ReelSet.setDropOrder('ltr' | 'rtl' | 'all')`), kept
   * by name instead of spelled out per reel so it covers whichever reels spin:
   * reels added since it was set, and an `expand()` step ordered by place.
   */
  private _dropOrder: { order: 'ltr' | 'rtl' | 'all'; step: number } | null = null;
  /**
   * Per-spin stagger position of each spinning reel, or `null` to stagger by
   * reel index (the default). See `spin()`'s `round.stagger`.
   */
  private _staggerRank: Map<number, number> | null = null;
  /**
   * Reel groups, or `null` when every reel is on its own. See
   * {@link setReelGroups}. Like `_stopDelayOverride` this PERSISTS across
   * spins: a group layout describes the board, not one round.
   */
  private _reelGroups: number[][] | null = null;
  /** Reel index -> its group's position. Derived from `_reelGroups`. */
  private _groupOfReel: number[] = [];
  private _activePhases: Map<number, ReelPhase<any>> = new Map();
  private _landedReels = new Set<number>();
  /**
   * Reels landed by a PARTIAL slam. A full slam aborts every in-flight phase
   * chain by bumping `_spinGeneration`, but a partial one must leave the
   * surviving reels' chains running, so it can't touch the generation.
   * Instead the slammed indices land here and each per-reel chain checks them
   * at its own await boundaries via `_isStale`. Cleared per spin / refill and
   * whenever a full slam takes over.
   */
  private _slammedReels = new Set<number>();
  /**
   * The `SpeedProfile` instance the in-flight spin captured. `spin()` reads
   * `speedManager.active` once and hands that instance to every phase, so any
   * decision made DURING a round has to consult this rather than the live
   * profile. `null` while idle.
   */
  private _activeSpinSpeed: SpeedProfile | null = null;
  /**
   * The profile the round STARTED on. A live `setSpeed` moves
   * `_activeSpinSpeed` but never this: what was decided at the start of the
   * round (whether reels tease and for how long, the tumble handover) stays
   * decided, and everything that reads those decisions reads this.
   */
  private _roundSpeed: SpeedProfile | null = null;
  /** The round is a tumble spin, with a fall: not a refill. */
  private _roundFalls = false;
  /** `spin:allStarted` is a once-per-round announcement; this is the latch. */
  private _allStartedEmitted = false;
  /**
   * Minimum spin time (ms) override, replacing the active speed profile's
   * `minimumSpinTime` floor. A single number applies to every reel; an array
   * is per-reel (index-aligned, short arrays fall back to the profile).
   * `null` = no override. Like `_stopDelayOverride`, this PERSISTS across
   * `spin()` / `refill()` until explicitly cleared.
   */
  private _minimumSpinTimeOverride: number | number[] | null = null;
  /**
   * Reels held for the current spin (per `SpinOptions.holdReels`). Held
   * reels skip START / SPIN / STOP and stay on their current symbols.
   * Cleared at the start of every spin.
   */
  private _heldReels = new Set<number>();
  private _lastRoundAborted = false;
  /** The set's clock. Ticker deltas and every wait of the round run on it. */
  private readonly _clock: ReelClock;
  private _wasSkipped = false;
  /** The mode of the last press that freed reels this round, for `SpinResult.skipMode`. */
  private _skipMode: SkipMode | null = null;
  /** The press behind `_skipMode`, for `SpinResult.skipContext`. */
  private _skipCtx: SkipContext | null = null;
  /**
   * A press that arrived before the result; fired by `setResult()`. A
   * `requestSkip()` queues a bare press; a press carried in from between two
   * steps of one round keeps whether it was a `skip()` (see `carrySkip`).
   */
  private _skipPending: { req: ResolvedSkip; withSideEffects: boolean } | null = null;
  /**
   * A press that arrived between two spins of one round: an `expand()` step
   * landed and the next has not started, so nothing was spinning to hear it.
   * The next continuation spin takes it as its queued press; a spin that
   * starts a round drops it.
   */
  private _carriedSkip: { req: ResolvedSkip; withSideEffects: boolean } | null = null;
  /**
   * What a skip press does to the reels it frees when the call does not say.
   * Set from the builder's `skipMode()`; `'slam'` unless set.
   */
  defaultSkipMode: SkipMode = 'slam';
  /**
   * When a tumble reel drops in. Set from the builder's
   * `tumble({ handover })`; `'board'` unless set. See `TumbleConfig.handover`.
   */
  tumbleHandover: 'board' | 'reel' = 'board';
  /**
   * Reels a `'quicken'` press has freed: each is advancing to its natural
   * landing as fast as its animation allows instead of being placed. Read at
   * the chain's decision points (tease, stop delay, stop profile) and by the
   * release walk of a quicken press, which treats a quickened reel as already
   * down so the next press moves on to the next group while it lands. A slam
   * press still places a quickened reel: it is un-landed until its stop
   * settles. Cleared per spin / refill.
   */
  private _quickenedReels = new Set<number>();
  /**
   * Per quickened reel, the context of the press that freed it: the profile
   * it finishes on and the game's payload, handed to the stop phase the chain
   * creates later.
   */
  private _quickenCtx = new Map<number, SkipContext>();
  /**
   * Quicken presses whose freed reels have not all landed. `skip:completed`
   * fires per press as its last reel lands, the way a slam's fires once its
   * reels are placed.
   */
  private _quickenBatches: Array<{ pending: Set<number>; reels: number[]; partial: boolean; ctx: SkipContext }> = [];
  private _isDestroyed = false;
  private _currentSpinResolve: ((result: SpinResult) => void) | null = null;
  private _currentSpinReject: ((error: Error) => void) | null = null;
  /**
   * Set by `_abortSpin()` so the shared settle point `_finishSpin()` rejects
   * the spin promise (and skips the success events) instead of resolving.
   */
  private _pendingAbortError: Error | null = null;
  /** What ended the round `_pendingAbortError` belongs to, and whether it was voided. */
  private _pendingAbort: { cause: SpinAbortCause; voided: boolean } | null = null;
  /**
   * The board when the round started. An abort with no result puts it back,
   * so the reels never come to rest on symbols no server sent.
   */
  private _startBoard: ColumnTarget[] | null = null;
  /** Removes the active spin's abort listener and clears its watchdog timer. */
  private _spinWatchdogCleanup: (() => void) | null = null;
  /** The `timeoutMs` timer of the round in flight. `setResult()` clears it. */
  private _spinTimer: AbortController | null = null;
  /** Incremented on each new spin. If a callback sees a stale generation, it no-ops. */
  private _spinGeneration = 0;
  /**
   * Round-aware `skip()` state. Lives across `refill()` calls within a
   * round (one `spin()` + its cascade refills) and resets on the next
   * `spin()`.
   *
   * `0`. no press yet this round.
   * `1`. a press landed the reels AROUND a protected tease and left the
   *       tease running (see {@link AnticipationProtect}). The round's side
   *       effect has NOT been applied yet. reached only on a spin that called
   *       `setAnticipation(..., { protect })`.
   * `2`. a press has slammed (and applied the round's side effect: a
   *       speed boost in standard mode or auto-slam-refills in cascade).
   *       Subsequent presses also slam.
   */
  private _skipStage: 0 | 1 | 2 = 0;
  /**
   * Speed profile name that was active when the round-start boost fired,
   * captured so the next `spin()` can restore it. `null` between rounds and
   * during rounds where the player never pressed skip.
   */
  private _skipPreviousSpeedName: string | null = null;
  /**
   * Speed profile name we boosted INTO. Kept for telemetry / debugging;
   * the restore decision uses `_manualSpeedSinceBoost` instead, which
   * correctly distinguishes "user didn't touch speed" from "user happened
   * to manually re-set to the boosted value" (the activeName check alone
   * can't tell those apart).
   */
  private _skipBoostedToName: string | null = null;
  /**
   * `true` when the app called `setSpeed()` between the round-start boost
   * and the next `spin()`. i.e. the user made an explicit speed choice
   * after the boost. The next `spin()` restore path checks this flag and
   * SKIPS the restore so the manual choice survives, even if the manual
   * choice happens to be the same name we boosted into.
   *
   * Set by `notifyManualSpeedChange()` (called from `ReelSet.setSpeed`).
   * Cleared at the start of every `spin()` together with the boost
   * bookkeeping.
   */
  private _manualSpeedSinceBoost = false;
  /**
   * Cascade-mode round flag. When true, the next `refill()` skips its
   * phase chain and slams instantly, and so does a spin that continues the
   * round (an `expand()` step) the moment it has its result. Set when the
   * player presses `skip()` during a cascade round (one press = "fast-forward
   * to end of round"). Cleared on the next `spin()` that starts a round,
   * alongside the rest of the stage state.
   */
  private _autoSlamRefills = false;
  /** True while the engine lands a refill at once for an earlier press. See {@link isAutoSlamming}. */
  private _autoSlamming = false;

  constructor(
    reels: Reel[],
    speedManager: SpeedManager,
    frameBuilder: FrameBuilder,
    phaseFactory: PhaseFactory,
    events: EventEmitter<ReelSetEvents>,
    ticker: Ticker,
    spinningMode?: SpinningMode,
    defaultSpinMode: 'standard' | 'cascade' = 'standard',
    hooks?: SpinControllerHooks,
    clock?: ReelClock,
  ) {
    this._reels = reels;
    this._clock = clock ?? new ReelClock(DEFAULT_GSAP);
    this._speedManager = speedManager;
    this._frameBuilder = frameBuilder;
    this._phaseFactory = phaseFactory;
    this._events = events;
    for (const reel of reels) this.attachReel(reel);
    this._tickerRef = new TickerRef(ticker);
    this._spinningMode = spinningMode ?? new StandardMode();
    this._defaultSpinMode = defaultSpinMode;
    this._hooks = hooks ?? {
      isMultiWaysSlot: false,
      symbolsData: {},
      peekTargetShape: () => null,
      clearTargetShape: () => {},
      boardTargets: () => this._reels.map((reel) => reel.getTarget()),
      multiwaysReelExtent: () => 0,
      getPinsOnReel: () => [],
      migratePinsForReel: () => [],
      refreshPinOverlaysForReel: () => {},
      buildPinOverlayTweens: () => [],
    };

    this._tickerRef.add((ticker) => this._onTick(ticker));
  }

  /**
   * True when the last round ended through its abort signal or `timeoutMs`
   * watchdog, until the next `spin()`. A result that arrives after that is
   * late, not misplaced.
   */
  get lastRoundAborted(): boolean {
    return this._lastRoundAborted;
  }

  /** Whether reel `i` is held (`SpinOptions.holdReels`) in the round in flight. */
  isHeld(i: number): boolean {
    return this._heldReels.has(i);
  }

  get isSpinning(): boolean {
    return this._isSpinning;
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  /** The mode of the spin running now, or of the last one: a refill counts as `'cascade'`. */
  get currentSpinMode(): 'standard' | 'cascade' {
    return this._currentSpinMode;
  }

  /**
   * The mode a spin would run in, validated against the set: `'cascade'`
   * needs `.tumble(...)`, `'standard'` needs a buffer to scroll through.
   * Throws otherwise. `ReelSet.expand()` calls it before adding any reel.
   */
  resolveSpinMode(requested: 'standard' | 'cascade' | undefined): 'standard' | 'cascade' {
    const mode = requested ?? this._defaultSpinMode;
    if (mode === 'cascade' && !this._phaseFactory.has('cascade:fall')) {
      throw new Error(
        "spin({ mode: 'cascade' }) requires .tumble(...) on the builder.",
      );
    }
    if (mode === 'standard' && this._reels.some((r) => r.bufferEnd === 0)) {
      throw new Error(
        "spin({ mode: 'standard' }) requires bufferEnd >= 1: strip scrolling " +
          'wraps symbols through the below-window buffer. This reel set was ' +
          'built with bufferSymbols({ end: 0 }) for tumble-only use.',
      );
    }
    return mode;
  }

  /**
   * Wire a reel into the set bus. Called for every reel the set is built with
   * and every one `ReelSet.addReels()` adds later.
   *
   * The landing-frame signal is raised by `Reel.notifyLanded()`, where every
   * landing path converges (animated stop, slam, cascade refill); this is
   * the one place it gets a reel index. Listeners die with the reel.
   */
  attachReel(reel: Reel): void {
    reel.events.on('landing', (symbols) => {
      this._events.emit('spin:reelLanding', reel.reelIndex, symbols);
    });
  }

  /**
   * The board grew to `this._reels.length`. A group layout has to name every
   * reel, so the reels added by one call join the layout as one trailing
   * group: they land after everything before them, together.
   */
  onReelsAdded(from: number): void {
    if (!this._reelGroups) return;
    const added = Array.from({ length: this._reels.length - from }, (_, k) => from + k);
    this.setReelGroups([...this._reelGroups, added]);
  }

  /** The board shrank to `this._reels.length`: drop removed reels from the group layout. */
  onReelsRemoved(): void {
    if (!this._reelGroups) return;
    const kept = this._reelGroups
      .map((group) => group.filter((i) => i < this._reels.length))
      .filter((group) => group.length > 0);
    this.setReelGroups(kept.length > 0 ? kept : null);
  }

  /**
   * Current `skip()` position within the active round. `0` until the
   * player presses the slam button, `2` after. Use to drive UI button
   * labels (e.g. "Skip" → "Skipped"). `1` is reserved for forward compat
   * and is not currently reachable.
   */
  get skipStage(): 0 | 1 | 2 {
    return this._skipStage;
  }

  /**
   * Begin a new round: restore the speed a skip boosted (unless the game
   * chose a speed since), and reset the skip stage and cascade auto-slam.
   * `spin()` calls it unless it continues a round; `ReelSet.expand()` calls
   * it once before its first step, whose spins all continue the expansion.
   */
  startRound(): void {
    if (this._skipPreviousSpeedName !== null) {
      const prev = this._skipPreviousSpeedName;
      this._skipPreviousSpeedName = null;
      this._skipBoostedToName = null;
      if (!this._manualSpeedSinceBoost && this._speedManager.activeName !== prev) {
        this._speedManager.set(prev);
      }
    }
    this._manualSpeedSinceBoost = false;
    this._skipStage = 0;
    this._autoSlamRefills = false;
  }

  /**
   * @param round How this spin relates to the round. `continueRound` keeps
   *   the round's skip state (stage, boosted speed) instead of starting a new
   *   round: `ReelSet.expand()` spins each step this way, so a press in one
   *   step carries into the next. `stagger: 'spinning'` staggers start and
   *   stop delays by a reel's place among the reels that spin, not by its
   *   index, so a step that spins reels 12 and 13 does not wait 12 delays.
   */
  async spin(
    options?: SpinOptions,
    round?: { continueRound?: boolean; stagger?: 'index' | 'spinning' },
  ): Promise<SpinResult> {
    if (this._isSpinning) {
      throw new Error('Cannot start a new spin while one is in progress.');
    }

    // Already-aborted signal: never even start the reels.
    if (options?.signal?.aborted) {
      return Promise.reject(this._abortError(options.signal));
    }

    const mode = this.resolveSpinMode(options?.mode);
    this._currentSpinMode = mode;

    // Round boundary: a new `spin()` ends the previous round. If the
    // player boosted via `skip()` last round AND did NOT manually call
    // `setSpeed()` between rounds, restore the pre-boost speed. The
    // manual-flag check is what distinguishes "user untouched, restore"
    // from "user explicitly chose the boosted name, leave alone". the
    // activeName comparison alone can't tell those apart. A continuation
    // spin is not a boundary: the round's press and boost carry on.
    if (!round?.continueRound) this.startRound();

    this._isSpinning = true;
    this._wasSkipped = false;
    this._skipMode = null;
    this._skipCtx = null;
    // A press carried in from between two steps is this spin's queued press;
    // a spin that starts a new round drops it.
    this._skipPending = round?.continueRound ? this._carriedSkip : null;
    this._carriedSkip = null;
    this._quickenedReels.clear();
    this._quickenCtx.clear();
    this._quickenBatches.length = 0;
    this._pendingAbortError = null;
    this._pendingAbort = null;
    this._spinStartTime = performance.now();
    this._resultSymbols = null;
    this._anticipationReels = [];
    this._anticipationStagger = 0;
    this._anticipationSlowdown = null;
    this._anticipationCurve = null;
    this._anticipationCells = null;
    this._resolvedCurves.clear();
    this._resolvedCells.clear();
    this._anticipationDuration = null;
    this._anticipationProtect = false;
    this._protectSpent = false;
    this._teasingReels.clear();
    this._anticipatedReels.clear();
    this._reelLandedResolvers.clear();
    this._reelLandedPromises.clear();
    this._armReelLandedDeferreds();
    // NOTE: _stopDelayOverride is NOT cleared here. The contract is that
    // `setDropOrder()` (or `setStopDelays()`) is called right before
    // `spin()` / `refill()` and represents user intent for the upcoming
    // sequence. Clearing it on entry would silently drop the value the
    // user just set. The override persists until the next setDropOrder()
    // call overwrites it.
    this._landedReels.clear();
    this._slammedReels.clear();
    this._allStartedEmitted = false;
    this._activePhases.clear();
    this._heldReels = this._normalizeHoldReels(options?.holdReels);
    this._staggerRank = null;
    if (round?.stagger === 'spinning') {
      this._staggerRank = new Map();
      for (let i = 0; i < this._reels.length; i++) {
        if (!this._heldReels.has(i)) this._staggerRank.set(i, this._staggerRank.size);
      }
    }
    this._spinGeneration++;
    this._lastRoundAborted = false;
    this._pendingAbort = null;
    this._startBoard = this._hooks.boardTargets();

    const generation = this._spinGeneration;
    const speed = this._speedManager.active;
    this._activeSpinSpeed = speed;
    this._roundSpeed = speed;
    this._roundFalls = this._currentSpinMode === 'cascade';

    this._emitSpinStart();

    const resultPromise = new Promise<SpinResult>((resolve, reject) => {
      this._currentSpinResolve = resolve;
      this._currentSpinReject = reject;
    });
    this._armSpinWatchdog(options, generation);

    // Degenerate case: every reel held → resolve next microtask with the
    // current visible grid. Spin emitted, but no animation runs.
    if (this._heldReels.size === this._reels.length) {
      Promise.resolve().then(() => {
        if (generation !== this._spinGeneration) return;
        this._finishSpin();
      });
      return resultPromise;
    }

    for (let i = 0; i < this._reels.length; i++) {
      if (this._heldReels.has(i)) continue;
      this._runReelTask(this._startReel(i, speed, generation), 'spin', i, generation);
    }

    return resultPromise;
  }

  /**
   * Wrap a per-reel async phase chain with an error guard. If the chain
   * rejects we log the error and force a slam so:
   *   1. the spin promise resolves with `wasSkipped: true` instead of
   *      hanging forever waiting for the failed reel to land,
   *   2. every other reel is brought to a clean landed state,
   *   3. the next `spin()` / `refill()` starts from a coherent snapshot.
   *
   * Generation-guarded so a late rejection from a stale spin (one that
   * was already replaced by a fresh `spin()` call) is dropped silently.
   */
  private _runReelTask(
    p: Promise<void>,
    kind: 'spin' | 'refill',
    reelIndex: number,
    generation: number,
  ): void {
    p.catch((err: unknown) => {
      if (generation !== this._spinGeneration) return;
      noticeError(
        'phase-chain-threw',
        `reel ${reelIndex} (${kind}) phase chain threw. slamming to recover:`,
        err,
      );
      this._slam();
    });
  }

  /**
   * Filter `holdReels` down to a clean Set: drop out-of-range, drop
   * duplicates, drop non-integer entries. Returning a normalized set
   * makes every internal call site safe to read without re-validating.
   */
  private _normalizeHoldReels(input: number[] | undefined): Set<number> {
    const out = new Set<number>();
    if (!input) return out;
    for (const i of input) {
      if (Number.isInteger(i) && i >= 0 && i < this._reels.length) {
        out.add(i);
      }
    }
    return out;
  }

  setResult(symbols: ColumnTarget[]): void {
    if (!this._isSpinning) return;
    // Fail-fast: validate big-symbol block fit so setResult throws at the
    // call site rather than later inside skip()/_tryBeginStopSequence().
    const visibleCellsForReel = (i: number): number => {
      const pendingShape = this._hooks.peekTargetShape();
      return pendingShape ? pendingShape[i] : this._reels[i].visibleCells;
    };
    const decorated = this._coordinateBigSymbols(symbols, visibleCellsForReel);
    this._warnMisalignedBlocks(decorated);
    this._assertRegisteredIds(decorated, 'setResult()', this._heldReels);
    this._disarmSpinTimeout();
    this._resultSymbols = symbols;
    for (let i = 0; i < this._reels.length; i++) {
      if (!this._heldReels.has(i)) this._reels[i].setLandingData(symbols[i].data);
    }
    this._tryBeginStopSequence();
    if (this._skipPending) {
      // Deferred `requestSkip()` is an explicit press. bypass the two-stage
      // `skip()` machine and press directly. Tease protection still applies:
      // a press queued before the result arrived is exactly the case the
      // feature exists for, since the tease hasn't started yet. Requires
      // `setAnticipation()` to have been called by now. call it BEFORE
      // `setResult()` (every recipe does) or the queued press sees no tease
      // to protect.
      const { req, withSideEffects } = this._skipPending;
      this._skipPending = null;
      this._pressSkip(withSideEffects, req);
    } else if (this._autoSlamRefills) {
      // An earlier press this cascade round meant "the rest of the round at
      // once". `refill()` reads that flag; so does a later spin of the same
      // round, an `expand()` step. Pressed through the skip machine, so
      // groups and a step's protected tease still have their say.
      this._autoSlam(() => this._pressSkip(false, { mode: 'slam', speed: null, payload: undefined }));
    }
  }

  /**
   * Tumble cascade: place + drop-in for a refill (Moment B). Skips the
   * fall and the wait-for-result. the caller already cleared the winning
   * cells in user code and is now handing us the next grid directly.
   *
   * Two refill modes:
   *
   *   - `'combined'` (default). survivors and new symbols animate together
   *     in one drop-in phase. The classic Sweet Bonanza / Sugar Rush feel.
   *   - `'gravity-then-drop'`. survivors slide down to fill holes FIRST
   *     (gravity stage), then a global hold, then new symbols drop in from
   *     above (drop-in stage). The Mummyland Treasures / Reactoonz feel.
   *     gives space for anticipation visuals between the two beats. Per-reel
   *     stop delays (`setDropOrder`) apply to the drop-in stage only; the
   *     gravity stage runs simultaneously across all reels.
   *
   * The hold between gravity and drop-in is the **max** of three sources
   * (Promise.all semantics. whichever finishes LAST gates the drop-in):
   *
   *   - `gravityHoldMs` (default `250`). fixed pause on the set's clock.
   *   - `gravityHold: Promise<void>`. caller-supplied promise. Use when you
   *     already have an in-flight animation/SFX/etc. and want to wait for it
   *     by handle rather than wrapping in a callback.
   *   - `onGravityComplete: () => Promise<void> | void`. callback invoked
   *     at the gravity-end boundary; its returned promise is awaited.
   *
   * `gravityHoldMs` and `gravityHold` race in parallel (Promise.all of the
   * two. both must finish before drop-in starts). `onGravityComplete` runs
   * AFTER both complete, so it can read final state of whatever they were
   * waiting on.
   *
   * Throws if a spin or refill is already in flight, if `.tumble(...)` was
   * not configured on the builder, if the grid shape doesn't match the
   * reel set, or if any winner cell is out of range. All validation runs
   * BEFORE the spinning state is taken so a thrown error leaves the engine
   * idle (callers can retry without re-entry errors).
   */
  async refill(opts: {
    winners: ReadonlyArray<Cell>;
    grid: ColumnTarget[];
    mode?: 'combined' | 'gravity-then-drop';
    gravityHoldMs?: number;
    /**
     * Promise (or zero-arg factory) gating the drop-in stage. Pass a
     * factory function. `() => Promise<void>`. to defer creation until
     * the engine actually reaches the gravity-end boundary; the side
     * effect of building the promise (e.g. starting a multiplier
     * animation) then lines up with the gravity-end beat the player sees.
     * Pass a bare `Promise<void>` if you already have an in-flight
     * animation handle you just want the engine to wait on.
     */
    gravityHold?: Promise<void> | (() => Promise<void>);
    onGravityComplete?: () => Promise<void> | void;
  }): Promise<SpinResult> {
    if (this._isSpinning) {
      throw new Error('Cannot refill while a spin or refill is in progress.');
    }
    if (!this._phaseFactory.has('cascade:place')) {
      throw new Error('refill() requires .tumble(...) on the builder.');
    }

    // The cascade grid describes the visible window; buffer entries, if any,
    // ride along untouched. Check the visible run per column.
    const normalizedGrid = opts.grid;
    if (normalizedGrid.length !== this._reels.length) {
      throw new RangeError(
        `refill: grid has ${normalizedGrid.length} column(s) but the reel set has ` +
        `${this._reels.length}.`,
      );
    }
    for (let i = 0; i < normalizedGrid.length; i++) {
      const expected = this._reels[i].visibleCells;
      if (normalizedGrid[i].visible.length !== expected) {
        throw new RangeError(
          `refill: grid column ${i} has ${normalizedGrid[i].visible.length} cell(s) but ` +
          `reel ${i} has ${expected} visible cell(s).`,
        );
      }
    }
    for (const w of opts.winners) {
      if (!Number.isInteger(w.reel) || w.reel < 0 || w.reel >= this._reels.length) {
        throw new RangeError(
          `refill: winner.reel ${w.reel} out of range [0, ${this._reels.length}).`,
        );
      }
      const cells = this._reels[w.reel].visibleCells;
      if (!Number.isInteger(w.cell) || w.cell < 0 || w.cell >= cells) {
        throw new RangeError(
          `refill: winner.cell ${w.cell} out of range [0, ${cells}) for reel ${w.reel}.`,
        );
      }
    }
    // Here, with the other checks: a block that does not fit throws from the
    // coordinator, and thrown after the state is taken it left the set
    // spinning with nothing in flight.
    const decorated = this._coordinateBigSymbols(normalizedGrid, (i) => this._reels[i].visibleCells);
    this._assertRegisteredIds(decorated, 'refill(): grid');

    this._isSpinning = true;
    this._wasSkipped = false;
    this._skipMode = null;
    this._skipCtx = null;
    this._skipPending = null;
    this._quickenedReels.clear();
    this._quickenCtx.clear();
    this._quickenBatches.length = 0;
    this._pendingAbortError = null;
    this._pendingAbort = null;
    this._spinStartTime = performance.now();
    this._resultSymbols = null;
    this._anticipationReels = [];
    this._anticipationStagger = 0;
    this._anticipationSlowdown = null;
    this._anticipationCurve = null;
    this._anticipationCells = null;
    this._resolvedCurves.clear();
    this._resolvedCells.clear();
    this._anticipationDuration = null;
    this._anticipationProtect = false;
    this._protectSpent = false;
    this._teasingReels.clear();
    this._reelLandedResolvers.clear();
    this._reelLandedPromises.clear();
    this._armReelLandedDeferreds();
    // _stopDelayOverride preserved across entry. see spin() for rationale.
    // Cascade recipes set `setDropOrder('all')` right before refill() and
    // would otherwise see their setting clobbered, falling back to the
    // default `i * speed.stopDelay` left-to-right stagger.
    this._landedReels.clear();
    this._slammedReels.clear();
    this._allStartedEmitted = false;
    this._activePhases.clear();
    this._heldReels = new Set();
    // A refill drops every reel; a step spin's stagger ranks do not apply.
    this._staggerRank = null;
    this._spinGeneration++;
    this._currentSpinMode = 'cascade';
    this._roundFalls = false;

    const generation = this._spinGeneration;
    const speed = this._speedManager.active;
    this._activeSpinSpeed = speed;
    this._roundSpeed = speed;

    // Normalize grid + build per-reel frames upfront. No waiting on
    // `setResult` here. the caller provided everything. Reuses the
    // already-validated `normalizedGrid` from the entry guards.
    this._resultSymbols = normalizedGrid;
    for (let i = 0; i < this._reels.length; i++) this._reels[i].setLandingData(normalizedGrid[i].data);
    const frames: string[][] = [];
    for (let i = 0; i < this._reels.length; i++) {
      const reel = this._reels[i];
      frames.push(
        this._frameBuilder.build(i, reel.visibleCells, reel.bufferStart, reel.bufferEnd, decorated[i]),
      );
    }
    this._cachedFrames = frames;

    // Group winners per reel and sort ascending. the gravity algorithm
    // expects ascending winner cells when it builds nonWinnerCells.
    const winnersByReel = new Map<number, number[]>();
    for (const w of opts.winners) {
      let arr = winnersByReel.get(w.reel);
      if (!arr) {
        arr = [];
        winnersByReel.set(w.reel, arr);
      }
      arr.push(w.cell);
    }
    for (const arr of winnersByReel.values()) arr.sort((a, b) => a - b);

    this._emitSpinStart();

    const resultPromise = new Promise<SpinResult>((resolve, reject) => {
      this._currentSpinResolve = resolve;
      // Refills are driven from an already-known grid, so they carry no
      // external watchdog; the reject is for `destroy()` mid-refill.
      this._currentSpinReject = reject;
    });

    // Auto-slam: skip() set this earlier in the round to mean "fast-forward
    // the rest of this cascade." Bypass the place + dropIn phase chain and
    // land instantly. `_slam()` sees no active phases, `_resultSymbols` is
    // set, and per-reel placement happens synchronously.
    if (this._autoSlamRefills) {
      this._autoSlam(() => this._slam());
      this._skipStage = 2;
      return resultPromise;
    }

    const mode = opts.mode ?? 'combined';

    if (mode === 'gravity-then-drop') {
      // Two-stage orchestration. All reels do place + gravity in parallel
      // (no per-reel stop delay. gravity is a global "settling" beat,
      // not a reveal). Once every reel's gravity is done, wait for the
      // combined hold (Promise.all of `gravityHoldMs` setTimeout +
      // optional `gravityHold` promise + optional `onGravityComplete`
      // callback's returned promise), then start the drop-in stage with
      // the user's per-reel stop delays applied.
      const gravityHoldMs = opts.gravityHoldMs ?? 250;
      this._refillTwoStage(
        speed,
        generation,
        winnersByReel,
        gravityHoldMs,
        opts.gravityHold,
        opts.onGravityComplete,
      ).catch((err: unknown) => {
        if (generation !== this._spinGeneration) return;
        // The likely culprits at this layer are a `gravityHold` promise
        // (or factory) rejection and an `onGravityComplete` callback
        // throw. Surface BOTH a structured event (so a HUD / error
        // reporter can react) AND a console.error (so an unhandled
        // user-code rejection still leaves an obvious diagnostic).
        // We still slam so the engine returns to a coherent idle state
        //. without this the refill promise would hang forever.
        this._events.emit('cascade:gravity:error', { error: err });
        noticeError(
          'refill-threw',
          'two-stage refill threw (likely from a user-supplied ' +
          'gravityHold/onGravityComplete). slamming to recover:',
          err,
        );
        this._slam();
      });
    } else {
      for (let i = 0; i < this._reels.length; i++) {
        const winnerCells = winnersByReel.get(i) ?? [];
        this._runReelTask(this._refillReel(i, speed, generation, winnerCells), 'refill', i, generation);
      }
    }

    return resultPromise;
  }

  private async _refillReel(
    reelIndex: number,
    speed: SpeedProfile,
    generation: number,
    winnerCells: number[],
  ): Promise<void> {
    if (this._isStale(reelIndex, generation)) return;

    const reel = this._reels[reelIndex];
    const targetFrame = this._frameFor(reelIndex);
    const stopDelay = this._stopDelayFor(reelIndex, this._liveSpeed(speed));

    const placePhase = this._phaseFactory.create<any>(
      'cascade:place',
      reel,
      this._liveSpeed(speed),
      this._phaseContext('cascade:place', reelIndex),
    );
    this._activePhases.set(reelIndex, placePhase);
    await placePhase.run({
      targetFrame,
      winnerCells,
      initial: false,
      delay: stopDelay,
      events: this._events,
    } satisfies CascadePlacePhaseConfig);
    if (this._isStale(reelIndex, generation)) return;

    const dropInPhase = this._phaseFactory.create<any>(
      'cascade:dropIn',
      reel,
      this._liveSpeed(speed),
      this._phaseContext('cascade:dropIn', reelIndex),
    );
    this._activePhases.set(reelIndex, dropInPhase);
    await dropInPhase.run({
      winnerCells,
      initial: false,
      events: this._events,
    } satisfies CascadeDropInPhaseConfig);
    if (this._isStale(reelIndex, generation)) return;

    this._markLanded(reelIndex);
  }

  /**
   * Two-stage refill: place + gravity (all reels parallel, no stop delay),
   * global hold, then drop-in (all reels parallel, with stop delays).
   * Survivors slide first; new symbols enter after the hold. See `refill`
   * for the player-facing description.
   */
  private async _refillTwoStage(
    speed: SpeedProfile,
    generation: number,
    winnersByReel: Map<number, number[]>,
    gravityHoldMs: number,
    gravityHold?: Promise<void> | (() => Promise<void>),
    onGravityComplete?: () => Promise<void> | void,
  ): Promise<void> {
    // Stage 1. place + gravity. Place phase runs with delay = 0 so all
    // reels swap identities in lockstep; the staggered "reveal" lives in
    // stage 2.
    const stage1 = this._reels.map(async (_, i) => {
      if (this._isStale(i, generation)) return;
      const reel = this._reels[i];
      const targetFrame = this._frameFor(i);
      const winnerCells = winnersByReel.get(i) ?? [];

      const placePhase = this._phaseFactory.create<any>(
        'cascade:place',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('cascade:place', i),
      );
      this._activePhases.set(i, placePhase);
      await placePhase.run({
        targetFrame,
        winnerCells,
        initial: false,
        delay: 0,
        events: this._events,
      } satisfies CascadePlacePhaseConfig);
      if (this._isStale(i, generation)) return;

      const gravityPhase = this._phaseFactory.create<any>(
        'cascade:dropIn',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('cascade:dropIn', i),
      );
      this._activePhases.set(i, gravityPhase);
      await gravityPhase.run({
        winnerCells,
        initial: false,
        role: 'gravity',
        events: this._events,
      } satisfies CascadeDropInPhaseConfig);
    });
    await Promise.all(stage1);
    if (generation !== this._spinGeneration) return;

    // Global hold. the beat where the player reads "the wins are gone, the
    // surviving symbols have settled" and any user-code anticipation
    // visuals (multiplier bump, mascot react) play. Two sources race in
    // PARALLEL via Promise.all: a fixed `gravityHoldMs` setTimeout and a
    // caller-supplied `gravityHold` promise. Whichever finishes last gates
    // the drop-in. pass both when you want a min-wall-clock floor under
    // an animation that might be fast. Skip during this window bumps the
    // generation; the post-await guard bails before the drop-in stage.
    //
    // `gravityHold` accepts a factory (`() => Promise<void>`) so that its
    // side effects (e.g. starting a multiplier-roll animation) fire HERE,
    // at gravity-end. not back when the refill args were assembled. A
    // bare Promise is also accepted for callers that already hold an
    // in-flight handle.
    const holdPromises: Promise<void>[] = [];
    if (gravityHoldMs > 0) {
      holdPromises.push(this._clock.wait(gravityHoldMs));
    }
    if (gravityHold) {
      holdPromises.push(typeof gravityHold === 'function' ? gravityHold() : gravityHold);
    }
    if (holdPromises.length > 0) {
      await Promise.all(holdPromises);
      if (generation !== this._spinGeneration) return;
    }

    // Awaitable callback. runs AFTER the parallel hold sources resolve,
    // so it can read final state of whatever they were waiting on
    // (e.g. a multiplier display that just finished counting up). Errors
    // are surfaced so the caller's bug doesn't silently hang the drop-in
    // stage forever; the catch bumps the generation, which causes the
    // post-await guard to bail and `_finishSpin` will be triggered by the
    // slam path if user code calls skip() in response.
    if (onGravityComplete) {
      await onGravityComplete();
      if (generation !== this._spinGeneration) return;
    }

    // Stage 2. drop-in (new symbols only). Per-reel stop delays apply
    // here so `setDropOrder('ltr', step)` produces the column-by-column
    // refill wave. The drop-in phase calls `notifyLanded` when its tween
    // completes, which marks the reel landed and resolves `refill()`.
    for (let i = 0; i < this._reels.length; i++) {
      this._runReelTask(
        this._refillReelDropInOnly(i, speed, generation, winnersByReel.get(i) ?? []),
        'refill',
        i,
        generation,
      );
    }
  }

  private async _refillReelDropInOnly(
    reelIndex: number,
    speed: SpeedProfile,
    generation: number,
    winnerCells: number[],
  ): Promise<void> {
    if (this._isStale(reelIndex, generation)) return;

    const reel = this._reels[reelIndex];
    const stopDelay = this._stopDelayFor(reelIndex, this._liveSpeed(speed));

    // setDropOrder produces per-reel start delays; honour them here as a
    // sleep before kicking off the drop-in phase. Sleeping outside the
    // phase keeps the phase API simple. it doesn't need its own delay
    // parameter (Phase delay is a CascadePlacePhase concern).
    if (stopDelay > 0) {
      await this._clock.wait(stopDelay);
      if (this._isStale(reelIndex, generation)) return;
    }

    const dropInPhase = this._phaseFactory.create<any>(
      'cascade:dropIn',
      reel,
      this._liveSpeed(speed),
      this._phaseContext('cascade:dropIn', reelIndex),
    );
    this._activePhases.set(reelIndex, dropInPhase);
    await dropInPhase.run({
      winnerCells,
      initial: false,
      role: 'new',
      events: this._events,
    } satisfies CascadeDropInPhaseConfig);
    if (this._isStale(reelIndex, generation)) return;

    this._markLanded(reelIndex);
  }

  /**
   * Mark reels to tease, and shape how they slow down.
   *
   * The second argument is either a bare `stagger` value or a full
   * `{ stagger, slowdown }` options object.
   *
   * `stagger` controls when each anticipation reel BEGINS slowing (offsets
   * are by tease-order. position within `reelIndices`. not raw reel index):
   *   - `0` (default): all teases start together (legacy parallel behaviour).
   *   - `number`: reel at tease-order `k` starts after `k * stagger` ms.
   *   - `number[]`: explicit per-tease-order offset in ms (`stagger[k]`).
   *   - `'sequential'`: each reel waits until the previous anticipation reel
   *     has fully landed before it starts. maximal one-at-a-time tension.
   *
   * `slowdown` makes the deceleration progressive across the sequence: each
   * successive reel slows to a lower speed (`from` → `to`) and/or holds longer
   * (`holdFrom` → `holdTo`). Omit it for the flat 30%-and-hold default.
   *
   * `duration` overrides the active speed profile's `anticipationDelay` (ms).
   * Pass a positive value to make the tease play even in Turbo / SuperTurbo,
   * whose profiles have `anticipationDelay: 0` and would otherwise skip it.
   *
   * `protect` decides what a skip press does to the tease. By default a press
   * lands everything and the player never learns the spin was teasing;
   * `'once'` lands the reels around the tease and leaves the tease itself
   * running, so the trigger is on screen before a second press can end it.
   * See {@link AnticipationProtect}.
   */
  setAnticipation(
    reelIndices: number[],
    options: AnticipationStagger | AnticipationOptions = 0,
  ): void {
    const opts: AnticipationOptions =
      typeof options === 'object' && !Array.isArray(options)
        ? options
        : { stagger: options };
    const stagger = opts.stagger ?? 0;

    assertAnticipationOptions(opts, 'setAnticipation()');

    // Held reels never reach AnticipationPhase, but filter here too so the
    // public API is forgiving. callers can pass a flat list without
    // tracking which indices are held this spin.
    this._anticipationReels = reelIndices.filter((i) => !this._heldReels.has(i));
    this._anticipationStagger = stagger;
    this._anticipationSlowdown = opts.slowdown ?? null;
    this._anticipationCurve = opts.curve ?? null;
    this._anticipationCells = opts.cells ?? null;
    this._resolveAnticipationShapes();
    this._anticipationDuration = opts.duration ?? null;
    // Normalise at the boundary. `true` is documented as an alias for
    // `'once'`, but every spend check compares against the STRING, so storing
    // the raw boolean silently produced `'always'` behaviour: protection that
    // could never be spent and a tease no press could ever end.
    const protect = opts.protect ?? false;
    this._anticipationProtect = protect === true ? 'once' : protect;
    this._protectSpent = false;
    this._teasingReels.clear();

  }

  /**
   * Group the reels, so they stop and skip as blocks instead of individually.
   *
   * Without this, every reel is on its own: stop delays are one flat
   * `reelIndex * stopDelay` stagger across the whole set, and a skip press
   * lands "everything outside the tease" in one go. That falls apart as soon as
   * the board has a reel whose job is NOT tied to its neighbours - a filler
   * reel that should keep spinning past the tease, or a pair that must land
   * together - because index order is the only ordering the engine has.
   *
   * A group is a barrier in both directions:
   *
   * - **Stopping.** No reel in a group begins its stop sequence (anticipation
   *   included) until every reel in the groups before it has LANDED. A reel
   *   waiting its turn keeps spinning at full speed, so the wait reads as
   *   "still going" rather than as a pause.
   * - **Skipping.** A press releases the next un-landed group rather than the
   *   whole board. Tease protection still applies inside a group: with
   *   `protect: 'stepwise'` a group of teasing reels comes down one press at a
   *   time, in tease order.
   *
   * Stop delays become group-relative, so `stopDelay` staggers reels WITHIN a
   * group rather than re-adding a whole-board offset on top of the barrier.
   * An explicit `setStopDelays()` is still taken as given.
   *
   * Every reel must appear exactly once. Pass `null` to clear. Persists across
   * spins, like `setStopDelays()`.
   *
   * **When to call it.** Any time up to `setResult()`, including between
   * `spin()` and `setResult()` - the barrier is read as each reel's SpinPhase
   * resolves, which is exactly when the result lands. That is what lets a round
   * be grouped from the server's own response. Changing the layout after reels
   * have begun landing throws.
   *
   * @example
   * // Reels 1-2 land together, 3-4 tease one press at a time, 5 outlasts both.
   * reelSet.setReelGroups([[0, 1], [2, 3], [4]]);
   * reelSet.setAnticipation([2, 3], { stagger: 400, protect: 'stepwise' });
   */
  setReelGroups(groups: number[][] | null): void {
    // A reel that has already passed the barrier cannot un-pass it, so a layout
    // changed part-way through a round would only partly apply - and silently,
    // since the reels still waiting would honour it perfectly. Setting groups
    // BEFORE `setResult()` is the supported window (see the doc above) and is
    // where the per-round case lives; this is only the incoherent one.
    if (this._isSpinning && this._landedReels.size > 0) {
      throw new Error(
        'setReelGroups(): the group layout cannot change once reels have started landing ' +
          `(reel${this._landedReels.size > 1 ? 's' : ''} ${[...this._landedReels]
            .sort((a, b) => a - b)
            .join(', ')} already down this round). Set groups before setResult(), which is ` +
          'where the barrier is read.',
      );
    }
    if (groups === null) {
      this._reelGroups = null;
      this._groupOfReel = [];
      return;
    }
    if (!Array.isArray(groups) || groups.length === 0) {
      throw new Error('setReelGroups(): expected a non-empty array of groups, or null to clear.');
    }
    const owner = new Array<number>(this._reels.length).fill(-1);
    groups.forEach((group, g) => {
      if (!Array.isArray(group) || group.length === 0) {
        throw new Error(`setReelGroups(): group ${g} is empty. Every group needs at least one reel.`);
      }
      for (const i of group) {
        if (!Number.isInteger(i) || i < 0 || i >= this._reels.length) {
          throw new Error(
            `setReelGroups(): group ${g} names reel ${String(i)}, which is not a reel index ` +
              `(0..${this._reels.length - 1}).`,
          );
        }
        if (owner[i] !== -1) {
          throw new Error(
            `setReelGroups(): reel ${i} appears in group ${owner[i]} and group ${g}. ` +
              'A reel belongs to exactly one group.',
          );
        }
        owner[i] = g;
      }
    });
    const missing = owner.map((g, i) => (g === -1 ? i : -1)).filter((i) => i !== -1);
    if (missing.length > 0) {
      // Silently dropping the unlisted reels into a trailing group would make
      // the barrier depend on something the caller never wrote down.
      throw new Error(
        `setReelGroups(): reel${missing.length > 1 ? 's' : ''} ${missing.join(', ')} ` +
          'not in any group. List every reel, or pass null to clear.',
      );
    }
    this._reelGroups = groups.map((g) => [...g]);
    this._groupOfReel = owner;
  }

  /** The reel groups in force, or `null`. Copy; mutating it changes nothing. */
  get reelGroups(): number[][] | null {
    return this._reelGroups ? this._reelGroups.map((g) => [...g]) : null;
  }

  /**
   * One landed-deferred per reel, armed at the start of every round.
   *
   * Both the `'sequential'` anticipation stagger and the group barrier are
   * "wait for that reel to land", so they share one set. Armed here rather
   * than in `setAnticipation` because a group barrier exists whether or not
   * anything teases - and because arming them mid-round could hand a waiter a
   * deferred for a reel that has already landed, which never resolves.
   */
  private _armReelLandedDeferreds(): void {
    for (let i = 0; i < this._reels.length; i++) {
      this._reelLandedPromises.set(
        i,
        new Promise<void>((resolve) => this._reelLandedResolvers.set(i, resolve)),
      );
    }
  }

  /** This reel's group position, or `-1` when no groups are configured. */
  private _groupIndexOf(reelIndex: number): number {
    return this._reelGroups ? (this._groupOfReel[reelIndex] ?? -1) : -1;
  }

  /**
   * Hold a reel at full speed until every earlier group has landed.
   *
   * Returns `false` if the round moved on during the wait (a slam, or a new
   * spin), exactly like `_awaitAnticipationOffset`.
   */
  private async _awaitGroupTurn(reelIndex: number, generation: number): Promise<boolean> {
    const group = this._groupIndexOf(reelIndex);
    if (group <= 0) return true;

    const waits: Array<Promise<void>> = [];
    for (let i = 0; i < this._reels.length; i++) {
      if (this._groupIndexOf(i) >= group) continue;
      // A reel that already landed, or that is held out of this spin entirely,
      // is not something to wait for - and its deferred may already be spent.
      if (this._landedReels.has(i) || this._heldReels.has(i)) continue;
      const landed = this._reelLandedPromises.get(i);
      if (landed) waits.push(landed);
    }
    if (waits.length === 0) return true;

    await Promise.all(waits);
    return !this._isStale(reelIndex, generation);
  }

  /** Is there a group still waiting for a press after the one just released? */
  private _hasUnreleasedGroup(): boolean {
    if (!this._reelGroups) return false;
    for (let i = 0; i < this._reels.length; i++) {
      if (!this._landedReels.has(i) && !this._heldReels.has(i)) return true;
    }
    return false;
  }

  /**
   * The next group a press should land, walking the configured groups in
   * order. `null` once every reel is down, which makes the press a plain slam.
   *
   * Within a group the unprotected reels come down first, so the board reads
   * before the tease is touched; then `'stepwise'` releases the teasing ones
   * one press at a time in TEASE order, and `'once'` / `'always'` hold them
   * (an empty group is a no-op press, by design).
   */
  private _nextReelGroupRelease(
    teasing: Set<number>,
    released: (reelIndex: number) => boolean,
  ): number[] | null {
    for (const group of this._reelGroups ?? []) {
      const pending = group.filter((i) => !released(i));
      if (pending.length === 0) continue;

      const free = pending.filter((i) => !teasing.has(i));
      if (free.length > 0) return free;
      if (this._anticipationProtect !== 'stepwise') return [];
      const next = this._anticipationReels.find((i) => pending.includes(i));
      return next === undefined ? [] : [next];
    }
    return null;
  }

  /**
   * Override the per-reel stop delay (in ms). Pass one value per reel.
   * When set, these replace the staggered `reelIndex * speed.stopDelay`
   * pattern. Pass `null` to CLEAR the override and restore that default
   * (distinct from passing all-zeros, which lands every reel at once).
   * Replaces a named {@link setDropOrder}.
   */
  setStopDelays(delays: number[] | null): void {
    this._stopDelayOverride = delays ? [...delays] : null;
    this._dropOrder = null;
  }

  /**
   * A named drop order, `step` ms apart: `'ltr'` and `'rtl'` count each
   * reel's place among the reels that spin, `'all'` lands them together.
   * Replaces a {@link setStopDelays} array. Persists like it.
   */
  setDropOrder(order: 'ltr' | 'rtl' | 'all', step: number): void {
    this._dropOrder = { order, step };
    this._stopDelayOverride = null;
  }

  /**
   * Override the minimum spin time (ms) that every reel must accumulate in
   * `SpinPhase` before it is allowed to move on to anticipation / stop.
   * Replaces the active speed profile's `minimumSpinTime`, which is a single
   * value shared by every reel and therefore the floor no individual reel can
   * land below.
   *
   * Pass a number for a uniform floor, or one value per reel for a per-reel
   * floor (entries past the end of the array fall back to the profile). Pass
   * `null` to clear and restore the profile value.
   *
   * Like `setStopDelays()`, the override PERSISTS across `spin()` and
   * `refill()` until it is explicitly cleared.
   */
  setMinimumSpinTime(ms: number | number[] | null): void {
    this._minimumSpinTimeOverride = Array.isArray(ms) ? [...ms] : ms;
  }

  /** Resolve the effective `SpinPhase` floor for one reel. */
  private _minimumSpinTimeFor(reelIndex: number): number | undefined {
    const override = this._minimumSpinTimeOverride;
    if (override === null) return undefined;
    const value = Array.isArray(override) ? override[reelIndex] : override;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
    return value;
  }

  /**
   * A skip press safe before `setResult()` arrives. Queues until a result is
   * set, then presses. Bypasses the two-stage `skip()` machine: this API is
   * for callers with explicit intent (e.g. UIs that wire the queued press
   * separately from a stage-aware button). `options.mode` decides what the
   * press does to the reels it frees (see {@link SkipMode}); the default is
   * {@link defaultSkipMode}.
   */
  requestSkip(options?: SkipOptions): void {
    if (!this._isSpinning) return;
    const req = this._resolveSkip(options);
    if (this._resultSymbols) {
      this._pressSkip(false, req);
      return;
    }
    this._skipPending = { req, withSideEffects: false };
    this._events.emit('skip:queued', skipContextOf({ mode: req.mode, speed: req.speed ?? undefined, payload: req.payload }));
  }

  /**
   * Hold a press that arrived while nothing spins but the round is not over
   * (between two `expand()` steps) for the next continuation spin, which
   * fires it the moment its result is set. `withSideEffects` is `true` for a
   * `skip()` press, so a round's first press still boosts. Options are
   * resolved now, so an unknown speed profile throws at the call site.
   */
  carrySkip(options: SkipOptions | undefined, withSideEffects: boolean): void {
    const req = this._resolveSkip(options);
    this._carriedSkip = { req, withSideEffects };
    this._events.emit('skip:queued', skipContextOf({ mode: req.mode, speed: req.speed ?? undefined, payload: req.payload }));
  }

  /** Drop a carried press: the round it belonged to is over. */
  clearCarriedSkip(): void {
    this._carriedSkip = null;
  }

  /** Decide the mode and look the profile up; an unknown profile name throws at the call site. */
  private _resolveSkip(options?: SkipOptions): ResolvedSkip {
    const mode = options?.mode ?? this.defaultSkipMode;
    let speed: SpeedProfile | null = null;
    if (options?.speed !== undefined) {
      const profile = this._speedManager.getProfile(options.speed);
      if (!profile) {
        throw new Error(
          `requestSkip(): no speed profile named '${options.speed}'. Register it with ` +
            `builder.speed() or reelSet.speed.addProfile(). Available: ` +
            `${this._speedManager.profileNames.join(', ')}.`,
        );
      }
      speed = profile;
    }
    return { mode, speed, payload: options?.payload };
  }

  /**
   * Round-aware skip. the button-press entry point used by the universal
   * "spin/skip" button pattern across recipes. First press in a round
   * slams the current drop AND applies the round's speed effect as a
   * side-effect:
   *
   *   - Standard mode: boost the active speed profile to the fastest
   *     registered one and emit `skip:boosted`. The speed change takes
   *     effect on subsequent spins (mid-spin speed switching is not
   *     supported by phases). Restored to the player's original profile
   *     on the next `spin()`.
   *   - Cascade/tumble mode: flag the round so every subsequent
   *     `refill()` auto-slams instantly (no animation). One press ends
   *     a multi-drop cascade round.
   *
   * Subsequent presses in the same round slam each current drop.
   *
   * Throws if called before `setResult()` arrives (no result to slam onto
   *. slamming now would land the reels on the random spin-buffer state).
   * Use {@link requestSkip} for the deferred slam pattern: it queues the
   * slam and fires it the moment `setResult()` arrives, so the reels land
   * on the intended grid. (Refill paths set the result at entry, so this
   * guard fires only during the pre-`setResult` window of `spin()`.)
   *
   * Callers who want only the slam without the boost or auto-slam side
   * effects (tests, anti-cheat, programmatic automation) should use
   * `slamStop()` instead.
   */
  skip(options?: SkipOptions): void {
    if (!this._isSpinning) return;

    // Pre-result guard. Slamming before setResult() lands on the random
    // spin-buffer state (standard mode = random visible grid; cascade
    // mode = alpha-0 fall-out residue, i.e. invisible). Both are wrong;
    // fail loud and steer the caller to `requestSkip()` which queues the
    // intent until setResult arrives.
    //
    // Held-only spins (every reel held) resolve on a microtask without
    // ever taking a result and never reach this branch.
    if (!this._resultSymbols) {
      throw new Error(
        'skip() called before setResult(). there is nothing to land on yet ' +
        '(standard mode would land on random buffer fill; cascade mode would land ' +
        "invisible). Use reelSet.requestSkip() to queue the slam until setResult() " +
        'arrives, or wait for setResult() before calling skip().',
      );
    }

    this._pressSkip(true, this._resolveSkip(options));
  }

  /**
   * Shared body of the two player-facing skip presses (`skip()` and the
   * post-result / deferred half of `requestSkip()`).
   *
   * Consults tease protection first. When a protected tease is still in
   * flight, this press frees only the reels AROUND it, holds the round's
   * side effect back (there's another press coming), and parks at
   * `skipStage: 1`. Otherwise it applies the side effect (first effective
   * press of the round only) and frees everything.
   *
   * What freeing means is `req.mode`: a slam places, a quicken asks each reel
   * for its landing sooner. The walk is the same, with one difference: a
   * quicken press treats reels it already quickened as down, so it moves on
   * to the next group while they land; a slam press does not, so it cuts
   * them. The stage is decided BEFORE anything is freed, because a slam lands
   * synchronously and can end the round inside the call, and a listener on
   * `spin:complete` must already see the stage the round ended on.
   *
   * @param withSideEffects - `false` for `requestSkip()`, which is documented
   *   as a bare press and never boosts speed or arms cascade auto-slam.
   */
  private _pressSkip(withSideEffects: boolean, req: ResolvedSkip): void {
    let mode = req.mode;
    if (mode === 'quicken' && this._currentSpinMode === 'cascade') {
      // A tumble reel has already dropped its symbols and lands by placing
      // them: there is no spin-out to run sooner. Slam, as every other press
      // does in this mode, and say so once.
      noticeWarnOnce(
        'quicken-cascade',
        "requestSkip({ mode: 'quicken' }) has nothing to quicken in cascade mode: a tumble " +
          'reel lands by placing its symbols, not by spinning them in. The press slams.',
      );
      mode = 'slam';
    }
    const quicken = mode === 'quicken';
    const ctx: SkipContext = { mode, speed: req.speed ?? undefined, payload: req.payload };
    const released = quicken
      ? (i: number): boolean => this._isReleased(i) || this._quickenedReels.has(i)
      : this._isReleased;
    const free = (targets?: readonly number[]): void => {
      if (quicken) this._quicken(targets, ctx);
      else this._slam(targets, ctx);
    };

    const group = this._nextSlamGroup(released);
    if (group !== null) {
      // Is the round over once this group is down? Read off the raw
      // anticipation set rather than `_protectedTeaseReels()`: that helper
      // reports what is still PROTECTED, which spending `'once'` would zero
      // out, and "the tease is over" is not the same question as "the tease
      // is still protected". With reel groups the round is not over until
      // every group is down, tease or no tease: a filler group behind the
      // tease still owes a press.
      const freed = new Set(group);
      const down = (i: number): boolean => released(i) || freed.has(i);
      const roundLeft =
        this._anticipationReels.some((i) => !down(i)) ||
        (this._reelGroups !== null && this._reels.some((_, i) => !down(i)));
      // `'once'` is the only spendable mode. `'stepwise'` and `'always'` keep
      // protecting whatever tease is left.
      if (this._anticipationProtect === 'once') this._protectSpent = true;

      if (roundLeft) {
        // Tease still running. Stage 1, not 2: the round's side effect is
        // still owed to the press that actually ends it.
        if (this._skipStage === 0) this._skipStage = 1;
        free(group);
        return;
      }
      // This group empties the round, so this IS the round-ending press: the
      // side effect and stage 2 are its, and the group is all there is to
      // free (a second full pass would emit an empty pair of skip events).
      this._applyRoundSideEffects(withSideEffects);
      this._skipStage = 2;
      free(group);
      return;
    }

    this._applyRoundSideEffects(withSideEffects);
    this._skipStage = 2;
    free();
  }

  /**
   * Whether the `skip:requested` being emitted right now is the engine
   * landing a refill at once for a press made earlier in the round, rather
   * than a press of its own. `runCascade()` reads it so that a press during
   * the opening spin fast-forwards the chain instead of ending it.
   * @internal
   */
  get isAutoSlamming(): boolean {
    return this._autoSlamming;
  }

  private _autoSlam(land: () => void): void {
    this._autoSlamming = true;
    try {
      land();
    } finally {
      this._autoSlamming = false;
    }
  }

  /**
   * The reels the NEXT press should land, or `null` when no tease protection
   * is in force and the press is a plain full slam.
   *
   * Groups come out in the order a player walks through them:
   *
   *   1. everything outside the tease. the trigger symbols and any filler
   *      reel, landed together so the board reads at a glance,
   *   2. under `'stepwise'`, one tease reel per press after that, in tease
   *      order, so the tension steps forward instead of ending at once.
   *
   * `'once'` and `'always'` stop after group 1: `'once'` spends its
   * protection there and the next press is a plain full slam, `'always'`
   * returns an empty group forever (a no-op press, by design).
   */
  private _nextSlamGroup(released: (reelIndex: number) => boolean = this._isReleased): number[] | null {
    const teasing = this._protectedTeaseReels(released);
    // Configured groups replace the implicit "tease vs everything else" split:
    // the caller has said what belongs together, so a press walks THAT order.
    if (this._reelGroups) return this._nextReelGroupRelease(teasing, released);
    if (teasing.size === 0) return null;

    const rest: number[] = [];
    for (let i = 0; i < this._reels.length; i++) {
      if (teasing.has(i) || released(i)) continue;
      rest.push(i);
    }
    if (rest.length > 0) return rest;

    // Nothing left outside the tease. Only `'stepwise'` reaches into it.
    if (this._anticipationProtect !== 'stepwise') return rest;

    // Tease ORDER, not reel index: `setAnticipation([4, 2, 3])` releases 4
    // first, matching the order the teases were staged in.
    const next = this._anticipationReels.find((i) => teasing.has(i));
    return next === undefined ? rest : [next];
  }

  /** Is any anticipation reel still un-landed, protected or not? */
  private _teaseStillRunning(): boolean {
    for (const i of this._anticipationReels) {
      if (!this._landedReels.has(i) && !this._heldReels.has(i)) return true;
    }
    return false;
  }

  /**
   * The once-per-round side effect a skip press carries, applied by whichever
   * press ends the round. Split out of `_pressSkip` because a `'stepwise'`
   * release can end the round without going through the full-slam path.
   */
  private _applyRoundSideEffects(withSideEffects: boolean): void {
    if (withSideEffects && this._skipStage !== 2) {
      if (this._currentSpinMode === 'cascade') {
        // Cascade: phase durations are static (don't read `speed.spinSpeed`),
        // so a boost would be invisible. Auto-slam future refills instead.
        this._autoSlamRefills = true;
      } else {
        // Standard: try to boost speed for the rest of the round. If the
        // active profile is already the fastest (or only one is registered),
        // we just slam. no boost is observable.
        const fastest = this._findFastestSpeedName();
        if (fastest !== null && fastest !== this._speedManager.activeName) {
          const { previous, current } = this._speedManager.set(fastest);
          this._skipPreviousSpeedName = previous.name;
          this._skipBoostedToName = current.name;
          this._events.emit('skip:boosted', { previous, current });
        }
      }
    }
  }

  /**
   * The reels a skip press must NOT land right now, per the active
   * {@link AnticipationProtect} mode. Empty (no protection in force) when:
   *
   *   - no `protect` was passed to `setAnticipation`,
   *   - `'once'` protection was already spent by an earlier press
   *     (`'stepwise'` and `'always'` are not spendable),
   *   - the effective tease hold is `0` ms, so no tease would play anyway
   *     (Turbo / SuperTurbo without a `duration` override). Protecting a
   *     tease that never happens would stall the reels for nothing AND
   *     reintroduce the response-time tell it exists to remove,
   *   - every anticipation reel has already landed.
   */
  private _protectedTeaseReels(released: (reelIndex: number) => boolean): Set<number> {
    const out = new Set<number>();
    if (this._anticipationProtect === false) return out;
    if (this._anticipationProtect === 'once' && this._protectSpent) return out;

    // The profile THIS spin captured, not whatever is active now. `spin()`
    // hands one `SpeedProfile` instance to every phase for the whole round, so
    // reading the live one let a mid-spin `setSpeed('turbo')` declare
    // protection inert while the tease actually on screen was still running on
    // the old `anticipationDelay` - and the next press would end a tease the
    // player could see playing.
    // A live `setSpeed` does not move it either: teases keep the profile the
    // round started on (`_startReel` decides them from it), so protection must
    // read the same one.
    const speed = this._roundSpeed ?? this._speedManager.active;
    const hold = this._anticipationDuration ?? speed.anticipationDelay;
    if (hold <= 0) return out;

    for (const i of this._anticipationReels) {
      if (released(i)) continue;
      out.add(i);
    }
    return out;
  }

  /**
   * Is this reel out of the release walk's way: landed, or held out of the
   * spin entirely? What a slam press treats as "already down"; a quicken press
   * adds the reels it has already quickened. Bound, so it can be the default.
   */
  private readonly _isReleased = (reelIndex: number): boolean =>
    this._landedReels.has(reelIndex) || this._heldReels.has(reelIndex);

  /**
   * The quicken path: mark the target reels, hand each active phase the
   * press, and let the chains carry the rest. Nothing is placed and nothing
   * is marked landed here; every quickened reel still lands through
   * `spin:reelLanding` / `spin:reelLanded` when its stop settles, and the
   * press's `skip:completed` fires as the last of them does.
   *
   * With no argument it quickens every reel that is neither released nor
   * already quickened. A press with nothing left to quicken emits nothing.
   */
  private _quicken(reels: readonly number[] | undefined, ctx: SkipContext): void {
    const targets: number[] = [];
    const candidates = reels ?? this._reels.map((_, i) => i);
    for (const i of candidates) {
      if (!Number.isInteger(i) || i < 0 || i >= this._reels.length) continue;
      if (this._isReleased(i) || this._quickenedReels.has(i)) continue;
      targets.push(i);
    }
    if (targets.length === 0) return;

    // Reels this press left alone: not released, not already on their way.
    let unfreed = 0;
    for (let i = 0; i < this._reels.length; i++) {
      if (!this._isReleased(i) && !this._quickenedReels.has(i)) unfreed++;
    }
    const partial = targets.length < unfreed;

    this._wasSkipped = true;
    this._skipMode = 'quicken';
    this._skipCtx = skipContextOf(ctx);
    for (const i of targets) {
      this._quickenedReels.add(i);
      this._quickenCtx.set(i, ctx);
      // `speedNormalized` and profile-relative drive bounds follow the
      // profile the reel now lands on, as they would after `setSpeed()`.
      if (ctx.speed) this._reels[i].referenceSpeed = ctx.speed.spinSpeed;
    }
    this._quickenBatches.push({ pending: new Set(targets), reels: [...targets], partial, ctx });
    this._events.emit('skip:requested', skipInfo([...targets], partial, ctx));

    for (const i of targets) {
      // The active phase advances itself where it can (a tease ends, a stop
      // delay is cut). A phase that cannot be quickened keeps running, and the
      // chain applies the rest at its next decision point.
      this._activePhases.get(i)?.skip(ctx);
    }
  }

  /**
   * Hard slam-stop. Lands un-landed reels immediately regardless of stage,
   * ignoring tease protection and the default skip mode. Sets `skipStage` to
   * 2 so future `skip()` presses in this round also slam (the boost ship has
   * sailed).
   *
   * Pass `{ reels }` or `{ except }` for a PARTIAL slam: those reels land now
   * and every other reel keeps running its phase chain to a natural landing.
   * This is the low-level lever under tease protection, exposed so a game can
   * build its own skip granularity (land the left reels, let the right ones
   * play). A partial slam leaves `skipStage` alone. it isn't the round-ending
   * press.
   *
   * Throws before `setResult()`, like `skip()`: there is nothing to land on
   * yet, and a slam now would leave the reels on whatever the strip is
   * showing (random fill in standard mode, the invisible fall-out residue in
   * cascade mode). The engine's own abort, timeout and error-recovery paths
   * use {@link abortSlam}, which lands on that regardless because those
   * exits have no better option.
   */
  slamStop(options?: SlamOptions): void {
    if (!this._isSpinning) return;
    if (options?.reels && options?.except) {
      throw new Error("slamStop: pass either 'reels' or 'except', not both.");
    }
    if (!this._resultSymbols) {
      throw new Error(
        'slamStop() called before setResult(). there is nothing to land on yet ' +
          '(standard mode would land on random buffer fill; cascade mode would land ' +
          'invisible). Use reelSet.requestSkip() to queue the press until setResult() ' +
          'arrives, or wait for setResult() before calling slamStop().',
      );
    }
    if (options?.reels) {
      this._slamWithStage(options.reels);
      return;
    }
    if (options?.except) {
      const exclude = new Set(options.except);
      const targets: number[] = [];
      for (let i = 0; i < this._reels.length; i++) {
        if (!exclude.has(i)) targets.push(i);
      }
      this._slamWithStage(targets);
      return;
    }
    // Stage first: the slam can end the round synchronously, and a listener
    // on `spin:complete` must already see the stage it ended on.
    this._skipStage = 2;
    this._slam();
  }

  /**
   * A `reels` / `except` set that happens to cover every un-landed reel is
   * not a partial slam: it ends the round like the bare call does, so it has
   * to claim the stage too, and before it lands anything (see `slamStop`).
   * Leaving it at 0 made a `skipStage`-driven button read "still skippable"
   * on a dead round until the next `spin()`.
   */
  private _slamWithStage(reels: readonly number[]): void {
    const resolved = this._resolveSlamTargets(reels);
    if (!resolved) return;
    if (!resolved.partial) this._skipStage = 2;
    this._slamTargets(resolved.targets, resolved.partial, SLAM_CTX);
  }

  /**
   * @internal The unconditional exit the engine's abort, timeout and
   * error-recovery paths take, and the one `ReelSet`'s abort handlers use:
   * lands every un-landed reel on whatever the strip shows, result or not,
   * and ends the round. Never the answer to a player's press.
   */
  abortSlam(): void {
    if (!this._isSpinning) return;
    this._skipStage = 2;
    this._slam();
  }

  /**
   * Should this reel's phase chain abort at its current await boundary?
   *
   * Two independent abort switches:
   *   - the GLOBAL one. `_spinGeneration` moved, so a fresh `spin()` /
   *     `refill()` / full slam / destroy replaced this whole round,
   *   - the PER-REEL one. this reel was landed by a partial slam, which
   *     must not disturb the reels still running.
   */
  private _isStale(reelIndex: number, generation: number): boolean {
    return generation !== this._spinGeneration || this._slammedReels.has(reelIndex);
  }

  /**
   * What a phase about to be built learns about the reel it runs on: which
   * reel it is, and whether that reel has already teased or been quickened
   * this spin. See {@link PhaseCreateContext}.
   */
  private _phaseContext(phase: string, reelIndex: number): PhaseCreateContext {
    return {
      phase,
      reelIndex,
      anticipated: this._anticipatedReels.has(reelIndex),
      quickened: this._quickenedReels.has(reelIndex),
    };
  }

  /**
   * The slam path itself: force-complete active phases, place results (or
   * snap to current symbols when no result is set), mark the target reels as
   * landed. Shared by `skip()` (stage 1+), `requestSkip()`'s deferred path,
   * `slamStop()`, `abortSlam()` and the per-reel error-recovery path inside
   * `_runReelTask`.
   *
   * With no argument it lands every un-landed, non-held reel and ends the
   * round: active phases die, `_spinGeneration` moves, every chain aborts.
   *
   * With `reels` it lands only those and the round continues. The surviving
   * chains must keep running, so the generation is left alone and the slammed
   * indices are recorded in `_slammedReels` for `_isStale` to act on. This is
   * what makes skip granularity expressible: tease protection is a partial
   * slam over "everything except the anticipation reels".
   *
   * Idempotent: a second call once the spin has finished is a no-op. Lets
   * cascading rejection handlers each safely invoke `_slam` without
   * triple-emitting `skip:requested`. Returns whether the slam was partial.
   */
  private _slam(reels?: readonly number[], ctx: SkipContext = SLAM_CTX, abort = false): boolean {
    if (!this._isSpinning) return false;
    const resolved = this._resolveSlamTargets(reels);
    // A partial slam with nothing left to land is a no-op, not a skip: it
    // must not flip `wasSkipped` or fire the skip events. (The full path
    // keeps its historical behaviour of emitting even when every reel has
    // already landed.)
    if (!resolved) return true;
    this._slamTargets(resolved.targets, resolved.partial, ctx, abort);
    return resolved.partial;
  }

  /**
   * The reels a slam will land and whether reels stay in flight after it.
   * `null` for a partial request that names nothing left to land.
   */
  private _resolveSlamTargets(
    reels?: readonly number[],
  ): { targets: Set<number>; partial: boolean } | null {
    const targets = new Set<number>();
    if (reels) {
      for (const i of reels) {
        if (!Number.isInteger(i) || i < 0 || i >= this._reels.length) continue;
        if (this._landedReels.has(i) || this._heldReels.has(i)) continue;
        targets.add(i);
      }
      if (targets.size === 0) return null;
    } else {
      for (let i = 0; i < this._reels.length; i++) {
        if (this._landedReels.has(i) || this._heldReels.has(i)) continue;
        targets.add(i);
      }
    }

    let unlanded = 0;
    for (let i = 0; i < this._reels.length; i++) {
      if (!this._landedReels.has(i) && !this._heldReels.has(i)) unlanded++;
    }
    return { targets, partial: targets.size < unlanded };
  }

  private _slamTargets(targets: Set<number>, partial: boolean, ctx: SkipContext, abort = false): void {
    if (!abort) {
      this._wasSkipped = true;
      this._skipMode = 'slam';
      this._skipCtx = skipContextOf(ctx);
      this._events.emit('skip:requested', skipInfo([...targets], partial, ctx));
    }

    if (partial) {
      // Kill ONLY the target reels' phases and abort ONLY their chains. The
      // generation is the global abort switch; bumping it here would strand
      // every surviving reel mid-chain, so partial slams route their abort
      // through `_slammedReels` instead (see `_isStale`).
      for (const i of targets) {
        const phase = this._activePhases.get(i);
        if (phase) {
          phase.forceComplete(ctx);
          this._activePhases.delete(i);
        }
        this._slammedReels.add(i);
      }
    } else {
      for (const [, phase] of this._activePhases) {
        phase.forceComplete(ctx);
      }
      this._activePhases.clear();
      this._spinGeneration++;
    }

    if (this._resultSymbols) {
      // MultiWays skip: apply pending shape and big-symbol coordinator before
      // placement so reels land at the new shape with OCCUPIED sentinels.
      // A voided round lands at the shape it started with.
      const startShape = this._pendingAbort?.voided ? this._resultSymbols.map((c) => c.visible.length) : null;
      const pendingShape = this._hooks.peekTargetShape() ?? startShape;
      const visibleCellsForReel = (i: number): number =>
        pendingShape ? pendingShape[i] : this._reels[i].visibleCells;
      const decorated = this._coordinateBigSymbols(this._resultSymbols, visibleCellsForReel);

      for (const i of targets) {
        const reel = this._reels[i];
        reel.haltDrive();
        reel.isStopping = false;

        if (this._hooks.isMultiWaysSlot && pendingShape) {
          // Pin migration already ran at setShape() time; reshape via the
          // shared helper that both paths use. No tween. skip is instant.
          //
          // Edge case: pins exist but the shape didn't change (`pendingShape`
          // is null). We don't refresh overlays here because they're about
          // to be destroyed in `_onSpinLanded` anyway. the cell symbols at
          // the pinned coords land via `placeSymbols(decorated[i])` below
          // and overlay the same id, so the player sees the right thing.
          // `pinMigrationDuration` doesn't apply on skip by design (slam
          // stop is meant to land *now*, not run a tween on the way there).
          this._applyReshape(i, pendingShape[i]);
        }

        reel.placeSymbols(decorated[i]);
        reel.notifySpinEnd();
        reel.notifyLanded();
        this._markLanded(i);
      }
    } else {
      for (const i of targets) {
        const reel = this._reels[i];
        reel.haltDrive();
        reel.isStopping = false;
        reel.snapToGrid();
        reel.notifySpinEnd();
        reel.notifyLanded();
        this._markLanded(i);
      }
    }

    // The last landing ends the round. A full slam with nothing left to land
    // has no landing to do it: every reel is held, or the last reel's landing
    // threw before it got that far. Without this the round never ends, since
    // the generation moved above and every other way to finish checks it.
    if (!partial && targets.size === 0 && this._isSpinning) this._finishSpin();

    if (!abort) this._events.emit('skip:completed', skipInfo([...targets], partial, ctx));

    if (partial) {
      // Re-open the stop-sequence gate. It requires EVERY non-held,
      // non-landed reel to be holding a 'spin' phase, and it is only ever
      // triggered by `setResult()` or by a reel entering SPIN. Landing the
      // reels that had not reached SPIN yet therefore removes the last thing
      // that would have opened it, and the survivors' `SpinPhase` is left
      // with nobody to resolve it: they spin for ever and `spin()` never
      // settles. Reachable through `slamStop({ reels })` and, when the tease
      // sits on low-index reels, through `protect` itself.
      //
      // Same for the announcement: landing every reel that had yet to start
      // leaves nobody to emit `spin:allStarted`.
      this._announceAllStartedIfReady();
      this._tryBeginStopSequence();
    }
  }

  /**
   * Called by `ReelSet.setSpeed()` after the speed manager applies a
   * user-driven profile change. Sets the flag the next `spin()` checks
   * to decide whether to undo a prior `skip()` boost. Internal-only.
   * not part of the SpinController public API.
   *
   * Idempotent if no boost is pending (the flag is consulted only when
   * `_skipPreviousSpeedName !== null`).
   */
  notifyManualSpeedChange(): void {
    this._manualSpeedSinceBoost = true;
  }

  /**
   * Move the round in flight onto `profile`: every phase still to come is
   * created on it, and every running phase retimes what it has left
   * (`ReelPhase.respeed`). Outside a round there is nothing to move; the next
   * `spin()` takes the active profile anyway.
   *
   * @internal Called by `ReelSet.setSpeed(name, { live: true })`.
   */
  respeed(profile: SpeedProfile): void {
    if (!this._isSpinning && this._activePhases.size === 0) return;
    this._activeSpinSpeed = profile;
    for (const reel of this._reels) reel.referenceSpeed = profile.spinSpeed;
    for (const [reelIndex, phase] of this._activePhases) {
      // A quicken press that named a profile sent this reel to land on it.
      if (this._quickenCtx.get(reelIndex)?.speed) continue;
      phase.respeed(profile);
    }
  }

  /** The profile the round is on now: the one it started with, unless a live `setSpeed` moved it. */
  private _liveSpeed(captured: SpeedProfile): SpeedProfile {
    return this._activeSpinSpeed ?? captured;
  }

  /**
   * Pick the registered speed profile with the highest `spinSpeed` (pixels
   * per frame at full motion). Returns `null` if only one profile exists,
   * since a "boost to yourself" is meaningless.
   */
  private _findFastestSpeedName(): string | null {
    const names = this._speedManager.profileNames;
    if (names.length < 2) return null;
    let bestName: string | null = null;
    let bestSpeed = -Infinity;
    for (const name of names) {
      const p = this._speedManager.getProfile(name);
      if (!p) continue;
      if (p.spinSpeed > bestSpeed) {
        bestSpeed = p.spinSpeed;
        bestName = name;
      }
    }
    return bestName;
  }

  destroy(): void {
    if (this._isDestroyed) return;
    this._clearSpinWatchdog();

    // Invalidate the in-flight phase chains BEFORE force-completing them, so
    // the `generation !== this._spinGeneration` guard that follows every
    // `await phase.run(...)` bails instead of starting the next phase -- and
    // its tweens -- on a set that is being torn down.
    this._spinGeneration++;

    // Every phase owns a gsap timeline writing reel speed and symbol view
    // positions, and `onSkip()` (reached via `forceComplete`) is the only
    // thing that kills them. Dropping the map without this left those
    // timelines on the gsap root timeline, still writing to display objects
    // that `ReelSet.destroy()` frees moments later. Consumers who drive gsap
    // from a PixiJS ticker feel it worst: the tweens do not stop when the
    // set's own app goes away, because any other live ticker keeps advancing
    // the shared root timeline.
    //
    // Safe to run the skip poses here: ReelSet.destroy() calls us before
    // reel.destroy(), so the views these tweens touch are still alive.
    for (const phase of this._activePhases.values()) {
      phase.forceComplete();
    }

    this._tickerRef.destroy();
    this._activePhases.clear();
    this._isDestroyed = true;

    // The round in flight can no longer land: its phase chains bail on the
    // generation bumped above. Reject it, as `nudge()` does, so the code a
    // game wrote after `await spin()` / `await refill()` runs.
    if (this._isSpinning) {
      const reject = this._currentSpinReject;
      this._isSpinning = false;
      this._currentSpinResolve = null;
      this._currentSpinReject = null;
      this._pendingAbortError = null;
      this._pendingAbort = null;
      this._startBoard = null;
      const error = new Error('ReelSet.destroy() was called before the round landed.');
      error.name = 'AbortError';
      reject?.(error);
    }
  }

  /**
   * Compute the target MAIN-axis cell extent for a reel given a target cell
   * count. MultiWays slots divide the fixed `multiwaysReelExtent` by the new
   * count, minus the inter-cell gaps; non-MultiWays slots return the reel's
   * current cell extent unchanged.
   *
   * The gap comes from the reel's own axis, not `symbolGap.y`. under
   * horizontal the strip is spaced by the X gap (ADR 016 section 6.6).
   */
  private _targetCellSizeFor(reel: Reel, targetCells: number): number {
    const reelExtent = this._hooks.multiwaysReelExtent();
    if (reelExtent <= 0) return reel.cellMain;
    return (reelExtent - (targetCells - 1) * reel.mainGap) / targetCells;
  }

  /**
   * Commit a reshape on one reel: emit `adjust:start`, call `reel.reshape()`,
   * refresh pin overlays, emit `adjust:complete`. Returns whether work was
   * actually done.
   *
   * **The single source of truth** for reshape orchestration. both the
   * normal AdjustPhase path AND the skip path call this. Avoids the
   * "two parallel implementations" bug magnet that previously had each
   * path duplicating the same compute-target-height + reshape + refresh +
   * emit-events logic.
   *
   * Pin migration already happened at `setShape()` time, so this method
   * only handles geometry + overlays.
   */
  private _applyReshape(reelIndex: number, targetCells: number): boolean {
    const reel = this._reels[reelIndex];
    const targetCellMain = this._targetCellSizeFor(reel, targetCells);
    const fromCells = reel.visibleCells;

    if (targetCells === fromCells && targetCellMain === reel.cellMain) {
      return false;
    }

    this._events.emit('adjust:start', { reelIndex, fromCells, toCells: targetCells });
    reel.reshape(targetCells, targetCellMain, reel.bufferStart, reel.bufferEnd);
    this._hooks.refreshPinOverlaysForReel(reelIndex);
    this._events.emit('adjust:complete', { reelIndex });
    return true;
  }

  /**
   * Reshape one reel at rest to `cells` visible cells, through the same
   * path an AdjustPhase uses. For `ReelSet.addReels()` on a MultiWays set.
   */
  reshapeReel(reelIndex: number, cells: number): void {
    this._applyReshape(reelIndex, cells);
  }

  /**
   * Paint the OCCUPIED stubs of every big symbol in `grid`, for a board
   * placed at rest from `Reel.getTarget()` (`ReelSet.addRows()` /
   * `removeRows()`). `'land'` checks every block the way a landing does and
   * throws on one that does not fit; `'rest'` never throws on a block already
   * on the board.
   */
  coordinateBoard(
    grid: ColumnTarget[],
    visibleCellsForReel: (i: number) => number,
    mode: 'land' | 'rest',
  ): ColumnTarget[] {
    return this._coordinateBigSymbols(grid, visibleCellsForReel, mode);
  }

  // ── Internal ──────────────────────────────────────────

  private async _startReel(reelIndex: number, speed: SpeedProfile, generation: number): Promise<void> {
    if (this._isStale(reelIndex, generation)) return;

    const reel = this._reels[reelIndex];
    // What `reel.speedNormalized` divides by. `spin()` captures one profile for
    // the whole round and hands it to every reel, so this is the right divisor
    // for the entire spin - including after a mid-round `setSpeed`, which does
    // not retune reels already running on the captured profile.
    reel.referenceSpeed = speed.spinSpeed;
    const isTumble = this._currentSpinMode === 'cascade';
    const canAdjust = this._hooks.isMultiWaysSlot && this._phaseFactory.has('adjust');

    // Cascade (classic-tumble) reshape ordering. In standard mode the reshape
    // runs between SPIN and STOP (below), where the spin blur hides a reel
    // changing height. Cascade mode has no such cover: `CascadeFallPhase` drops
    // the reel's CURRENT visible cells, so if the reshape ran after the fall the
    // reel would drop its OLD, differently-sized board and then snap to the new
    // shape. a reel visibly changing height mid-tumble. When the target shape is
    // already known at spin time (the game called `setShape()` BEFORE
    // `spin({ mode: 'cascade' })`), commit the reshape HERE, before the fall, so
    // the fall drops the reel at its target height. If the shape arrives later
    // (legacy `spin()` then `setShape()`), `peekTargetShape()` is still null and
    // this is skipped; the reshape falls back to the post-SPIN slot unchanged.
    const reshapeBeforeFall = isTumble && canAdjust && this._hooks.peekTargetShape() !== null;
    if (reshapeBeforeFall) {
      await this._runAdjustForReel(reel, reelIndex, speed, generation);
      if (this._isStale(reelIndex, generation)) return;
    }

    // START or FALL: chain via phase.run() promises (no busy-polling).
    if (isTumble) {
      const fallPhase = this._phaseFactory.create<any>(
        'cascade:fall',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('cascade:fall', reelIndex),
      );
      this._activePhases.set(reelIndex, fallPhase);
      await fallPhase.run({
        spinningMode: this._spinningMode,
        delay: this._staggerIndex(reelIndex) * this._liveSpeed(speed).spinDelay,
        events: this._events,
      } satisfies CascadeFallPhaseConfig);
    } else {
      const startPhase = this._phaseFactory.create<any>(
        'start',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('start', reelIndex),
      );
      this._activePhases.set(reelIndex, startPhase);
      await startPhase.run({
        spinningMode: this._spinningMode,
        delay: this._staggerIndex(reelIndex) * this._liveSpeed(speed).spinDelay,
      } satisfies StartPhaseConfig);
    }

    if (this._isStale(reelIndex, generation)) return;

    const spinPhase = this._phaseFactory.create<SpinPhase>(
      'spin',
      reel,
      this._liveSpeed(speed),
      this._phaseContext('spin', reelIndex),
    );
    this._activePhases.set(reelIndex, spinPhase);
    // A per-reel `minimumSpinTime` is what lets ONE reel land below the
    // profile's shared floor. without it the only way under the floor is the
    // all-reels slam, which is why skip granularity used to be all-or-nothing.
    const spinDone = spinPhase.run({
      // A reel quickened before it reached SPIN owes no floor either.
      minimumSpinTime: this._quickenedReels.has(reelIndex) ? 0 : this._minimumSpinTimeFor(reelIndex),
    } satisfies SpinPhaseConfig);

    if (this._announceAllStartedIfReady() || this._handsOverPerReel()) {
      this._tryBeginStopSequence();
    }

    await spinDone;
    if (this._isStale(reelIndex, generation)) return;

    // MultiWays: AdjustPhase commits the new shape and migrates pins between
    // SpinPhase and StopPhase. Inserted only when builder.multiways() was
    // called. non-MultiWays slots skip this entirely. Skipped when a cascade
    // spin already committed the reshape before the fall (see above).
    if (canAdjust && !reshapeBeforeFall) {
      await this._runAdjustForReel(reel, reelIndex, speed, generation);
      if (this._isStale(reelIndex, generation)) return;
    }

    // Group barrier: hold this reel at full speed until every earlier group has
    // landed. Without it the only ordering the engine has is reel index, so a
    // filler reel late in the board lands in the middle of a tease on the reels
    // before it.
    if (!(await this._awaitGroupTurn(reelIndex, generation))) return;

    // SpinPhase resolved (result arrived). Run ANTICIPATION (if requested) then STOP.
    const stopDelay = this._stopDelayFor(reelIndex, this._liveSpeed(speed));
    const targetFrame = this._frameFor(reelIndex);

    // Effective tease hold: the per-call `duration` override wins over the
    // profile's `anticipationDelay`, so a positive override plays the tease
    // even in Turbo / SuperTurbo (whose profiles set anticipationDelay: 0).
    const antBaseDuration = this._anticipationDuration ?? speed.anticipationDelay;

    let didAnticipate = false;
    const teases = this._anticipationReels.includes(reelIndex) && antBaseDuration > 0;
    // A quickened reel skips its tease: the press asked for the landing, and
    // the tease is the one thing on the way there that is not part of it.
    // Checked again after the stagger wait, which is where a press can land too.
    if (teases && !this._quickenedReels.has(reelIndex)) {
      // Stagger the START of the slow-down so anticipation reels tease one
      // after another instead of all at once. The reel keeps spinning at full
      // speed during this wait (its SpinPhase resolved but `reel.speed` is
      // still spinSpeed and the ticker keeps advancing it), so earlier reels
      // visibly hold while later ones stay at full blur.
      const proceed = await this._awaitAnticipationOffset(reelIndex, generation);
      if (!proceed) return; // slam / new spin superseded us during the wait
    }
    if (teases && !this._quickenedReels.has(reelIndex)) {
      // A dedicated tease-start signal carrying the reel's place in the
      // sequence, so games can layer per-step SFX / pitch ramps without
      // re-deriving which reels are teasing from `spin:stopping`.
      const order = this._anticipationReels.indexOf(reelIndex);
      this._teasingReels.add(reelIndex);
      // Symbols relax their spin presentation (e.g. StaticSpinSymbol fades
      // the blur out) so the slowed strip is readable during the tease.
      reel.notifyAnticipationStart();
      this._events.emit('anticipation:reel', {
        reelIndex,
        order,
        total: this._anticipationReels.length,
      });
      this._events.emit('spin:stopping', reelIndex);
      const anticipationPhase = this._phaseFactory.create<any>(
        'anticipation',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('anticipation', reelIndex),
      );
      this._activePhases.set(reelIndex, anticipationPhase);
      // A tumble reel has already dropped its visible symbols and is sitting
      // at speed zero; scrolling it during the tease would drag buffer
      // symbols back through the empty window. The tease there is a pure
      // hold, so pin the multiplier to 0 whatever the slowdown curve says.
      const antConfig = this._anticipationConfigFor(reelIndex, speed);
      if (isTumble && (antConfig.curve || antConfig.cells != null)) {
        // A tumble reel has already dropped its visible symbols and sits at
        // rest. `speedMultiplier: 0` pins the legacy tease there, but a curve
        // path never reads `speedMultiplier` - so an unfiltered curve scrolls
        // buffer symbols back through the empty window. Drop the shape rather
        // than play it wrong, and say which reel lost it.
        noticeWarnOnce(
          'anticipation-curve-cascade',
          `setAnticipation({ curve / cells }) is ignored in cascade mode (reel ${reelIndex}). ` +
            'A tumble reel has already dropped its symbols and must tease AT REST; scrolling ' +
            'it would drag buffer symbols through the empty window. Use a standard-mode spin, ' +
            'or hold the tension with a `duration` override instead.',
        );
      }
      await anticipationPhase.run(
        isTumble
          ? { ...antConfig, speedMultiplier: 0, curve: undefined, cells: undefined }
          : antConfig,
      );
      if (this._isStale(reelIndex, generation)) return;
      didAnticipate = true;
      // Only a tease that PLAYED counts as one. `whenAnticipated` is the
      // payoff of a tease the player watched, and a press that cut this one
      // short did not get that tease; a press BEFORE the tease skips it
      // outright (above), so a cut one is the only case left to exclude.
      // `quickened` stays in the context either way, so a phase that wants
      // the other reading can still see the press.
      if (!anticipationPhase.quickened) this._anticipatedReels.add(reelIndex);
    } else {
      this._events.emit('spin:stopping', reelIndex);
    }

    if (isTumble) {
      // A tumble reel must enter the place phase AT REST. Nothing on this
      // path brings it to rest on its own: `cascade:place` swaps identities
      // and `cascade:dropIn` tweens views, and neither touches `reel.speed`
      // the way `StopPhase._landAndBounce` does. So a tease that spun the
      // reel up left it scrolling forever, drifting further off-grid every
      // frame for the rest of the session. The default phase no longer
      // moves it (above), but a custom `'anticipation'` phase may, and this
      // is the invariant either way.
      if (didAnticipate) {
        reel.haltDrive();
        reel.snapToGrid();
      }
      // Tumble stop = place + dropIn. Both phases are user-overridable via
      // the factory; the orchestration here is internal.
      const placePhase = this._phaseFactory.create<any>(
        'cascade:place',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('cascade:place', reelIndex),
      );
      this._activePhases.set(reelIndex, placePhase);
      await placePhase.run({
        targetFrame,
        winnerCells: [],
        initial: true,
        delay: stopDelay,
        events: this._events,
      } satisfies CascadePlacePhaseConfig);
      if (this._isStale(reelIndex, generation)) return;

      const dropInPhase = this._phaseFactory.create<any>(
        'cascade:dropIn',
        reel,
        this._liveSpeed(speed),
        this._phaseContext('cascade:dropIn', reelIndex),
      );
      this._activePhases.set(reelIndex, dropInPhase);
      await dropInPhase.run({
        winnerCells: [],
        initial: true,
        events: this._events,
      } satisfies CascadeDropInPhaseConfig);
      if (this._isStale(reelIndex, generation)) return;
    } else {
      // A quickened reel has been asked for its landing: no stagger, full
      // spin-out speed rather than the tease crawl it may have been on, and
      // the profile the press named, if any.
      const quickened = this._quickenCtx.get(reelIndex) ?? null;
      const stopSpeed = quickened?.speed ?? this._liveSpeed(speed);
      const stopPhase = this._phaseFactory.create<any>(
        'stop',
        reel,
        stopSpeed,
        this._phaseContext('stop', reelIndex),
      );
      this._activePhases.set(reelIndex, stopPhase);
      // The press came before this phase existed, so it never heard it. Prime
      // it, so a run on steps skips its `cut` waits from the first one on
      // rather than starting one and cutting it a moment later.
      if (quickened) stopPhase.primeQuicken(quickened);
      // After a tease, carry the slow anticipation speed into the stop so the
      // reel crawls to its landing position instead of re-accelerating.
      const stopDone = stopPhase.run({
        targetFrame,
        delay: quickened ? 0 : stopDelay,
        preserveSpeed: didAnticipate && !quickened,
      } satisfies StopPhaseConfig);
      // And ask, now that it has entered: `onSkip(ctx)` for a quickenable
      // custom stop, in the usual order after `onEnter`.
      if (quickened) stopPhase.skip(quickened);
      await stopDone;
      if (this._isStale(reelIndex, generation)) return;
    }

    this._markLanded(reelIndex);
  }

  /**
   * MultiWays AdjustPhase orchestration: pull the pending shape, migrate
   * pins to their new cells, build pin-overlay tween descriptors, run the
   * phase. Emits `adjust:start` on entry and `adjust:complete` on exit.
   *
   * **Skips entirely** when there's no shape change AND no pin overlay on
   * this reel. no phase instance is constructed and no `adjust:*` events
   * fire. A spin where most reels have no work shouldn't pay for a phase
   * boundary or spam the event bus.
   */
  private async _runAdjustForReel(
    reel: Reel,
    reelIndex: number,
    speed: SpeedProfile,
    generation: number,
  ): Promise<void> {
    const targetShape = this._hooks.peekTargetShape();
    const targetCells = targetShape ? targetShape[reelIndex] : reel.visibleCells;
    const targetCellMain = this._targetCellSizeFor(reel, targetCells);

    // Build tween descriptors BEFORE the reshape commits. they capture
    // each overlay's current on-screen pose as the tween's `from` state.
    const pinOverlays = this._hooks.buildPinOverlayTweens(reelIndex, targetCellMain);

    // Commit the reshape via the shared helper (events + reel.reshape +
    // overlay refresh). Skip if no work and no overlays to tween.
    const reshapeHappened = this._applyReshape(reelIndex, targetCells);
    if (!reshapeHappened && pinOverlays.length === 0) {
      return;
    }

    // Run AdjustPhase purely as a tween phase. the geometry is already
    // committed. Phase only animates the pin overlays from their captured
    // pre-reshape pose to the new cell positions.
    if (pinOverlays.length === 0) {
      return;
    }
    const adjust = this._phaseFactory.create<any>(
      'adjust',
      reel,
      this._liveSpeed(speed),
      this._phaseContext('adjust', reelIndex),
    );
    this._activePhases.set(reelIndex, adjust);
    await adjust.run({ pinOverlays } satisfies AdjustPhaseConfig);
  }

  /**
   * Wait for a reel's anticipation-start offset before it begins slowing.
   * Returns `false` if the spin generation changed during the wait (a slam or
   * a fresh spin superseded this task) so the caller bails cleanly.
   *
   * Offsets are keyed by tease-order (position within `_anticipationReels`),
   * not raw reel index, so teasing `[2,3,4]` spaces them `[0, S, 2S]`
   * regardless of which physical reels they are.
   */
  private async _awaitAnticipationOffset(
    reelIndex: number,
    generation: number,
  ): Promise<boolean> {
    const order = this._anticipationReels.indexOf(reelIndex);
    if (order <= 0) return true; // first tease reel starts immediately

    const stagger = this._anticipationStagger;
    if (stagger === 'sequential') {
      const prevLanded = this._reelLandedPromises.get(this._anticipationReels[order - 1]);
      if (prevLanded) {
        await prevLanded;
        if (this._isStale(reelIndex, generation)) return false;
      }
      return true;
    }

    const offsetMs = Array.isArray(stagger) ? (stagger[order] ?? 0) : order * stagger;
    if (offsetMs > 0) {
      await this._clock.wait(offsetMs);
      if (this._isStale(reelIndex, generation)) return false;
    }
    return true;
  }

  /**
   * Build the per-reel AnticipationPhase config from the active `slowdown`
   * curve and `duration` override. Interpolates `from`→`to` (speed) and
   * `holdFrom`→`holdTo` (duration) across tease-order so each successive reel
   * decelerates deeper / holds longer. Base hold is the `duration` override
   * when set, else the profile's `anticipationDelay`. Returns an empty config
   * (phase defaults: 30% speed, `anticipationDelay` hold) when neither a
   * slowdown nor a duration override is configured.
   */
  private _anticipationConfigFor(
    reelIndex: number,
    speed: SpeedProfile,
  ): AnticipationPhaseConfig {
    const slowdown = this._anticipationSlowdown;
    const baseDuration = this._anticipationDuration;
    const cells = this._resolvedCells.get(reelIndex);
    const travel: { cells?: number } = cells != null ? { cells } : {};
    const wiring = { events: this._events, reelIndex };

    // An explicit curve replaces the whole slowdown/hold computation. `duration`
    // still rides along: the phase uses it only as the gate that decides whether
    // the tease runs at all (it must be > 0 in Turbo) and as the backstop for a
    // travel-anchored tease.
    if (this._anticipationCurve) {
      const config: AnticipationPhaseConfig = {
        curve: this._resolvedCurves.get(reelIndex),
        ...travel,
        ...wiring,
      };
      if (baseDuration != null) config.duration = baseDuration;
      return config;
    }

    // No slowdown curve: only the (optional) duration override matters. Passing
    // it explicitly is what lets the tease run when the profile's
    // anticipationDelay is 0 (Turbo / SuperTurbo).
    if (!slowdown) {
      return baseDuration != null
        ? { duration: baseDuration, ...travel, ...wiring }
        : { ...travel, ...wiring };
    }

    const count = this._anticipationReels.length;
    const order = this._anticipationReels.indexOf(reelIndex);
    // Fraction along the tease sequence: 0 for the first reel, 1 for the last.
    const f = count > 1 ? order / (count - 1) : 0;

    const from = slowdown.from ?? 0.3;
    const to = slowdown.to ?? from;
    const holdFrom = slowdown.holdFrom ?? 1;
    const holdTo = slowdown.holdTo ?? holdFrom;
    const base = baseDuration ?? speed.anticipationDelay;

    const config: AnticipationPhaseConfig = {
      speedMultiplier: from + (to - from) * f,
      ...travel,
      ...wiring,
    };
    const holdMult = holdFrom + (holdTo - holdFrom) * f;
    // Set duration whenever an override is active OR the hold is scaled; leave
    // it off only when the plain profile hold (holdMult 1, no override) applies.
    if (baseDuration != null || holdMult !== 1) config.duration = base * holdMult;
    return config;
  }

  /**
   * Resolve the function forms of `curve` / `cells` for every teasing reel, at
   * the CALL rather than when each reel reaches its tease.
   *
   * Two reasons. A curve function that returns nonsense should throw where the
   * caller can see it, next to their own stack - deferred, it surfaces inside a
   * reel task where the spin swallows it and lands anyway. And the function is
   * then called exactly once per reel, so a caller may put a counter or an RNG
   * in it without the count depending on how the engine happens to schedule.
   *
   * `order` is the reel's place in the anticipation set, NOT its reel index:
   * `setAnticipation([4, 2, 3])` hands `order: 0` to reel 4 - the same ordering
   * `slowdown` interpolates over and `'stepwise'` protection releases in.
   */
  private _resolveAnticipationShapes(): void {
    this._resolvedCurves.clear();
    this._resolvedCells.clear();
    const curve = this._anticipationCurve;
    const cells = this._anticipationCells;
    if (curve == null && cells == null) return;

    const reels = this._anticipationReels;
    const total = reels.length;
    reels.forEach((reelIndex, order) => {
      if (typeof curve === 'function') {
        const segments = curve(order, total);
        if (!Array.isArray(segments) || segments.length === 0) {
          throw new Error(
            `setAnticipation(): the curve function returned no segments for reel ${reelIndex} ` +
              `(tease order ${order}). Return at least one segment.`,
          );
        }
        assertSegments(segments, `the curve function's return for reel ${reelIndex} (tease order ${order})`);
        this._resolvedCurves.set(reelIndex, segments);
      } else if (Array.isArray(curve)) {
        this._resolvedCurves.set(reelIndex, curve);
      }

      if (typeof cells === 'function') {
        const value = cells(order, total);
        if (!Number.isFinite(value) || value <= 0) {
          throw new Error(
            `setAnticipation(): the cells function returned ${String(value)} for reel ` +
              `${reelIndex} (tease order ${order}). Return a positive number of symbol pitches.`,
          );
        }
        this._resolvedCells.set(reelIndex, value);
      } else if (cells != null) {
        this._resolvedCells.set(reelIndex, cells);
      }

      const segments = this._resolvedCurves.get(reelIndex);
      if (segments) warnIfTravelUnreachable(segments, this._resolvedCells.get(reelIndex));
    });
  }

  private _stopDelayFor(reelIndex: number, speed: SpeedProfile): number {
    if (this._dropOrder) {
      const { order, step } = this._dropOrder;
      if (order === 'all') return 0;
      const place = this._staggerIndex(reelIndex);
      return (order === 'ltr' ? place : this._staggerCount() - 1 - place) * step;
    }
    // Past the end of an explicit array, no delay: `setStopDelays([])` is
    // documented as landing every reel at once.
    if (this._stopDelayOverride) return this._stopDelayOverride[reelIndex] ?? 0;
    // Per-reel handover: the fall's stagger already orders the board.
    if (this._handsOverPerReel()) return 0;
    // With groups the barrier already orders the board, so the stagger is
    // relative to the reel's place in ITS group. Keeping the whole-board offset
    // would re-add the ordering the barrier just enforced, on top of it.
    const group = this._groupIndexOf(reelIndex);
    if (group >= 0) {
      const within = (this._reelGroups as number[][])[group].indexOf(reelIndex);
      return Math.max(within, 0) * speed.stopDelay;
    }
    return this._staggerIndex(reelIndex) * speed.stopDelay;
  }

  /** A reel's place in this spin's start / stop stagger. */
  private _staggerIndex(reelIndex: number): number {
    return this._staggerRank?.get(reelIndex) ?? reelIndex;
  }

  /** How many places {@link _staggerIndex} counts over this spin. */
  private _staggerCount(): number {
    return this._staggerRank?.size ?? this._reels.length;
  }

  private _cachedFrames: string[][] | null = null;

  private _frameFor(reelIndex: number): string[] {
    if (!this._cachedFrames) return [];
    return this._cachedFrames[reelIndex];
  }

  /**
   * Emit `spin:allStarted` if every reel that is still going has reached SPIN,
   * at most once per round.
   *
   * This used to be inline in the per-reel chain, which meant only a reel
   * ENTERING spin could ever announce it. A partial slam that landed every
   * reel still waiting to start therefore left nobody to emit, and a listener
   * awaiting the event waited for ever - the event-contract twin of the
   * stop-sequence hang. Both callers now go through here.
   *
   * @returns whether this call was the one that emitted.
   */
  private _announceAllStartedIfReady(): boolean {
    if (this._allStartedEmitted) return false;
    for (let i = 0; i < this._reels.length; i++) {
      // Held reels never enter the phase chain, and partially-slammed reels
      // have already left it; neither gates the announcement.
      if (this._heldReels.has(i) || this._landedReels.has(i)) continue;
      const phase = this._activePhases.get(i);
      if (!phase || phase.name !== 'spin') return false;
    }
    this._allStartedEmitted = true;
    this._events.emit('spin:allStarted');
    return true;
  }

  /**
   * A tumble SPIN (not a refill, which has no fall) under handover `'reel'`:
   * each reel drops in on its own. The round-start profile's
   * `tumble.handover` wins over the builder's, and a live `setSpeed` cannot
   * change it mid-round: reels already released could never rejoin a
   * board-wide gate.
   */
  private _handsOverPerReel(): boolean {
    if (!this._roundFalls) return false;
    return (this._roundSpeed?.tumble?.handover ?? this.tumbleHandover) === 'reel';
  }

  private _tryBeginStopSequence(): void {
    if (!this._resultSymbols) return;

    // Per-reel handover: the frames are built once, the first time the result
    // and any reel are ready, and every reel that has reached SPIN is released
    // now; the rest are released as they reach it (`_startReel` calls back in).
    if (this._handsOverPerReel()) {
      if (!this._cachedFrames) this._buildStopFrames();
      this._resolveSpinningReels();
      return;
    }

    for (let i = 0; i < this._reels.length; i++) {
      // Held reels never enter a phase chain, and partially-slammed reels
      // have already left theirs. neither gates the stop sequence.
      if (this._heldReels.has(i) || this._landedReels.has(i)) continue;
      const phase = this._activePhases.get(i);
      if (!phase || phase.name !== 'spin') return;
    }

    this._buildStopFrames();
    this._resolveSpinningReels();
  }

  /** Build and cache every reel's stop frame from the result. */
  private _buildStopFrames(): void {
    if (!this._resultSymbols) return;

    // For MultiWays, the per-reel target cell count is whatever AdjustPhase
    // will reshape to. For frame-building purposes we need to send the
    // correct number of visible cells per reel. Pull the pending shape; if
    // unset, fall back to current reel.visibleCells.
    const pendingShape = this._hooks.peekTargetShape();
    const visibleCellsForReel = (i: number): number =>
      pendingShape ? pendingShape[i] : this._reels[i].visibleCells;

    // Big symbols: paint cross-reel OCCUPIED sentinels into the result grid
    // BEFORE per-reel frame building. The coordinator validates block fit
    // and rewrites cells; per-reel FrameBuilder then sees the sentinels and
    // RandomFillMiddleware skips them. Non-big-symbol slots are zero-cost.
    const decorated = this._coordinateBigSymbols(this._resultSymbols, visibleCellsForReel);

    // Build and cache frames using each reel's actual buffer/visible config.
    // Reels may differ in buffer size; build each independently. Held reels
    // get an empty placeholder. their entry is never read because no
    // StopPhase ever fires for them.
    const frames: string[][] = [];
    for (let i = 0; i < this._reels.length; i++) {
      if (this._heldReels.has(i)) {
        frames.push([]);
        continue;
      }
      const reel = this._reels[i];
      const cells = visibleCellsForReel(i);
      frames.push(
        this._frameBuilder.build(
          i,
          cells,
          reel.bufferStart,
          reel.bufferEnd,
          decorated[i],
        ),
      );
    }
    this._cachedFrames = frames;
  }

  /**
   * Resolve every non-held SpinPhase; each reel's _startReel awaits its own
   * spinDone, then independently runs ANTICIPATION/STOP. Held reels have no
   * SpinPhase to resolve, and a reel not in SPIN has nothing to resolve yet.
   */
  private _resolveSpinningReels(): void {
    for (let i = 0; i < this._reels.length; i++) {
      if (this._heldReels.has(i) || this._landedReels.has(i)) continue;
      const phase = this._activePhases.get(i);
      if (phase?.name !== 'spin') continue;
      (phase as SpinPhase).resolve();
    }
  }

  /**
   * The big-symbol coordinator (`coordinateBigSymbols`) on this set's reels:
   * buffer geometry from reel 0, symbol sizes from the builder's data.
   */
  /**
   * A block wider than one reel is drawn from its anchor's reel, so it lines
   * up only where every reel it spans has that reel's cell size and offset.
   * A reel resized by `setColumn()` and not reset yet, or a pyramid, breaks
   * that: warn, once, instead of drawing it out of line in silence.
   */
  private _warnMisalignedBlocks(grid: ColumnTarget[]): void {
    const data = this._hooks.symbolsData;
    grid.forEach((column, r) => {
      column.visible.forEach((id, cell) => {
        const size = data[id]?.size;
        if (!size || size.reels < 2) return;
        const anchor = this._reels[r];
        for (let k = 1; k < size.reels && r + k < this._reels.length; k++) {
          const other = this._reels[r + k];
          if (Math.abs(other.cellMain - anchor.cellMain) < 1e-6 && Math.abs(other.mainOffset - anchor.mainOffset) < 1e-6) continue;
          noticeWarnOnce(
            'wide-block-misaligned',
            `setResult: '${id}' (${size.reels}x${size.cells}) at (reel ${r}, cell ${cell}) spans reels whose cells ` +
              'do not line up (a different cell size or offset), so it draws out of line with them. Land it on ' +
              'reels of one geometry: call resetColumns() before a spin that can land it.',
          );
          return;
        }
      });
    });
  }

  private _coordinateBigSymbols(
    grid: ColumnTarget[],
    visibleCellsForReel: (i: number) => number,
    mode: 'land' | 'rest' = 'land',
  ): ColumnTarget[] {
    return coordinateBigSymbols(grid, {
      visibleCellsForReel,
      symbolsData: this._hooks.symbolsData,
      bufferStart: this._reels[0]?.bufferStart ?? 0,
      bufferEnd: this._reels[0]?.bufferEnd ?? 0,
      mode,
    });
  }

  /**
   * Throw for a target cell that names a symbol nobody registered. Such an id
   * fails inside the reel, when the symbol is swapped in: after the reels are
   * moving, where the round can no longer end. Checked on the coordinated
   * grid, because a cell a big symbol covers holds the sentinel by then,
   * whatever the caller put in it. A held reel lands nothing, so its column
   * is not read at all.
   */
  private _assertRegisteredIds(
    decorated: readonly ColumnTarget[],
    context: string,
    held?: ReadonlySet<number>,
  ): void {
    const registered = this._hooks.symbolsData;
    decorated.forEach((column, i) => {
      if (held?.has(i)) return;
      for (const id of [...(column.bufferStart ?? []), ...column.visible, ...(column.bufferEnd ?? [])]) {
        if (id === undefined || id === OCCUPIED_SENTINEL) continue;
        if (Object.prototype.hasOwnProperty.call(registered, id)) continue;
        throw new Error(
          `${context} column ${i}: symbol '${id}' is not registered. Register it with builder.symbols(...).`,
        );
      }
    });
  }

  private _markLanded(reelIndex: number): void {
    if (this._landedReels.has(reelIndex)) return;
    this._landedReels.add(reelIndex);

    // Unblock the next reel in a 'sequential' anticipation chain (no-op for
    // other stagger modes, which register no resolvers).
    const landedResolve = this._reelLandedResolvers.get(reelIndex);
    if (landedResolve) {
      this._reelLandedResolvers.delete(reelIndex);
      landedResolve();
    }

    // Tease-end signal, fired only for reels that actually teased this spin, so
    // a listener can stop that reel's tension SFX / glow without tracking the
    // anticipation set itself. Fired before `spin:reelLanded` so consumers see
    // "tease over" then "reel landed" in a natural order.
    if (this._teasingReels.delete(reelIndex)) {
      this._reels[reelIndex].notifyAnticipationEnd();
      this._events.emit('anticipation:reelEnd', { reelIndex });
    }

    const reel = this._reels[reelIndex];
    const symbols = reel.getVisibleSymbols();
    reel.events.emit('landed', symbols);
    this._events.emit('spin:reelLanded', reelIndex, symbols);

    // A quicken press completes as the last reel it freed lands, however it
    // got down (its own stop, or a slam that cut it).
    for (let b = this._quickenBatches.length - 1; b >= 0; b--) {
      const batch = this._quickenBatches[b];
      if (!batch.pending.delete(reelIndex) || batch.pending.size > 0) continue;
      this._quickenBatches.splice(b, 1);
      this._events.emit('skip:completed', skipInfo(batch.reels, batch.partial, batch.ctx));
    }

    // All NON-HELD reels accounted for → finish. Held reels never
    // _markLanded, but their slots count toward `reels.length`, so we
    // compare against the count that was supposed to actually animate.
    // `_isSpinning`: a `spin:reelLanded` listener that called `slamStop()`
    // landed the rest of the round inside the emit above, and the last of
    // those landings already finished it.
    if (this._isSpinning && this._landedReels.size === this._reels.length - this._heldReels.size) {
      this._finishSpin();
    }
  }

  /**
   * Wire up the optional abort signal and timeout watchdog for this spin.
   * Both routes call `_abortSpin`, which force-stops the reels and rejects the
   * spin promise. Cleared by `_finishSpin` / `_abortSpin` when the spin settles.
   */
  private _armSpinWatchdog(options: SpinOptions | undefined, generation: number): void {
    this._clearSpinWatchdog();

    const signal = options?.signal;
    const timeoutMs = options?.timeoutMs;
    if (!signal && (timeoutMs === undefined || timeoutMs <= 0)) return;

    const cleanups: Array<() => void> = [];

    if (signal) {
      const onAbort = (): void => {
        if (generation !== this._spinGeneration) return;
        this._abortSpin(this._abortError(signal), 'signal');
      };
      signal.addEventListener('abort', onAbort);
      cleanups.push(() => signal.removeEventListener('abort', onAbort));
    }

    if (timeoutMs !== undefined && timeoutMs > 0) {
      // On the set's clock: a paused set (a hidden tab) is not a late server.
      const timer = new AbortController();
      this._spinTimer = timer;
      void this._clock.wait(timeoutMs, timer.signal).then(() => {
        if (timer.signal.aborted) return;
        this._spinTimer = null;
        if (generation !== this._spinGeneration) return;
        const error = new Error(
          `spin() exceeded its ${timeoutMs}ms watchdog without a result. ` +
            'setResult() was never called (most often a failed or timed-out server ' +
            'request). The round is void: the reels went back to the board they started from.',
        );
        error.name = 'TimeoutError';
        this._abortSpin(error, 'timeout');
      });
      cleanups.push(() => this._disarmSpinTimeout());
    }

    this._spinWatchdogCleanup = () => {
      for (const c of cleanups) c();
    };
  }

  /**
   * Turn the `timeoutMs` watchdog off for this round and leave the abort
   * signal armed. Called once `setResult()` accepts a result: the watchdog is
   * there for a result that never comes, and a landing that has its result
   * takes as long as its stops, teases and bounces take.
   */
  private _disarmSpinTimeout(): void {
    if (this._spinTimer !== null) {
      this._spinTimer.abort();
      this._spinTimer = null;
    }
  }

  private _clearSpinWatchdog(): void {
    if (this._spinWatchdogCleanup) {
      this._spinWatchdogCleanup();
      this._spinWatchdogCleanup = null;
    }
  }

  private _abortError(signal: AbortSignal): Error {
    const reason = (signal as AbortSignal & { reason?: unknown }).reason;
    if (reason instanceof Error) return reason;
    if (typeof reason === 'string' && reason.length > 0) return new Error(reason);
    return new Error('spin() was aborted via SpinOptions.signal before the reels landed.');
  }

  /**
   * End the round in flight from game code: a lost connection, a server
   * error the request layer reported. Same recovery as the spin's `signal`.
   * Returns `false` when nothing is spinning.
   */
  abortSpin(reason?: unknown): boolean {
    if (!this._isSpinning) return false;
    let error: Error;
    if (reason instanceof Error) {
      error = reason;
    } else {
      error = new Error(
        typeof reason === 'string' && reason.length > 0
          ? reason
          : 'spin() was aborted with abortSpin() before the reels landed.',
      );
      error.name = 'AbortError';
    }
    this._abortSpin(error, 'abort');
    return true;
  }

  /**
   * Force-stop an in-flight spin and reject its promise, through the `_slam()`
   * recovery with its skip events silenced (an abort is not a press). With no
   * result the round is void and the reels land on the board they started
   * from; with one they land on it. `_finishSpin()` then rejects instead of
   * resolving, because `_pendingAbortError` is set.
   */
  private _abortSpin(error: Error, cause: SpinAbortCause): void {
    if (!this._isSpinning) return;
    this._clearSpinWatchdog();
    const voided = this._resultSymbols === null;
    this._pendingAbortError = error;
    this._pendingAbort = { cause, voided };
    if (voided && this._startBoard) {
      this._hooks.clearTargetShape();
      this._resultSymbols = this._startBoard;
    }
    this._slam(undefined, SLAM_CTX, true);
  }

  private _finishSpin(): void {
    this._clearSpinWatchdog();

    // Abort/timeout path: reject and skip the success events. _slam() already
    // force-stopped the reels on the way here.
    const abortError = this._pendingAbortError;
    this._startBoard = null;
    if (abortError) {
      const abort = this._pendingAbort ?? { cause: 'abort' as const, voided: false };
      this._pendingAbortError = null;
      this._pendingAbort = null;
      this._lastRoundAborted = true;
      this._isSpinning = false;
      this._activePhases.clear();
      this._cachedFrames = null;
      this._hooks.clearTargetShape();
      const reject = this._currentSpinReject;
      this._currentSpinResolve = null;
      this._currentSpinReject = null;
      this._events.emit('spin:aborted', { cause: abort.cause, error: abortError, voided: abort.voided });
      if (reject) reject(abortError);
      return;
    }

    const result: SpinResult = {
      symbols: this._reels.map((r) => r.getVisibleSymbols()),
      wasSkipped: this._wasSkipped,
      skipMode: this._skipMode,
      skipContext: this._skipCtx,
      duration: performance.now() - this._spinStartTime,
    };

    this._isSpinning = false;
    this._activePhases.clear();
    this._cachedFrames = null;
    // MultiWays: the target shape was applied this spin; clear it so the next
    // spin starts fresh. Non-MultiWays: this is a no-op.
    this._hooks.clearTargetShape();

    // Taken before the events: a listener may start the next round (autoplay
    // from `spin:complete`), and that round keeps its resolver in the same
    // field. `finally`, so a listener that throws cannot keep the promise.
    const resolve = this._currentSpinResolve;
    this._currentSpinResolve = null;
    this._currentSpinReject = null;
    try {
      this._events.emit('spin:allLanded', result);
      this._events.emit('spin:complete', result);
    } finally {
      resolve?.(result);
    }
  }

  /**
   * Emit `spin:start` for a round that has taken the spinning state but has
   * started nothing yet. A listener that throws ends the round there: the
   * error reaches the caller, and the set is at rest for the next call
   * instead of "spinning" for good with no reel in flight.
   */
  private _emitSpinStart(): void {
    try {
      this._events.emit('spin:start');
    } catch (error) {
      this._isSpinning = false;
      throw error;
    }
  }

  private _onTick(ticker: Ticker): void {
    if (!this._isSpinning) return;

    if (this._clock.paused) return;
    const deltaMs = this._clock.delta(ticker.deltaMS);
    for (const reel of this._reels) {
      reel.update(deltaMs);
    }
    for (const phase of this._activePhases.values()) {
      if (phase.isActive) {
        phase.update(deltaMs);
      }
    }
    for (const reel of this._reels) reel.syncSymbolLayer();
  }
}
