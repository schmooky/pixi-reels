import { RenderTexture, type Texture, type Ticker } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

// Constructing a real BlurFilter compiles a GL program, which needs a DOM
// canvas. tests run in plain node, so stub just that class.
vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  return {
    ...actual,
    BlurFilter: class {
      constructor(_options?: unknown) {}
    },
  };
});
import { ReelSetBuilder } from '../../src/allFeatures.js';
import { SpinTextureCache, type SnapshotRenderer } from '../../src/snapshot/SpinTextureCache.js';
import { StaticSpinSymbol } from '../../src/snapshot/StaticSpinSymbol.js';
import { BlurRamp } from '../../src/snapshot/BlurRamp.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { ReelClock } from '../../src/utils/ReelClock.js';

class RecordingInner extends HeadlessSymbol {
  public log: string[] = [];

  protected override onActivate(symbolId: string): void {
    this.log.push(`activate:${symbolId}`);
  }

  protected override onDeactivate(): void {
    this.log.push('deactivate');
  }

  override async playWin(): Promise<void> {
    this.log.push('win');
  }

  override onReelLanded(): void {
    this.log.push('landed');
  }
}

function makeCache() {
  const renderer: SnapshotRenderer = {
    generateTexture: vi.fn(
      (options: { frame?: { width: number; height: number } }): Texture =>
        RenderTexture.create({
          width: Math.max(1, options.frame?.width ?? 10),
          height: Math.max(1, options.frame?.height ?? 10),
        }),
    ),
  };
  return {
    cache: new SpinTextureCache({ renderer }),
    spy: renderer.generateTexture as ReturnType<typeof vi.fn>,
  };
}

function makeSymbol(cache: SpinTextureCache, rampMs = 0) {
  let inner: RecordingInner | null = null;
  const symbol = new StaticSpinSymbol({
    createInner: () => {
      inner = new RecordingInner();
      return inner;
    },
    cache,
    blurRampMs: rampMs,
  });
  symbol.activate('cherry');
  symbol.resize(100, 100);
  return { symbol, inner: inner! as RecordingInner };
}

