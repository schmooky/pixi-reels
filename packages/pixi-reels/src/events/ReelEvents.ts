import type { Container } from 'pixi.js';
import type {
  SpeedProfile,
  Win,
  SymbolPosition,
  SkipContext,
  SkipMode,
} from '../config/types.js';
import type { CellPin, PinExpireReason } from '../pins/CellPin.js';
import type { ReelSymbol } from '../symbols/ReelSymbol.js';
import type { ClockState } from '../utils/ReelClock.js';
import type { ExpandResult, ExpandStep, ExpandStepLanded } from '../core/expand.js';

// Re-export SymbolPosition (lives in config/types) so existing imports
// from this module keep working.
export type { SymbolPosition };

/** What ended a round early: the spin's `signal`, its `timeoutMs` watchdog, or `abortSpin()`. */
export type SpinAbortCause = 'signal' | 'timeout' | 'abort';

/** Payload of `spin:aborted`. */
export interface SpinAbortInfo {
  cause: SpinAbortCause;
  /** The error the `spin()` promise rejects with. */
  error: Error;
  /**
   * `true` when no result had arrived: the round is void and the reels went
   * back to the board they started from. `false` when a result had been set:
   * the reels landed on it at once.
   */
  voided: boolean;
}

/** Payload of `listener:error`. */
export interface ListenerErrorInfo {
  /** The event the listener was handling. */
  event: string;
  error: unknown;
  /** Set when the listener was on `reel.events` rather than `reelSet.events`. */
  reelIndex?: number;
}

/** Result returned when a spin completes. */
export interface SpinResult<Id extends string = string> {
  /** Final symbol grid [reelIndex][cellIndex]. */
  symbols: Id[][];
  /** Whether a skip press freed reels this spin, in either mode, or the engine slammed it. */
  wasSkipped: boolean;
  /** The mode of the last press that freed reels, `null` when none did. */
  skipMode: SkipMode | null;
  /**
   * The last press that freed reels, as its `skip:requested` carried it:
   * `mode`, the profile a quicken named, the game's `payload`. `null` when
   * none did; `{ mode: 'slam' }` when the engine slammed with no press behind
   * it (an abort, a timeout, `slamStop()`).
   */
  skipContext: SkipContext | null;
  /** Total spin duration in milliseconds. */
  duration: number;
}

/**
 * What `skip:requested` and `skip:completed` carry: the press as every phase
 * saw it in `onSkip(ctx)` (`mode`, the `speed` profile a quicken named, the
 * game's `payload`), plus the reels it freed and whether reels are still
 * spinning after it. An engine slam (an abort, a timeout, error recovery,
 * `slamStop()`) has no press behind it: `mode: 'slam'`, no `speed`, no
 * `payload`. Keys the press did not set are absent, not `undefined`.
 */
export interface SkipInfo extends SkipContext {
  /** The reels this press frees; landed and held reels are excluded. */
  reels: number[];
  /** `true` when reels are still spinning after this press. */
  partial: boolean;
}

/** Where a step of a phase on `runSteps()` is, as `reel.events` reports it in `phase:step`. */
export type PhaseStepStatus = 'start' | 'end' | 'skipped' | 'cut' | 'cancelled';

/**
 * The press behind a `SkipContext` or `SkipInfo` as events and results carry
 * it: a fresh object, `mode` and only the keys the press set.
 */
export function skipContextOf(ctx: SkipContext): SkipContext {
  const copy: SkipContext = { mode: ctx.mode };
  if (ctx.speed) copy.speed = ctx.speed;
  if (ctx.payload !== undefined) copy.payload = ctx.payload;
  return copy;
}

/**
 * Summary returned by `reelSet.runCascade(...)`. Defined here (rather than
 * in `core/ReelSet.ts`) so the public events module owns the shape;
 * `core/ReelSet.ts` re-exports the type under the same name.
 */
