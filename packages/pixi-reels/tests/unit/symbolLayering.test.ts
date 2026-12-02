/**
 * `symbolLayering('grid')`: every reel draws through one sorted layer inside
 * the mask, so `symbolData.zIndex` orders symbols across reels. Under the
 * default `'reel'` an oversized symbol is always under the next reel's
 * symbols, because each reel container sorts only its own.
 */
import type { Container, Ticker } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import type { ReelSet } from '../../src/index.js';

function make(layering?: 'reel' | 'grid') {
  const ticker = new FakeTicker();
  const builder = new ReelSetBuilder()
    .reels(3)
    .visibleCells(3)
    .symbolSize(50, 50)
    .symbols((r) => {
      for (const id of ['a', 'b', 'book', 'scatter']) r.register(id, HeadlessSymbol, {});
    })
    .weights({ a: 1, b: 1 })
    .symbolData({ book: { weight: 0, zIndex: 5 }, scatter: { weight: 0, unmask: true } })
    .initialFrame([
      { visible: ['a', 'b', 'a'] },
      { visible: ['b', 'book', 'b'] },
      { visible: ['a', 'b', 'scatter'] },
    ])
    .ticker(ticker as unknown as Ticker);
  if (layering) builder.symbolLayering(layering);
  const reelSet = builder.build();
  return { reelSet, ticker, destroy: () => { reelSet.destroy(); ticker.destroy(); } };
}

/** Draw order of the layer's children, as PixiJS sorts them before a render. */
function drawOrder(reelSet: ReelSet): Container[] {
  const layer = reelSet.viewport.symbolLayer!;
  layer.sortRenderLayerChildren();
  return layer.renderLayerChildren as Container[];
}

const view = (reelSet: ReelSet, reel: number, cell: number) => reelSet.reels[reel].getSymbolAt(cell).view;

describe("symbolLayering('grid')", () => {
  it("'reel' (default) adds no layer", () => {
    const { reelSet, destroy } = make();
    expect(reelSet.viewport.symbolLayer).toBeNull();
    expect(view(reelSet, 1, 1).parentRenderLayer).toBeFalsy();
    destroy();
  });

  it('draws every masked symbol through one layer inside the mask', () => {
    const { reelSet, destroy } = make('grid');
    const layer = reelSet.viewport.symbolLayer!;
    expect(layer.parent).toBe(reelSet.viewport.maskedContainer);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const v = view(reelSet, r, c);
        // The scatter is `unmask`: lifted above the mask, where it already
        // sorts across reels.
        if (v.parent === reelSet.viewport.unmaskedContainer) expect(v.parentRenderLayer).toBeFalsy();
        else expect(v.parentRenderLayer).toBe(layer);
      }
    }
    // The reels keep their own containers and transforms.
    expect(view(reelSet, 1, 1).parent).toBe(reelSet.reels[1].container);
    destroy();
  });

  it('draws a higher-grade symbol over the next reel, and breaks ties by reel', () => {
    const { reelSet, destroy } = make('grid');
    const order = drawOrder(reelSet);
    const book = view(reelSet, 1, 1);
    // Reel 2 sorts above reel 1 for ordinary symbols, but not above the book.
    expect(order.indexOf(book)).toBeGreaterThan(order.indexOf(view(reelSet, 2, 1)));
    expect(order.indexOf(book)).toBeGreaterThan(order.indexOf(view(reelSet, 2, 0)));
    // Same row, same grade: the later reel is in front, as `reelStacking` says.
    expect(order.indexOf(view(reelSet, 2, 0))).toBeGreaterThan(order.indexOf(view(reelSet, 0, 0)));
    destroy();
  });

  it('keeps the symbols that wrap in during a spin in the layer', async () => {
    const { reelSet, ticker, destroy } = make('grid');
    const layer = reelSet.viewport.symbolLayer!;
    let done = false;
    const spin = reelSet.spin().then(() => { done = true; });
    for (let i = 0; i < 30; i++) {
      ticker.tick(16);
      await Promise.resolve();
    }
    for (const reel of reelSet.reels) {
      for (const s of reel.symbols) {
        if (s.view.parent === reel.container) expect(s.view.parentRenderLayer).toBe(layer);
      }
    }
    reelSet.setResult([{ visible: ['a', 'a', 'a'] }, { visible: ['b', 'book', 'b'] }, { visible: ['a', 'a', 'a'] }]);
    reelSet.skipSpin();
    for (let i = 0; i < 400 && !done; i++) {
      ticker.tick(16);
      await Promise.resolve();
    }
    await spin;
    expect(view(reelSet, 1, 1).parentRenderLayer).toBe(layer);
    destroy();
  });

  it('lets promote() raise a symbol, and takes it back on release', () => {
    const { reelSet, destroy } = make('grid');
    const drop = reelSet.promote([{ reelIndex: 0, cellIndex: 0 }]);
    expect(view(reelSet, 0, 0).parentRenderLayer).toBe(reelSet.viewport.promotedLayer);
    drop();
    expect(view(reelSet, 0, 0).parentRenderLayer).toBe(reelSet.viewport.symbolLayer);
    destroy();
  });

  it('takes a symbol back into the layer after the spotlight returns it', async () => {
    const { reelSet, destroy } = make('grid');
    const shown = reelSet.spotlight.show([{ reelIndex: 1, cellIndex: 1 }], { duration: 0 } as never);
    reelSet.spotlight.hide();
    await shown.catch(() => {});
    expect(view(reelSet, 1, 1).parent).toBe(reelSet.reels[1].container);
    expect(view(reelSet, 1, 1).parentRenderLayer).toBe(reelSet.viewport.symbolLayer);
    destroy();
  });

  it('lines rows up across reels of different heights', () => {
    const ticker = new FakeTicker();
    const reelSet = new ReelSetBuilder()
      .reels(2)
      .visibleCellsPerReel([3, 5])
      .cellStacking('descending')
      .symbolSize(50, 50)
      .symbols((r) => { for (const id of ['a', 'b']) r.register(id, HeadlessSymbol, {}); })
      .weights({ a: 1, b: 1 })
      .symbolLayering('grid')
      .ticker(ticker as unknown as Ticker)
      .build();
    // Same visible row on both reels: only the reel fraction may differ.
    const z0 = view(reelSet, 0, 1).zIndex;
    const z1 = view(reelSet, 1, 1).zIndex;
    expect(Math.abs(z1 - z0)).toBeLessThan(1);
    expect(z1).toBeGreaterThan(z0);
    reelSet.destroy();
    ticker.destroy();
  });

  it("refuses curveMode('warp') and an unknown mode", () => {
    expect(() => new ReelSetBuilder().symbolLayering('board' as never)).toThrow(/'reel' or 'grid'/);
    const b = new ReelSetBuilder()
      .reels(3)
      .visibleCells(3)
      .symbolSize(50, 50)
      .symbols((r) => r.register('a', HeadlessSymbol, {}))
      .weights({ a: 1 })
      .curve(0.5)
      .curveMode('warp')
      .symbolLayering('grid')
      .ticker(new FakeTicker() as unknown as Ticker);
    expect(() => b.build()).toThrow(/symbolLayering\('grid'\) cannot be combined with curveMode\('warp'\)/);
  });
});
