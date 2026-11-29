import type { MarrowSpine } from 'pixi-marrow';
import { RectMaskStrategy, ReelSetBuilder, SpeedPresets, inset } from 'pixi-reels';
import { SpinePool, SpineReelSymbol } from 'pixi-reels/spine';
import { createAssets, readout, tapToSpin } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Tune the pool',
  topic: 'symbols',
  tags: ['spine', 'pools', 'performance', 'symbols'],
  height: 560,
  needs: ['spine:bzzz'],
} as const satisfies RecipeMeta;

// The pool creates the skeletons, so every pixi-marrow setting is the pool's
// to pass on. Three places to change what it does, from least to most:
//
//   1. `spine`: the options of the instances. A function picks them per source.
//   2. `maxIdle`: how many instances of one source may wait.
//   3. A subclass: `reset()` for what a returned instance is put back to,
//      `create()` to make an instance your own way.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { spineMap, symbolIds, symbolScale } = await createAssets().spineSet('bzzz');

  const REELS = 5, ROWS = 3, SIZE = 140, GAP = 4, OVERHANG = 40;
  const W = REELS * SIZE + (REELS - 1) * GAP;
  const H = ROWS * SIZE + (ROWS - 1) * GAP;
  const PREMIUM = new Set(['bee', 'wild']);
  const premiumSources = new Set([spineMap.bee, spineMap.wild]);

  // This game speeds a wild up while it celebrates, so a wild that goes back
  // to the pool must go back at normal speed.
  class GamePool extends SpinePool {
    protected override reset(instance: MarrowSpine): void {
      super.reset(instance);
      instance.timeScale = 1;
    }
  }

  const pool = new GamePool({
    // The bee and the wild keep every frame. The cards and the flowers pose
    // 30 times a second: on a board full of them, that is half the pose work.
    spine: (source) =>
      premiumSources.has(source)
        ? { ticker: app.ticker }
        : { ticker: app.ticker, updateRate: 30 },
    maxIdle: 12,
  });

  const reelSet = new ReelSetBuilder()
    .reels(REELS)
    .visibleCells(ROWS)
    .symbolSize(SIZE, SIZE)
    .symbolGap(GAP, GAP)
    // This art hangs over its cell: a glow, a wing. The default mask draws it
    // across the gaps between reels but stops at the board's two outer edges;
    // widen those so the outer reels' glow draws too.
    .maskStrategy(inset(new RectMaskStrategy(), { left: -OVERHANG, right: -OVERHANG }))
    .symbols((r) => {
      for (const id of symbolIds) {
        // The bee and the wild are drawn taller than a cell: the set says what fits them in.
        r.register(id, SpineReelSymbol, { spineMap, pool, scale: symbolScale[id] ?? 1, autoPlayLanding: true });
      }
    })
    .speed('normal', SpeedPresets.NORMAL)
    .speed('turbo', SpeedPresets.TURBO)
    .ticker(app.ticker)
    .build();

  const hud = readout.plaque({ text: 'Tap: the plaque reads the settings back from the skeletons.', minWidth: W, maxWidth: W });
  hud.position.set(0, H + 10);
  reelSet.addChild(hud);

  reelSet.events.on('spin:complete', () => {
    // Read back from what is on screen, not from what was asked for.
    const rates = new Map<string, string>();
    for (let reel = 0; reel < REELS; reel++) {
      for (let cell = 0; cell < ROWS; cell++) {
        const symbol = reelSet.getReel(reel).getSymbolAt(cell) as SpineReelSymbol;
        if (!symbol.spine) continue;
        rates.set(PREMIUM.has(symbol.symbolId) ? 'bee and wild' : 'cards and flowers', String(symbol.spine.perfSettings.updateRate));
        if (symbol.symbolId === 'wild') {
          symbol.spine.timeScale = 2;
          void symbol.playWin();
        }
      }
    }
    const read = [...rates].map(([kind, rate]) => `${kind} update at ${rate}`).join(', ');
    hud.text = `${read}. Made ${pool.made}, waiting ${pool.idle} (at most 12 per skeleton).`;
  });

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () =>
      Array.from({ length: REELS }, (_, reel) =>
        Array.from({ length: ROWS }, (_, cell) =>
          reel === 2 && cell === 1 ? 'wild' : symbolIds[Math.floor(Math.random() * symbolIds.length)],
        ),
      ),
  });
  return { reelSet, cleanup: () => pool.destroy() };
}
