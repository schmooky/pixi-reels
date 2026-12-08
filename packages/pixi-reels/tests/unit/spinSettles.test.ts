/**
 * A `spin()` promise always settles, and the set is never left "spinning"
 * with nothing in flight.
 *
 * Four ways it used to hang, each found by driving the set the way a game
 * does:
 *
 *   1. Autoplay: `spin()` called from a `spin:complete` listener. The finish
 *      read the resolver AFTER emitting, so the new round's resolver was the
 *      one it called, with the old round's grid.
 *   2. A listener that throws. On `spin:start` the set stayed spinning for
 *      good; on `spin:complete` the resolver was never reached. Listener
 *      errors are now caught at the emitter and reported as `listener:error`,
 *      so the round runs as if the listener had returned.
 *   3. A result that names a symbol nobody registered. It was accepted and
 *      failed later, inside the reel, after the round could no longer end.
 *   4. A skip press when every reel is held. The slam found nothing to land
 *      and never ended the round.
 */
import { describe, expect, it } from 'vitest';
import { createTestReelSet } from '../../src/testing/testHarness.js';
import type { SpinResult } from '../../src/events/ReelEvents.js';
import type { ColumnTarget } from '../../src/frame/ColumnTarget.js';

const grid = (id: string): ColumnTarget[] => [0, 1, 2].map(() => ({ visible: [id, id, id] }));
const landed = (id: string): string[][] => [0, 1, 2].map(() => [id, id, id]);

/** The outcome of `promise`, or `'pending'` when it has not settled in `ms`. */
function outcome<T>(promise: Promise<T>, ms = 200): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);
}

function build() {
  return createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'] });
}

