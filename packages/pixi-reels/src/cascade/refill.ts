import type { SpeedProfile } from '../config/types.js';
import type { SpinResult } from '../events/ReelEvents.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import type { SpinController } from '../spin/SpinController.js';
import type { CascadePlacePhaseConfig } from '../spin/phases/CascadePlacePhase.js';
import type { CascadeDropInPhaseConfig } from '../spin/phases/CascadeDropInPhase.js';
import { noticeError } from '../utils/notify.js';
import type { Cell } from './tumbleAlgorithm.js';

/** What `refillReels()` takes: the `RefillOptions` the controller reads. */
export interface RefillRequest {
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
export async function refillReels(sc: SpinController, opts: RefillRequest): Promise<SpinResult> {
  if (sc._isSpinning) {
    throw new Error('Cannot refill while a spin or refill is in progress.');
  }
  if (!sc._phaseFactory.has('cascade:place')) {
    throw new Error('refill() requires .tumble(...) on the builder.');
  }
  const reels = sc._reels;

  // The cascade grid describes the visible window; buffer entries, if any,
  // ride along untouched. Check the visible run per column.
  const normalizedGrid = opts.grid;
  if (normalizedGrid.length !== reels.length) {
    throw new RangeError(
      `refill: grid has ${normalizedGrid.length} column(s) but the reel set has ` +
      `${reels.length}.`,
    );
  }
  for (let i = 0; i < normalizedGrid.length; i++) {
    const expected = reels[i].visibleCells;
    if (normalizedGrid[i].visible.length !== expected) {
      throw new RangeError(
        `refill: grid column ${i} has ${normalizedGrid[i].visible.length} cell(s) but ` +
        `reel ${i} has ${expected} visible cell(s).`,
      );
    }
  }
  for (const w of opts.winners) {
    if (!Number.isInteger(w.reel) || w.reel < 0 || w.reel >= reels.length) {
      throw new RangeError(
        `refill: winner.reel ${w.reel} out of range [0, ${reels.length}).`,
      );
    }
    const cells = reels[w.reel].visibleCells;
    if (!Number.isInteger(w.cell) || w.cell < 0 || w.cell >= cells) {
      throw new RangeError(
        `refill: winner.cell ${w.cell} out of range [0, ${cells}) for reel ${w.reel}.`,
      );
    }
  }
  // Here, with the other checks: a block that does not fit throws from the
  // coordinator, and thrown after the state is taken it left the set
  // spinning with nothing in flight.
  const decorated = sc._coordinateBigSymbols(normalizedGrid, (i) => reels[i].visibleCells);
  sc._assertRegisteredIds(decorated, 'refill(): grid');

  sc._isSpinning = true;
  sc._wasSkipped = false;
  sc._skipMode = null;
  sc._skipCtx = null;
  sc._skipPending = null;
  sc._quickenedReels.clear();
  sc._quickenCtx.clear();
  sc._quickenBatches.length = 0;
  sc._pendingAbortError = null;
  sc._pendingAbort = null;
  sc._spinStartTime = performance.now();
  sc._resultSymbols = null;
  sc._anticipationReels = [];
  sc._anticipationStagger = 0;
  sc._anticipationSlowdown = null;
  sc._anticipationCurve = null;
  sc._anticipationCells = null;
  sc._resolvedCurves.clear();
  sc._resolvedCells.clear();
  sc._anticipationDuration = null;
  sc._anticipationProtect = false;
  sc._protectSpent = false;
  sc._teasingReels.clear();
  sc._reelLandedResolvers.clear();
  sc._reelLandedPromises.clear();
  sc._armReelLandedDeferreds();
  // _stopDelayOverride preserved across entry. see spin() for rationale.
  // Cascade recipes set `setDropOrder('all')` right before refill() and
  // would otherwise see their setting clobbered, falling back to the
  // default `i * speed.stopDelay` left-to-right stagger.
  sc._landedReels.clear();
  sc._slammedReels.clear();
  sc._allStartedEmitted = false;
  sc._activePhases.clear();
  sc._heldReels = new Set();
  // A refill drops every reel; a step spin's stagger ranks do not apply.
  sc._staggerRank = null;
  sc._spinGeneration++;
  sc._currentSpinMode = 'cascade';
  sc._roundFalls = false;

  const generation = sc._spinGeneration;
  const speed = sc._speedManager.active;
  sc._activeSpinSpeed = speed;
  sc._roundSpeed = speed;

  // Normalize grid + build per-reel frames upfront. No waiting on
  // `setResult` here. the caller provided everything. Reuses the
  // already-validated `normalizedGrid` from the entry guards.
  sc._resultSymbols = normalizedGrid;
  for (let i = 0; i < reels.length; i++) reels[i].setLandingData(normalizedGrid[i].data);
  const frames: string[][] = [];
  for (let i = 0; i < reels.length; i++) {
    const reel = reels[i];
    frames.push(
      sc._frameBuilder.build(i, reel.visibleCells, reel.bufferStart, reel.bufferEnd, decorated[i]),
    );
  }
  sc._cachedFrames = frames;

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

  sc._emitSpinStart();

  const resultPromise = new Promise<SpinResult>((resolve, reject) => {
    sc._currentSpinResolve = resolve;
    // Refills are driven from an already-known grid, so they carry no
    // external watchdog; the reject is for `destroy()` mid-refill.
    sc._currentSpinReject = reject;
  });

  // Auto-slam: skip() set this earlier in the round to mean "fast-forward
  // the rest of this cascade." Bypass the place + dropIn phase chain and
  // land instantly. `_slam()` sees no active phases, `_resultSymbols` is
  // set, and per-reel placement happens synchronously.
  if (sc._autoSlamRefills) {
    sc._autoSlam(() => sc._slam());
    sc._skipStage = 2;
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
    refillTwoStage(
      sc,
      speed,
      generation,
      winnersByReel,
      gravityHoldMs,
      opts.gravityHold,
      opts.onGravityComplete,
    ).catch((err: unknown) => {
      if (generation !== sc._spinGeneration) return;
      // The likely culprits at this layer are a `gravityHold` promise
      // (or factory) rejection and an `onGravityComplete` callback
      // throw. Surface BOTH a structured event (so a HUD / error
      // reporter can react) AND a console.error (so an unhandled
      // user-code rejection still leaves an obvious diagnostic).
      // We still slam so the engine returns to a coherent idle state
      //. without this the refill promise would hang forever.
      sc._events.emit('cascade:gravity:error', { error: err });
      noticeError(
        'refill-threw',
        'two-stage refill threw (likely from a user-supplied ' +
        'gravityHold/onGravityComplete). slamming to recover:',
        err,
      );
      sc._slam();
    });
  } else {
    for (let i = 0; i < reels.length; i++) {
      const winnerCells = winnersByReel.get(i) ?? [];
      sc._runReelTask(refillReel(sc, i, speed, generation, winnerCells), 'refill', i, generation);
    }
  }

  return resultPromise;
}

async function refillReel(
  sc: SpinController,
  reelIndex: number,
  speed: SpeedProfile,
  generation: number,
  winnerCells: number[],
): Promise<void> {
  if (sc._isStale(reelIndex, generation)) return;

  const reel = sc._reels[reelIndex];
  const targetFrame = sc._frameFor(reelIndex);
  const stopDelay = sc._stopDelayFor(reelIndex, sc._liveSpeed(speed));

  const placePhase = sc._phaseFactory.create<any>(
    'cascade:place',
    reel,
    sc._liveSpeed(speed),
    sc._phaseContext('cascade:place', reelIndex),
  );
  sc._activePhases.set(reelIndex, placePhase);
  await placePhase.run({
    targetFrame,
    winnerCells,
    initial: false,
    delay: stopDelay,
    events: sc._events,
  } satisfies CascadePlacePhaseConfig);
  if (sc._isStale(reelIndex, generation)) return;

  const dropInPhase = sc._phaseFactory.create<any>(
    'cascade:dropIn',
    reel,
    sc._liveSpeed(speed),
    sc._phaseContext('cascade:dropIn', reelIndex),
  );
  sc._activePhases.set(reelIndex, dropInPhase);
  await dropInPhase.run({
    winnerCells,
    initial: false,
    events: sc._events,
  } satisfies CascadeDropInPhaseConfig);
  if (sc._isStale(reelIndex, generation)) return;

  sc._markLanded(reelIndex);
}

/**
 * Two-stage refill: place + gravity (all reels parallel, no stop delay),
 * global hold, then drop-in (all reels parallel, with stop delays).
 * Survivors slide first; new symbols enter after the hold. See
 * `refillReels` for the player-facing description.
 */
async function refillTwoStage(
  sc: SpinController,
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
  const stage1 = sc._reels.map(async (reel, i) => {
    if (sc._isStale(i, generation)) return;
    const targetFrame = sc._frameFor(i);
    const winnerCells = winnersByReel.get(i) ?? [];

    const placePhase = sc._phaseFactory.create<any>(
      'cascade:place',
      reel,
      sc._liveSpeed(speed),
      sc._phaseContext('cascade:place', i),
    );
    sc._activePhases.set(i, placePhase);
    await placePhase.run({
      targetFrame,
      winnerCells,
      initial: false,
      delay: 0,
      events: sc._events,
    } satisfies CascadePlacePhaseConfig);
    if (sc._isStale(i, generation)) return;

    const gravityPhase = sc._phaseFactory.create<any>(
      'cascade:dropIn',
      reel,
      sc._liveSpeed(speed),
      sc._phaseContext('cascade:dropIn', i),
    );
    sc._activePhases.set(i, gravityPhase);
    await gravityPhase.run({
      winnerCells,
      initial: false,
      role: 'gravity',
      events: sc._events,
    } satisfies CascadeDropInPhaseConfig);
  });
  await Promise.all(stage1);
  if (generation !== sc._spinGeneration) return;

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
    holdPromises.push(sc._clock.wait(gravityHoldMs));
  }
  if (gravityHold) {
    holdPromises.push(typeof gravityHold === 'function' ? gravityHold() : gravityHold);
  }
  if (holdPromises.length > 0) {
    await Promise.all(holdPromises);
    if (generation !== sc._spinGeneration) return;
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
    if (generation !== sc._spinGeneration) return;
  }

