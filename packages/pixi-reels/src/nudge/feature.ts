import type { ReelSet } from '../core/ReelSet.js';
import type { NudgeOptions, Reel } from '../core/Reel.js';
import { OCCUPIED_SENTINEL, OccupiedStub } from '../core/Reel.js';
import type { ReelSetFeature } from '../core/features.js';

// The nudge feature: `reelSet.nudge()` and `Reel.nudge()`. Each function is
// the body of the method of the same name; see that method for the contract.

async function nudgeSet(set: ReelSet, reel: number, options: NudgeOptions): Promise<{ symbols: string[] }> {
  if (set._spinController.isSpinning) {
    throw new Error('nudge: cannot nudge while a spin or refill is in progress.');
  }
  if (!Number.isInteger(reel) || reel < 0 || reel >= set._reels.length) {
    throw new RangeError(`nudge: reel ${reel} out of range [0, ${set._reels.length}).`);
  }
  if (set._reels[reel].bufferEnd === 0) {
    throw new Error(
      'nudge: requires bufferEnd >= 1. a downward nudge shifts the bottom ' +
        'visible symbol through the below-window buffer. This reel set was ' +
        'built with bufferSymbols({ end: 0 }) for tumble-only use.',
    );
  }
  // Pin overlap detection lives at the ReelSet layer (Reel can't see pins).
  // Nudges would shift symbols out from under a pinned cell visually but
  // leave the pin record stale: fail loudly instead.
  for (const pin of set._pins.values()) {
    if (pin.reel === reel) {
      throw new Error(
        `nudge: reel ${reel} has an active pin at cell ${pin.cell}. ` +
        `Call unpin(${reel}, ${pin.cell}) first if you intend to nudge through it.`,
      );
    }
  }

  set._nudgesInFlight++;
  try {
    const result = await set._reels[reel].nudge(options, () => {
      // Fires after Reel.nudge has validated, pre-placed, and snapped:
      // right before the tween starts. Now the bus event matches
      // observable state.
      set._bus.emit('nudge:start', {
        reelIndex: reel,
        distance: options.distance,
        direction: options.direction,
      });
    });
    set._bus.emit('nudge:complete', {
      reelIndex: reel,
      distance: options.distance,
      direction: options.direction,
      symbols: result.symbols,
    });
    return result;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    // A set destroyed mid-nudge has already emptied its bus; nobody is left
    // to hear the cancel. The consumer's `nudge()` await still sees the
    // AbortError via the re-throw below.
    if (isAbort && !set._isDestroyed) {
      set._bus.emit('nudge:cancelled', {
        reelIndex: reel,
        distance: options.distance,
        direction: options.direction,
        reason: err.message,
      });
    }
    throw err;
  } finally {
    set._nudgesInFlight--;
  }
}

