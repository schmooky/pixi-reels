import { CellTrack, type CellTrackHost } from '../../cascade/CellTrack.js';
import type { Container } from 'pixi.js';
import { ReelPhase, respeedRate } from './ReelPhase.js';
import type { Reel } from '../../core/Reel.js';
import type {SpeedProfile, SkipContext } from '../../config/types.js';
import type { ReelSymbol } from '../../symbols/ReelSymbol.js';
import type { EventEmitter } from '../../events/EventEmitter.js';
import type { ReelSetEvents } from '../../events/ReelEvents.js';
import type { TumbleDropInConfig } from '../../cascade/TumbleConfig.js';
import {
  gravitySign,
  mergeDropInConfig,
  resolveCellOrder,
  resolveGravity,
} from '../../cascade/TumbleConfig.js';
import type { Direction } from '../../core/ReelAxis.js';
import { computeDropOffsets } from '../../cascade/tumbleAlgorithm.js';

export interface CascadeDropInPhaseConfig {
  /** Visible cells whose old symbols were winners. drives per-cell drop
   *  geometry. Empty AND `initial: false` ⇒ no animation on this reel. */
  winnerCells: number[];
  /** `true` for Moment A (initial spin: every cell drops from above);
   *  `false` for Moment B (refill: only winner-displaced cells animate). */
  initial: boolean;
  /**
   * Two-stage refill filter.
   *
   *   - `'all'` (default). animate every mover: survivors-sliding-down AND
   *     new-symbols-from-above. The classic single-phase refill.
   *   - `'gravity'`. animate only survivors that slide down to fill holes
   *     (`isNew === false` with offsetCells !== 0). New-symbol movers stay
   *     repositioned above the viewport with alpha=0. invisible, awaiting
   *     the second stage. Emits `cascade:gravity:*` events.
   *   - `'new'`. animate only new-symbol movers (`isNew === true`).
   *     Survivors are already at their grid Y from the prior gravity stage,
   *     so this phase reveals them at alpha=1 and only tweens the new
   *     arrivals down from above. Emits `cascade:dropIn:*` events.
   *
   * Used by `mode: 'gravity-then-drop'` on `refill()` to split one refill
   * into two animated beats with a hold in between.
   */
  role?: 'all' | 'gravity' | 'new';
  /** Reel-set event bus, injected by SpinController. */
  events: EventEmitter<ReelSetEvents>;
}

interface DropJob {
  cell: number;
  symbol: ReelSymbol;
  view: Container;
  startMain: number;
  finalMain: number;
  offsetCells: number;
}

/** How long one run of a fall or drop-in lasts end to end: `n` cells, staggered. */
function runLength(config: { duration: number; cellStagger: number }, cells: number): number {
  return config.cellStagger * Math.max(0, cells - 1) + config.duration;
}

/**
 * Drop-in half of the tumble cascade. Animates each visible symbol from
 * its computed origin (above the viewport for new symbols, its old grid
 * cell for survivors) down to its current grid position.
 *
 * Geometry comes from `computeDropOffsets`. Symbols whose `offsetCells`
 * resolves to zero (untouched survivors) skip the tween entirely.
 *
 * Resolves when every animated tween completes, then calls
 * `reel.notifyLanded()`.
 */
