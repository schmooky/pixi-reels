import * as PIXI from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';
import { EmptySymbol, ReelSetBuilder, SharedRectMaskStrategy, SpeedPresets } from 'pixi-reels';
import { pickWeighted, tapToSpin } from '@pixi-reels/kit';
import { GoldCoinSymbol } from '@pixi-reels/kit/spine';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'EmptySymbol: render nothing for a registered id',
  topic: 'symbols',
  tags: ['symbols', 'reveal', 'mystery', 'pools', 'buffers', 'weights', 'layering', 'static-spin', 'motion-blur', 'spine', 'horizontal', 'orientation'],
  needs: ['hw-spine'],
} as const satisfies RecipeMeta;

// EMPTY SYMBOL pattern.
//
// `EmptySymbol` is a {@link ReelSymbol} subclass that renders nothing
// and never animates. Register it against an id (here `'empty'`) to
// reserve a slot in the grid that produces NO visual output.
//
// Why this is useful (and why hold-and-win mechanics need it):
//   - Hold & Win bonuses spawn 1×1 "coin" pins on a grid that's
//     otherwise blank between respins. Real symbols would compete for
//     the player's attention with the pinned coins; an empty symbol
//     gets out of the way.
//   - Weighting an EMPTY id heavily (and a real symbol lightly) makes
//     valuable symbols feel rare and exciting. every coin landing on
//     an otherwise-blank board reads as a hit.
//   - Random fill still needs SOME id to put in each cell. EmptySymbol
//     is that id when "no symbol" is the desired visual.
//
// What this recipe runs:
//   - 3 reels, 3 visible cells. Symbol set is `{ coin, empty }`.
//   - The coin is the production Spine gold coin (GoldCoinSymbol).
//   - Weights `{ coin: 1, empty: 6 }`. most cells land blank; coins
//     scatter sparsely (~1 in 7 by weight).
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const COIN = 'coin';
  const EMPTY = 'empty';
  const REELS = 3, ROWS = 3, CELL = 88, GAP = 6;

  const ASSETS = { 'hw-atlas': '/hw-spine/skeletons.atlas', 'hw-jackpot': '/hw-spine/jackpot.json' };
  for (const [alias, src] of Object.entries(ASSETS)) {
    if (!PIXI.Assets.cache.has(alias)) { try { PIXI.Assets.add({ alias, src }); } catch {} }
  }
  registerMarrowAssets(); // once, before the first Spine file loads through Assets
  await PIXI.Assets.load(Object.keys(ASSETS));
  const SPINE_MAP = { [COIN]: { skeleton: 'hw-jackpot', atlas: 'hw-atlas' } };
  const probe = MarrowSpine.from({ skeleton: 'hw-jackpot', atlas: 'hw-atlas' });
  probe.play('mini_x', { loop: true });
  probe.update(0);
  const pb = probe.getLocalBounds();
  const COIN_SCALE = (CELL - 8) / Math.max(1, pb.width, pb.height);
  probe.destroy();

  const reelSet = new ReelSetBuilder()
    .reels(REELS)
    .visibleCells(ROWS)
    .symbolSize(CELL, CELL)
    .symbolGap(GAP, GAP)
    // Spine content ignores the per-reel rect mask; the shared strategy plus
    // explicit empty buffers in every setResult keeps a scrolling coin clean.
    .maskStrategy(new SharedRectMaskStrategy())
    .symbols((registry) => {
      registry.register(COIN, GoldCoinSymbol, { spineMap: SPINE_MAP, idleAnimation: 'idle', scale: COIN_SCALE, settleSize: CELL - 10 });
      registry.register(EMPTY, EmptySymbol, {});
    })
    .weights({ [COIN]: 1, [EMPTY]: 6 })
    // Seed two coins. A board of pure EMPTY is what this recipe is ABOUT,
    // but an all-blank canvas on arrival is indistinguishable from a demo
    // that failed to load, so the opening frame shows the contrast the
    // recipe is teaching: blank cells with a coin sitting in them.
    .initialFrame([
      { visible: [EMPTY, COIN, EMPTY], bufferStart: [EMPTY], bufferEnd: [EMPTY] },
      { visible: [EMPTY, EMPTY, EMPTY], bufferStart: [EMPTY], bufferEnd: [EMPTY] },
      { visible: [COIN, EMPTY, EMPTY], bufferStart: [EMPTY], bufferEnd: [EMPTY] },
    ])
    .speed('normal', SpeedPresets.NORMAL)
    .ticker(app.ticker)
    .build();

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    spin: async () => {
      const spin = reelSet.spin();
      await new Promise((r) => setTimeout(r, 150));
      // Coins scatter sparsely; buffers are forced empty so nothing spills.
      const grid = Array.from({ length: REELS }, () => ({
        visible: Array.from({ length: ROWS }, () => pickWeighted({ [COIN]: 1, [EMPTY]: 6 })),
        bufferStart: [EMPTY],
        bufferEnd: [EMPTY],
      }));
      // At 1:6 odds across 9 cells, roughly a quarter of spins land no coin
      // at all -- correct for the weighting, but it makes the demo look
      // broken rather than sparse. Force one so every spin shows a coin
      // against blank cells. A real game would let the weights stand.
      if (!grid.some((col) => col.visible.includes(COIN))) {
        grid[Math.floor(Math.random() * REELS)].visible[Math.floor(Math.random() * ROWS)] = COIN;
      }
      reelSet.setResult(grid);
      await spin;
    },
  });
  return { reelSet };
}
