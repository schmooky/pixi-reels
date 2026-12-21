/**
 * movePin. state + visual + event integration tests.
 *
 * The flight is a tween on the set's clock, so each move runs under
 * `h.run()`, which ticks the harness ticker until it settles. Tests use
 * `duration: 1` (one millisecond) so one frame lands it. State changes (pin
 * map update, vacated cell backfill) are synchronous and happen before the
 * tween starts.
 */
import { describe, it, expect } from 'vitest';
import { createTestReelSet, captureEvents } from '../../src/testing/index.js';

const SYMBOLS = ['a', 'b', 'c', 'wild', 'filler'];

function makeHarness() {
  return createTestReelSet({
    reels: 5,
    visibleCells: 3,
    symbolIds: SYMBOLS,
  });
}

describe('movePin. state', () => {
  it('atomically moves the pin from source to destination', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild', { turns: 3 });
      expect(h.reelSet.getPin(2, 1)).toBeDefined();
      expect(h.reelSet.getPin(1, 1)).toBeUndefined();

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));

      expect(h.reelSet.getPin(2, 1)).toBeUndefined();
      const moved = h.reelSet.getPin(1, 1);
      expect(moved).toBeDefined();
      expect(moved?.symbolId).toBe('wild');
      expect(moved?.turns).toBe(3);
      expect(moved?.reel).toBe(1);
      expect(moved?.cell).toBe(1);
    } finally {
      h.destroy();
    }
  });

  it('preserves payload across the move', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild', {
        turns: 'permanent',
        payload: { multiplier: 3, tier: 'gold' },
      });
      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 3, cell: 2 }, {
        duration: 1,
        backfill: 'filler',
      }));
      const pin = h.reelSet.getPin(3, 2);
      expect(pin?.payload).toEqual({ multiplier: 3, tier: 'gold' });
      expect(pin?.turns).toBe('permanent');
    } finally {
      h.destroy();
    }
  });

  it('backfills the vacated cell with the provided filler', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');
      expect(h.reelSet.reels[2].getVisibleSymbols()[1]).toBe('wild');

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));

      expect(h.reelSet.reels[2].getVisibleSymbols()[1]).toBe('filler');
    } finally {
      h.destroy();
    }
  });

  it('applies the pin visually at the destination', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');
      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 0 }, {
        duration: 1,
        backfill: 'filler',
      }));
      expect(h.reelSet.reels[1].getVisibleSymbols()[0]).toBe('wild');
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. errors', () => {
  it('throws when called while spinning', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');
      const spinPromise = h.reelSet.spin();

      await expect(
        h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, { duration: 1 }),
      ).rejects.toThrow(/cannot move pin while spinning/);

      h.reelSet.setResult([
        { visible: ['a', 'b', 'c'] },
        { visible: ['a', 'b', 'c'] },
        { visible: ['a', 'b', 'c'] },
        { visible: ['a', 'b', 'c'] },
        { visible: ['a', 'b', 'c'] },
      ]);
      h.reelSet.slamStop();
      await spinPromise;
    } finally {
      h.destroy();
    }
  });

  it('throws when no pin exists at source', async () => {
    const h = makeHarness();
    try {
      await expect(
        h.reelSet.movePin({ reel: 0, cell: 0 }, { reel: 1, cell: 0 }, { duration: 1 }),
      ).rejects.toThrow(/no pin/);
    } finally {
      h.destroy();
    }
  });

  it('throws when destination reel is out of range', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(0, 0, 'wild');
      await expect(
        h.reelSet.movePin({ reel: 0, cell: 0 }, { reel: 5, cell: 0 }, { duration: 1 }),
      ).rejects.toThrow(/out of range/);
    } finally {
      h.destroy();
    }
  });

  it('throws when destination cell is out of range', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(0, 0, 'wild');
      await expect(
        h.reelSet.movePin({ reel: 0, cell: 0 }, { reel: 0, cell: 3 }, { duration: 1 }),
      ).rejects.toThrow(/out of range/);
    } finally {
      h.destroy();
    }
  });

  it('throws when destination already has a pin', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(0, 0, 'wild');
      h.reelSet.pin(1, 0, 'wild');
      await expect(
        h.reelSet.movePin({ reel: 0, cell: 0 }, { reel: 1, cell: 0 }, { duration: 1 }),
      ).rejects.toThrow(/already exists/);
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. self-move', () => {
  it('is a no-op when from === to (state unchanged, event still fires)', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild', { turns: 2 });
      const events = captureEvents(h.reelSet, ['pin:moved', 'pin:expired']);

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 2, cell: 1 }, { duration: 1 }));

      // Pin is still there, turns unchanged
      expect(h.reelSet.getPin(2, 1)?.turns).toBe(2);
      // pin:moved fired once, pin:expired did NOT fire
      const moved = events.filter((e) => e.event === 'pin:moved');
      const expired = events.filter((e) => e.event === 'pin:expired');
      expect(moved.length).toBe(1);
      expect(expired.length).toBe(0);
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. events', () => {
  it('fires pin:moved with the new pin and the old coordinates', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild', { turns: 3 });
      const events = captureEvents(h.reelSet, ['pin:moved']);

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));

      expect(events.length).toBe(1);
      const [pin, from] = events[0].args as [unknown, unknown];
      expect(pin).toMatchObject({
        reel: 1,
        cell: 1,
        symbolId: 'wild',
        turns: 3,
      });
      expect(from).toEqual({ reel: 2, cell: 1 });
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. chained moves', () => {
  it('supports walking across multiple columns via repeated calls', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(4, 1, 'wild', { turns: 'permanent' });

      // Walk left
      await h.run(h.reelSet.movePin({ reel: 4, cell: 1 }, { reel: 3, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));
      await h.run(h.reelSet.movePin({ reel: 3, cell: 1 }, { reel: 2, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));
      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
      }));

      expect(h.reelSet.pins.size).toBe(1);
      expect(h.reelSet.getPin(1, 1)).toBeDefined();
      expect(h.reelSet.reels[1].getVisibleSymbols()[1]).toBe('wild');
      expect(h.reelSet.reels[4].getVisibleSymbols()[1]).toBe('filler');
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. flight callbacks', () => {
  /**
   * onFlightCreated / onFlightCompleted expose the pooled flight ReelSymbol
   * so consumers can drive animation state on it. e.g. switch a Spine
   * symbol onto a `run` animation for the duration of the flight.
   */
  it('invokes onFlightCreated with the flight ReelSymbol before the tween', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');

      // Capture state AT callback time. the flight instance is recycled
      // back to the pool after the move, so its symbolId is '' by the time
      // the outer assertion runs.
      let capturedSymbolId: string | null = null;
      let capturedHasView = false;
      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
        onFlightCreated: (flight) => {
          capturedSymbolId = (flight as { symbolId: string }).symbolId;
          capturedHasView = !!(flight as { view: unknown }).view;
        },
      }));

      expect(capturedSymbolId).toBe('wild');
      expect(capturedHasView).toBe(true);
    } finally {
      h.destroy();
    }
  });

  it('invokes onFlightCompleted after the tween, before release', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');

      const order: string[] = [];
      let flightRef: unknown = null;

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
        onFlightCreated: (flight) => {
          order.push('created');
          flightRef = flight;
        },
        onFlightCompleted: (flight) => {
          order.push('completed');
          expect(flight).toBe(flightRef);
        },
      }));

      expect(order).toEqual(['created', 'completed']);
    } finally {
      h.destroy();
    }
  });

  it('callback thrown errors do not break the move', async () => {
    const h = makeHarness();
    try {
      h.reelSet.pin(2, 1, 'wild');

      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
        onFlightCreated: () => {
          throw new Error('boom');
        },
        onFlightCompleted: () => {
          throw new Error('boom again');
        },
      }));

      expect(h.reelSet.getPin(2, 1)).toBeUndefined();
      expect(h.reelSet.getPin(1, 1)).toBeDefined();
    } finally {
      h.destroy();
    }
  });
});

describe('movePin. flight placement (A1)', () => {
  it('starts the flight at the viewport cell Y on a reel with nonzero offset', async () => {
    const h = makeHarness();
    try {
      // Simulate an offset layout (e.g. a centered pyramid reel) where the reel
      // container sits below the viewport top. Pre-fix, movePin read the source
      // cell's bare reel-local view.y and dropped this offset, so the flight
      // symbol - parented to the viewport-space unmasked container - started
      // container.y too high. It must instead agree with _pinOverlayCellY.
      const reel = h.reelSet.reels[2];
      const OFFSET = 40;
      reel.container.y = OFFSET;
      const slot = reel.motion.slotPitch;

      h.reelSet.pin(2, 1, 'wild');
      let flightY: number | undefined;
      await h.run(h.reelSet.movePin({ reel: 2, cell: 1 }, { reel: 3, cell: 1 }, {
        duration: 1,
        backfill: 'filler',
        onFlightCreated: (flight) => {
          flightY = (flight as { view: { y: number } }).view.y;
        },
      }));

      expect(flightY).toBe(OFFSET + slot);
    } finally {
      h.destroy();
    }
  });
});
