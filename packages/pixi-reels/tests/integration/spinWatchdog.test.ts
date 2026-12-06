/**
 * C2 - spin() must never hang forever. An AbortSignal or a timeout watchdog
 * settles (rejects) the spin promise and force-stops the reels when the server
 * result never arrives, so a failed/cancelled fetch can't wedge the client.
 */
import { describe, it, expect, vi } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';

const SYMBOLS = ['a', 'b', 'c'];
const GRID = [
  ['a', 'b', 'c'],
  ['b', 'c', 'a'],
  ['c', 'a', 'b'],
];

describe('spin() watchdog / AbortSignal (C2)', () => {
  it('rejects with the caller error when the signal aborts before setResult', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const controller = new AbortController();
      const p = h.reelSet.spin({ signal: controller.signal });
      // Simulate a failed server request: abort instead of calling setResult().
      controller.abort(new Error('fetch failed'));
      await expect(p).rejects.toThrow('fetch failed');

      // The engine recovered to a coherent idle state - a fresh spin works.
      const result = await h.spinAndLand(GRID.map((visible) => ({ visible })));
      expect(result.symbols).toHaveLength(3);
    } finally {
      h.destroy();
    }
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(h.reelSet.spin({ signal: controller.signal })).rejects.toThrow(/abort/i);
      // Never started spinning, so a normal spin still works.
      const result = await h.spinAndLand(GRID.map((visible) => ({ visible })));
      expect(result.symbols).toHaveLength(3);
    } finally {
      h.destroy();
    }
  });

  it('does not fire once setResult() arrived, however long the landing takes', async () => {
    vi.useFakeTimers();
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const p = h.reelSet.spin({ timeoutMs: 5000 });
      let error: unknown = null;
      p.catch((e: unknown) => { error = e; });
      // The result arrives just inside the timeout; the reels are still landing when it runs out.
      await vi.advanceTimersByTimeAsync(4900);
      h.reelSet.setResult(GRID.map((visible) => ({ visible })));
      await vi.advanceTimersByTimeAsync(400);
      expect(error).toBeNull();
      h.reelSet.slamStop();
      const result = await p;
      expect(result.symbols).toEqual(GRID);
    } finally {
      vi.useRealTimers();
      h.destroy();
    }
  });

  it('rejects when the timeout watchdog fires without a result', async () => {
    vi.useFakeTimers();
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const p = h.reelSet.spin({ timeoutMs: 5000 });
      const settled = expect(p).rejects.toThrow(/watchdog/);
      await vi.advanceTimersByTimeAsync(6000);
      await settled;
    } finally {
      vi.useRealTimers();
      h.destroy();
    }
  });

  it('clears the watchdog when the spin lands before the timeout', async () => {
    vi.useFakeTimers();
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const p = h.reelSet.spin({ timeoutMs: 5000 });
      h.reelSet.setResult(GRID.map((visible) => ({ visible })));
      h.reelSet.slamStop();
      const result = await p;
      expect(result.symbols).toHaveLength(3);
      // Watchdog was cleared on landing - advancing past it must be harmless.
      await vi.advanceTimersByTimeAsync(10000);
    } finally {
      vi.useRealTimers();
      h.destroy();
    }
  });

  it('a void round goes back to the board it started from, with no skip events', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      await h.spinAndLand(GRID.map((visible) => ({ visible })));
      const events: string[] = [];
      h.reelSet.events.onAny((name) => events.push(name));
      const aborted: unknown[] = [];
      h.reelSet.events.on('spin:aborted', (info) => aborted.push(info));

      const spin = h.reelSet.spin();
      h.advance(300);
      expect(h.reelSet.abortSpin(new Error('server down'))).toBe(true);
      await expect(spin).rejects.toThrow('server down');

      expect(h.reelSet.getVisibleGrid()).toEqual(GRID);
      expect(aborted).toEqual([{ cause: 'abort', error: new Error('server down'), voided: true }]);
      expect(events).not.toContain('skip:requested');
      expect(events).not.toContain('spin:complete');
      expect(h.reelSet.isSpinning).toBe(false);
      expect(h.reelSet.abortSpin()).toBe(false);
    } finally {
      h.destroy();
    }
  });

  it('an abort after the result lands on the result', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const next = [['c', 'c', 'c'], ['a', 'a', 'a'], ['b', 'b', 'b']];
      const aborted: Array<{ voided: boolean }> = [];
      h.reelSet.events.on('spin:aborted', (info) => aborted.push(info));
      const spin = h.reelSet.spin();
      h.reelSet.setResult(next.map((visible) => ({ visible })));
      h.reelSet.abortSpin('connection lost');
      await expect(spin).rejects.toThrow('connection lost');
      expect(h.reelSet.getVisibleGrid()).toEqual(next);
      expect(aborted[0].voided).toBe(false);
    } finally {
      h.destroy();
    }
  });

  it('runs a 30 s watchdog by default; timeoutMs: 0 turns it off for one spin', async () => {
    vi.useFakeTimers();
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    try {
      const causes: string[] = [];
      h.reelSet.events.on('spin:aborted', (info) => causes.push(info.cause));
      const p = h.reelSet.spin();
      const settled = expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
      await vi.advanceTimersByTimeAsync(30_100);
      await settled;
      expect(causes).toEqual(['timeout']);

      const off = h.reelSet.spin({ timeoutMs: 0 });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.reelSet.isSpinning).toBe(true);
      h.reelSet.setResult(GRID.map((visible) => ({ visible })));
      h.reelSet.slamStop();
      await off;
    } finally {
      vi.useRealTimers();
      h.destroy();
    }
  });

  it('spinTimeout() takes milliseconds above 0, or null', () => {
    expect(() => new ReelSetBuilder().spinTimeout(0)).toThrow(RangeError);
    expect(() => new ReelSetBuilder().spinTimeout(Number.NaN)).toThrow(RangeError);
    expect(() => new ReelSetBuilder().spinTimeout(null)).not.toThrow();
  });

  it('a late result after an abort is dropped with a warning', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: SYMBOLS });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const spin = h.reelSet.spin();
      h.reelSet.abortSpin();
      await expect(spin).rejects.toMatchObject({ name: 'AbortError' });
      const before = h.reelSet.getVisibleGrid();
      h.reelSet.setResult(GRID.map((visible) => ({ visible })));
      expect(h.reelSet.getVisibleGrid()).toEqual(before);
      expect(warn.mock.calls.some((c) => String(c[0]).includes('late-result'))).toBe(true);
    } finally {
      warn.mockRestore();
      h.destroy();
    }
  });

  it('a void cascade round puts the fallen board back', async () => {
    const h = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      symbolIds: SYMBOLS,
      tumble: { fall: { duration: 60 }, dropIn: { duration: 60 } },
    });
    try {
      await h.spinAndLand(GRID.map((visible) => ({ visible })));
      const pose = (): Array<[number, number, number]> =>
        h.reelSet.reels.flatMap((reel) =>
          [0, 1, 2].map((cell): [number, number, number] => {
            const view = reel.getSymbolAt(cell).view;
            return [view.x, view.y, view.alpha];
          }),
        );
      const before = pose();
      const spin = h.reelSet.spin({ mode: 'cascade' });
      h.advance(200);
      h.reelSet.abortSpin();
      await expect(spin).rejects.toMatchObject({ name: 'AbortError' });
      expect(h.reelSet.getVisibleGrid()).toEqual(GRID);
      expect(pose()).toEqual(before);
      // The next round still runs.
      expect((await h.spinAndLand(GRID.map((visible) => ({ visible })))).symbols).toEqual(GRID);
    } finally {
      h.destroy();
    }
  });
});
