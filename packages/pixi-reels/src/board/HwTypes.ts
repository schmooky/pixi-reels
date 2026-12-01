/**
 * Public types for the Hold & Win board. Kept in one leaf module so the
 * reducer ({@link HoldAndWinState}), the driver ({@link HoldAndWinBoard}) and
 * the builder can share them without import cycles.
 */
import type { SkipMode, SpeedProfile } from '../config/types.js';

/** Grid coordinate of a board cell. */
export interface HwCell {
  reel: number;
  cell: number;
}

/**
 * A coin somewhere on the board. `id` selects the registered symbol art;
 * `data` is an opaque game-layer payload the board never interprets.
 *
 * **Ownership contract:** `cell` and `id` belong to the board - treat them as
 * read-only; the board keys its ledger by cell and mutating them is undefined.
 * `data` is yours: mutate its contents freely (a doubler does `coin.data.value
 * *= 2`), that is the intended way to carry live game state on a locked coin.
 */
export interface HwCoin<TData = unknown> {
  readonly cell: HwCell;
  readonly id: string;
  data?: TData;
}

/** Why the respin counter changed - disambiguates a `respins:changed` event. */
export type HwRespinReason = 'seed' | 'hit-reset' | 'miss';

/** Resolution of one {@link HoldAndWinBoard.respin} wave. */
export interface HwRespinResult<TData = unknown> {
  round: number;
  hits: HwCoin<TData>[];
  respinsLeft: number;
  full: boolean;
  /** True when the feature is over (counter exhausted or board full). */
  done: boolean;
}

export type HoldAndWinBoardEvents<TData = unknown> = {
  'feature:enter': [{ seed: HwCoin<TData>[]; respins: number }];
  'respin:start': [{ round: number; respinsLeft: number; spinning: HwCell[] }];
  /** Fires per cell, in landing (stagger) order. `coin` is null on a miss. */
  'cell:landed': [{ cell: HwCell; coin: HwCoin<TData> | null }];
  'coin:locked': [{ coin: HwCoin<TData>; locked: number; capacity: number }];
  /** Fired by `release()` - the collect / fly-away moment. */
  'coin:released': [{ coin: HwCoin<TData>; remaining: number }];
  'respins:changed': [{ value: number; reason: HwRespinReason }];
  'respin:end': [{ round: number; hits: HwCoin<TData>[]; respinsLeft: number }];
  'board:full': [{ coins: HwCoin<TData>[] }];
  /**
   * Fired by `skip()`. After a `'slam'` the game layer cuts its own flights /
   * collect short; after a `'quicken'` the cells are landing through their
   * stop and there is nothing to cut. `speed` and `payload` are the press's
   * own options, passed through as given; keys the press did not set are
   * absent.
   */
  'feature:skip': [{ inFlight: number; mode: SkipMode; speed?: string; payload?: unknown }];
  /**
   * Fired by `reset()` - a hard clear back to idle. Distinct from `coin:released`
   * (which means "collect this coin"); listeners that maintain derived state
   * from events (HUD totals, meters) clear it here without triggering collect.
   */
  'feature:reset': [{ clearedCoins: number }];
  /**
   * With `full: true` the feature may go on: a game whose symbols can leave
   * their cell after landing calls `resume()` once one has, and
   * `feature:resume` follows. A listener that starts the collect here should
   * wait for the game's own end-of-feature signal on such a board.
   */
  'feature:end': [{ coins: HwCoin<TData>[]; rounds: number; full: boolean }];
  /**
   * Fired by `resume()` - a feature that ended on a full board goes on, with
   * its coins, respin counter and round as they were. `free` is the cells the
   * next respin spins.
   */
  'feature:resume': [{ free: HwCell[]; respins: number; round: number }];
  /**
   * Fired by `activate()` - dormant cells joined the board. `capacity` is the
   * new total of active cells, the number `isFull` is measured against.
   */
  'cells:activated': [{ cells: HwCell[]; capacity: number }];
  /**
   * Fired by `setSpeed()` - every cell's active speed profile changed. Cells
   * already in flight finish on the profile they started with; the next wave
   * (or a `skip()`) is where the new one shows.
   */
  'speed:changed': [{ name: string; previous: string }];
};

/**
 * One state-change the reducer ({@link HoldAndWinState}) decided, ready for the
 * driver to emit. A tagged pair of `{ type, payload }` for every board event the
 * reducer owns - the driver replays them onto its emitter and keys visual side
 * effects (e.g. `playWin()` on `coin:locked`) off the type. `respin:start` and
 * `feature:skip` are driver-owned (they describe in-flight reels, not ledger
 * state) and are not produced here.
 */
export type HwEffect<TData = unknown> = {
  [K in keyof HoldAndWinBoardEvents<TData>]: {
    type: K;
    payload: HoldAndWinBoardEvents<TData>[K][0];
  };
}[keyof HoldAndWinBoardEvents<TData>];

export interface HwCellSizeOptions {
  /** Gap between cells on both axes, in pixels. Default 4. */
  gap?: number;
  /** Horizontal gap between columns. Falls back to `gap`. */
  columnGap?: number;
  /** Vertical gap between rows. Falls back to `gap`. */
  rowGap?: number;
}

/**
 * What the board plays on a coin's symbol the moment it locks.
 *
 * - `'win'` - `playWin()`, the celebration one-shot. The default.
 * - `'landing'` - `playLanding()`, a land beat only. The game decides when the
 *   celebration happens and calls {@link HoldAndWinBoard.playWin} itself,
 *   typically once the board is full or the feature ends.
 * - `'none'` - nothing. Presentation is entirely the game layer's.
 */
export type HwLockAnimation = 'win' | 'landing' | 'none';

/**
 * A lock animation for every coin, or a function of the coin that just
 * locked - so a collector can celebrate while a plain coin only settles, or
 * a seed from `enter()` stays quiet. See `HoldAndWinBuilder.lockAnimation`.
 */
export type HwLockAnimationRule<TData = unknown> =
  | HwLockAnimation
  | ((coin: HwCoin<TData>) => HwLockAnimation);

/**
 * Extra milliseconds a cell spins on top of the active profile's
 * `minimumSpinTime`: the landing wave of a Hold & Win board. Called per cell
 * for every registered speed, with that speed's name and profile, so a wave
 * can scale with the profile (`profile.stopDelay`) or branch on its name.
 * See `HoldAndWinBuilder.stagger`.
 */
export type HwStagger = (reel: number, cell: number, speed: string, profile: SpeedProfile) => number;

/** `reel,cell` string key for the board's cell-indexed maps. */
export const cellKey = (c: HwCell): string => `${c.reel},${c.cell}`;
