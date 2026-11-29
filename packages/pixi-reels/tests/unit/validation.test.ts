import { describe, it, expect } from 'vitest';
import { createTestReelSet } from '../../src/testing/index.js';
import { ReelSetBuilder } from '../../src/core/ReelSetBuilder.js';
import { CascadeMode } from '../../src/spin/modes/CascadeMode.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import type { Ticker } from 'pixi.js';

describe('builder validation', () => {
  it('rejects both visibleCells() and visibleCellsPerReel()', () => {
    expect(() =>
      new ReelSetBuilder()
        .reels(3)
        .visibleCells(3)
        .visibleCellsPerReel([3, 5, 3])
        .symbolSize(100, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/cannot call both visibleCells\(\) and visibleCellsPerReel\(\)/);
  });

  it('rejects multiways() + visibleCellsPerReel()', () => {
    expect(() =>
      new ReelSetBuilder()
        .reels(3)
        .visibleCellsPerReel([3, 5, 3])
        .multiways({ minCells: 2, maxCells: 7, reelExtent: 600 })
        .symbolSize(100, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/cannot combine multiways\(\) with visibleCellsPerReel\(\)/);
  });

  it('accepts multiways() + cascade mode (issue #74)', () => {
    const reelSet = new ReelSetBuilder()
      .reels(3)
      .multiways({ minCells: 2, maxCells: 7, reelExtent: 600 })
      .symbolSize(100, 100)
      .spinningMode(new CascadeMode())
      .ticker(new FakeTicker() as unknown as Ticker)
      .symbols((r) => r.register('a', HeadlessSymbol, {}))
      .build();
    try {
      expect(reelSet.isMultiWaysSlot).toBe(true);
    } finally {
      reelSet.destroy();
    }
  });

  it('rejects multiways with minCells > maxCells', () => {
    expect(() =>
      new ReelSetBuilder()
        .reels(3)
        .multiways({ minCells: 7, maxCells: 2, reelExtent: 600 })
        .symbolSize(100, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/minCells .* cannot exceed maxCells/);
  });

  it('rejects mismatched visibleCellsPerReel length', () => {
    expect(() =>
      createTestReelSet({ reels: 5, visibleCells: [3, 5, 5] }),
    ).toThrow(/length 3 must equal reels\(5\)/);
  });

  it('rejects mismatched reelExtents length', () => {
    expect(() =>
      new ReelSetBuilder()
        .reels(5)
        .visibleCells(3)
        .symbolSize(100, 100)
        .reelExtents([300, 300])
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/reelExtents length 2 must equal reels\(5\)/);
  });

  it('accepts a complete multiways slot', () => {
    const { reelSet, destroy } = createTestReelSet({
      reels: 6,
      multiways: { minCells: 2, maxCells: 7, reelExtent: 600 },
    });
    try {
      expect(reelSet.isMultiWaysSlot).toBe(true);
    } finally {
      destroy();
    }
  });

  describe('rejects nonsense inputs, naming them', () => {
    function builder(): ReelSetBuilder {
      return new ReelSetBuilder()
        .reels(3)
        .visibleCells(3)
        .symbolSize(140, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => {
          r.register('a', HeadlessSymbol, {});
          r.register('tall', HeadlessSymbol, {});
        });
    }

    it('a symbolSize that is zero, negative or NaN', () => {
      expect(() => builder().symbolSize(140, 0).build()).toThrow(
        /symbolSize\(140, 0\): width and height must be positive numbers/,
      );
      expect(() => builder().symbolSize(-140, 100).build()).toThrow(/symbolSize\(-140, 100\)/);
      expect(() => builder().symbolSize(Number.NaN, 100).build()).toThrow(/symbolSize\(NaN, 100\)/);
    });

    it('a weight that is negative or NaN, from weights(), randomSymbols() or symbolData()', () => {
      expect(() => builder().weights({ a: Number.NaN }).build()).toThrow(
        /weights\(\): 'a' has weight NaN; a weight must be a finite number >= 0/,
      );
      expect(() => builder().weights({ a: 5, tall: -1 }).build()).toThrow(/weights\(\): 'tall' has weight -1/);
      expect(() => builder().randomSymbols({ weights: { a: -2 } }, { reel: 1 }).build()).toThrow(
        /randomSymbols\(\): 'a' has weight -2/,
      );
      expect(() => builder().symbolData({ a: { weight: -3 } }).build()).toThrow(
        /symbolData\('a'\)\.weight is -3; a weight must be a finite number >= 0/,
      );
    });

    it('a size under one cell, or not a whole number of cells', () => {
      expect(() => builder().symbolData({ tall: { size: { reels: 1, cells: 0 } } }).build()).toThrow(
        /symbolData\('tall'\)\.size is 1x0; reels and cells must be whole numbers >= 1/,
      );
      expect(() => builder().symbolData({ tall: { size: { reels: 0, cells: 2 } } }).build()).toThrow(
        /symbolData\('tall'\)\.size is 0x2/,
      );
      expect(() => builder().symbolData({ tall: { size: { reels: 1, cells: 1.5 } } }).build()).toThrow(
        /symbolData\('tall'\)\.size is 1x1\.5/,
      );
    });

    it('symbolData for an id that is not registered', () => {
      expect(() => builder().symbolData({ ghost: { zIndex: 2 } }).build()).toThrow(
        /symbolData\(\) names 'ghost', which is not registered\. Registered ids: a, tall\./,
      );
    });
  });

  it('rejects multiways({reelExtent}) + reelExtents([...]) collision', () => {
    expect(() =>
      new ReelSetBuilder()
        .reels(3)
        .multiways({ minCells: 2, maxCells: 5, reelExtent: 500 })
        .reelExtents([500, 500, 500])
        .symbolSize(100, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/cannot combine multiways\({reelExtent}\) with reelExtents/);
  });
});