export interface RunCascadeResult {
  /** Number of refill stages that actually ran (0 = the initial grid had no wins). */
  chainLength: number;
  /** Sum of `winners.length` across every refill stage. */
  totalWinners: number;
  /** Grid after the last refill (or the input grid if `chainLength === 0`). */
  finalGrid: string[][];
  /** True when the chain ended early because the player slammed mid-cascade. */
  wasSkipped: boolean;
  /**
   * The press that ended the chain, as its `skip:requested` carried it
   * (`mode`, `speed`, `payload`); `null` when no press did. An abort through
   * `signal` is an engine slam: `{ mode: 'slam' }`.
   */
  skipContext: SkipContext | null;
}

/** Events emitted by a ReelSet. */
export interface ReelSetEvents extends Record<string, unknown[]> {
  'spin:start': [];
  'spin:allStarted': [];
  'spin:stopping': [reelIndex: number];
  /**
   * A reel has BEGUN its anticipation tease (fired after any stagger offset,
   * i.e. the moment it actually starts slowing). Carries the reel's place in
   * the tease sequence so you can drive per-step tension SFX / a pitch ramp
   * (`order / (total - 1)`) / escalating visuals without re-deriving which
   * reels are teasing from `spin:stopping`. Only fires for reels that tease
   * (in the anticipation set AND the effective hold is > 0).
   *   - `reelIndex`: the reel now teasing.
   *   - `order`: 0-based position within the anticipation set (0 = first tease).
   *   - `total`: number of reels teasing this spin.
   */
  'anticipation:reel': [info: { reelIndex: number; order: number; total: number }];
  /**
   * A teasing reel's tease has ENDED (the reel landed). Fires only for reels
   * that actually teased, just before that reel's `spin:reelLanded`. Pair with
   * `anticipation:reel` to bracket a per-reel tension effect.
   */
  'anticipation:reelEnd': [info: { reelIndex: number }];
  /**
   * One leg of an anticipation `curve` has begun on a reel. Fires once per
   * segment, in order, only for teases configured with a curve.
   *
   * The bookend events say a tease started and ended; this says which leg is
   * playing, so a surge can get a different sound from the crawl that follows
   * it without polling `reel.speedNormalized` and inferring the boundary.
   *   - `reelIndex`: the teasing reel.
   *   - `index` / `total`: this leg's place in the curve.
   *   - `speed`: the leg's target as a multiple of `spinSpeed` (as authored).
   *   - `targetSpeed`: the same target in px/frame.
   */
  'anticipation:segment': [
    info: {
      reelIndex: number;
      index: number;
      total: number;
      speed: number;
      targetSpeed: number;
    },
  ];
  /**
   * A reel is ON its result frame: the strip is snapped, every visible symbol
   * has had `onReelLanded()`, and the landing bounce (if any) is about to
   * tween. The frame to start a landing-coupled presentation on - an overlay,
   * a per-reel SFX, a symbol takeover.
   *
   * Fires after the `onReelLanded()` loop by contract, so a listener that
   * takes a landed symbol's track over finds the engine's own landing already
   * set and can replace it in the same tick. Fires on every landing path -
   * animated stop, slam, and each cascade refill stage that lands new
   * symbols on the reel - and, unlike `spin:reelLanded`, is not deduplicated
   * per spin.
   *
   * `spin:reelLanded` is the LATER bookend: it fires when the reel is fully
   * at rest, a whole `bounceDuration` after this one on an animated stop, and
   * in the same tick as this one on a slam, which has no bounce.
   */
  'spin:reelLanding': [reelIndex: number, symbols: string[]];
  'spin:reelLanded': [reelIndex: number, symbols: string[]];
  'spin:allLanded': [result: SpinResult];
  'spin:complete': [result: SpinResult];
  /**
   * The round ended early, through the spin's `signal`, its watchdog or
   * `abortSpin()`. Fires instead of `spin:allLanded` / `spin:complete`, after
   * the reels are at rest and just before the `spin()` promise rejects: put
   * the error UI up and re-enable the spin button here.
   */
  'spin:aborted': [info: SpinAbortInfo];
  /**
   * A listener on `reelSet.events` or on a `reel.events` threw. The engine
   * and the other listeners carried on. Without a listener for this event the
   * error is logged (code `listener-threw`).
   */
  'listener:error': [info: ListenerErrorInfo];
  /**
   * A skip press freed reels. `reels` lists the indices this press frees
   * (already-landed and held reels are excluded), `partial` is `true` when
   * reels are still spinning after it (a tease-protected press, a reel group,
   * or a `slamStop({ reels })` / `slamStop({ except })` call), and `mode`
   * says what freeing means: `'slam'` places them now, `'quicken'` asks each
   * for its landing sooner and the landing arrives as the usual
   * `spin:reelLanding` / `spin:reelLanded`. `speed` and `payload` are the
   * press's own, the same `SkipContext` every phase's `onSkip(ctx)` saw.
   */
  'skip:requested': [info: SkipInfo];
  /**
   * The same press, once its reels are down: in the same tick for a slam,
   * as the last freed reel lands for a quicken (however it got down, its own
   * stop or a later slam). The same `info` its `skip:requested` carried.
   */
  'skip:completed': [info: SkipInfo];
  /**
   * `requestSkip()` came before the result: the press is kept and fires the
   * moment the result arrives. The same context its `skip:requested` will
   * carry, minus the reels, which are not known yet.
   */
  'skip:queued': [info: SkipContext];
  /**
   * Round-aware `skip()` first-press boost: in standard (non-cascade)
   * mode, the engine switched the active speed profile to the fastest
   * registered one for the rest of this round. Fires once per round on
   * the first `skip()` press only, alongside the slam. never on
   * subsequent presses, never on `slamStop()` or `requestSkip()`, and
   * never in cascade mode (which auto-slams refills instead of boosting
   * speed). The round-end restore on the next `spin()` does not fire
   * this event; listen to `speed:changed` if you need that signal.
   */
  'skip:boosted': [info: { previous: SpeedProfile; current: SpeedProfile }];
  'speed:changed': [profile: SpeedProfile, previous: SpeedProfile];
  /** The set's clock was paused, resumed or given a new time scale. */
  'clock:changed': [state: ClockState];
  'spotlight:start': [positions: SymbolPosition[]];
  'spotlight:end': [];
  /**
   * WinPresenter started a sequence. Fires once per `show()` call, with
   * the full list of wins in the order they'll be shown (sorted by
   * `value` desc by default).
   */
  'win:start': [wins: readonly Win[]];
  /**
   * A single win is now being presented. Fires once per win per cycle.
   * before `win:symbol` fires for its cells. Subscribe to draw per-win
   * visuals (payline polyline, cluster outline, number popup) using
   * `reelSet.getCellBounds(reel, cell)`.
   */
  'win:group': [win: Win, cells: readonly SymbolPosition[]];
  /**
   * A specific cell is being animated. Fires once per cell per win per
   * cycle. `symbol` is typed as `unknown` to keep this module free of
   * symbol-layer imports; cast to `ReelSymbol` (or your subclass).
   * When `WinPresenter.stagger > 0`, successive cells fire this event
   * one after another with that gap.
   */
  'win:symbol': [symbol: unknown, cell: SymbolPosition, win: Win];
  /** WinPresenter finished. either naturally (`complete`) or via abort. */
  'win:end': [reason: 'complete' | 'aborted'];
  /**
   * A pin was placed at a cell. The pin's `originCell` is captured at
   * placement and frozen for its lifetime; on MultiWays slots it controls
   * how the pin migrates across reshapes (see `pin:migrated`). For
   * non-MultiWays slots `originCell === pin.cell` and never changes. but
   * the field is still on the payload, so trace logs can show the intent.
   */
  'pin:placed': [pin: CellPin];
  'pin:moved': [pin: CellPin, from: { reel: number; cell: number }];
  'pin:expired': [pin: CellPin, reason: PinExpireReason];
  /**
   * MultiWays: a pin was relocated by an AdjustPhase reshape because its
   * `originCell` either no longer fits within the new shape (`clamped: true`)
   * or fits at a cell that differs from its current visual position.
   *
   * Always fires from a MultiWays AdjustPhase. non-MultiWays slots never
   * emit this event.
   */
  'pin:migrated': [
    pin: CellPin,
    info: { fromCell: number; toCell: number; clamped: boolean; reelIndex: number },
  ];
  /**
   * MultiWays: `setShape(cellsPerReel)` recorded a new target shape for the
   * upcoming AdjustPhase. Fires before any geometry change. No-op for
   * non-MultiWays slots. they never see this event.
   */
  'shape:changed': [cellsPerReel: number[]];
  /** `resize()` laid the board out at a new cell size or gap. */
  'layout:changed': [info: { symbolWidth: number; symbolHeight: number; gap: { x: number; y: number } }];
  /**
   * MultiWays: per-reel AdjustPhase entry. `fromCells` is the cell count
   * before the reshape; `toCells` is the cell count after.
   */
  'adjust:start': [info: { reelIndex: number; fromCells: number; toCells: number }];
  /** MultiWays: per-reel AdjustPhase exit. */
  'adjust:complete': [info: { reelIndex: number }];
  /**
   * The board grew: reels `from .. from + count - 1` were added by
   * `addReels()` or an `expand()` step. They are already in `reelSet.reels`
   * and the viewport and mask cover them, so this is the place to move a
   * camera or size a frame to the new bounds.
   */
  'reels:added': [info: { from: number; count: number }];
  /**
   * The board shrank: reels `from .. from + count - 1` were removed by
   * `removeReels()` and destroyed.
   */
  'reels:removed': [info: { from: number; count: number }];
  /**
   * The board grew taller: `addRows()` added `count` rows below the last one
   * on every reel. `rows` is each reel's row count now. The viewport and mask
   * already cover them.
   */
  'rows:added': [info: { count: number; rows: number[] }];
  /** The board got shorter: `removeRows()` took `count` rows off every reel. `rows` is each reel's count now. */
  'rows:removed': [info: { count: number; rows: number[] }];
  /**
   * One reel changed its cells at rest: `setColumn()`, `splitSymbol()` (a
   * symbol split into more cells) or `resetColumns()`. Under
   * `height: 'keep'` the count changes and the reel's height does not; read
   * the reel's `cellMain` for its new cell size.
   */
  'column:set': [info: { reelIndex: number; fromCells: number; toCells: number }];
  /** `expand()` started: the board grows from `from` reels to `to`, in `steps` steps. */
  'expand:start': [info: { from: number; to: number; steps: number }];
  /** An `expand()` step added its reels; they spin next. Fires before the step's `onStepAdded`. */
  'expand:stepAdded': [step: ExpandStep];
  /** An `expand()` step's reels landed. Fires before the step's `onStepLanded`. */
  'expand:stepLanded': [step: ExpandStepLanded];
  /** `expand()` finished: every step landed (or was fast-forwarded). */
  'expand:complete': [result: ExpandResult];
  /**
   * `expand()` is over, whichever way: `'complete'` right after
   * `expand:complete`, `'failed'` when it threw (a hook, a bad step). The one
   * place to put a UI back, the way `win:end` closes a presentation.
   */
  'expand:end': [reason: 'complete' | 'failed'];
  /**
   * Tumble cascade: this reel's fall-out animation just started. Fires once
   * per reel per `spin()` (never on `refill()`. refill skips the fall).
   */
  'cascade:fall:start': [info: { reelIndex: number }];
  /**
   * Tumble cascade: about to animate one symbol's fall-out. Fires once per
   * visible symbol per `cascade:fall:start`, right BEFORE the GSAP tween
   * begins. listeners can start parallel tweens on any other view property
   * (scale, alpha, badge text, spine track) and they'll run in sync with
   * the library's `view.y` animation.
   *
   *   - `symbol`. the `ReelSymbol` about to fall (current id, current view)
   *   - `view`. the symbol's PixiJS container (same as `symbol.view`)
   *   - `duration`, `ease`, `distance`. what the library will animate
   *   - `signal`. aborts when the fall is skipped / slammed. Register a
   *     one-shot `signal.addEventListener('abort', cleanup, { once: true })`
   *     to kill any parallel tweens or `gsap.delayedCall` handles your
   *     listener started, so a slam-stop doesn't leave squish / bounce
   *     timers firing after the library has snapped the view to its
   *     final position.
   */
  'cascade:fall:symbol': [info: {
    symbol: ReelSymbol;
    view: Container;
    reelIndex: number;
    cellIndex: number;
    duration: number;
    ease: string;
    distance: number;
    signal: AbortSignal;
  }];
  /** Tumble cascade: this reel's fall-out animation finished. */
  'cascade:fall:end': [info: { reelIndex: number }];
  /**
   * Tumble cascade: new symbol identities just landed in the reel buffer.
   * Fires AFTER `placeSymbols` snaps everything to grid, BEFORE the drop-in
   * tween starts. the canonical spot to apply per-symbol decorations
   * (multiplier badges, sticky markers) so they fall WITH the symbol.
   *
   * `cascade:place` is a single-moment placement (no animation), so it has
   * no `:start` counterpart. only this `:end`.
   *
   *   - `isInitial: true` on Moment A (after a `spin()` click). Every visible
   *     cell is "new". `winnerCells` is `[]` because there's no prior grid.
   *   - `isInitial: false` on Moment B (a `refill()`). `winnerCells` lists the
   *     cell indices whose old symbols were cleared by the win; cells in that
   *     set are new arrivals, the rest are survivors sliding down to fill
   *     holes. Pair with `computeDropOffsets` (or just walk `winnerCells`
   *     yourself) if you need to decorate only new arrivals.
   */
  'cascade:place:end': [info: {
    reelIndex: number;
    placedSymbols: readonly ReelSymbol[];
    isInitial: boolean;
    winnerCells: readonly number[];
  }];
  /** Tumble cascade: this reel's drop-in animation just started. */
  'cascade:dropIn:start': [info: { reelIndex: number }];
  /**
   * Tumble cascade: about to animate one symbol's drop-in. Same contract as
   * `cascade:fall:symbol`. fires right BEFORE the tween, listeners may
   * start parallel tweens. `offsetCells` is the number of cells this symbol
   * will traverse (1 for top-cell refills, more for survivors sliding past
   * larger holes).
   *
   * `signal` aborts when the drop-in is skipped / slammed. Use it to kill
   * parallel tweens or `gsap.delayedCall` handles (landing squish, bounce,
   * badge animations) so a slam-stop doesn't leave timers firing after
   * the library has snapped the view to its grid position.
   */
  'cascade:dropIn:symbol': [info: {
    symbol: ReelSymbol;
    view: Container;
    reelIndex: number;
    cellIndex: number;
    duration: number;
    ease: string;
    offsetCells: number;
    signal: AbortSignal;
  }];
  /** Tumble cascade: this reel's drop-in animation finished. */
  'cascade:dropIn:end': [info: { reelIndex: number }];
  /**
   * Tumble cascade. two-stage refill only: this reel's GRAVITY stage just
   * started. Gravity = surviving symbols sliding down to fill the holes the
   * winners left behind, without any new symbols entering yet. New symbols
   * stay hidden above the viewport until `cascade:dropIn:start` fires later
   * in the same refill (after `gravityHoldMs`).
   *
   * NEVER fires in the default `mode: 'combined'` refill. only when the
   * caller opts into `mode: 'gravity-then-drop'` on `refill()` /
   * `runCascade({ refillMode: ... })`.
   */
  'cascade:gravity:start': [info: { reelIndex: number }];
  /**
   * Tumble cascade. two-stage refill only: about to animate one survivor
   * sliding down. Same contract as `cascade:dropIn:symbol` but scoped to
   * survivors (no new symbols). `offsetCells` is how many cells this
   * survivor will slide down.
   *
   * Reels where no survivor moves (e.g. all winners landed at the top of
   * the column) skip this event entirely. the gravity stage has nothing
   * to animate there.
   */
  'cascade:gravity:symbol': [info: {
    symbol: ReelSymbol;
    view: Container;
    reelIndex: number;
    cellIndex: number;
    duration: number;
    ease: string;
    offsetCells: number;
    signal: AbortSignal;
  }];
  /**
   * Tumble cascade. two-stage refill only: this reel's gravity stage just
   * finished. Fires per-reel; the global hold (`gravityHoldMs`) begins
   * AFTER the slowest reel reports this event.
   */
  'cascade:gravity:end': [info: { reelIndex: number }];
  /**
   * Tumble cascade. two-stage refill only: a user-supplied gate
   * (`gravityHold` promise/factory or `onGravityComplete` callback)
   * rejected or threw. The engine logs the error to `console.error` and
   * slams the refill so the awaited `refill()` / `runCascade()` promise
   * still settles. but the original rejection reason would otherwise be
   * lost. Listen here to forward the error to your own logger / alarm /
   * error reporter.
   *
   *   - `error`. whatever the user-supplied promise rejected with (or
   *     `onGravityComplete` threw). Typed `unknown` because user code is
   *     free to throw anything.
   */
  'cascade:gravity:error': [info: { error: unknown }];
  /**
   * Tumble cascade: a single chain stage just started.
   *
   * Fired inside `runCascade(...)` after `detectWinners` returns a non-empty
   * list, BEFORE `destroySymbols` runs. The canonical place to cue
   * per-cascade SFX, light up a chain counter HUD, or freeze auto-play
   * controls for the duration of the stage. Pair with `cascade:chain:end`
   * for symmetric setup / teardown.
   *
   *   - `chain`. 1-indexed chain stage number (1 on the first refill,
   *     2 on the second, etc.).
   *   - `winners`. cells about to be destroyed this stage.
   *   - `currentGrid`. grid as it stands right now (pre-destroy).
   */
  'cascade:chain:start': [info: {
    chain: number;
    winners: readonly { reel: number; cell: number }[];
    currentGrid: string[][];
  }];
  /**
   * Tumble cascade: a single chain stage just finished. both destroy AND
   * refill drop-in are done, and the chain is about to loop back to the
   * next `detectWinners` (or exit). The mirror of `cascade:chain:start`.
   *
   *   - `chain`. same 1-indexed chain stage number as `chain:start`.
   *   - `winners`. cells that were destroyed this stage.
   *   - `nextGrid`. the grid the next chain iteration will read.
   */
  'cascade:chain:end': [info: {
    chain: number;
    winners: readonly { reel: number; cell: number }[];
    nextGrid: string[][];
  }];
  /**
   * Tumble cascade: `destroySymbols(cells, ...)` is about to start. Fires
   * once per call. both inside `runCascade` and when consumers call
   * `destroySymbols` directly. Empty cell lists do NOT emit this event
   * (the call returns immediately with no animation).
   *
   * Use this to cue a `destroy` SFX, dim a HUD, or capture the pre-destroy
   * grid for replay logging. Synchronous; the destroy tweens start right
   * after listeners return.
   */
  'cascade:destroy:start': [info: { cells: readonly { reel: number; cell: number }[] }];
  /**
   * Tumble cascade: `destroySymbols(cells, ...)` just finished. every
   * cell's `playDestroy()` settled and the viewport dim (if any) was
   * restored. Mirror of `cascade:destroy:start`.
   *
   *   - `cells`. the cells the call was invoked with (same identity as
   *     the `start` payload).
   *   - `failed`. optional; present only when one or more
   *     `playDestroy()` promises rejected. The next `refill()` /
   *     `setResult()` resets these cells via `_replaceSymbol`, so the
   *     visible state recovers automatically. listen if you want to
   *     log / replay-mark / alarm on the rejection.
   */
  'cascade:destroy:end': [info: {
    cells: readonly { reel: number; cell: number }[];
    failed?: readonly { reel: number; cell: number }[];
  }];
  /**
   * Fires whenever the engine creates a visual overlay symbol for a pin
   * during a spin's motion phase. The `overlay` argument is the pooled
   * ReelSymbol instance. typed as `unknown` here to keep this module
   * free of symbol-layer imports; cast to your concrete symbol class.
   *
   * Use this hook to drive animation state on the overlay (e.g. set a
   * Spine animation track). The overlay is recycled on `pin:overlayDestroyed`.
   */
  'pin:overlayCreated': [pin: CellPin, overlay: unknown];
  /**
   * Fires when the engine is about to release a pin's visual overlay
   * back to the pool (on spin:allLanded, unpin, or pin replacement).
   * Use this hook to stop any animations or listeners you attached.
   */
  'pin:overlayDestroyed': [pin: CellPin, overlay: unknown];
  /**
   * A reel-at-rest nudge is about to tween. Fires **after** `Reel.nudge`
   * has finished pre-placing incoming symbols into the buffer and snapping
   * the strip to its pre-tween grid. i.e. the observable state at the
   * moment this event fires is the about-to-animate state, not the
   * pre-mutation state. To capture the pre-nudge frame, snapshot the
   * grid before awaiting the call.
   *
   * Nudges are always per-reel. multi-reel sync is via `Promise.all([...])`
   * of independent calls, each of which emits its own start/complete pair.
   *
   *   - `direction: 'forward'`. symbols visually move down, new symbols enter
   *     from the top of the visible window.
   *   - `direction: 'reverse'`. opposite: symbols move up, new symbols enter
   *     from the bottom.
   */
  'nudge:start': [info: {
    reelIndex: number;
    distance: number;
    direction: 'forward' | 'reverse';
  }];
  /**
   * A reel-at-rest nudge finished. the strip has snapped to its post-nudge
   * grid position. Mirror of `nudge:start`. `symbols` is the full new visible
   * column top-to-bottom (handy for win-detection re-runs).
   */
  'nudge:complete': [info: {
    reelIndex: number;
    distance: number;
    direction: 'forward' | 'reverse';
    symbols: string[];
  }];
  /**
   * A nudge was cancelled via `options.signal.abort()` or by destroying
   * the reel mid-tween. The strip has been snapped to its post-nudge
   * landed position (deterministic landing. the contract is "incoming
   * lands at these positions" regardless of how the tween ended), but
   * the original `nudge()` promise rejected with an `AbortError`.
   *
   * Listeners that animate alongside the nudge (HUDs, SFX) should treat
   * this as a "stop and clean up" signal, NOT a "the nudge finished
   * normally" signal. call animations should be cut, not played out.
   * `nudge:complete` does NOT fire alongside this event.
   */
  'nudge:cancelled': [info: {
    reelIndex: number;
    distance: number;
    direction: 'forward' | 'reverse';
    reason: string;
  }];
  'destroyed': [];
}

/** Events emitted by an individual Reel. */
export interface ReelEvents extends Record<string, unknown[]> {
  'phase:enter': [phaseName: string];
  'phase:exit': [phaseName: string];
  /**
   * A step of a phase running on `ReelPhase.runSteps()`: `start` as it
   * begins, `end` as it finishes on its own, `skipped` for a `cut` step a
   * quicken never started, `cut` for the `cut` step a quicken stopped in
   * flight, `cancelled` for the step a slam or a destroy stopped in flight.
   */
  'phase:step': [info: { phase: string; step: string; status: PhaseStepStatus }];
  'symbol:created': [symbolId: string, stripIndex: number];
  /**
   * The reel is on its result frame and its symbols have been told they
   * landed; the bounce has not started. Per-reel source of the set-level
   * `spin:reelLanding`.
   */
  'landing': [symbols: string[]];
  'landed': [symbols: string[]];
  'destroyed': [];
}
