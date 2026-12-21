/**
 * A hidden tab. Browsers stop `requestAnimationFrame` for a background tab,
 * so the reel set's ticker stops, and since 7.0 every tween and wait runs on
 * that ticker: the whole round holds where it is and carries on when the tab
 * comes back. `clock.pauseWhenHidden()` makes the same thing explicit.
 */
import { describe, expect, it, vi } from 'vitest';
import { Ticker } from 'pixi.js';
import { ReelClock } from '../../src/utils/ReelClock.js';
import type { VisibilitySource } from '../../src/utils/ReelClock.js';
import { createTestReelSet } from '../../src/testing/index.js';
import { HoldAndWinBuilder } from '../../src/board/HoldAndWinBuilder.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';

/** A page whose visibility a test flips. */
class FakePage implements VisibilitySource {
  hidden = false;
  private readonly _listeners = new Set<() => void>();
  addEventListener(_type: 'visibilitychange', listener: () => void): void {
    this._listeners.add(listener);
  }
  removeEventListener(_type: 'visibilitychange', listener: () => void): void {
    this._listeners.delete(listener);
  }
  get listeners(): number {
    return this._listeners.size;
  }
  set(hidden: boolean): void {
    this.hidden = hidden;
    for (const l of [...this._listeners]) l();
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('a hidden tab stops the ticker', () => {
  it('holds tweens and waits through the gap and moves on by one capped frame, not the gap', async () => {
    // A real Pixi ticker driven by hand: a hidden tab is a long gap between frames.
    const ticker = new Ticker();
    ticker.autoStart = false;
    const clock = new ReelClock(ticker);
    const box = { x: 0 };
    clock.tweens.to(box, { x: 1, duration: 1, ease: 'none' });
    let waited = false;
    void clock.wait(500).then(() => {
      waited = true;
    });
    // The frame before this one was at 1000 ms.
    ticker.lastTime = 1000;
    ticker.update(1100);
    expect(box.x).toBeCloseTo(0.1);
    // A minute in the background, then the first frame back.
    ticker.update(61_100);
    await flush();
    // Pixi caps a frame at 1000 / minFPS ms (100 by default), so the round
    // picks up where it stopped instead of jumping to its end.
    expect(box.x).toBeCloseTo(0.2);
    expect(waited).toBe(false);
    for (let t = 61_200; t <= 61_500; t += 100) ticker.update(t);
    await flush();
    expect(waited).toBe(true);
    clock.destroy();
    ticker.destroy();
  });

  it('does not fire the spin watchdog while no frame comes, and fires it after on clock time', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const aborted = vi.fn();
    h.reelSet.events.on('spin:aborted', aborted);
    const spin = h.reelSet.spin({ timeoutMs: 500 });
    spin.catch(() => {});
    h.advance(100);
    // The tab is hidden: wall time passes, frames do not.
    await new Promise((r) => setTimeout(r, 700));
    await flush();
    expect(aborted).not.toHaveBeenCalled();
    // Back: the watchdog counts on from where it was.
    h.advance(300);
    await flush();
    expect(aborted).not.toHaveBeenCalled();
    h.advance(150);
    await flush();
    expect(aborted).toHaveBeenCalledTimes(1);
    await expect(spin).rejects.toBeInstanceOf(Error);
    h.destroy();
  });

  it('lands the same result after a gap mid-spin', async () => {
    const grid = [{ visible: ['a', 'b', 'c'] }, { visible: ['b', 'c', 'a'] }, { visible: ['c', 'a', 'b'] }];
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    const spin = h.reelSet.spin();
    h.advance(150);
    h.reelSet.setResult(grid);
    // Hidden during the stop: no frames for a while.
    await new Promise((r) => setTimeout(r, 300));
    await h.run(spin);
    expect(h.reelSet.reels.map((r) => r.getVisibleSymbols())).toEqual(grid.map((g) => g.visible));
    h.destroy();
  });
});

describe('clock.pauseWhenHidden()', () => {
  it('pauses while the page is hidden and resumes when it is visible again', () => {
    const page = new FakePage();
    const clock = new ReelClock();
    const states: boolean[] = [];
    clock.subscribe((s) => states.push(s.paused));
    clock.pauseWhenHidden(page);
    const box = { x: 0 };
    clock.tweens.to(box, { x: 1, duration: 1, ease: 'none' });
    clock.advance(100);
    page.set(true);
    expect(clock.paused).toBe(true);
    // A hidden page that still gets frames: time stays stopped.
    clock.advance(500);
    expect(box.x).toBeCloseTo(0.1);
    page.set(false);
    expect(clock.paused).toBe(false);
    clock.advance(100);
    expect(box.x).toBeCloseTo(0.2);
    expect(states).toEqual([true, false]);
  });

  it('leaves a pause the game made alone', () => {
    const page = new FakePage();
    const clock = new ReelClock();
    clock.pauseWhenHidden(page);
    clock.pause(); // the game's own pause, a menu say
    page.set(true);
    page.set(false);
    expect(clock.paused).toBe(true);
    // And a game resume while hidden is the game's call: coming back changes nothing.
    page.set(true);
    clock.resume();
    page.set(false);
    expect(clock.paused).toBe(false);
  });

  it('pauses at once when the page is already hidden, and stops watching on off() or destroy()', () => {
    const page = new FakePage();
    page.hidden = true;
    const clock = new ReelClock();
    const off = clock.pauseWhenHidden(page);
    expect(clock.paused).toBe(true);
    expect(page.listeners).toBe(1);
    off();
    expect(page.listeners).toBe(0);
    page.set(false);
    expect(clock.paused).toBe(true);
    clock.resume();
    clock.pauseWhenHidden(page);
    expect(page.listeners).toBe(1);
    clock.destroy();
    expect(page.listeners).toBe(0);
  });

  it('holds a reel set mid-spin, watchdog included, and the round lands after', async () => {
    const page = new FakePage();
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b', 'c'] });
    h.reelSet.clock.pauseWhenHidden(page);
    const aborted = vi.fn();
    h.reelSet.events.on('spin:aborted', aborted);
    const spin = h.reelSet.spin({ timeoutMs: 400 });
    h.advance(200);
    page.set(true);
    const speeds = h.reelSet.reels.map((r) => r.speed);
    h.advance(2000); // frames keep coming, time does not
    await flush();
    expect(aborted).not.toHaveBeenCalled();
    expect(h.reelSet.reels.map((r) => r.speed)).toEqual(speeds);
    page.set(false);
    h.reelSet.setResult([{ visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] }, { visible: ['a', 'b', 'c'] }]);
    await h.run(spin);
    expect(aborted).not.toHaveBeenCalled();
    h.destroy();
  });

  it('holds a whole hold-and-win board on its clock', () => {
    const page = new FakePage();
    const ticker = new FakeTicker();
    const board = new HoldAndWinBuilder()
      .grid(3, 3)
      .cellSize(40)
      .symbols((r) => r.register('coin', HeadlessSymbol, {}))
      .ticker(ticker as never)
      .build();
    board.clock.pauseWhenHidden(page);
    // A tween on every cell's own clock, each running inside the board's.
    const boxes = [0, 1, 2].map((reel) => {
      const box = { x: 0 };
      board.reelAt({ reel, cell: 0 }).clock.tweens.to(box, { x: 1, duration: 1, ease: 'none' });
      return box;
    });
    ticker.tick(100);
    page.set(true);
    ticker.tick(500);
    for (const box of boxes) expect(box.x).toBeCloseTo(0.1);
    page.set(false);
    ticker.tick(100);
    for (const box of boxes) expect(box.x).toBeCloseTo(0.2);
    board.destroy();
    ticker.destroy();
  });
});
