// A 5x3 set on the generic sticker art, and a scripted round loop, for the scenes of our own.
import { createAssets, GENERIC_SYMBOL_IDS, GENERIC_WEIGHTS, pickWeighted, StickerSymbol } from '@pixi-reels/kit';
import { prewarmSpinTextures, type ReelSet, ReelSetBuilder, SpeedPresets, SpinTextureCache, StaticSpinSymbol } from 'pixi-reels';
import type { Application } from 'pixi.js';

export const SIZE = 90;

export async function genericSet(app: Application): Promise<ReelSet> {
  const { textures } = await createAssets().genericSymbols();
  const cache = new SpinTextureCache({ renderer: app.renderer });
  prewarmSpinTextures({ cache, ids: [...GENERIC_SYMBOL_IDS], createSymbol: () => new StickerSymbol({ textures, tile: false }), width: SIZE, height: SIZE });
  return new ReelSetBuilder()
    .reels(5)
    .visibleCells(3)
    .symbolSize(SIZE, SIZE)
    .symbolGap(4, 4)
    .symbols((r) => {
      for (const id of GENERIC_SYMBOL_IDS) {
        r.register(id, StaticSpinSymbol, { createInner: () => new StickerSymbol({ textures, tile: false }), cache, blurRampMs: 140 });
      }
    })
    .weights(GENERIC_WEIGHTS)
    .speed('normal', SpeedPresets.NORMAL)
    .ticker(app.ticker)
    .build();
}

const column = (): string[] => Array.from({ length: 3 }, () => pickWeighted(GENERIC_WEIGHTS));

/** Scatters on reels 0-2, so the last two reels tease; then a plain round. Loops until destroyed. */
export function roundLoop(reelSet: ReelSet, gapMs = 900): () => void {
  let alive = true;
  let n = 0;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    await wait(300);
    while (alive && !reelSet.isDestroyed) {
      const tease = n++ % 2 === 0;
      const grid = Array.from({ length: 5 }, column);
      if (tease) for (const r of [0, 1, 2]) grid[r][1] = 'S';
      const spin = reelSet.spin();
      await wait(450);
      if (tease) reelSet.setAnticipation([3, 4]);
      reelSet.setResult(grid.map((visible) => ({ visible })));
      await spin;
      await wait(gapMs);
    }
  })();
  return () => {
    alive = false;
  };
}
