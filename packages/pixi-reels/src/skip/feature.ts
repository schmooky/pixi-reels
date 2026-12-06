import type { SkipContext } from '../config/types.js';
import type { ReelSetFeature } from '../core/features.js';
import { skipContextOf } from '../events/ReelEvents.js';
import { type SpinController, skipInfo } from '../spin/SpinController.js';

function setReelGroups(sc: SpinController, groups: number[][] | null): void {
  // A reel that has already passed the barrier cannot un-pass it, so a layout
  // changed part-way through a round would only partly apply - and silently,
  // since the reels still waiting would honour it perfectly. Setting groups
  // BEFORE `setResult()` is the supported window (see the doc above) and is
  // where the per-round case lives; this is only the incoherent one.
  if (sc._isSpinning && sc._landedReels.size > 0) {
    throw new Error(
      'setReelGroups(): the group layout cannot change once reels have started landing ' +
        `(reel${sc._landedReels.size > 1 ? 's' : ''} ${[...sc._landedReels]
          .sort((a, b) => a - b)
          .join(', ')} already down this round). Set groups before setResult(), which is ` +
        'where the barrier is read.',
    );
  }
  if (groups === null) {
    sc._reelGroups = null;
    sc._groupOfReel = [];
    return;
  }
  if (!Array.isArray(groups) || groups.length === 0) {
    throw new Error('setReelGroups(): expected a non-empty array of groups, or null to clear.');
  }
  const owner = new Array<number>(sc._reels.length).fill(-1);
  groups.forEach((group, g) => {
    if (!Array.isArray(group) || group.length === 0) {
      throw new Error(`setReelGroups(): group ${g} is empty. Every group needs at least one reel.`);
    }
    for (const i of group) {
      if (!Number.isInteger(i) || i < 0 || i >= sc._reels.length) {
        throw new Error(
          `setReelGroups(): group ${g} names reel ${String(i)}, which is not a reel index ` +
            `(0..${sc._reels.length - 1}).`,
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
  sc._reelGroups = groups.map((g) => [...g]);
  sc._groupOfReel = owner;
}

/**
 * Hold a reel at full speed until every earlier group has landed.
 *
 * Returns `false` if the round moved on during the wait (a slam, or a new
 * spin), exactly like `_awaitAnticipationOffset`.
 */
async function awaitGroupTurn(sc: SpinController, reelIndex: number, generation: number): Promise<boolean> {
  const group = sc._groupIndexOf(reelIndex);
  if (group <= 0) return true;

  const waits: Array<Promise<void>> = [];
  for (let i = 0; i < sc._reels.length; i++) {
    if (sc._groupIndexOf(i) >= group) continue;
    // A reel that already landed, or that is held out of this spin entirely,
    // is not something to wait for - and its deferred may already be spent.
    if (sc._landedReels.has(i) || sc._heldReels.has(i)) continue;
    const landed = sc._reelLandedPromises.get(i);
    if (landed) waits.push(landed);
  }
  if (waits.length === 0) return true;

  await Promise.all(waits);
  return !sc._isStale(reelIndex, generation);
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
function nextReelGroupRelease(sc: SpinController, teasing: Set<number>, released: (reelIndex: number) => boolean): number[] | null {
  for (const group of sc._reelGroups ?? []) {
    const pending = group.filter((i) => !released(i));
    if (pending.length === 0) continue;

    const free = pending.filter((i) => !teasing.has(i));
    if (free.length > 0) return free;
    if (sc._anticipationProtect !== 'stepwise') return [];
    const next = sc._anticipationReels.find((i) => pending.includes(i));
    return next === undefined ? [] : [next];
  }
  return null;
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
function nextSlamGroup(sc: SpinController, released: (reelIndex: number) => boolean): number[] | null {
  const teasing = protectedTeaseReels(sc, released);
  // Configured groups replace the implicit "tease vs everything else" split:
  // the caller has said what belongs together, so a press walks THAT order.
  if (sc._reelGroups) return nextReelGroupRelease(sc, teasing, released);
  if (teasing.size === 0) return null;

  const rest: number[] = [];
  for (let i = 0; i < sc._reels.length; i++) {
    if (teasing.has(i) || released(i)) continue;
    rest.push(i);
  }
  if (rest.length > 0) return rest;

  // Nothing left outside the tease. Only `'stepwise'` reaches into it.
  if (sc._anticipationProtect !== 'stepwise') return rest;

  // Tease ORDER, not reel index: `setAnticipation([4, 2, 3])` releases 4
  // first, matching the order the teases were staged in.
  const next = sc._anticipationReels.find((i) => teasing.has(i));
  return next === undefined ? rest : [next];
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
function protectedTeaseReels(sc: SpinController, released: (reelIndex: number) => boolean): Set<number> {
  const out = new Set<number>();
  if (sc._anticipationProtect === false) return out;
  if (sc._anticipationProtect === 'once' && sc._protectSpent) return out;

  // The profile THIS spin captured, not whatever is active now. `spin()`
  // hands one `SpeedProfile` instance to every phase for the whole round, so
  // reading the live one let a mid-spin `setSpeed('turbo')` declare
  // protection inert while the tease actually on screen was still running on
  // the old `anticipationDelay` - and the next press would end a tease the
  // player could see playing.
  // A live `setSpeed` does not move it either: teases keep the profile the
  // round started on (`_startReel` decides them from it), so protection must
  // read the same one.
  const speed = sc._roundSpeed ?? sc._speedManager.active;
  const hold = sc._anticipationDuration ?? speed.anticipationDelay;
  if (hold <= 0) return out;

  for (const i of sc._anticipationReels) {
    if (released(i)) continue;
    out.add(i);
  }
  return out;
}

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
function quicken(sc: SpinController, reels: readonly number[] | undefined, ctx: SkipContext): void {
  const targets: number[] = [];
  const candidates = reels ?? sc._reels.map((_, i) => i);
  for (const i of candidates) {
    if (!Number.isInteger(i) || i < 0 || i >= sc._reels.length) continue;
    if (sc._isReleased(i) || sc._quickenedReels.has(i)) continue;
    targets.push(i);
  }
  if (targets.length === 0) return;

  // Reels this press left alone: not released, not already on their way.
  let unfreed = 0;
  for (let i = 0; i < sc._reels.length; i++) {
    if (!sc._isReleased(i) && !sc._quickenedReels.has(i)) unfreed++;
  }
  const partial = targets.length < unfreed;

  sc._wasSkipped = true;
  sc._skipMode = 'quicken';
  sc._skipCtx = skipContextOf(ctx);
  for (const i of targets) {
    sc._quickenedReels.add(i);
    sc._quickenCtx.set(i, ctx);
    // `speedNormalized` and profile-relative drive bounds follow the
    // profile the reel now lands on, as they would after `setSpeed()`.
    if (ctx.speed) sc._reels[i].referenceSpeed = ctx.speed.spinSpeed;
  }
  sc._quickenBatches.push({ pending: new Set(targets), reels: [...targets], partial, ctx });
  sc._events.emit('skip:requested', skipInfo([...targets], partial, ctx));

  for (const i of targets) {
    // The active phase advances itself where it can (a tease ends, a stop
    // delay is cut). A phase that cannot be quickened keeps running, and the
    // chain applies the rest at its next decision point.
    sc._activePhases.get(i)?.skip(ctx);
  }
}

/**
 * The skip extras: `reelSet.setReelGroups()` (reels that stop and skip as
 * blocks), the `'quicken'` skip mode, and tease protection
 * (`setAnticipation(reels, { protect })`). A plain skip press, `slamStop()`
 * and `skipSpin()` work without it. Most games want it.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { skip } from 'pixi-reels/skip';
 *
 * new ReelSetBuilder().use(skip).skipMode('quicken'); // ...
 * ```
 */
export const skip: ReelSetFeature = {
  name: 'skip',
  methods: { setReelGroups, awaitGroupTurn, nextSlamGroup, quicken },
};
