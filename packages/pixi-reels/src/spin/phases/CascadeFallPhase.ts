import type { Animation } from '../../utils/tween.js';
import { CellTrack, type CellTrackHost } from '../../cascade/CellTrack.js';
import type { Container } from 'pixi.js';
import { ReelPhase, respeedRate } from './ReelPhase.js';
import type { Reel } from '../../core/Reel.js';
import type {SpeedProfile, SkipContext } from '../../config/types.js';
import type { SpinningMode } from '../modes/SpinningMode.js';
import type { ReelSymbol } from '../../symbols/ReelSymbol.js';
import type { EventEmitter } from '../../events/EventEmitter.js';
import type { ReelSetEvents } from '../../events/ReelEvents.js';
import type { ResolvedFallConfig } from '../../cascade/TumbleConfig.js';
import {
  gravitySign,
  mergeFallConfig,
  resolveCellOrder,
  resolveGravity,
} from '../../cascade/TumbleConfig.js';
import type { Direction } from '../../core/ReelAxis.js';

export interface CascadeFallPhaseConfig {
  /** Required by the start-phase contract. set on the reel even though
   *  tumble mode never accelerates. */
  spinningMode: SpinningMode;
  /** Per-reel delay before this column begins its fall, in ms. */
  delay?: number;
  /** Reel-set event bus, injected by SpinController so the phase can emit
   *  `cascade:fall:*` events. */
  events: EventEmitter<ReelSetEvents>;
}

/** How long one run of a fall or drop-in lasts end to end: `n` cells, staggered. */
function runLength(config: { duration: number; cellStagger: number }, cells: number): number {
  return config.cellStagger * Math.max(0, cells - 1) + config.duration;
}

/**
 * Fall-out half of the tumble cascade. Replaces `StartPhase` when the
 * builder was configured with `.tumble(...)`.
 *
 * Runs at the moment the player presses spin: every currently-visible
 * symbol falls off the bottom of the viewport. The reel then sits at speed
 * zero while `SpinPhase` waits for the server result.
 *
 * Animation parameters (duration, ease, cell stagger) are baked into the
 * phase at builder time via the factory closure; the run-time config
 * carries only per-spin context (delay, event bus).
 */