describe('StaticSpinSymbol', () => {
  it('delegates to the live inner symbol at rest', async () => {
    const { cache } = makeCache();
    const { symbol, inner } = makeSymbol(cache);

    expect(inner.symbolId).toBe('cherry');
    expect(symbol.isShowingSnapshot).toBe(false);
    await symbol.playWin();
    symbol.onReelLanded();
    expect(inner.log).toContain('win');
    expect(inner.log).toContain('landed');

    symbol.destroy();
    cache.destroy();
  });

  it('swaps to the cached snapshot and deactivates the inner symbol on spin start', () => {
    const { cache, spy } = makeCache();
    const { symbol, inner } = makeSymbol(cache);

    symbol.onReelSpinStart();

    expect(symbol.isShowingSnapshot).toBe(true);
    expect(inner.symbolId).toBe(''); // deactivated - costs nothing while spinning
    expect(cache.hasStatic('cherry')).toBe(true);
    expect(cache.hasBlurred('cherry')).toBe(true);
    // static + blurred captures
    expect(spy).toHaveBeenCalledTimes(2);

    symbol.destroy();
    cache.destroy();
  });

  it('is idempotent: repeat spin-start notifications do not re-capture or restart', () => {
    const { cache, spy } = makeCache();
    const { symbol } = makeSymbol(cache);

    symbol.onReelSpinStart();
    const callsAfterFirst = spy.mock.calls.length;
    symbol.onReelSpinStart(true);
    symbol.onReelSpinStart(true);

    expect(spy.mock.calls.length).toBe(callsAfterFirst);
    symbol.destroy();
    cache.destroy();
  });

  it('mid-spin pool recycle shows the snapshot for the new id without inner work', () => {
    const { cache } = makeCache();
    const { symbol, inner } = makeSymbol(cache);

    // First spin bakes 'cherry'; reel wraps: engine deactivates, re-activates
    // with a new id, then notifies onReelSpinStart(true).
    symbol.onReelSpinStart();
    symbol.deactivate();
    symbol.activate('lemon');
    inner.log.length = 0;
    symbol.onReelSpinStart(true);

    expect(symbol.isShowingSnapshot).toBe(true);
    expect(cache.hasStatic('lemon')).toBe(true);
    // Inner was deactivated again right after the unavoidable pool
    // activation - it must not stay live during the spin.
    expect(inner.symbolId).toBe('');

    symbol.destroy();
    cache.destroy();
  });

  it('a symbol joining a spinning reel never wakes its inner symbol when its snapshot is cached', () => {
    const { cache } = makeCache();
    const { symbol, inner } = makeSymbol(cache);
    // Bake 'lemon' once, as the first wrap of a spin does.
    symbol.onReelSpinStart();
    symbol.deactivate();
    symbol.activate('lemon');
    symbol.onReelSpinStart(true);
    symbol.deactivate();

    // The next wrap: the reel acquires with the joining hint, then notifies.
    inner.log.length = 0;
    symbol._joiningSpin = true;
    symbol.activate('lemon');
    symbol._joiningSpin = false;
    symbol.onReelSpinStart(true);

    expect(symbol.isShowingSnapshot).toBe(true);
    expect(inner.log).toEqual([]);
    expect(inner.symbolId).toBe('');
    symbol.destroy();
    cache.destroy();
  });

  it('reactivates the inner symbol on the landed id at spin end', () => {
    const { cache } = makeCache();
    const { symbol, inner } = makeSymbol(cache);

    symbol.onReelSpinStart();
    expect(inner.symbolId).toBe('');

    symbol.onReelSpinEnd();
    expect(symbol.isShowingSnapshot).toBe(false);
    expect(inner.symbolId).toBe('cherry');
    expect(inner.width).toBe(100); // resized on reactivation

    symbol.onReelLanded();
    expect(inner.log).toContain('landed');

    symbol.destroy();
    cache.destroy();
  });

  it('spinTexture: "static" never touches the blur pipeline', () => {
    const { cache, spy } = makeCache();
    let inner: RecordingInner | null = null;
    const symbol = new StaticSpinSymbol({
      createInner: () => {
        inner = new RecordingInner();
        return inner!;
      },
      cache,
      spinTexture: 'static',
    });
    symbol.activate('cherry');
    symbol.resize(100, 100);

    symbol.onReelSpinStart();

    expect(cache.hasStatic('cherry')).toBe(true);
    expect(cache.hasBlurred('cherry')).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    symbol.destroy();
    cache.destroy();
  });

  it('MultiWays: reels at different cell sizes spin on their own captures without destroying each other', () => {
    const { cache, spy } = makeCache();
    const { symbol: short } = makeSymbol(cache);
    short.resize(92, 80);
    const { symbol: tall } = makeSymbol(cache);
    tall.resize(92, 280);

    short.onReelSpinStart();
    tall.onReelSpinStart();

    const sprites = (s: StaticSpinSymbol) =>
      s.view.children.filter((c) => c !== s.inner.view) as unknown as { texture: Texture }[];
    const [shortStatic, shortBlur] = sprites(short);
    const [tallStatic, tallBlur] = sprites(tall);
    expect(shortBlur.texture).not.toBe(tallBlur.texture);
    expect(shortStatic.texture.destroyed).toBe(false);
    expect(shortBlur.texture.destroyed).toBe(false);
    expect(tallStatic.texture.height).toBe(280);
    // Two sizes x (static + blurred).
    expect(spy).toHaveBeenCalledTimes(4);

    // A reshape mid-spin re-points the snapshot at the new size's capture.
    short.resize(92, 280);
    expect(shortBlur.texture).toBe(tallBlur.texture);
    expect(spy).toHaveBeenCalledTimes(4);

    short.destroy();
    tall.destroy();
    cache.destroy();
  });

  it('a destroyed cell refilled with the same id shows its art again', async () => {
    const { cache } = makeCache();
    const ticker = new FakeTicker();
    const reelSet = new ReelSetBuilder()
      .reels(1)
      .visibleCells(3)
      .symbolSize(100, 100)
      .ticker(ticker as unknown as Ticker)
      .symbols((r) => r.register('cherry', StaticSpinSymbol, { createInner: () => new RecordingInner(), cache }))
      .build();
    try {
      const symbol = reelSet.reels[0].getSymbolAt(0) as StaticSpinSymbol;
      /** What the cell draws: the wrapper's alpha times the live art's. */
      const shown = () => symbol.view.alpha * symbol.inner.view.alpha;

      await ticker.runUntil(reelSet.destroySymbols([{ reel: 0, cell: 0 }]));
      expect(shown()).toBe(0);

      // The same id takes the reel's fast path: the instance is reused
      // without a deactivate / activate, and only its own view is reset.
      reelSet.setSymbolAt(0, 0, 'cherry');
      expect(reelSet.reels[0].getSymbolAt(0)).toBe(symbol);
      expect(shown()).toBe(1);
    } finally {
      reelSet.destroy();
      ticker.destroy();
      cache.destroy();
    }
  });

  it('destroys the inner symbol exactly once on destroy', () => {
    const { cache } = makeCache();
    const { symbol, inner } = makeSymbol(cache);

    symbol.destroy();
    expect(inner.isDestroyed).toBe(true);
    expect(symbol.isDestroyed).toBe(true);
    cache.destroy();
  });

  describe('anticipation', () => {
    /** Reach the private snapshot sprites for visibility assertions. */
    function sprites(symbol: StaticSpinSymbol) {
      return symbol as unknown as {
        _staticSprite: { visible: boolean; alpha: number };
        _blurSprite: { visible: boolean; alpha: number };
      };
    }

    it('swaps the blur for the crisp snapshot when the reel starts teasing', () => {
      const { cache } = makeCache();
      const { symbol, inner } = makeSymbol(cache);

      symbol.onReelSpinStart();
      expect(sprites(symbol)._blurSprite.visible).toBe(true);

      symbol.onReelAnticipationStart();
      expect(sprites(symbol)._blurSprite.visible).toBe(false);
      expect(sprites(symbol)._staticSprite.visible).toBe(true);
      // Still a snapshot. the inner symbol stays asleep during the tease.
      expect(symbol.isShowingSnapshot).toBe(true);
      expect(inner.symbolId).toBe('');

      symbol.destroy();
      cache.destroy();
    });

    it('keeps mid-tease wraps crisp instead of re-blurring them', () => {
      const { cache } = makeCache();
      const { symbol } = makeSymbol(cache);

      symbol.onReelSpinStart();
      symbol.onReelAnticipationStart();

      // A recycled cell joining the teasing reel: activate + re-notify,
      // exactly what Reel._replaceSymbol does mid-spin.
      symbol.activate('lemon');
      symbol.onReelSpinStart(true);
      symbol.onReelAnticipationStart();

      expect(sprites(symbol)._blurSprite.visible).toBe(false);
      expect(sprites(symbol)._staticSprite.visible).toBe(true);

      symbol.destroy();
      cache.destroy();
    });

    it('resets: the next spin blurs again after an anticipated one', () => {
      const { cache } = makeCache();
      const { symbol } = makeSymbol(cache);

      symbol.onReelSpinStart();
      symbol.onReelAnticipationStart();
      symbol.onReelSpinEnd();

      symbol.onReelSpinStart();
      expect(sprites(symbol)._blurSprite.visible).toBe(true);
      expect(sprites(symbol)._staticSprite.visible).toBe(false);

      symbol.destroy();
      cache.destroy();
    });
  });
});

