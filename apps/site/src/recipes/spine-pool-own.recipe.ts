import type { MarrowSpine } from 'pixi-marrow';
import { RectMaskStrategy, ReelSetBuilder, SpeedPresets, inset } from 'pixi-reels';
import { createSpine, SpineReelSymbol } from 'pixi-reels/spine';
import type { SpineInstancePool, SpineSymbolSource } from 'pixi-reels/spine';
import { createAssets, readout, tapToSpin } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'A pool of your own',
  topic: 'symbols',
  tags: ['spine', 'pools', 'performance', 'symbols'],
  height: 560,
  needs: ['spine:bzzz'],
} as const satisfies RecipeMeta;

// `SpineReelSymbol` asks two things of a pool: `take(source)` and
// `give(source, instance)`. So a pool can be yours from the first line. This
// one is the pool of the pixi-marrow guide with one thing `SpinePool` does
// not do: it makes six of each symbol before the first spin, so a spin seldom
// has to make one. The plaque counts each time one did.
//
// Copy it and change it. `createSpine` is how the library makes an instance;
// call `new MarrowSpine(asset, options)` instead if you want every option.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { spineMap, symbolIds, symbolScale } = await createAssets().spineSet('bzzz');

  const REELS = 5, ROWS = 3, SIZE = 140, GAP = 4, OVERHANG = 40;
  const W = REELS * SIZE + (REELS - 1) * GAP;
  const H = ROWS * SIZE + (ROWS - 1) * GAP;

  const waiting = new Map<SpineSymbolSource, MarrowSpine[]>();
  let made = 0;
  let closed = false;
  const pool: SpineInstancePool = {
    take(source) {
      const instance = waiting.get(source)?.pop();
      if (instance) return instance;
      made += 1;
      // Any pixi-marrow option goes here: this pool is the only place that makes instances.
      return createSpine(source, { ticker: app.ticker, perf: 'balanced' });
    },
    give(source, instance) {
      if (instance.destroyed) return;
      instance.removeFromParent();
      if (closed) {
        instance.destroy();
        return;
      }
      // The contract: stopped, in its setup pose, not updating itself.
      instance.stop();
      instance.setupPose();
      instance.autoUpdate = false;
      if (!waiting.has(source)) waiting.set(source, []);
      waiting.get(source)!.push(instance);
    },
  };

  // Warm up: six of each symbol, made now and put straight back.
  const WARM = 6;
  for (const id of symbolIds) {
    const batch = Array.from({ length: WARM }, () => pool.take(spineMap[id]));
    for (const instance of batch) pool.give(spineMap[id], instance);
  }
  const warmed = made;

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

  const hud = readout.plaque({ text: '', minWidth: W, maxWidth: W });
  hud.position.set(0, H + 10);
  reelSet.addChild(hud);
  const report = (): void => {
    hud.text = `made before the first spin ${warmed}, made since ${made - warmed}`;
  };
  report();
  reelSet.events.on('spin:complete', report);

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () =>
      Array.from({ length: REELS }, () =>
        Array.from({ length: ROWS }, () => symbolIds[Math.floor(Math.random() * symbolIds.length)]),
      ),
  });
  return {
    reelSet,
    cleanup: () => {
      // The pool is the game's, so the game ends it. An instance still on the
      // board comes back through `give` and is destroyed there.
      closed = true;
      for (const list of waiting.values()) for (const instance of list) instance.destroy();
      waiting.clear();
    },
  };
}