export class CascadeDropInPhase<TProfile extends SpeedProfile = SpeedProfile>
  extends ReelPhase<CascadeDropInPhaseConfig, TProfile>
  implements CellTrackHost
{
  readonly name = 'cascade:dropIn';
  readonly skippable = true;
  override readonly quickenable = true;

  protected readonly _baseDrop: Required<TumbleDropInConfig>;
  /** Resolved at `onEnter` time by merging the active speed profile's
   *  `tumble.dropIn` override (if any) over `_baseDrop`. Lives only for
   *  the duration of a single run so a `setSpeed` between phases is
   *  honoured on the next entry. */
  protected _drop: Required<TumbleDropInConfig>;
  /** The drop in flight: one track moves every mover of the column. */
  protected _track: CellTrack | null = null;
  /** This run's movers. Job objects are pooled: `_jobs` holds the live ones. */
  protected _jobs: DropJob[] = [];
  private readonly _jobPool: DropJob[] = [];
  /** Per run, reused: the job behind each track cell, in start order. */
  private readonly _trackJobs: DropJob[] = [];
  private readonly _handledAnchors = new Set<number>();
  private readonly _landedCells: number[] = [];
  private _role: 'all' | 'gravity' | 'new' = 'all';
  private _symbolEvent: 'cascade:dropIn:symbol' | 'cascade:gravity:symbol' = 'cascade:dropIn:symbol';
  /** Captured on enter so `onSkip` can emit the paired `:end` event
   *  without needing the config closure. */
  protected _events: EventEmitter<ReelSetEvents> | null = null;
  protected _endEvent: 'cascade:dropIn:end' | 'cascade:gravity:end' = 'cascade:dropIn:end';
  /** Per-run abort controller exposed on `cascade:dropIn:symbol` (or
   *  `cascade:gravity:symbol`) as `signal`. Aborts on `onSkip` so
   *  listener-scheduled tweens (landing squish, badge fade) can clean up
   *  alongside the library's own timeline. Stays un-aborted on natural
   *  completion. */
  protected _skipAbort: AbortController | null = null;

  /** Build-time gravity setting; `'auto'` resolves per reel at `onEnter`. */
  protected readonly _gravity: 'auto' | Direction;

  constructor(
    reel: Reel,
    speed: TProfile,
    drop: Required<TumbleDropInConfig>,
    gravity: 'auto' | Direction = 'auto',
  ) {
    super(reel, speed);
    this._baseDrop = drop;
    this._drop = drop;
    this._gravity = gravity;
  }

  protected onEnter(config: CascadeDropInPhaseConfig): void {
    const reel = this._reel;
    const axis = reel.axis;
    const visible = reel.visibleCells;
    const cellHeight = reel.motion.slotPitch;
    const events = config.events;
    const reelIndex = reel.reelIndex;
    const role = config.role ?? 'all';

    // Apply speed-profile tumble override. Falls back to the build-time
    // base when the profile doesn't define one.
    this._drop = mergeDropInConfig(this._baseDrop, this._speed.tumble?.dropIn);
    this._skipAbort = new AbortController();

    // Pick the event triplet for this role. Gravity uses its own channel so
    // listeners can distinguish "survivors slid into the holes" from "new
    // symbols entered". 'all' and 'new' both emit `cascade:dropIn:*`. they
    // are semantically the same drop-in beat (the 'new' role is just a
    // filtered variant where survivors already landed in stage 1).
    const startEvent = role === 'gravity' ? 'cascade:gravity:start' : 'cascade:dropIn:start';
    const symbolEvent = role === 'gravity' ? 'cascade:gravity:symbol' : 'cascade:dropIn:symbol';
    const endEvent = role === 'gravity' ? 'cascade:gravity:end' : 'cascade:dropIn:end';

    // Capture for `onSkip`. the `:start` event was just emitted, so any
    // skip from here must produce the paired `:end` to keep listeners
    // balanced.
    this._events = events;
    this._endEvent = endEvent;
    this._role = role;
    this._symbolEvent = symbolEvent;

    events.emit(startEvent, { reelIndex });

    // Gravity, not travel, decides which edge symbols enter from and which
    // edge survivors pack against. `computeDropOffsets` returns absolute cell
    // indices under that gravity, so `perHole` needs no sign of its own.
    const gravity = resolveGravity(this._gravity, axis.direction);
    const sign = gravitySign(gravity);
    const offsets = computeDropOffsets(visible, config.winnerCells, {
      initial: config.initial,
      gravity,
    });

    // Re-mask lifted unmask views before building drop jobs, all but the
    // cells that do not move in this stage. Movers are pre-positioned above
    // the viewport; a lifted view would render that whole approach outside
    // the mask. CascadePlacePhase already does this on the standard refill
    // path; this covers direct drop-in entries (two-stage refills re-enter
    // here after the gravity hold, during which notifyLanded may have
    // re-lifted). A cell that stays put keeps its lift: an untouched
    // survivor, or in the 'new' stage a survivor the gravity stage already
    // moved.
    reel.beginMotion(
      offsets
        .filter((off) => off.offsetCells === 0 || (role === 'new' && !off.isNew))
        .map((off) => off.cell),
    );

    // Build jobs and reset view.y to the pre-drop position. Survivors that
    // don't move (offsetCells === 0) are revealed where placeSymbols left
    // them. Movers are repositioned above the viewport, THEN revealed.
    // this avoids a single-frame flash at the grid position between
    // CascadePlacePhase (snaps view.y) and the first tween frame.
    //
    // Two-stage refill (`role === 'gravity' | 'new'`) skips a subset of
    // movers depending on origin:
    //   - 'gravity' . animate survivor-shifters (isNew === false). Keep
    //                  new-symbol movers (isNew === true) repositioned
    //                  above the viewport with alpha = 0 so they're ready
    //                  to drop in stage 2 without a flash.
    //   - 'new'     . animate new-symbol movers (isNew === true).
    //                  Survivors that slid in stage 1 are already at
    //                  their grid Y; reveal them at alpha = 1.
    // Released at the end of the last run (natural or skipped): empty here.
    const jobs: DropJob[] = this._jobs;
    // Big symbols: every occupied cell of a block resolves (via getAnchorCell /
    // getSymbolAt) to the SAME anchor view. Animate that view ONCE, driven by
    // the first visible cell of the block (top-to-bottom). Without this the
    // anchor gets one job per occupied cell, so: multiple tweens fight
    // over its main position (the jitter), `finalMain` is re-read after a
    // sibling job already moved the view to its startMain (wrong landing pos), and
    // per-symbol listeners (landing squish/bounce) fire N times on one view.
    const handledAnchors = this._handledAnchors;
    handledAnchors.clear();
    for (const off of offsets) {
      const anchorCell = reel.getAnchorCell(off.cell);
      if (anchorCell !== off.cell && handledAnchors.has(anchorCell)) continue;
      handledAnchors.add(anchorCell);

      const sym = reel.getSymbolAt(off.cell);

      if (off.offsetCells === 0) {
        // Untouched survivor. placeSymbols left it at its final position, visible.
        sym.view.visible = true;
        sym.view.alpha = 1;
        continue;
      }

      // Compute the main-axis start for any mover (gravity-correct origin).
      // Grid origins (`originalCell * cellHeight`) are absolute main
      // coordinates already expressed under this gravity, so they need no
      // sign. Fall distances are directional and carry `sign`: the mover
      // always starts on the gravity-entry side and travels toward the exit.
      const finalMain = axis.getMain(sym.view);
      let startMain: number;
      switch (this._drop.distance) {
        case 'auto':
          // `'auto'` = "every mover falls the full visible-cells distance,"
          // which is correct for Moment A (every cell is new) and for new
          // arrivals in Moment B (isNew). For a Moment B SURVIVOR
          // (not isNew), 'auto' would teleport the symbol from its
          // actual prior cell up above the viewport, then back down. a
          // visible discontinuity. Fall back to perHole geometry for those
          // movers so the survivor really does slide from its old cell.
          if (!config.initial && !off.isNew) {
            startMain = off.originalCell * cellHeight;
          } else {
            startMain = finalMain - sign * visible * cellHeight;
          }
          break;
        case 'perHole':
          startMain = off.originalCell * cellHeight;
          break;
        default:
          startMain = finalMain - sign * this._drop.distance;
      }

      const isNewSymbol = off.isNew;
      const skipForRole =
        (role === 'gravity' && isNewSymbol) ||
        (role === 'new' && !isNewSymbol);

      if (skipForRole) {
        if (role === 'gravity' && isNewSymbol) {
          // New symbol awaiting stage 2. invisible (alpha = 0) but parked
          // at the FINAL grid position, not at startMain. placeSymbols already
          // snapped the view to grid; we leave it there so stage 2's
          // `finalMain = axis.getMain(view)` read picks up the correct landing
          // position. (Stage 2 will reposition to startMain for the drop-in tween.)
          sym.view.alpha = 0;
          sym.view.visible = true;
        } else if (role === 'new' && !isNewSymbol) {
          // Survivor already animated by the gravity stage. reveal it
          // where placeSymbols originally targeted (the final grid position).
          axis.setMain(sym.view, finalMain);
          sym.view.alpha = 1;
          sym.view.visible = true;
        }
        continue;
      }

      // Move FIRST, then reveal. so the symbol never appears at the grid
      // position during the place→drop handover.
      axis.setMain(sym.view, startMain);
      sym.view.alpha = 1;
      sym.view.visible = true;
      const job = this._jobPool.pop() ?? { cell: 0, symbol: sym, view: sym.view, startMain: 0, finalMain: 0, offsetCells: 0 };
      job.cell = off.cell;
      job.symbol = sym;
      job.view = sym.view;
      job.startMain = startMain;
      job.finalMain = finalMain;
      job.offsetCells = off.offsetCells;
      jobs.push(job);
    }

    const dropSec = this._drop.duration / 1000;
    const staggerSec = this._drop.cellStagger / 1000;

    if (jobs.length === 0 || dropSec <= 0) {
      // Nothing to animate, or zero-duration recipe. snap and complete.
      for (const job of jobs) axis.setMain(job.view, job.finalMain);
      this._finish();
      return;
    }

    // For 'endFirst' order: walk jobs in reverse so the bottom-cell job
    // starts first. `jobs` is in cell order (top-to-bottom) because offsets
    // are built in that order, so reversing the walk is correct.
    //
    // The default `'auto'` resolves against gravity, so the stack fills from
    // the gravity-exit end - its "floor" - whichever screen edge that is.
    const reverseOrder = resolveCellOrder(this._drop.cellOrder, gravity) === 'endFirst';
    const track = CellTrack.from(reel._cellTracks).begin(this, axis.mainProp, dropSec, this._drop.ease);
    const trackJobs = this._trackJobs;
    trackJobs.length = 0;
    // Cells go on the track in the order they start; with no stagger they
    // all start together, in cell order.
    const reversed = reverseOrder && staggerSec > 0;
    for (let order = 0; order < jobs.length; order++) {
      const job = jobs[reversed ? jobs.length - 1 - order : order]!;
      trackJobs.push(job);
      track.cell(job.view, order * staggerSec, job.finalMain);
    }
    track.sealed();
    this._track = track;
    reel._clock._run(track);
  }

  /** @internal A mover starts: tell the per-symbol listeners, with the run's signal. */
  onCellStart(track: CellTrack, index: number): void {
    if (track !== this._track) return;
    const signal = this._skipAbort?.signal;
    if (!signal || !this._events?.hasListeners(this._symbolEvent)) return;
    const job = this._trackJobs[index]!;
    this._events.emit(this._symbolEvent, {
      symbol: job.symbol,
      view: job.view,
      reelIndex: this._reel.reelIndex,
      cellIndex: job.cell,
      duration: this._drop.duration,
      ease: this._drop.ease,
      offsetCells: job.offsetCells,
      signal,
    });
  }

  /** @internal A mover landed: out from under the mask on its own landing, not the reel's last. */
  onCellEnd(track: CellTrack, index: number): void {
    if (track !== this._track) return;
    this._reel.liftUnmasked(this._trackJobs[index]!.cell);
  }

  /** @internal */
  onHandOver(_track: CellTrack): void {}

  /** @internal */
  onTrackComplete(track: CellTrack): void {
    if (track !== this._track) return;
    this._finish();
  }

  private _finish(): void {
    const reel = this._reel;
    const jobs = this._jobs;
    this._track = null;
    this._events?.emit(this._endEvent, { reelIndex: reel.reelIndex });
    // Null the stored events ref so `onSkip` (if `forceComplete` is
    // called after natural completion) doesn't re-emit `:end` and
    // double-fire on balanced listeners.
    this._events = null;
    // Natural completion: drop the controller un-aborted. Listener
    // tweens scheduled off `cascade:dropIn:symbol` (squish, bounce)
    // are expected to settle on their own timeline.
    this._skipAbort = null;
    // Only stage that lands the reel: 'all' (combined) and 'new' (final
    // stage of two-stage). The gravity stage hands off to the drop-in
    // stage; that's where `notifyLanded` belongs. Landing notification
    // is MOVERS-ONLY (this stage's job cells): untouched survivors must
    // not replay their landing animation on every cascade stage.
    // Gravity movers get their reaction the moment they settle. the
    // reel itself still lands at the final stage.
    if (this._role === 'gravity') {
      for (const job of jobs) {
        job.symbol.onReelLanded(reel.landingContext(job.cell, job.symbol.symbolId));
      }
    } else {
      const landed = this._landedCells;
      landed.length = 0;
      for (const job of jobs) landed.push(job.cell);
      reel.notifyLanded(landed);
    }
    this._releaseJobs();
    this._complete();
  }

  /** Return this run's jobs to the pool. */
  private _releaseJobs(): void {
    for (const job of this._jobs) this._jobPool.push(job);
    this._jobs.length = 0;
    this._trackJobs.length = 0;
  }

  update(_deltaMs: number): void {}

  /**
   * A live `setSpeed`: the drop still running plays out at the new profile's
   * pace, relative to its new length.
   */
  protected override onRespeed(_previous: TProfile): void {
    const before = this._drop;
    this._drop = mergeDropInConfig(this._baseDrop, this._speed.tumble?.dropIn);
    const cells = Math.max(1, this._jobs.length);
    this.retime(this._track, respeedRate(runLength(before, cells), runLength(this._drop, cells)));
  }

  protected onSkip(ctx: SkipContext = { mode: 'slam' }): void {
    const axis = this._reel.axis;
    if (this._track) {
      this._track.kill();
      this._track = null;
    }
    // Snap every animating view to its final grid position.
    for (const job of this._jobs) {
      // A mover that already landed was lifted above the mask, where its
      // coordinate carries the reel's offset: it is where it belongs.
      if (job.view.parent === this._reel.container) axis.setMain(job.view, job.finalMain);
      job.view.alpha = 1;
      job.view.visible = true;
    }
    this._releaseJobs();

    // Defensive reveal: the two-stage `role === 'gravity'` path parks
    // new-symbol movers off-viewport at alpha = 0, and those aren't in
    // `_jobs`. A skip during the gravity beat must still reveal the final
    // landed state, so force every visible cell to its grid Y / alpha 1.
    // Cheap belt-and-braces. for `role === 'all' | 'new'` this is a no-op
    // because non-job cells are already revealed.
    const reel = this._reel;
    for (let cell = 0; cell < reel.visibleCells; cell++) {
      const sym = reel.getSymbolAt(cell);
      sym.view.alpha = 1;
      sym.view.visible = true;
    }

    // Abort BEFORE emitting `:end` so listeners registered on the
    // per-symbol `signal` get the cancellation first. squish/bounce
    // tweens they scheduled off `cascade:dropIn:symbol` must die before
    // `:end` consumers run any landed-state setup that would otherwise
    // collide with mid-air tweens.
    if (this._skipAbort && !this._skipAbort.signal.aborted) {
      this._skipAbort.abort();
    }
    this._skipAbort = null;

    // Emit the paired `:end` event so listeners that count start/end
    // events stay balanced across skips. `:start` was already emitted at
    // the top of `onEnter`, so a skip here always has a matching `:start`
    //. no guard needed (unlike `CascadeFallPhase`, where `:start` fires
    // after a configurable delay).
    if (this._events) {
      this._events.emit(this._endEvent, { reelIndex: this._reel.reelIndex });
      this._events = null;
    }
    // The pose is the landed state, the natural end, so a `'quicken'` completes here.
    if (ctx.mode === 'quicken') this._complete();
  }
}
