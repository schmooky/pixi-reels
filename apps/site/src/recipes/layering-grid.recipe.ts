import {
  prewarmSpinTextures,
  ReelSetBuilder,
  SpeedPresets,
  SpinTextureCache,
  StaticSpinSymbol,
} from 'pixi-reels';
import { SpineReelSymbol } from 'pixi-reels/spine';
import { pickWeighted, readout, createAssets, tapToSpin } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Draw order across reels',
  topic: 'layers',
  tags: ['symbols', 'reveal', 'mystery', 'pools', 'buffers', 'weights', 'layering', 'static-spin', 'motion-blur', 'spine', 'horizontal', 'orientation'],
  height: 420,
  needs: ['spine:thunderkick'],
} as const satisfies RecipeMeta;

// symbolLayering('grid') - layering ACROSS reels. The same board as "Draw
// order within one reel", built with one board-wide layer: the scatter
// (zIndex: 10) now paints over its neighbours on BOTH sides, the reel to its
// right included, while the reels spin as well as at rest - and without
// `unmask`, so it stays inside the frame. The mystery bush keeps the default
// layer, so its neighbours still draw over its leaves.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const assets = createAssets();
  const thunderkick = await assets.spineSet("thunderkick");

  const SPINE_SCALE = 0.6;
  const CELL_W = 175 * SPINE_SCALE;
  const CELL_H = 203 * SPINE_SCALE;

  const spineMap = thunderkick.spineMap;

  const weights = {
    low1: 16, low2: 16, low3: 14, low4: 14, low5: 12,
    mid1: 9, mid2: 8, mid3: 7, mid4: 6, high: 4,
  };

  const ROWS_PER_REEL = [3, 4, 4, 4, 4, 3];

  const cache = new SpinTextureCache({ renderer: app.renderer });
  const createInner = () =>
    new SpineReelSymbol({
      spineMap,
      scale: SPINE_SCALE,
      landingAnimation: 'land',
      autoPlayLanding: true,
    });

  prewarmSpinTextures({
    cache,
    ids: [...Object.keys(weights), 'scatter', 'mystery'],
    createSymbol: createInner,
    width: CELL_W,
    height: CELL_H,
  });

  const reelSet = new ReelSetBuilder()
    .reels(6)
    .visibleCellsPerReel(ROWS_PER_REEL)
    .reelAnchor('center')
    .symbolSize(CELL_W, CELL_H)
    .symbolGap(0, 0)
    .symbols((r) => {
      for (const id of [...Object.keys(weights), 'scatter', 'mystery']) {
        r.register(id, StaticSpinSymbol, { createInner, cache, blurRampMs: 160 });
      }
    })
    .weights(weights)
    // The lesson: scatter is elevated, mystery is NOT (default layer) -
    // watch the bush get clipped by the tile below it while the jaw never is.
    .symbolData({ scatter: { zIndex: 10 } })
    // The one line this demo is about: sort symbols across reels.
    .symbolLayering('grid')
    // Synchronized settle: all reels start and stop together (no stagger),
    // and land with no bounce so the whole grid comes to rest as one.
    .speed('normal', { ...SpeedPresets.NORMAL, spinDelay: 0, stopDelay: 0, bounceDistance: 0 })
    .speed('turbo', { ...SpeedPresets.TURBO, spinDelay: 0, stopDelay: 0, bounceDistance: 0 })
    .ticker(app.ticker)
    .build();

  const hud = readout.plaque({
    text: "symbolLayering('grid'): the scatter draws over the reels on both sides",
    align: 'center',
    anchor: { x: 0.5, y: 0 },
    minWidth: 6 * CELL_W,
  });
  hud.position.set(3 * CELL_W, 4 * CELL_H + 6);
  reelSet.addChild(hud);

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () => {
      const grid = ROWS_PER_REEL.map((cells) =>
        Array.from({ length: cells }, () => pickWeighted(weights)),
      );
      // One scatter and one mystery per spin, in middle cells of the tall
      // reels so both always have a neighbour below to fight with.
      const midReels = [1, 2, 3, 4];
      const sReel = midReels[Math.floor(Math.random() * midReels.length)];
      let mReel = midReels[Math.floor(Math.random() * midReels.length)];
      if (mReel === sReel) mReel = midReels[(midReels.indexOf(mReel) + 1) % midReels.length];
      grid[sReel][1 + Math.floor(Math.random() * 2)] = 'scatter';
      grid[mReel][1 + Math.floor(Math.random() * 2)] = 'mystery';
      return grid;
    },
  });
  return {
    reelSet,
    cleanup: () => { try { hud.destroy({ children: true }); } catch {} },
  };
}
