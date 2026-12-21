import type { MarrowSpine } from 'pixi-marrow';
import { RectMaskStrategy, ReelSetBuilder, SpeedPresets, inset } from 'pixi-reels';
import { SpinePool, SpineReelSymbol } from 'pixi-reels/spine';
import { createAssets, readout, tapToSpin } from '@pixi-reels/kit';
import { bezierFly } from '@pixi-reels/kit/spine';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'One pool of Spine instances',
  topic: 'symbols',
  tags: ['spine', 'pools', 'performance', 'symbols'],
  height: 560,
  needs: ['spine:bzzz'],
} as const satisfies RecipeMeta;

// One SpinePool, handed to every registration. A symbol that enters a cell
// takes a skeleton instance from the pool and gives it back when it leaves:
// the pool of the pixi-marrow guide ("Keep instances in a pool"), ready made.
//
// The game draws from the same pool. Each wild that lands sends a copy of
// itself off the board: an instance taken from the pool, flown, and given
// back. Watch "made": it stops growing once the pool covers the busiest spin.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { spineMap, symbolIds, symbolScale } = await createAssets().spineSet('bzzz');

  const REELS = 5, ROWS = 3, SIZE = 140, GAP = 4, OVERHANG = 40;
  const W = REELS * SIZE + (REELS - 1) * GAP;
  const H = ROWS * SIZE + (ROWS - 1) * GAP;

  // Out of the box. `spine` is what pixi-marrow gets for every instance.
  const pool = new SpinePool({ spine: { ticker: app.ticker } });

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
  let sent = 0;
  const report = (): void => {
    hud.text = `instances made ${pool.made}, waiting in the pool ${pool.idle}, wilds sent ${sent}`;
  };
  report();

  // The game's own use of the pool: nothing here is a reel symbol.
  const flying = new Set<MarrowSpine>();
  reelSet.events.on('spin:complete', (result) => {
    result.symbols.forEach((column, reel) => {
      column.forEach((id, cell) => {
        if (id !== 'wild') return;
        const from = reelSet.getCellBounds(reel, cell);
        const copy = pool.take(spineMap.wild);
        // The pool hands it out at scale 1; the symbol it copies is not.
        copy.scale.set(symbolScale.wild ?? 1);
        copy.autoUpdate = true;
        copy.play('win', { loop: true });
        reelSet.addChild(copy);
        flying.add(copy);
        void bezierFly(
          copy,
          { x: from.x + from.width / 2, y: from.y + from.height / 2 },
          { x: W / 2, y: H + 24 },
          { tweens: reelSet.clock.tweens, duration: 0.7, arriveScale: 0.2 },
        ).then(() => {
          flying.delete(copy);
          pool.give(spineMap.wild, copy);
          sent += 1;
          report();
        });
      });
    });
    report();
  });

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    // Two wilds a round, so there is always something to send.
    next: () =>
      Array.from({ length: REELS }, (_, reel) =>
        Array.from({ length: ROWS }, (_, cell) =>
          cell === 1 && (reel === 1 || reel === 3)
            ? 'wild'
            : symbolIds[Math.floor(Math.random() * symbolIds.length)],
        ),
      ),
  });
  return {
    reelSet,
    cleanup: () => {
      // A flight that is cut short still gives its copy back, to a pool that
      // is gone by then and destroys it.
      pool.destroy();
      for (const copy of flying) reelSet.clock.tweens.killTweensOf(copy);
    },
  };
}