describe('StaticSpinSymbol shared blur ramp', () => {
  type Sprites = { _staticSprite: { visible: boolean; alpha: number }; _blurSprite: { visible: boolean; alpha: number } };
  const sprites = (symbol: StaticSpinSymbol) => symbol as unknown as Sprites;

  /** `count` symbols on one hand-driven clock, each with a 100 ms ramp. */
  function onClock(count: number) {
    const { cache } = makeCache();
    const clock = new ReelClock();
    const symbols = Array.from({ length: count }, () => {
      const { symbol } = makeSymbol(cache, 100);
      symbol.bindClock(clock);
      return symbol;
    });
    return { cache, clock, symbols };
  }

  it('fades every symbol that starts at the same instant with one clock animation', () => {
    const { cache, clock, symbols } = onClock(6);
    for (const s of symbols) s.onReelSpinStart();
    expect(clock.activeAnimations).toBe(1);

    clock.advance(50);
    // power1.in at half way: 0.25 (baked table, within 1e-4).
    for (const s of symbols) expect(sprites(s)._blurSprite.alpha).toBeCloseTo(0.25, 3);
    for (const s of symbols) expect(sprites(s)._staticSprite.visible).toBe(true);

    clock.advance(50);
    for (const s of symbols) {
      expect(sprites(s)._blurSprite.alpha).toBe(1);
      expect(sprites(s)._staticSprite.visible).toBe(false);
    }
    expect(clock.activeAnimations).toBe(0);
    for (const s of symbols) s.destroy();
    cache.destroy();
  });

  it('starts a second ramp for a symbol that begins a frame later, at its own pace', () => {
    const { cache, clock, symbols } = onClock(2);
    const [early, late] = symbols as [StaticSpinSymbol, StaticSpinSymbol];
    early.onReelSpinStart();
    clock.advance(50);
    late.onReelSpinStart();
    expect(clock.activeAnimations).toBe(2);
    clock.advance(50);
    expect(sprites(early)._blurSprite.alpha).toBe(1);
    expect(sprites(late)._blurSprite.alpha).toBeCloseTo(0.25, 3);
    early.destroy();
    late.destroy();
    cache.destroy();
  });

  it('lets a symbol leave mid-fade without stopping the others, and frees the ramp when the last leaves', () => {
    const { cache, clock, symbols } = onClock(3);
    const [a, b, c] = symbols as [StaticSpinSymbol, StaticSpinSymbol, StaticSpinSymbol];
    for (const s of symbols) s.onReelSpinStart();
    clock.advance(50);
    a.deactivate();
    const left = sprites(a)._blurSprite.alpha;
    clock.advance(50);
    expect(sprites(a)._blurSprite.alpha).toBe(left);
    expect(sprites(b)._blurSprite.alpha).toBe(1);
    expect(sprites(c)._staticSprite.visible).toBe(false);

    // Every member leaving kills the ramp: nothing is left on the clock.
    b.onReelSpinEnd();
    c.onReelSpinEnd();
    b.onReelSpinStart();
    c.onReelSpinStart();
    expect(clock.activeAnimations).toBe(1);
    b.deactivate();
    c.deactivate();
    expect(clock.activeAnimations).toBe(0);
    for (const s of symbols) s.destroy();
    cache.destroy();
  });

  it('shares the tease fade-out too, and reuses finished ramps spin after spin', () => {
    const { cache, clock, symbols } = onClock(4);
    const run = vi.spyOn(clock, '_run');
    for (const s of symbols) s.onReelSpinStart();
    clock.advance(100);
    for (const s of symbols) s.onReelAnticipationStart();
    expect(clock.activeAnimations).toBe(1);
    clock.advance(50);
    // power1.out at half way from 1 to 0: 1 - 0.75.
    for (const s of symbols) expect(sprites(s)._blurSprite.alpha).toBeCloseTo(0.25, 3);
    clock.advance(50);
    for (const s of symbols) expect(sprites(s)._blurSprite.visible).toBe(false);

    for (const s of symbols) s.onReelSpinEnd();
    for (const s of symbols) s.onReelSpinStart();
    clock.advance(100);
    const ramps = new Set(run.mock.results.map((r) => r.value));
    // One ramp object served the fade-in, the tease and the next spin.
    expect(run).toHaveBeenCalledTimes(3);
    expect(ramps.size).toBe(1);
    for (const s of symbols) s.destroy();
    cache.destroy();
  });

  it('a symbol with a ramp and no clock throws the unbound-clock error on spin start', () => {
    const { cache } = makeCache();
    const { symbol } = makeSymbol(cache, 100);
    expect(() => symbol.onReelSpinStart()).toThrow(/not bound to a clock/);
    symbol.destroy();
    cache.destroy();
  });
});