async function nudgeReel(reel: Reel, options: NudgeOptions, onPrepared?: () => void): Promise<{ symbols: string[] }> {
  if (reel._isDestroyed) {
    throw new Error('nudge: reel has been destroyed.');
  }
  if (reel.speed !== 0 || reel._isStopping || reel._isNudging) {
    throw new Error(
      `nudge: cannot nudge a reel in motion (speed=${reel.speed}, isStopping=${reel._isStopping}, isNudging=${reel._isNudging}). ` +
      `Wait for the spin or previous nudge to land first.`,
    );
  }
  const { distance, direction, incoming, signal } = options;
  if (!Number.isInteger(distance) || distance < 1) {
    throw new Error(`nudge: distance must be a positive integer, got ${distance}.`);
  }
  const total = reel.symbols.length;
  if (distance >= total) {
    throw new Error(
      `nudge: distance ${distance} must be strictly less than total strip capacity ` +
      `(bufferStart + visibleCells + bufferEnd = ${total}). At distance = total the strip ` +
      `rotates fully and pre-placed buffer entries would be silently dropped.`,
    );
  }
  if (direction !== 'forward' && direction !== 'reverse') {
    throw new Error(
      `nudge: direction must be 'forward' or 'reverse', got ${String(direction)}.`,
    );
  }
  if (!Array.isArray(incoming) || incoming.length !== distance) {
    throw new Error(
      `nudge: incoming must be an array of exactly ${distance} symbol id(s), got length ${incoming?.length}.`,
    );
  }
  // `direction` is relative to the reel's own travel, so a signed travel
  // request is all `motion.advance` needs. it applies the polarity itself.
  const travelSign = direction === 'forward' ? 1 : -1;
  // Which array end new symbols arrive at. `advance` rotates toward the
  // array start when `polarity * delta > 0`, so a reverse-polarity reel
  // nudging 'forward' feeds from the opposite edge to a forward one.
  const wrapsIntoStart = travelSign * reel._axis.polarity > 0;
  for (const id of incoming) {
    if (!Object.prototype.hasOwnProperty.call(reel._symbolsData, id)) {
      throw new Error(`nudge: incoming symbol '${id}' is not registered. Register it via builder.symbols(...).`);
    }
    const meta = reel._symbolsData[id];
    if (meta?.size && (meta.size.reels > 1 || meta.size.cells > 1)) {
      throw new Error(
        `nudge: incoming symbol '${id}' is a big symbol (${meta.size.reels}x${meta.size.cells}). ` +
        `Big symbols are not supported as incoming items (they need an anchor + OCCUPIED ` +
        `coordinator). Pre-existing big symbols on the strip CAN be nudged through.`,
      );
    }
  }

  // Scan the ENTIRE strip (not just visible) for big-symbol anchors.
  // A block survives the rotation iff none of its cells crosses the wrap
  // boundary during the `distance` advance ticks:
  //   - down: anchor + h - 1 + distance < total
  //     (the block's bottommost cell stays on the strip; it may land
  //     in bufferEnd. rendered half-clipped by the mask, which is
  //     fine: `_finalizeFrame` sizes anchors that extend past visible
  //     in either direction.)
  //   - up:   anchor - distance >= 0
  //     (the anchor stays on the strip; it may land in bufferStart.
  //     rendered correctly because `_finalizeFrame` scans bufferStart
  //     anchors too and sizes them to the full block.)
  //
  // Cross-reel blocks (w > 1) can never be nudged on a single reel.
  // the other-reel cells stay put and the block splits visually + logically.
  for (let i = 0; i < total; i++) {
    const sym = reel.symbols[i];
    if (sym instanceof OccupiedStub) continue;
    const meta = reel._symbolsData[sym.symbolId];
    if (!meta?.size) continue;
    const { reels: w, cells: h } = meta.size;
    if (w === 1 && h === 1) continue;
    if (w > 1) {
      throw new Error(
        `nudge: reel ${reel.reelIndex} carries cross-reel big symbol '${sym.symbolId}' ` +
        `(${w}x${h}) at strip[${i}]. Cross-reel blocks can't be nudged from a single ` +
        `reel. the other-reel cells would stay put and split the block.`,
      );
    }
    if (h > 1) {
      const survives = wrapsIntoStart
        ? i + h - 1 + distance < total
        : i - distance >= 0;
      if (!survives) {
        const failureDetail = wrapsIntoStart
          ? `anchor + h - 1 + distance < total (${i} + ${h} - 1 + ${distance} = ${i + h - 1 + distance} vs ${total})`
          : `anchor - distance >= 0 (${i} - ${distance} = ${i - distance})`;
        throw new Error(
          `nudge: block '${sym.symbolId}' (${w}x${h}) at strip[${i}] wouldn't survive a ` +
          `distance=${distance} ${direction} nudge. the wrap boundary would split the ` +
          `anchor from its stubs. Block survival: ${failureDetail}.`,
        );
      }
    }
  }
  // Cross-reel stubs (cells with OCCUPIED sentinel whose anchor lives on
  // another reel) appear with `symbolId === OCCUPIED_SENTINEL` and no
  // entry in our local `_occupancy` map.
  for (let cell = 0; cell < reel._visibleCells; cell++) {
    const sym = reel.symbols[reel._bufferStart + cell];
    if (sym.symbolId === OCCUPIED_SENTINEL && !reel._occupancy[cell]) {
      throw new Error(
        `nudge: visible cell ${cell} is a non-anchor cell of a cross-reel big symbol. ` +
        `Cross-reel blocks can't be nudged from a single reel.`,
      );
    }
  }

  // Abort signal check. bail before any mutation if already aborted.
  if (signal?.aborted) {
    const err = new Error('nudge: aborted before start.');
    err.name = 'AbortError';
    throw err;
  }

  // Optional pre-tween delay. useful for staggered Promise.all calls.
  // Validation already passed, so consumers can rely on synchronous
  // error throws for invalid input.
  const startDelay = options.startDelay ?? 0;
  if (startDelay > 0) {
    await reel._clock.wait(startDelay, signal);
    if (signal?.aborted) {
      const err = new Error('nudge: aborted during startDelay.');
      err.name = 'AbortError';
      throw err;
    }
    // Re-check destroy / motion after the async gap.
    if (reel._isDestroyed) {
      const err = new Error('nudge: reel destroyed during startDelay.');
      err.name = 'AbortError';
      throw err;
    }
  }

  const duration = options.duration ?? 200 * distance;
  const ease = options.ease ?? 'power2.out';
  const slotH = reel.motion.slotPitch;
  const bufferStart = reel._bufferStart;
  const bufferEnd = reel.bufferEnd;

  // Pre-place incoming into the appropriate buffer; build the wrap queue
  // for the rest. Random fillers use `next(true)` so buffer-excluded
  // symbols don't leak into off-screen slots (matching placeSymbols).
  //
  // **Big-symbol awareness**: if a buffer slot we're about to write to
  // currently holds an `OccupiedStub` (a non-anchor cell of a surviving
  // block), we MUST NOT overwrite it. that would split the block from
  // its anchor. The corresponding `incoming` slot is silently dropped
  // for that position; the block "wins" the visible cell it survives
  // into. Same for slots that hold a same-reel big-symbol anchor.
  const isProtectedSlot = (stripIdx: number): boolean => {
    const sym = reel.symbols[stripIdx];
    if (sym instanceof OccupiedStub) return true;
    const meta = reel._symbolsData[sym.symbolId];
    return !!(meta?.size && (meta.size.reels > 1 || meta.size.cells > 1));
  };
  if (wrapsIntoStart) {
    const bufferSet = Math.min(distance, bufferStart);
    for (let i = 0; i < bufferSet; i++) {
      const stripIdx = bufferStart - bufferSet + i;
      const incIdx = distance - bufferSet + i;
      if (isProtectedSlot(stripIdx)) continue;
      reel._replaceSymbol(stripIdx, incoming[incIdx]);
    }
    const queue: string[] = [];
    const wrapsToVisible = distance - bufferStart;
    for (let k = 1; k <= distance; k++) {
      if (k <= wrapsToVisible) {
        queue.push(incoming[wrapsToVisible - k]);
      } else {
        // These wraps enter at the buffer-start end, so that side's pools apply.
        queue.push(reel._randomProvider.next('bufferStart', reel.reelIndex));
      }
    }
    reel._nudgeQueue = queue;
  } else {
    const bufferSet = Math.min(distance, bufferEnd);
    for (let i = 0; i < bufferSet; i++) {
      const stripIdx = bufferStart + reel._visibleCells + i;
      if (isProtectedSlot(stripIdx)) continue;
      reel._replaceSymbol(stripIdx, incoming[i]);
    }
    const queue: string[] = [];
    const wrapsToVisible = distance - bufferEnd;
    for (let k = 1; k <= distance; k++) {
      if (k <= wrapsToVisible) {
        queue.push(incoming[bufferEnd + k - 1]);
      } else {
        // Mirror of the branch above: these enter at the buffer-end side.
        queue.push(reel._randomProvider.next('bufferEnd', reel.reelIndex));
      }
    }
    reel._nudgeQueue = queue;
  }

  // Re-snap so pre-set symbols sit on the grid before the tween begins.
  reel.motion.snapToGrid();
  reel._syncUnmaskedViewOffsets();
  reel.refreshZIndex();

  reel._isNudging = true;
  reel.events.emit('phase:enter', 'nudge');
  // Hook fires AFTER pre-placement so listeners see the about-to-tween
  // state (ReelSet uses this to emit `nudge:start` at the right time).
  onPrepared?.();

  const totalDelta = travelSign * distance * slotH;
  // Cap per-tick displacement at < half a slot so ReelMotion fires exactly
  // one wrap per `advance` call (mirrors SpinningMode.computeDelta).
  const stepLimit = slotH * 0.45;

  // Finalize closure. runs at natural completion AND on skip / abort.
  // Captured here so `skipNudge()` can jump straight to the landed state
  // without re-deriving anything from the half-tweened strip.
  const finalize = () => {
    // Drain any remaining queue entries by completing the remaining
    // displacement in one shot. Each pending wrap fires its callback
    // and pulls from `_nudgeQueue` exactly as if the tween had run.
    const remainingQueue = reel._nudgeQueue?.length ?? 0;
    if (remainingQueue > 0) {
      // Complete the remaining wraps. The strip's cumulative position
      // after k of D wraps is k * slotH worth of displacement (in the
      // tween's direction). We're at some intermediate position; just
      // drive to the final position one step at a time so each wrap fires.
      const stepsLeft = remainingQueue;
      const stepDir = travelSign * stepLimit;
      // ceil(slotH / stepLimit) substeps per wrap = ceil(1/0.45) = 3
      // per remaining wrap. Conservative. actual wraps fire when the
      // tail symbol crosses the boundary.
      for (let i = 0; i < stepsLeft * 3 && (reel._nudgeQueue?.length ?? 0) > 0; i++) {
        reel.motion.advance(stepDir);
      }
    }
    reel.snapToGrid();
    reel._isNudging = false;
    reel._nudgeQueue = null;
    reel._nudgeTween = null;
    reel._nudgeReject = null;
    reel.events.emit('phase:exit', 'nudge');
  };

  try {
    await new Promise<void>((resolve, reject) => {
      reel._nudgeReject = reject;

      const onAbort = () => {
        if (reel._nudgeTween) {
          reel._nudgeTween.kill();
          reel._nudgeTween = null;
        }
        finalize();
        const err = new Error('nudge: aborted.');
        err.name = 'AbortError';
        reject(err);
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const state = { p: 0 };
      let lastDisplaced = 0;
      reel._nudgeTween = reel.tweens.to(state, {
        p: 1,
        duration: duration / 1000,
        ease,
        onUpdate: () => {
          // Clamp `state.p * totalDelta` to the intended trajectory so
          // overshooting eases (back.out(N), elastic.out, ...) can't fire
          // a spurious wrap past the landing position. The eased curve
          // is still computed by the tween; we just don't ride the overshoot
          // into the wrap mechanism.
          const eased = state.p * totalDelta;
          const target = totalDelta > 0
            ? Math.min(eased, totalDelta)
            : Math.max(eased, totalDelta);
          let remaining = target - lastDisplaced;
          while (Math.abs(remaining) > stepLimit) {
            const step = remaining > 0 ? stepLimit : -stepLimit;
            reel.motion.advance(step);
            remaining -= step;
          }
          if (remaining !== 0) {
            reel.motion.advance(remaining);
          }
          // `advance()` re-derives every main coordinate from the array
          // index, so it OVERWRITES the reel offset baked into any lifted
          // view. A nudge runs while the reel is at rest, which is exactly
          // when lifted views exist, so the fixup belongs on every tick
          // here - not just after an absolute snap.
          reel._syncUnmaskedViewOffsets();
          lastDisplaced = target;
        },
        onComplete: () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          finalize();
          resolve();
        },
      });
    });
  } catch (err) {
    // Re-throw so the caller's await sees it; finalize already ran in
    // the abort path. Don't re-finalize on caught errors.
    throw err;
  }

  const symbols = reel.getVisibleSymbols();
  return { symbols };
}

/** Post-stop repositioning: `reelSet.nudge()` and `Reel.nudge()`. */
export const nudge: ReelSetFeature = {
  name: 'nudge',
  methods: { nudge: nudgeSet, nudgeReel },
};
