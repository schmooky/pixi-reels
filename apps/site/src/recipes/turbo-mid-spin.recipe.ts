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
  title: 'Turbo pressed mid-spin',
  topic: 'feel',
  tags: ['speed', 'turbo', 'live', 'setSpeed', 'stagger', 'static-spin', 'motion-blur', 'spine'],
  height: 420,
  needs: ['spine:thunderkick'],
} as const satisfies RecipeMeta;

// LIVE SPEED CHANGE: `setSpeed(name, { live: true })` moves the round already
// in flight, not just the next one. Rounds alternate: one plays out on the
// slow profile; on the next a "player" presses turbo half a second in. The
// running reels retime what they have left - the stop stagger, the spin
// speed, the bounce - and the reels still to stop do so on turbo. Changing
// back to normal without `live` keeps that turbo until the round ends.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const assets = createAssets();
  const thunderkick = await assets.spineSet("thunderkick");

  const SPINE_SCALE = 0.6;
  const CELL_W = 175 * SPINE_SCALE;
  const CELL_H = 203 * SPINE_SCALE;
  const REELS = 5;
  const ROWS = 3;

  const spineMap = thunderkick.spineMap;
  const weights = {
    low1: 16, low2: 16, low3: 14, low4: 14, low5: 12,
    mid1: 9, mid2: 8, mid3: 7, mid4: 6, high: 4,
  };

  const cache = new SpinTextureCache({ renderer: app.renderer });
  const createInner = () =>
    new SpineReelSymbol({ spineMap, scale: SPINE_SCALE, landingAnimation: 'land', autoPlayLanding: true });
  prewarmSpinTextures({ cache, ids: Object.keys(weights), createSymbol: createInner, width: CELL_W, height: CELL_H });

  const reelSet = new ReelSetBuilder()
    .reels(REELS)
    .visibleCells(ROWS)
    .symbolSize(CELL_W, CELL_H)
    .symbolGap(0, 0)
    .symbols((r) => {
      for (const id of Object.keys(weights)) {
        r.register(id, StaticSpinSymbol, { createInner, cache, blurRampMs: 160 });
      }
    })
    .weights(weights)
    // A deliberately slow stop, so the difference is easy to see.
    .speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 420, bounceDuration: 700 })
    .speed('turbo', { ...SpeedPresets.TURBO })
    .ticker(app.ticker)
    .build();

  const hud = readout.plaque({
    text: 'tap to spin',
    align: 'center',
    anchor: { x: 0.5, y: 0 },
    minWidth: REELS * CELL_W,
  });
  hud.position.set((REELS * CELL_W) / 2, ROWS * CELL_H + 6);
  reelSet.addChild(hud);

  let round = 0;
  let pressTimer: ReturnType<typeof setTimeout> | null = null;

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    spin: async () => {
      round += 1;
      const pressTurbo = round % 2 === 0;
      reelSet.setSpeed('normal');
      hud.text = pressTurbo ? 'this round: turbo pressed 0.5 s in' : 'this round: normal all the way';
      const done = reelSet.spin();
      if (pressTurbo) {
        pressTimer = setTimeout(() => {
          pressTimer = null;
          reelSet.setSpeed('turbo', { live: true });
          hud.text = "turbo pressed: setSpeed('turbo', { live: true })";
        }, 500);
      }
      await new Promise((r) => setTimeout(r, 300));
      reelSet.setResult(
        Array.from({ length: REELS }, () => ({
          visible: Array.from({ length: ROWS }, () => pickWeighted(weights)),
        })),
      );
      await done;
    },
  });
  return {
    reelSet,
    cleanup: () => {
      if (pressTimer) clearTimeout(pressTimer);
      try { hud.destroy({ children: true }); } catch {}
    },
  };
}