describe('StaticSpinSymbol blur ramps on a 6x5 board', () => {
  it('make one clock animation per reel start instead of one tween per symbol, and reuse them', async () => {
    const { cache } = makeCache();
    const ticker = new FakeTicker();
    const ids = ['a', 'b', 'c', 'd'];
    const reelSet = new ReelSetBuilder()
      .reels(6)
      .visibleCells(5)
      .symbolSize(60, 60)
      .ticker(ticker as unknown as Ticker)
      .symbols((r) => {
        for (const id of ids) r.register(id, StaticSpinSymbol, { createInner: () => new RecordingInner(), cache });
      })
      .build();
    const tweens = vi.spyOn(reelSet.clock.tweens, 'to');
    const run = vi.spyOn(reelSet.clock, '_run');
    const rampsMade = () => run.mock.results.map((r) => r.value).filter((v) => v instanceof BlurRamp);
    const result = Array.from({ length: 6 }, () => ({ visible: ['a', 'b', 'c', 'd', 'a'] }));
    try {
      for (let round = 0; round < 2; round++) {
        const spin = reelSet.spin();
        ticker.tick(16);
        reelSet.setResult(result);
        await ticker.runUntil(spin);
      }
      // Every symbol on the strip (5 visible + 2 buffer per reel) fades in
      // at spin start: 42 tweens a spin before. Now one ramp per reel start
      // (the reels start on staggered frames), and the ramps are reused:
      // two objects served both rounds when measured.
      expect(tweens).not.toHaveBeenCalled();
      const ramps = rampsMade();
      expect(ramps.length).toBeLessThanOrEqual(2 * 6);
      expect(new Set(ramps).size).toBeLessThanOrEqual(2);
      expect(reelSet.clock.activeAnimations).toBe(0);
    } finally {
      reelSet.destroy();
      ticker.destroy();
      cache.destroy();
    }
  });
});
