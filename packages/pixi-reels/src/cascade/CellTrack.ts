import type { Container } from 'pixi.js';
import { bakeEase, EASE_TABLE_SIZE, type Ease, type EaseFunction } from '../utils/ease.js';
import { Animation } from '../utils/tween.js';

/** What a {@link CellTrack} tells its phase as a cell moves. */
export interface CellTrackHost {
  /** Cell `index` (in the order it was added) is about to start moving. */
  onCellStart(track: CellTrack, index: number): void;
  /** Cell `index` reached its end. */
  onCellEnd(track: CellTrack, index: number): void;
  /** The track reached its hand-over point (see {@link CellTrack.begin}). */
  onHandOver(track: CellTrack): void;
  /** Every cell landed. */
  onTrackComplete(track: CellTrack): void;
}

const PENDING = 0;
const MOVING = 1;
const DONE = 2;

/**
 * @internal One reel's cascade fall or drop-in, as a single animation.
 *
 * A cascade moves every cell of a column along the main axis with the same
 * duration and ease, each starting a stagger step after the last. Built as
 * a timeline that is a call and a tween per cell plus the timeline itself;
 * a track is one object whose per-cell state lives in arrays it keeps, and a
 * phase reuses one track run after run, so a cascade level makes nothing new
 * on the clock once the first has run.
 *
 * Cells are added in the order they start. A cell's start value is read when
 * it starts, after `onCellStart`, so a listener that moves the view first is
 * respected.
 */
export class CellTrack extends Animation {
  private _host: CellTrackHost | null = null;
  private _views: Container[] = [];
  // Typed arrays, grown by doubling and kept with the pooled track: numbers
  // stored unboxed, and no array is made again once a track has seen a reel's
  // worth of cells.
  private _at = new Float64Array(8);
  private _from = new Float64Array(8);
  private _to = new Float64Array(8);
  private _state = new Uint8Array(8);
  private _count = 0;
  private _next = 0;
  private _horizontal = false;
  private _dur = 0;
  private _end = 0;
  private _table: Float64Array | null = null;
  private _ease: EaseFunction = (t) => t;
  private _handOverAt = -1;

  constructor() {
    super(null);
  }

  /**
   * A free track from `pool` (a reel keeps one, so every cascade phase that
   * reel builds shares it), or a new one added to it.
   */
  static from(pool: CellTrack[]): CellTrack {
    for (const track of pool) if (track.reusable) return track;
    const track = new CellTrack();
    pool.push(track);
    return track;
  }

  /** Free for a new run: never run, or finished or killed and off every clock. */
  get reusable(): boolean {
    return this._owner === null && (this._done || this._killed || !this._started);
  }

  /**
   * Start a new run: `duration` and `stagger` in seconds, every cell moving
   * along `mainProp`. Throws if the track is still running.
   */
  begin(host: CellTrackHost, mainProp: 'x' | 'y', duration: number, ease: Ease, handOverBefore = 0): this {
    if (!this.reusable) throw new Error('CellTrack.begin: this track is still running.');
    this._rearm();
    this._host = host;
    this._horizontal = mainProp === 'x';
    this._dur = duration;
    const baked = bakeEase(ease);
    this._table = baked.table;
    this._ease = baked.fn;
    this._count = 0;
    this._next = 0;
    this._end = 0;
    this._handOverAt = handOverBefore;
    return this;
  }

  /** Add a cell that starts `at` seconds into the run and ends at `to`. Add cells in the order they start. */
  cell(view: Container, at: number, to: number): this {
    const i = this._count++;
    if (i === this._at.length) this._grow();
    this._views[i] = view;
    this._at[i] = at;
    this._to[i] = to;
    this._from[i] = 0;
    this._state[i] = PENDING;
    const end = at + this._dur;
    if (end > this._end) this._end = end;
    return this;
  }

  private _grow(): void {
    const size = this._at.length * 2;
    const grow = <T extends Float64Array | Uint8Array>(from: T, make: (n: number) => T): T => {
      const to = make(size);
      to.set(from);
      return to;
    };
    this._at = grow(this._at, (n) => new Float64Array(n));
    this._from = grow(this._from, (n) => new Float64Array(n));
    this._to = grow(this._to, (n) => new Float64Array(n));
    this._state = grow(this._state, (n) => new Uint8Array(n));
  }

  /** Fix the hand-over point once every cell is in: `before` seconds before the run ends; `0` for none. */
  sealed(): this {
    const before = this._handOverAt;
    this._handOverAt = before > 0 ? Math.max(0, this._end - before) : -1;
    return this;
  }

  /** How many cells the run moves. */
  get cellCount(): number {
    return this._count;
  }

  /** The view of cell `index`, in the order cells were added. */
  viewAt(index: number): Container {
    return this._views[index]!;
  }

  /** Where cell `index` ends, on the main axis. */
  endAt(index: number): number {
    return this._to[index]!;
  }

  /** Seconds after the run's start that cell `index` starts moving. */
  startOf(index: number): number {
    return this._at[index]!;
  }

  duration(): number {
    return this._end;
  }

  _render(time: number): void {
    if (this._done || this._killed) return;
    this._time = time;
    const t = time - this._delay;
    if (t < 0) return;
    if (!this._started) {
      this._start();
      if (this._killed) return;
    }
    const end = this._end;
    const local = t < end ? t : end;
    const dur = this._dur;
    const host = this._host!;
    const views = this._views;
    const at = this._at;
    const state = this._state;
    const count = this._count;
    // Cells before `_next` have all landed.
    let next = this._next;
    let leading = true;
    for (let i = next; i < count; i++) {
      const since = local - at[i]!;
      // Added in start order: none after this one has started either.
      if (since < 0) break;
      let s = state[i]!;
      if (s === DONE) {
        if (leading) next = i + 1;
        continue;
      }
      const view = views[i]!;
      if (s === PENDING) {
        state[i] = s = MOVING;
        host.onCellStart(this, i);
        if (this._killed) return;
        this._from[i] = this._horizontal ? view.x : view.y;
      }
      let value: number;
      if (since >= dur) {
        value = this._to[i]!;
        state[i] = DONE;
      } else {
        const from = this._from[i]!;
        value = from + (this._to[i]! - from) * this._eased(since / dur);
      }
      if (this._horizontal) view.x = value;
      else view.y = value;
      if (state[i] === DONE) {
        host.onCellEnd(this, i);
        if (this._killed) return;
        if (leading) next = i + 1;
      } else {
        leading = false;
      }
    }
    this._next = next;
    if (this._handOverAt >= 0 && local >= this._handOverAt) {
      this._handOverAt = -1;
      host.onHandOver(this);
      if (this._killed) return;
    }
    if (this._onUpdate !== null) this._onUpdate();
    if (t >= end) {
      // Idle before anyone hears it ended: a listener may start the next run on this same track.
      this._release();
      this._complete();
      if (!this._killed) host.onTrackComplete(this);
    }
  }

  _killTweensOf(target: object): void {
    for (let i = 0; i < this._count; i++) {
      if (this._views[i] === target) {
        this.kill();
        return;
      }
    }
  }

  override kill(): this {
    super.kill();
    this._release();
    return this;
  }

  /** Drop the views and the host, so an idle track holds nothing alive. */
  private _release(): void {
    this._views.length = 0;
    this._count = 0;
    this._host = null;
  }

  private _eased(p: number): number {
    const table = this._table;
    if (table === null) return this._ease(p);
    const x = p * EASE_TABLE_SIZE;
    const i = x | 0;
    const a = table[i]!;
    return a + (table[i + 1]! - a) * (x - i);
  }
}
