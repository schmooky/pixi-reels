/**
 * Unit tests for `SpineReelSymbol`, on the real pixi-marrow runtime and a
 * real skeleton (see `spineRig.ts`).
 *
 * The class exposes one-shot animations (`playWin`, `playLanding`,
 * `playOut`) as promises. Without the leak fixes, several scenarios
 * leave the returned promise dangling forever:
 *   1. The symbol is recycled (deactivated) mid-animation.
 *   2. A second one-shot starts before the first completes.
 *   3. `playBlur` or `stopAnimation` hijacks the track mid-animation.
 *
 * pixi-marrow emits a skeleton's events at the end of `update()`, so a test
 * moves time with `spine.update(seconds)`.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { MarrowAsset, MarrowSpine } from 'pixi-marrow';
import { SpineReelSymbol } from '../../src/spine/SpineReelSymbol.js';
import { ReelClock } from '../../src/utils/ReelClock.js';
import type { SpineReelSymbolOptions } from '../../src/spine/SpineReelSymbol.js';
import { DURATION, REACT_LIFT, loadRig, stillTicker } from './spineRig.js';

/** One frame at 60 frames per second, in seconds. */
const FRAME = 1 / 60;

let asset: MarrowAsset;
beforeAll(async () => {
  asset = await loadRig();
});

function makeSymbol(options: Partial<SpineReelSymbolOptions> = {}): SpineReelSymbol {
  return new SpineReelSymbol({
    spineMap: { test: { asset } },
    spine: { ticker: stillTicker },
    ...options,
  });
}

/** The symbol activated as `test`, with its skeleton. */
function activated(options: Partial<SpineReelSymbolOptions> = {}): { sym: SpineReelSymbol; spine: MarrowSpine } {
  const sym = makeSymbol(options);
  sym.activate('test');
  return { sym, spine: sym.spine! };
}

it('restores the configured scale when reusing a resized skeleton', () => {
  const { sym, spine } = activated({ scale: 0.5 });
  try {
    spine.scale.set(2);
    sym.deactivate();
    sym.activate('test');

    expect(sym.spine).toBe(spine);
    expect(spine.scale.x).toBe(0.5);
    expect(spine.scale.y).toBe(0.5);
  } finally {
    sym.destroy();
  }
});