describe('spin() always settles', () => {
  it('a spin started from a spin:complete listener is a round of its own', async () => {
    const h = build();
    let second: Promise<SpinResult> | null = null;
    h.reelSet.events.on('spin:complete', () => {
      second ??= h.reelSet.spin();
    });

    const first = h.reelSet.spin();
    h.reelSet.setResult(grid('a'));
    h.reelSet.slamStop();

    const firstResult = await outcome(first);
    expect(firstResult).not.toBe('pending');
    expect((firstResult as SpinResult).symbols).toEqual(landed('a'));

    // The second round has not landed: nothing gave it a result yet.
    expect(h.reelSet.isSpinning).toBe(true);
    expect(await outcome(second!, 50)).toBe('pending');

    h.reelSet.setResult(grid('b'));
    h.reelSet.slamStop();
    expect((await second!).symbols).toEqual(landed('b'));
    h.destroy();
  });

  it('autoplay through natural landings: every round resolves with its own grid', async () => {
    const h = build();
    const ids = ['a', 'b', 'a'];
    const rounds: Promise<SpinResult>[] = [];
    const next = (): void => {
      if (rounds.length === ids.length) return;
      const id = ids[rounds.length];
      rounds.push(h.reelSet.spin());
      h.reelSet.setResult(grid(id));
    };
    // The loop a game writes: the next round starts where the last one ends.
    h.reelSet.events.on('spin:complete', next);
    next();

    // No slam: the reels stop by themselves, on the ticker.
    const started = Date.now();
    while ((rounds.length < ids.length || h.reelSet.isSpinning) && Date.now() - started < 15000) {
      h.advance(16);
      await new Promise((r) => setTimeout(r, 4));
    }

    expect(rounds).toHaveLength(ids.length);
    const results = await Promise.all(rounds.map((round) => outcome(round)));
    expect(results.map((r) => (r === 'pending' ? r : r.symbols[0][0]))).toEqual(ids);
    expect(results.every((r) => r !== 'pending' && !r.wasSkipped)).toBe(true);
    h.destroy();
  }, 20000);

  it('a listener that throws on spin:start is reported, and the round lands', async () => {
    const h = build();
    const errors: unknown[] = [];
    h.reelSet.events.on('listener:error', (info) => errors.push(info));
    h.reelSet.events.on('spin:start', () => {
      throw new Error('boom');
    });
    expect((await h.spinAndLand(grid('a'))).symbols).toEqual(landed('a'));
    expect(errors).toEqual([{ event: 'spin:start', error: new Error('boom') }]);
    expect(h.reelSet.isSpinning).toBe(false);
    h.destroy();
  });

  it('a listener that throws on spin:complete does not keep the promise or reach the caller', async () => {
    const h = build();
    const errors: unknown[] = [];
    h.reelSet.events.on('listener:error', (info) => errors.push(info));
    h.reelSet.events.on('spin:complete', () => {
      throw new Error('boom');
    });

    const spin = h.reelSet.spin();
    h.reelSet.setResult(grid('a'));
    expect(() => h.reelSet.slamStop()).not.toThrow();
    expect(((await outcome(spin)) as SpinResult).symbols).toEqual(landed('a'));
    expect(errors).toHaveLength(1);
    expect(h.reelSet.isSpinning).toBe(false);
    h.destroy();
  });

  it('a listener that throws on a reel bus reports with its reel', async () => {
    const h = build();
    const errors: Array<{ event: string; reelIndex?: number }> = [];
    h.reelSet.events.on('listener:error', (info) => errors.push(info));
    h.reelSet.reels[1].events.on('phase:enter', () => {
      throw new Error('boom');
    });
    expect((await h.spinAndLand(grid('a'))).symbols).toEqual(landed('a'));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.event === 'phase:enter' && e.reelIndex === 1)).toBe(true);
    h.destroy();
  });

  it('setResult() throws for a symbol that is not registered, and the round goes on', async () => {
    const h = build();
    const spin = h.reelSet.spin();
    expect(() =>
      h.reelSet.setResult([{ visible: ['a', 'typo', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }]),
    ).toThrow(/'typo' is not registered/);

    // The bad result was refused whole: a good one still lands the round.
    h.reelSet.setResult(grid('b'));
    h.reelSet.slamStop();
    expect(((await outcome(spin)) as SpinResult).symbols).toEqual(landed('b'));
    h.destroy();
  });

  it('a result with an unregistered symbol in a buffer cell is refused too', () => {
    const h = build();
    void h.reelSet.spin();
    expect(() =>
      h.reelSet.setResult([
        { visible: ['a', 'a', 'a'], bufferStart: ['typo'] },
        { visible: ['a', 'a', 'a'] },
        { visible: ['a', 'a', 'a'] },
      ]),
    ).toThrow(/'typo' is not registered/);
    h.reelSet.setResult(grid('a'));
    h.reelSet.slamStop();
    h.destroy();
  });

  it('refill() rejects for a symbol that is not registered, with the set at rest', async () => {
    const h = createTestReelSet({ reels: 3, visibleCells: 3, symbolIds: ['a', 'b'], tumble: {} });
    await expect(
      h.reelSet.refill({
        winners: [{ reel: 0, cell: 0 }],
        grid: [{ visible: ['typo', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }],
      }),
    ).rejects.toThrow(/'typo' is not registered/);
    expect(h.reelSet.isSpinning).toBe(false);
    h.destroy();
  });

  it('a result may put anything in a cell a big symbol covers', async () => {
    const h = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      symbolIds: ['a', 'b', 'tall'],
      symbolData: { tall: { size: { reels: 1, cells: 2 } } },
      weights: { a: 1, b: 1, tall: 0 },
    });
    // The engine paints the block's second cell itself: the id there is a
    // placeholder, never looked up.
    const result = await h.spinAndLand([
      { visible: ['tall', 'whatever', 'a'] },
      { visible: ['a', 'a', 'a'] },
      { visible: ['a', 'a', 'a'] },
    ]);
    expect(result.symbols[0][0]).toBe('tall');
    h.destroy();
  });

  it('the column of a held reel is not read', async () => {
    const h = build();
    const before = h.reelSet.getVisibleGrid()[0];
    const spin = h.reelSet.spin({ holdReels: [0] });
    h.reelSet.setResult([{ visible: ['-', '-', '-'] }, { visible: ['b', 'b', 'b'] }, { visible: ['b', 'b', 'b'] }]);
    h.reelSet.slamStop();
    expect((await spin).symbols).toEqual([before, ['b', 'b', 'b'], ['b', 'b', 'b']]);
    h.destroy();
  });

  it('refill() rejects a block that does not fit, with the set at rest', async () => {
    const h = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      symbolIds: ['a', 'b', 'big'],
      symbolData: { big: { size: { reels: 2, cells: 2 } } },
      weights: { a: 1, b: 1, big: 0 },
      tumble: {},
    });
    await expect(
      h.reelSet.refill({
        winners: [{ reel: 2, cell: 0 }],
        // Anchored on the last reel: its second column is off the board.
        grid: [{ visible: ['a', 'a', 'a'] }, { visible: ['a', 'a', 'a'] }, { visible: ['big', 'a', 'a'] }],
      }),
    ).rejects.toThrow();
    expect(h.reelSet.isSpinning).toBe(false);
    h.destroy();
  });

  it('a skip press with every reel held ends the round', async () => {
    const h = build();
    const spin = h.reelSet.spin({ holdReels: [0, 1, 2] });
    h.reelSet.setResult(grid('a'));
    h.reelSet.skipSpin();

    expect(await outcome(spin)).not.toBe('pending');
    expect(h.reelSet.isSpinning).toBe(false);
    // And the set spins again.
    expect((await h.spinAndLand(grid('b'))).symbols).toEqual(landed('b'));
    h.destroy();
  });

  it('an abort with every reel held rejects the round', async () => {
    const h = build();
    const abort = new AbortController();
    const spin = h.reelSet.spin({ holdReels: [0, 1, 2], signal: abort.signal });
    abort.abort();

    await expect(outcome(spin)).rejects.toThrow();
    expect(h.reelSet.isSpinning).toBe(false);
    h.destroy();
  });
});