  // Stage 2. drop-in (new symbols only). Per-reel stop delays apply
  // here so `setDropOrder('ltr', step)` produces the column-by-column
  // refill wave. The drop-in phase calls `notifyLanded` when its tween
  // completes, which marks the reel landed and resolves `refill()`.
  for (let i = 0; i < sc._reels.length; i++) {
    sc._runReelTask(
      refillReelDropInOnly(sc, i, speed, generation, winnersByReel.get(i) ?? []),
      'refill',
      i,
      generation,
    );
  }
}

async function refillReelDropInOnly(
  sc: SpinController,
  reelIndex: number,
  speed: SpeedProfile,
  generation: number,
  winnerCells: number[],
): Promise<void> {
  if (sc._isStale(reelIndex, generation)) return;

  const reel = sc._reels[reelIndex];
  const stopDelay = sc._stopDelayFor(reelIndex, sc._liveSpeed(speed));

  // setDropOrder produces per-reel start delays; honour them here as a
  // sleep before kicking off the drop-in phase. Sleeping outside the
  // phase keeps the phase API simple. it doesn't need its own delay
  // parameter (Phase delay is a CascadePlacePhase concern).
  if (stopDelay > 0) {
    await sc._clock.wait(stopDelay);
    if (sc._isStale(reelIndex, generation)) return;
  }

  const dropInPhase = sc._phaseFactory.create<any>(
    'cascade:dropIn',
    reel,
    sc._liveSpeed(speed),
    sc._phaseContext('cascade:dropIn', reelIndex),
  );
  sc._activePhases.set(reelIndex, dropInPhase);
  await dropInPhase.run({
    winnerCells,
    initial: false,
    role: 'new',
    events: sc._events,
  } satisfies CascadeDropInPhaseConfig);
  if (sc._isStale(reelIndex, generation)) return;

  sc._markLanded(reelIndex);
}
