/**
 * ADR 025: `pixi-reels/core` builds a set with no optional feature, and each
 * feature entry installs one with `builder.use()`.
 *
 * What a game on the core must be able to rely on: a method whose feature it
 * did not install throws and names the import that fixes it, a builder option
 * whose feature is missing fails at `build()`, and the root entry still
 * installs everything, with the same classes as the core.
 */
import { describe, it, expect } from 'vitest';
import type { Ticker } from 'pixi.js';
import * as root from '../../src/index.js';
import * as core from '../../src/core/index.js';
import { cascade } from '../../src/cascade/index.js';
import { curve } from '../../src/curve/index.js';
import { drive } from '../../src/drive/index.js';
import { grow } from '../../src/grow/index.js';
import { layout } from '../../src/layout/index.js';
import { multiways } from '../../src/multiways/index.js';
import { nudge } from '../../src/nudge/index.js';
import { pins } from '../../src/pins/index.js';
import { promote } from '../../src/promote/index.js';
import { skip } from '../../src/skip/index.js';
import { swap } from '../../src/swap/index.js';
import { HeadlessSymbol } from '../../src/testing/HeadlessSymbol.js';
import { FakeTicker } from '../../src/testing/FakeTicker.js';
import type { ReelSetFeature } from '../../src/core/features.js';

function coreBuilder(...features: ReelSetFeature[]) {
  return new core.ReelSetBuilder()
    .use(...features)
    .reels(3)
    .visibleCells(3)
    .symbolSize(120, 100)
    .ticker(new FakeTicker() as unknown as Ticker)
    .symbols((r) => {
      for (const id of ['a', 'b', 'c']) r.register(id, HeadlessSymbol, {});
    });
}

const needs = (feature: string) =>
  new RegExp(
    `needs the '${feature}' feature.*import \\{ ${feature} \\} from 'pixi-reels/${feature}' and \\.use\\(${feature}\\)`,
  );

describe('pixi-reels/core without features', () => {
  it('builds a line slot', () => {
    const reelSet = coreBuilder().build();
    expect(reelSet).toBeInstanceOf(root.ReelSet);
    expect(reelSet.reels).toHaveLength(3);
    reelSet.destroy();
  });

  it('throws from every feature method and names the import', async () => {
    const reelSet = coreBuilder().build();
    const grid = [{ visible: ['a', 'b', 'c'] }];

    await expect(reelSet.refill({ winners: [] } as never)).rejects.toThrow(needs('cascade'));
    await expect(reelSet.destroySymbols([])).rejects.toThrow(needs('cascade'));
    await expect(reelSet.runCascade({} as never)).rejects.toThrow(needs('cascade'));

    expect(() => reelSet.addReels(1)).toThrow(needs('grow'));
    expect(() => reelSet.removeReels(1)).toThrow(needs('grow'));
    expect(() => reelSet.addRows(1)).toThrow(needs('grow'));
    expect(() => reelSet.removeRows(1)).toThrow(needs('grow'));
    expect(() => reelSet.setColumn(0, grid[0])).toThrow(needs('grow'));
    expect(() => reelSet.splitSymbol(0, 0, ['a', 'b'])).toThrow(needs('grow'));
    expect(() => reelSet.resetColumns()).toThrow(needs('grow'));
    await expect(reelSet.expand({} as never)).rejects.toThrow(needs('grow'));

    expect(() => reelSet.resize({ symbolSize: { width: 100, height: 100 } })).toThrow(needs('layout'));
    expect(() => reelSet.restore({ grid: grid.concat(grid, grid) })).toThrow(needs('layout'));

    const step = { distance: 1, direction: 'forward', incoming: ['a'] } as const;
    await expect(reelSet.nudge(0, step)).rejects.toThrow(needs('nudge'));
    await expect(reelSet.reels[0].nudge(step)).rejects.toThrow(needs('nudge'));

    await expect(reelSet.swapSymbols([])).rejects.toThrow(needs('swap'));
    expect(() => reelSet.promote([])).toThrow(needs('promote'));
    expect(() => reelSet.setCurve(0.3)).toThrow(needs('curve'));
    expect(() => reelSet.setShape([3, 3, 3])).toThrow(needs('multiways'));

    expect(() => reelSet.pin(0, 0, 'a')).toThrow(needs('pins'));
    expect(() => reelSet.unpin(0, 0)).toThrow(needs('pins'));
    await expect(reelSet.movePin({ reel: 0, cell: 0 }, { reel: 1, cell: 0 })).rejects.toThrow(needs('pins'));
    expect(() => reelSet.refreshPinOverlaysForReel(0)).toThrow(needs('pins'));

    expect(() => reelSet.setReelGroups([[0], [1, 2]])).toThrow(needs('skip'));
    expect(() => reelSet.setAnticipation([2], { protect: 'once' })).toThrow(needs('skip'));
    const round = reelSet.spin();
    reelSet.setResult([grid[0], grid[0], grid[0]]);
    expect(() => reelSet.requestSkip({ mode: 'quicken' })).toThrow(needs('skip'));
    reelSet.slamStop();
    await round;

    // Reading pins needs nothing.
    expect(reelSet.pins.size).toBe(0);
    expect(reelSet.getPin(0, 0)).toBeUndefined();

    reelSet.destroy();
  });

  it('names the call in the message', () => {
    const reelSet = coreBuilder().build();
    expect(() => reelSet.addReels(1)).toThrow(/^reelSet\.addReels\(\) needs the 'grow' feature/);
    reelSet.destroy();
  });

  it('fails build() for an option whose feature is missing', () => {
    expect(() =>
      coreBuilder()
        .tumble({ fall: { duration: 100 }, dropIn: { duration: 100 } } as never)
        .build(),
    ).toThrow(/^tumble\(\) needs the 'cascade' feature/);
    expect(() => coreBuilder().motionModel('drive', { accelFrames: 20 }).build()).toThrow(
      /^motionModel\('drive'\) needs the 'drive' feature/,
    );
    expect(() => coreBuilder().curve(0.3).build()).toThrow(/^curve\(\) needs the 'curve' feature/);
    expect(() => coreBuilder().curvePerReel([0, 0.3, 0]).build()).toThrow(/^curve\(\) needs the 'curve' feature/);
    expect(() => coreBuilder().skipMode('quicken').build()).toThrow(/^skipMode\('quicken'\) needs the 'skip' feature/);
    expect(() =>
      new core.ReelSetBuilder()
        .reels(3)
        .multiways({ minCells: 2, maxCells: 4, reelExtent: 400 })
        .symbolSize(120, 100)
        .ticker(new FakeTicker() as unknown as Ticker)
        .symbols((r) => r.register('a', HeadlessSymbol, {}))
        .build(),
    ).toThrow(/^multiways\(\) needs the 'multiways' feature/);
  });

  it('a plain skip press and a slam default need no feature', async () => {
    const reelSet = coreBuilder().skipMode('slam').build();
    const round = reelSet.spin();
    reelSet.setResult([0, 1, 2].map(() => ({ visible: ['a', 'b', 'c'] })));
    reelSet.skipSpin();
    const result = await round;
    expect(result.wasSkipped).toBe(true);
    reelSet.destroy();
  });
});