/** `true` once `promise` has settled, without waiting for it. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  // The symbol resolves synchronously; one turn of the microtask queue per
  // `then` in the chain is enough.
  for (let i = 0; i < 4; i++) await Promise.resolve();
  return done;
}

describe('SpineReelSymbol one-shot promise settle', () => {
  it('resolves playWin when the win animation completes', async () => {
    const { sym, spine } = activated();
    const promise = sym.playWin();
    spine.update(DURATION.win / 2);
    expect(await settled(promise)).toBe(false);
    spine.update(DURATION.win);
    await expect(promise).resolves.toBeUndefined();
    expect(sym.trackOn(0)?.animation).toBe('idle');
  });

  it('resolves a pending playWin promise when the symbol is deactivated', async () => {
    const { sym } = activated();
    const promise = sym.playWin();
    sym.deactivate();
    await expect(promise).resolves.toBeUndefined();
  });

  it('resolves a pending playWin promise when stopAnimation is called', async () => {
    const { sym } = activated();
    const promise = sym.playWin();
    sym.stopAnimation();
    await expect(promise).resolves.toBeUndefined();
    expect(sym.trackOn(0)?.animation).toBe('idle');
  });

  it('resolves a pending playWin promise when playBlur hijacks the track', async () => {
    const { sym } = activated();
    const promise = sym.playWin();
    sym.playBlur();
    await expect(promise).resolves.toBeUndefined();
    expect(sym.trackOn(0)?.animation).toBe('blur');
  });

  it('resolves the prior playWin when a second one-shot starts back-to-back', async () => {
    const { sym, spine } = activated();
    const first = sym.playWin();
    const second = sym.playOut();
    await expect(first).resolves.toBeUndefined();
    expect(await settled(second)).toBe(false);
    spine.update(DURATION.disintegration + FRAME);
    await expect(second).resolves.toBeUndefined();
    // `playOut` holds its last frame, so a disintegrated symbol stays gone.
    expect(sym.trackOn(0)?.animation).toBe('disintegration');
  });

  it('ignores the events of other animations on the same track (track guard)', async () => {
    const { sym, spine } = activated();
    // The first one-shot ends, then a second takes its track: the first one's
    // late `interrupt` and `end` must not settle the second.
    const first = sym.playOneShot('win', { then: 'hold' });
    spine.update(DURATION.win + FRAME);
    await first;
    const second = sym.playOneShot('glow');
    spine.update(FRAME);
    spine.update(FRAME);
    expect(await settled(second)).toBe(false);
    // Neither does a loop of the idle the game plays on another track.
    spine.play('blur', { track: 1, loop: true });
    spine.update(DURATION.blur + FRAME);
    expect(await settled(second)).toBe(false);
    spine.update(DURATION.glow);
    await expect(second).resolves.toBeUndefined();
  });

  it('does not add listeners across consecutive one-shots', async () => {
    const { sym, spine } = activated();
    const before = spine.listenerCount('complete');
    for (let i = 0; i < 5; i++) {
      const promise = sym.playWin();
      spine.update(DURATION.win + FRAME);
      await promise;
    }
    expect(spine.listenerCount('complete')).toBe(before);
  });

  it("does not make a game's own listener miss an event", async () => {
    const { sym, spine } = activated();
    const completed: string[] = [];
    spine.on('complete', (track) => completed.push(track.animation));
    const first = sym.playWin();
    spine.update(DURATION.win + FRAME);
    await first;
    const second = sym.playWin();
    spine.update(DURATION.win + FRAME);
    await second;
    expect(completed.filter((name) => name === 'win')).toHaveLength(2);
  });
});

describe('SpineReelSymbol.playOneShot', () => {
  it('plays once on track 0, resolves on completion, then returns to idle', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('spin');
    expect(sym.trackOn(0)?.animation).toBe('spin');
    expect(sym.trackOn(0)?.loop).toBe(false);
    spine.update(DURATION.spin + FRAME);
    await expect(promise).resolves.toBeUndefined();
    expect(sym.trackOn(0)?.animation).toBe('idle');
    expect(sym.trackOn(0)?.loop).toBe(true);
  });

  it("then: 'hold' leaves the last frame; then: 'clear' empties the track", async () => {
    const { sym, spine } = activated();
    const held = sym.playOneShot('win', { then: 'hold' });
    spine.update(DURATION.win + FRAME);
    await held;
    expect(sym.trackOn(0)?.animation).toBe('win');

    const cleared = sym.playOneShot('react_u', { track: 1, then: 'clear' });
    spine.update(DURATION.react_u + FRAME);
    await cleared;
    expect(sym.trackOn(1)).toBeNull();
    // Cleared through the empty animation: what the track keyed goes back.
    spine.update(1);
    expect(spine.bone('body').y).toBeCloseTo(0);
  });

  it('defaults to clearing an overlay track, where idle does not live', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('react_u', { track: 1 });
    spine.update(DURATION.react_u + FRAME);
    await promise;
    expect(sym.trackOn(1)).toBeNull();
    expect(sym.trackOn(0)?.animation).toBe('idle');
  });

  it('one-shots on different tracks run side by side and resolve on their own', async () => {
    const { sym, spine } = activated();
    const base = sym.playOneShot('glow');
    const overlay = sym.playOneShot('react_u', { track: 1 });
    spine.update(DURATION.react_u + FRAME);
    await expect(overlay).resolves.toBeUndefined();
    expect(await settled(base)).toBe(false);
    spine.update(DURATION.glow);
    await expect(base).resolves.toBeUndefined();
  });

  it('resolves early when something else takes its track', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('win');
    // Straight on the skeleton, past the symbol: its events say so.
    spine.play('glow');
    spine.update(FRAME);
    await expect(promise).resolves.toBeUndefined();
  });

  it('stopAnimation settles every track and clears overlays', async () => {
    const { sym, spine } = activated();
    const base = sym.playOneShot('win');
    const overlay = sym.playOneShot('react_u', { track: 1, then: 'hold' });
    spine.update(DURATION.react_u / 2);
    sym.stopAnimation();
    await expect(Promise.all([base, overlay])).resolves.toEqual([undefined, undefined]);
    expect(sym.trackOn(0)?.animation).toBe('idle');
    expect(sym.trackOn(1)).toBeNull();
    spine.update(FRAME);
    expect(spine.bone('body').y).toBeCloseTo(0);
  });

  it('stopAnimation clears an overlay that ended holding its last frame', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('react_u', { track: 1, then: 'hold' });
    spine.update(DURATION.react_u + FRAME);
    await promise;
    expect(spine.bone('body').y).toBeCloseTo(REACT_LIFT);

    sym.stopAnimation();
    spine.update(FRAME);
    expect(spine.bone('body').y).toBeCloseTo(0);
  });

  it('forgets a held overlay once something else takes its track', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('react_u', { track: 1, then: 'hold' });
    spine.update(DURATION.react_u + FRAME);
    await promise;

    // The game puts its own loop on the track the hold was on.
    const own = spine.play('blur', { track: 1, loop: true });
    spine.update(FRAME);
    spine.update(FRAME);
    sym.stopAnimation();
    const before = own.time;
    spine.update(FRAME);
    // Still playing: `stopAnimation()` left a track that is no longer its hold.
    expect(own.time).toBeGreaterThan(before);
  });

  it('resolves at once, playing nothing, for an animation the skeleton lacks', async () => {
    const { sym } = activated();
    await expect(sym.playOneShot('no-such-animation')).resolves.toBeUndefined();
    expect(sym.trackOn(0)?.animation).toBe('idle');
  });

  it('settles every track when the symbol is recycled', async () => {
    const { sym } = activated();
    const a = sym.playOneShot('win');
    const b = sym.playOneShot('react_u', { track: 1 });
    sym.deactivate();
    await expect(Promise.all([a, b])).resolves.toEqual([undefined, undefined]);
  });
});

describe('SpineReelSymbol tracks', () => {
  it('playOnTrack returns the pixi-marrow track and reports it through trackOn', () => {
    const { sym } = activated();
    const track = sym.playOnTrack(1, 'glow', true);
    expect(track?.animation).toBe('glow');
    expect(sym.trackOn(1)).toBe(track);
    expect(sym.playOnTrack(1, 'no-such-animation')).toBeNull();
  });

  it('playBlur does not restart a blur that is already playing', () => {
    const { sym, spine } = activated();
    sym.playBlur();
    const blur = sym.trackOn(0);
    spine.update(FRAME);
    sym.playBlur();
    expect(sym.trackOn(0)).toBe(blur);
  });

  it('forgets a track once its animation will not be applied again', () => {
    const { sym, spine } = activated();
    sym.playOnTrack(1, 'glow', true);
    spine.stop({ track: 1 });
    spine.update(FRAME);
    expect(sym.trackOn(1)).toBeNull();
  });

  it('puts a deactivated skeleton back into its setup pose', async () => {
    const { sym, spine } = activated();
    const promise = sym.playOneShot('react_u', { then: 'hold' });
    spine.update(DURATION.react_u + FRAME);
    await promise;
    expect(spine.bone('body').y).toBeCloseTo(REACT_LIFT);
    sym.deactivate();
    expect(spine.bone('body').y).toBeCloseTo(0);
  });
});

describe('SpineReelSymbol sources', () => {
  it('makes a skeleton from the aliases Pixi Assets loaded', () => {
    const fromCache = vi.spyOn(MarrowAsset, 'get').mockReturnValue(asset);
    try {
      const sym = new SpineReelSymbol({
        spineMap: { test: { skeleton: 'hero.json', atlas: 'hero.atlas' } },
        spine: { ticker: stillTicker },
      });
      sym.activate('test');
      expect(fromCache).toHaveBeenCalledWith(expect.objectContaining({ skeleton: 'hero.json', atlas: 'hero.atlas' }));
      expect(sym.spine?.asset).toBe(asset);
    } finally {
      fromCache.mockRestore();
    }
  });

  it('hands the `spine` options to every skeleton it creates', () => {
    const { spine } = activated({ spine: { ticker: stillTicker, renderMode: 'mesh' } });
    expect(spine.ticker).toBe(stillTicker);
    expect(spine.renderMode).toBe('mesh');
  });

  it('shows nothing for an id the map lacks', () => {
    const sym = makeSymbol();
    sym.activate('unmapped');
    expect(sym.spine).toBeNull();
  });
});

describe('SpineReelSymbol multi-skin skeletons', () => {
  function multiSkin(): SpineReelSymbol {
    return makeSymbol({
      spineMap: {
        low1: { asset, skin: 'low1' },
        low2: { asset, skin: 'low2' },
        high: { asset },
      },
    });
  }

  it('applies the configured skin when the instance is created', () => {
    const sym = multiSkin();
    sym.activate('low2');
    expect(sym.spine?.skin).toBe('low2');
  });

  it('creates one instance per symbolId even when ids share a skeleton', () => {
    const sym = multiSkin();
    sym.activate('low1');
    const first = sym.spine!;
    sym.deactivate();
    sym.activate('low2');
    const second = sym.spine!;

    expect(second).not.toBe(first);
    expect(first.skin).toBe('low1');
    expect(second.skin).toBe('low2');

    // Re-activating a seen id reuses its posed instance.
    sym.deactivate();
    sym.activate('low1');
    expect(sym.spine).toBe(first);
    expect(first.visible).toBe(true);
    expect(sym.view.children.filter((child) => child instanceof MarrowSpine)).toHaveLength(2);
  });

  it('takes a parked instance off the ticker and resumes it when shown again', () => {
    const sym = multiSkin();
    sym.activate('low1');
    const first = sym.spine!;
    expect(first.autoUpdate).toBe(true);

    sym.deactivate();
    expect(first.autoUpdate).toBe(false);
    expect(first.visible).toBe(false);

    sym.activate('low2');
    const second = sym.spine!;
    expect(second.autoUpdate).toBe(true);
    expect(first.autoUpdate).toBe(false);

    // swapping ids in place parks the old one and wakes the cached one
    sym.activate('low1');
    expect(first.autoUpdate).toBe(true);
    expect(second.autoUpdate).toBe(false);
    expect(second.visible).toBe(false);
  });

  it('does not touch skins when the entry has none', () => {
    const sym = multiSkin();
    sym.activate('high');
    expect(sym.spine?.skin).toBeNull();
  });
});

describe('SpineReelSymbol autoPlayLanding', () => {
  const ctx = (reelIndex: number) => ({ reelIndex, reelCount: 5, cell: 1, visibleCells: 3, symbolId: 'test' });

  function make(autoPlayLanding: SpineReelSymbolOptions['autoPlayLanding']): { sym: SpineReelSymbol; spine: MarrowSpine } {
    return activated({ autoPlayLanding });
  }

  it('plays the landing on the reels the rule says yes to, and nothing elsewhere', () => {
    const { sym } = make((c) => c.reelIndex !== 2);
    sym.onReelLanded(ctx(2));
    expect(sym.trackOn(0)?.animation).not.toBe('landing');
    expect(sym.landing).toBeNull();
    sym.onReelLanded(ctx(0));
    expect(sym.trackOn(0)?.animation).toBe('landing');
    expect(sym.landing).toBeInstanceOf(Promise);
  });

  it('plays a named animation as the landing beat when the rule returns a string', async () => {
    const { sym, spine } = make((c) => (c.reelIndex === 4 ? 'spin' : true));
    sym.onReelLanded(ctx(4));
    expect(sym.trackOn(0)?.animation).toBe('spin');
    const beat = sym.landing!;
    spine.update(DURATION.spin + FRAME);
    await expect(beat).resolves.toBeUndefined();
    // One-shot semantics: back to idle once the named beat completes.
    expect(sym.trackOn(0)?.animation).toBe('idle');
  });

  it('treats a rule as unconditional when called without a context', () => {
    const { sym } = make(() => false);
    sym.onReelLanded();
    expect(sym.trackOn(0)?.animation).toBe('landing');
  });

  it('keeps the boolean forms', () => {
    const off = make(false).sym;
    off.onReelLanded(ctx(0));
    expect(off.trackOn(0)?.animation).not.toBe('landing');
    const on = make(true).sym;
    on.onReelLanded(ctx(0));
    expect(on.trackOn(0)?.animation).toBe('landing');
    expect(on.landing).toBeInstanceOf(Promise);
  });

  it('reports an explicit playLanding() through `landing` too', () => {
    const { sym } = make(false);
    void sym.playLanding();
    expect(sym.landing).toBeInstanceOf(Promise);
  });
});

describe('SpineReelSymbol lifecycle', () => {
  it('destroys every skeleton it made, and settles what was waiting', async () => {
    const sym = makeSymbol({ spineMap: { a: { asset }, b: { asset } } });
    sym.activate('a');
    const first = sym.spine!;
    sym.activate('b');
    const second = sym.spine!;
    const promise = sym.playWin();
    sym.destroy();
    await expect(promise).resolves.toBeUndefined();
    expect(first.destroyed).toBe(true);
    expect(second.destroyed).toBe(true);
  });

  it('survives a view the game destroyed with its children', () => {
    const { sym } = activated();
    sym.view.destroy({ children: true });
    expect(() => sym.destroy()).not.toThrow();
  });

  it('centers the skeleton in the cell on every resize', () => {
    const { sym, spine } = activated();
    sym.resize(120, 80);
    expect(spine.position.x).toBe(60);
    expect(spine.position.y).toBe(40);
  });
});

describe('SpineReelSymbol.playDestroy delay', () => {
  it('waits on the clock it is bound to, not on wall time', async () => {
    vi.useFakeTimers();
    const { sym } = activated();
    const clock = new ReelClock();
    sym.bindClock(clock);
    const out = vi.spyOn(sym, 'playOut').mockResolvedValue();
    try {
      void sym.playDestroy({ delay: 0.5 });
      // Wall time passes; the clock does not.
      await vi.advanceTimersByTimeAsync(2000);
      expect(out).not.toHaveBeenCalled();
      clock.advance(400);
      await vi.advanceTimersByTimeAsync(0);
      expect(out).not.toHaveBeenCalled();
      clock.advance(100);
      await vi.advanceTimersByTimeAsync(0);
      expect(out).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      sym.destroy();
      clock.destroy();
    }
  });
});