export class CascadeFallPhase<TProfile extends SpeedProfile = SpeedProfile>
  extends ReelPhase<CascadeFallPhaseConfig, TProfile>
  implements CellTrackHost
{
  readonly name = 'cascade:fall';
  readonly skippable = true;
  override readonly quickenable = true;

  protected readonly _baseFall: ResolvedFallConfig;
  /** Resolved at `onEnter` time by merging the active speed profile's
   *  `tumble.fall` override (if any) over `_baseFall`. Lives only for the
   *  duration of a single run so a `setSpeed` between phases is honoured
   *  on the next entry. */
  protected _fall: ResolvedFallConfig;
  /** The fall in flight: one track moves every cell of the column. */
  protected _track: CellTrack | null = null;
  /** Per run, reused: the symbol and grid cell behind each track cell, in start order. */
  private readonly _trackSymbols: ReelSymbol[] = [];
  private readonly _trackCells: number[] = [];
  private _fallDistance = 0;
  protected _delayedCall: Animation | null = null;
  /** Views actively being faded out. Tracked so `onSkip` can hide them
   *  rather than leaving them at mid-fall position. */
  protected readonly _fallingViews: Container[] = [];
  /** Captured on enter so `onSkip` can emit the paired `cascade:fall:end`
   *  without needing the config closure (which lives only inside `_beginFall`). */
  protected _events: EventEmitter<ReelSetEvents> | null = null;
  /** Whether `cascade:fall:start` was emitted yet. `onSkip` emits the
   *  matching `:end` ONLY when `:start` already fired. a skip during the
   *  pre-fall delay window must not produce an unpaired `:end`. */
  protected _startEmitted = false;
  /** Per-run abort controller exposed to listeners on `cascade:fall:symbol`
   *  as `signal`. Aborts on `onSkip` so listener-scheduled tweens (squish,
   *  badge fade, etc.) can clean themselves up alongside the library's
   *  own timeline. Stays un-aborted on natural completion. only explicit
   *  skips trigger it. */
  protected _skipAbort: AbortController | null = null;

  /** Build-time gravity setting; `'auto'` resolves per reel at `onEnter`. */
  protected readonly _gravity: 'auto' | Direction;

  constructor(
    reel: Reel,
    speed: TProfile,
    fall: ResolvedFallConfig,
    gravity: 'auto' | Direction = 'auto',
  ) {
    super(reel, speed);
    this._baseFall = fall;
    this._fall = fall;
    this._gravity = gravity;
  }

  protected onEnter(config: CascadeFallPhaseConfig): void {
    const reel = this._reel;
    reel.spinningMode = config.spinningMode;
    reel.haltDrive();
    reel.notifySpinStart();

    // Apply speed-profile tumble override. Falls back to the build-time
    // base when the profile doesn't define one.
    this._fall = mergeFallConfig(this._baseFall, this._speed.tumble?.fall);

    this._events = config.events;
    this._startEmitted = false;
    this._skipAbort = new AbortController();

    const delaySec = (config.delay ?? 0) / 1000;
    if (delaySec > 0) {
      // From the clock's pool: `_beginFall` and `_kill` drop the reference.
      this._delayedCall = this._reel._clock._call(delaySec, () => this._beginFall(config.events));
    } else {
      this._beginFall(config.events);
    }
  }

  /**
   * A live `setSpeed`: the stagger wait and the fall still running play out
   * at the new profile's pace. The rest of the fall takes as long, relative
   * to its new length, as it had left of its old one.
   */
  protected override onRespeed(previous: TProfile): void {
    this.retime(this._delayedCall, respeedRate(previous.spinDelay, this._speed.spinDelay));
    const before = this._fall;
    this._fall = mergeFallConfig(this._baseFall, this._speed.tumble?.fall);
    const cells = this._reel.visibleCells;
    this.retime(this._track, respeedRate(runLength(before, cells), runLength(this._fall, cells)));
  }

  protected _beginFall(events: EventEmitter<ReelSetEvents>): void {
    this._delayedCall = null;

    const reel = this._reel;
    const axis = reel.axis;
    const cellHeight = reel.motion.slotPitch;
    const visibleCells = reel.visibleCells;
    const reelIndex = reel.reelIndex;
    // Symbols fall along GRAVITY, not along travel. The two coincide under
    // the default `gravity: 'auto'`, but a reel can spin one way and drop
    // the other (ADR 016 section 3.6).
    const gravity = resolveGravity(this._gravity, axis.direction);
    const sign = gravitySign(gravity);

    // Distance: just past the exit-edge buffer so the symbols clear the mask.
    // The exit edge is the one gravity points AT, so a reverse-gravity reel
    // clears through `bufferStart`. Reading the wrong buffer here still
    // happened to clear the mask, but only because the old value was
    // over-generous - it is a real bug the moment this is tightened.
    const exitBuffer = sign > 0 ? reel.bufferEnd : reel.bufferStart;
    const fallDistance = (visibleCells + exitBuffer + 1) * cellHeight;

    const fallSec = this._fall.duration / 1000;
    const staggerSec = this._fall.cellStagger / 1000;

    // Snapshot views before any cell starts, so a `cascade:fall:symbol`
    // listener that moves things cannot change which views fall.
    const views = this._fallingViews;
    views.length = 0;
    for (let cell = 0; cell < visibleCells; cell++) views.push(reel.getSymbolAt(cell).view);
    this._fallDistance = fallDistance;

    events.emit('cascade:fall:start', { reelIndex });
    this._startEmitted = true;

    if (fallSec <= 0) {
      // Instant fall: hide and complete. No symbol events fire (no tween
      // to attach decoration to), so the AbortController is dropped
      // un-aborted. listeners can't have registered cleanup against it.
      for (const v of views) v.alpha = 0;
      events.emit('cascade:fall:end', { reelIndex });
      views.length = 0;
      // Null the start-emitted flag so a later `forceComplete` doesn't
      // re-emit `cascade:fall:end` on a phase that already balanced its
      // start/end pair.
      this._startEmitted = false;
      this._events = null;
      this._skipAbort = null;
      this._complete();
      return;
    }

    // Stagger order follows GRAVITY under the default `'auto'`: the cell at
    // the exit end peels off first, so the column drains from the edge it is
    // leaving by. Explicit 'endFirst'/'startFirst' name a geometric end and
    // ignore gravity.
    const reverseOrder = resolveCellOrder(this._fall.cellOrder, gravity) === 'endFirst';

    // Overlap: hand the reel on before the last symbols are out. Capped at
    // one symbol's fall, so the handover never comes before the last cell
    // has started falling: every cell's art is on its way out by then.
    const overlapSec = Math.min((this._fall.overlap ?? 0) / 1000, fallSec);
    const track = CellTrack.from(reel._cellTracks).begin(this, axis.mainProp, fallSec, this._fall.ease, overlapSec);
    const symbols = this._trackSymbols;
    const cells = this._trackCells;
    symbols.length = 0;
    cells.length = 0;
    // Cells go on the track in the order they start; with no stagger they
    // all start together, in cell order.
    const reversed = reverseOrder && staggerSec > 0;
    for (let order = 0; order < visibleCells; order++) {
      const cell = reversed ? visibleCells - 1 - order : order;
      const view = views[cell]!;
      symbols.push(reel.getSymbolAt(cell));
      cells.push(cell);
      track.cell(view, order * staggerSec, axis.getMain(view) + sign * fallDistance);
    }
    track.sealed();
    this._track = track;
    reel._clock._run(track);
  }

  /** @internal A cell starts falling: tell `cascade:fall:symbol` listeners, with the run's signal. */
  onCellStart(track: CellTrack, index: number): void {
    if (track !== this._track) return;
    const signal = this._skipAbort?.signal;
    if (!signal || !this._events?.hasListeners('cascade:fall:symbol')) return;
    this._events.emit('cascade:fall:symbol', {
      symbol: this._trackSymbols[index]!,
      view: track.viewAt(index),
      reelIndex: this._reel.reelIndex,
      cellIndex: this._trackCells[index]!,
      duration: this._fall.duration,
      ease: this._fall.ease,
      distance: this._fallDistance,
      signal,
    });
  }

  /** @internal */
  onCellEnd(_track: CellTrack, _index: number): void {}

  /** @internal */
  onTrackComplete(track: CellTrack): void {
    if (track !== this._track) return;
    this._track = null;
    for (const v of this._fallingViews) v.alpha = 0;
    this._fallingViews.length = 0;
    this._events?.emit('cascade:fall:end', { reelIndex: this._reel.reelIndex });
    this._startEmitted = false;
    this._events = null;
    // Natural completion: drop the controller un-aborted. Listener
    // tweens scheduled off `cascade:fall:symbol` are expected to
    // settle on their own timeline.
    this._skipAbort = null;
    this._complete();
  }

  /**
   * @internal End the phase while the fall is still running (`fall.overlap`).
   * The symbols still falling leave the strip and finish on their own; the
   * reel is empty as far as the place that follows is concerned.
   */
  onHandOver(track: CellTrack): void {
    if (track !== this._track || !this._isActive) return;
    this._track = null;
    this._fallingViews.length = 0;
    this._reel.detachFlight(track);
    this._events?.emit('cascade:fall:end', { reelIndex: this._reel.reelIndex });
    this._startEmitted = false;
    this._events = null;
    this._skipAbort = null;
    this._complete();
  }

  update(_deltaMs: number): void {}

  protected onSkip(ctx: SkipContext = { mode: 'slam' }): void {
    this._kill();
    for (const v of this._fallingViews) v.alpha = 0;
    this._fallingViews.length = 0;
    // Abort BEFORE emitting `:end` so listeners registered against
    // `signal` see the cancellation in the same microtask their `:end`
    // handler would (some consumers branch on `wasSkipped`-flavoured
    // state and rely on the order).
    if (this._skipAbort && !this._skipAbort.signal.aborted) {
      this._skipAbort.abort();
    }
    this._skipAbort = null;
    // Emit the paired `cascade:fall:end` so listeners that count
    // start/end events stay balanced. Only emit if `:start` already
    // fired. a skip during the pre-fall delay window has no
    // matching `:start`, so an `:end` here would be unpaired.
    if (this._startEmitted && this._events) {
      this._events.emit('cascade:fall:end', { reelIndex: this._reel.reelIndex });
    }
    this._startEmitted = false;
    this._events = null;
    // The pose is the landed state, the natural end, so a `'quicken'` completes here.
    if (ctx.mode === 'quicken') this._complete();
  }

  protected _kill(): void {
    if (this._delayedCall) {
      this._delayedCall.kill();
      this._delayedCall = null;
    }
    if (this._track) {
      this._track.kill();
      this._track = null;
    }
  }
}
