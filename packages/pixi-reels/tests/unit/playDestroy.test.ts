import type { Ticker } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { ReelClock } from '../../src/utils/ReelClock.js';

class TestSymbol extends HeadlessSymbol {}

/** A symbol on a clock its own fake ticker drives, as a reel set would bind it. */
function bound(id: string): { sym: TestSymbol; ticker: FakeTicker } {
  const ticker = new FakeTicker();
  const sym = new TestSymbol(id);
  sym.bindClock(new ReelClock(ticker as unknown as Ticker));
  return { sym, ticker };
}

describe('ReelSymbol.playDestroy', () => {
  it('resolves and leaves the view at alpha 0', async () => {
    const { sym, ticker } = bound('a');
    expect(sym.view.alpha).toBe(1);
    await ticker.runUntil(sym.playDestroy());
    expect(sym.view.alpha).toBe(0);
    sym.destroy();
  });

  it('restores pivot, position, rotation and scale (alpha stays 0)', async () => {
    const { sym, ticker } = bound('a');
    sym.view.x = 50;
    sym.view.y = 60;
    sym.view.pivot.set(7, 8);
    await ticker.runUntil(sym.playDestroy());
    expect(sym.view.x).toBe(50);
    expect(sym.view.y).toBe(60);
    expect(sym.view.pivot.x).toBe(7);
    expect(sym.view.pivot.y).toBe(8);
    expect(sym.view.rotation).toBe(0);
    expect(sym.view.scale.x).toBe(1);
    expect(sym.view.scale.y).toBe(1);
    expect(sym.view.alpha).toBe(0);
    sym.destroy();
  });

  it('accepts a direction option (Math.random not consulted)', async () => {
    const { sym, ticker } = bound('a');
    const rand = vi.spyOn(Math, 'random');
    await ticker.runUntil(sym.playDestroy({ direction: 1 }));
    expect(rand).not.toHaveBeenCalled();
    rand.mockRestore();
    sym.destroy();
  });
});
