import {
  prewarmSpinTextures,
  ReelSetBuilder,
  SpeedPresets,
  SpinTextureCache,
  StaticSpinSymbol,
  StopPhase,
} from 'pixi-reels';
import { SpineReelSymbol } from 'pixi-reels/spine';
import { pickWeighted, readout, createAssets, tapToSpin } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'A stop that brakes into its result',
  topic: 'feel',
  tags: ['stop', 'phases', 'subclass', 'deceleration', 'stopFeedRemaining', 'static-spin', 'motion-blur', 'spine'],
  height: 420,
  needs: ['spine:thunderkick'],
} as const satisfies RecipeMeta;

// BRAKING STOP: the built-in stop keeps full speed until the result is on
// the strip, then bounces. This `StopPhase` subclass slows the reel down as
// its result scrolls in instead. `reel.stopFeedRemaining` is how many more
// symbols the reel has to feed in before its result frame is complete (the
// tail of a tall block included), so the phase aims the speed at that count
// and lets the reel coast into place. Only public members are used.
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

  // Slots per second for each symbol still to come, and the crawl it ends on.
  const SLOTS_PER_SYMBOL = 2.4;
  const CRAWL = 2.5;
  class BrakeStop extends StopPhase {
    override update(deltaMs: number): void {
      const reel = this.reel;
      if (this._stage === 'spinning' && !reel.hasDrive) {
        const target = Math.max(CRAWL, Math.min(this.timing.spinSpeed, reel.stopFeedRemaining * SLOTS_PER_SYMBOL));
        // Ease towards the target rather than stepping at every wrap.
        reel.forceSpeed(reel.speed + (target - reel.speed) * Math.min(1, deltaMs / 90));
      }
      super.update(deltaMs);
    }
  }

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
    .speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 260, bounceDistance: 6 })
    .phases((f) => f.register('stop', BrakeStop))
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

  // The count each reel reads, live, while it stops.
  const showCounts = () => {
    hud.text = 'stopFeedRemaining: ' + reelSet.reels.map((reel) => (reel.isStopping ? String(reel.stopFeedRemaining) : '-')).join('  ');
  };
  app.ticker.add(showCounts);

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () => Array.from({ length: REELS }, () => Array.from({ length: ROWS }, () => pickWeighted(weights))),
  });
  return {
    reelSet,
    cleanup: () => {
      app.ticker.remove(showCounts);
      try { hud.destroy({ children: true }); } catch {}
    },
  };
}