describe('builder.use()', () => {
  it('installs a feature, which then answers its methods', () => {
    const reelSet = coreBuilder(grow).build();
    expect(reelSet.addReels(1)).toHaveLength(1);
    expect(reelSet.reels).toHaveLength(4);
    // Only what was installed: layout is still missing.
    expect(() => reelSet.resize({ symbolSize: { width: 100, height: 100 } })).toThrow(needs('layout'));
    reelSet.destroy();
  });

  it('validates a drive config at build() when drive is installed after motionModel()', () => {
    expect(() =>
      new core.ReelSetBuilder().motionModel('drive', { accel: 0 }),
    ).not.toThrow();
    expect(() => coreBuilder().motionModel('drive', { accel: 0 }).use(drive).build()).toThrow(
      /accel must be a positive/,
    );
    const reelSet = coreBuilder().motionModel('drive', { accelFrames: 20 }).use(drive).build();
    expect(reelSet.reels.every((r) => r.hasDrive)).toBe(true);
    reelSet.destroy();
  });

  it('installing the same feature twice is harmless', () => {
    const reelSet = coreBuilder(grow, grow).build();
    expect(reelSet.addReels(1)).toHaveLength(1);
    reelSet.destroy();
  });
});

describe('entries', () => {
  it('each feature entry exports one feature named after its subpath', () => {
    const features = { cascade, curve, drive, grow, layout, multiways, nudge, pins, promote, skip, swap };
    for (const [name, feature] of Object.entries(features)) expect(feature.name).toBe(name);
  });

  it('the root builder installs every feature and extends the core one', () => {
    const builder = new root.ReelSetBuilder();
    expect(builder).toBeInstanceOf(core.ReelSetBuilder);
    const reelSet = builder
      .reels(3)
      .visibleCells(3)
      .symbolSize(120, 100)
      .ticker(new FakeTicker() as unknown as Ticker)
      .symbols((r) => {
        for (const id of ['a', 'b', 'c']) r.register(id, HeadlessSymbol, {});
      })
      .build();
    expect(reelSet.addReels(1)).toHaveLength(1);
    reelSet.destroy();
  });

  it('the core entry is the root entry with only the builder swapped', () => {
    const rootNames = Object.keys(root).sort();
    expect(Object.keys(core).sort()).toEqual(rootNames);
    for (const name of rootNames) {
      if (name === 'ReelSetBuilder') continue;
      expect(core[name as keyof typeof core], name).toBe(root[name as keyof typeof root]);
    }
    expect(core.ReelSetBuilder).not.toBe(root.ReelSetBuilder);
  });
});
