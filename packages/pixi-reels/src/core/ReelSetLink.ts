import type { ReelSet } from './ReelSet.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import type { SkipOptions, SpinOptions } from '../config/types.js';
import type { SpinResult } from '../events/ReelEvents.js';
import type { Disposable } from '../utils/Disposable.js';

/** Options for {@link ReelSetLink}. */
export interface ReelSetLinkOptions {
  /**
   * When each set stops.
   *
   *   - `'together'` (default): every set stops as soon as `setResult()`
   *     hands it its grid, each on its own stagger, as if alone.
   *   - `'sequence'`: a set gets its grid only once the set before it has
   *     landed, so the sets stop one after another in the order given. A
   *     multiplier reel beside the grid lands last.
   */
  stop?: 'together' | 'sequence';
}

/**
 * Several reel sets that play one round: they spin, stop, skip and pause
 * together. A main grid with a multiplier reel beside it, a bonus wheel
 * strip above a grid, two boards side by side.
 *
 * Each set keeps its own config, events and presenters; the link only drives
 * the round. Call `setAnticipation()` and the like on a set directly.
 *
 * @example
 * const link = new ReelSetLink([grid, multiplier], { stop: 'sequence' });
 * const round = link.spin();
 * const res = await server.spin();
 * link.setResult([res.grid, [{ visible: [res.multiplier] }]]);
 * const [gridResult, multiplierResult] = await round;
 * button.on('pointerdown', () => link.skip());
 */
export class ReelSetLink implements Disposable {
  readonly sets: readonly ReelSet[];
  private readonly _stop: 'together' | 'sequence';
  private _round: AbortController | null = null;
  private readonly _resultGiven: boolean[];
  private readonly _offs: (() => void)[] = [];
  private _isDestroyed = false;

  constructor(sets: readonly ReelSet[], options: ReelSetLinkOptions = {}) {
    if (sets.length < 2) {
      throw new RangeError(`ReelSetLink: link two or more reel sets, got ${sets.length}.`);
    }
    if (new Set(sets).size !== sets.length) {
      throw new Error('ReelSetLink: a reel set is linked twice.');
    }
    const stop = options.stop ?? 'together';
    if (stop !== 'together' && stop !== 'sequence') {
      throw new RangeError(`ReelSetLink: stop must be 'together' or 'sequence', got ${String(stop)}.`);
    }
    this.sets = [...sets];
    this._stop = stop;
    this._resultGiven = sets.map(() => false);
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  /** Whether any linked set is spinning. */
  get isSpinning(): boolean {
    return this.sets.some((set) => set.isSpinning);
  }

  /**
   * Spin every set. Resolves with one `SpinResult` per set, in the order the
   * sets were linked, once all have landed. When one set's spin rejects (an
   * abort, a watchdog), the others are aborted with the same error and the
   * returned promise rejects with it.
   *
   * `options` applies to every set; pass an array for options per set
   * (`holdReels` differ from set to set). A `signal` aborts every set.
   */
  async spin(options?: SpinOptions | readonly (SpinOptions | undefined)[]): Promise<SpinResult[]> {
    this._assertAlive('spin');
    if (this.isSpinning) {
      throw new Error('ReelSetLink.spin: a linked set is still spinning. Await the round first.');
    }
    if (Array.isArray(options) && options.length !== this.sets.length) {
      throw new RangeError(
        `ReelSetLink.spin: ${options.length} options for ${this.sets.length} linked sets. Pass one per set, or one for all.`,
      );
    }
    this._clearRound();
    const round = new AbortController();
    this._round = round;
    const spins = this.sets.map((set, k) => {
      const own = Array.isArray(options) ? options[k] : (options as SpinOptions | undefined);
      const signal = own?.signal ? AbortSignal.any([own.signal, round.signal]) : round.signal;
      // In a sequence a later set waits for the ones before it to land, which
      // is not a late server: only the first set runs the watchdog.
      const waits = this._stop === 'sequence' && k > 0 && own?.timeoutMs === undefined;
      return set.spin(waits ? { ...own, signal, timeoutMs: 0 } : { ...own, signal });
    });
    // One set failing ends the round for all of them.
    for (const spin of spins) {
      spin.catch((error: unknown) => {
        if (!round.signal.aborted) round.abort(error);
      });
    }
    try {
      return await Promise.all(spins);
    } finally {
      if (this._round === round) this._clearRound();
    }
  }

  /**
   * Hand every set its grid, one `ColumnTarget[]` per set in link order. With
   * `stop: 'together'` each set gets it now; with `'sequence'` the first set
   * gets it now and each later set as the one before it lands.
   */
  setResult(grids: readonly ColumnTarget[][]): void {
    this._assertAlive('setResult');
    if (grids.length !== this.sets.length) {
      throw new RangeError(`ReelSetLink.setResult: ${grids.length} grids for ${this.sets.length} linked sets.`);
    }
    if (!this._round) {
      throw new Error('ReelSetLink.setResult: no round in flight. Call link.spin() first.');
    }
    if (this._stop === 'together') {
      this.sets.forEach((set, k) => this._give(k, grids[k]));
      return;
    }
    this._give(0, grids[0]);
    for (let k = 1; k < this.sets.length; k++) {
      const previous = this.sets[k - 1];
      const give = (): void => this._give(k, grids[k]);
      previous.events.once('spin:allLanded', give);
      this._offs.push(() => previous.events.off('spin:allLanded', give));
    }
  }

  /**
   * A skip press for the whole round: every set still spinning skips, a set
   * that has its grid at once (`skipSpin()`), a set still waiting for one as
   * soon as it arrives (`requestSkip()`), so a sequence lands in one press.
   */
  skip(options?: SkipOptions): void {
    this._assertAlive('skip');
    this.sets.forEach((set, k) => {
      if (!set.isSpinning) return;
      if (this._resultGiven[k]) set.skipSpin(options);
      else set.requestSkip(options);
    });
  }

  /**
   * End the round on every set. See `ReelSet.abortSpin()`: a set with no
   * result goes back to the board it started from. Returns `false` when no
   * set was spinning.
   */
  abortSpin(reason?: unknown): boolean {
    this._assertAlive('abortSpin');
    let aborted = false;
    for (const set of this.sets) aborted = set.abortSpin(reason) || aborted;
    return aborted;
  }

  /** Stop time on every set. See `ReelSet.pause()`. */
  pause(): void {
    for (const set of this.sets) set.pause();
  }

  /** Start time again on every set. */
  resume(): void {
    for (const set of this.sets) set.resume();
  }

  /** Every set's time scale. Setting it sets it on all of them. */
  get timeScale(): number {
    return this.sets[0].timeScale;
  }

  set timeScale(value: number) {
    for (const set of this.sets) set.timeScale = value;
  }

  /** Unlink. The sets stay as they are; a round in flight carries on unlinked. */
  destroy(): void {
    if (this._isDestroyed) return;
    this._isDestroyed = true;
    for (const off of this._offs) off();
    this._offs.length = 0;
    this._round = null;
  }

  private _give(k: number, grid: ColumnTarget[]): void {
    if (this._isDestroyed || this._resultGiven[k] || !this.sets[k].isSpinning) return;
    this._resultGiven[k] = true;
    this.sets[k].setResult(grid);
  }

  private _clearRound(): void {
    for (const off of this._offs) off();
    this._offs.length = 0;
    this._resultGiven.fill(false);
    this._round = null;
  }

  private _assertAlive(method: string): void {
    if (this._isDestroyed) throw new Error(`ReelSetLink.${method}: the link was destroyed.`);
  }
}
