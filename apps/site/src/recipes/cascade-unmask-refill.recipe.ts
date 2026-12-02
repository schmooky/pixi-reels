import { ReelSetBuilder, SpeedPresets } from 'pixi-reels';
import { SpineReelSymbol } from 'pixi-reels/spine';
import { readout, createAssets, tapToSpin } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Unmasked symbols through a refill',
  topic: 'cascade',
  tags: ['cascade', 'tumble', 'refill', 'anticipation', 'spine', 'thunderkick', 'horizontal', 'reverse', 'orientation', 'gravity'],
  height: 300,
  needs: ['spine:cascade'],
} as const satisfies RecipeMeta;

// UNMASK THROUGH A REFILL: the high symbol's head overflows its cell, so it
// is `unmask: true`. Every round lands two of them in the columns the win
// clears: one BELOW the hole, which does not move, and one at the top, which
// slides down into the hole. The still one keeps its head above the mask for
// the whole refill, and the sliding one comes out from under the mask the
// moment it lands, not when its whole reel has.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const assets = createAssets();
  const cascade = await assets.spineSet("cascade");

  const IDS = [...cascade.symbolIds];
  const REELS = 6, ROWS = 4;
  // Cells match the authored 88x101.6 symbol plate.
  const SCALE = 0.62;
  const CELL_W = cascade.set.cellSize.width * SCALE;
  const CELL_H = cascade.set.cellSize.height * SCALE;
  const CLUSTER = 'low1';
  const HIT_ROW = 2;
  const HIT_COLS = [0, 1, 2];

  // Pause between "winners faded out" and "refill drop-in starts". Most
  // commercial slots dial this between 150 and 400 ms. too short feels
  // like a teleport, too long stalls the cascade momentum.
  const PAUSE_AFTER_REMOVAL_MS = 250;

  function randSymbol(exclude: string) {
    let s;
    do { s = IDS[Math.floor(Math.random() * IDS.length)]; } while (s === exclude);
    return s;
  }

  // The authored `explode` clip runs 1.27 s, too long for this demo's
  // cascade timing. Play it faster via the track's `speed`.
  const EXPLODE_TIME_SCALE = 2.4; // 1.27 s clip -> ~32 frames

  class TimedExplodeSymbol extends SpineReelSymbol {
    async playOut() {
      const entry = this.playOnTrack(0, 'explode', false);
      if (!entry) return;
      entry.speed = EXPLODE_TIME_SCALE;
      await entry.finished;
    }
  }

  const reelSet = new ReelSetBuilder()
    .reels(REELS).visibleCells(ROWS).symbolSize(CELL_W, CELL_H).symbolGap(0, 0)
    // Pure tumble: no strip scrolling, so no below-window buffer at all.
    // nothing can ever peek out under the grid.
    .bufferSymbols({ start: 1, end: 0 })
    .symbols((r) => {
      // outAnimation: 'explode' makes destroySymbols play the skeleton's
      // explode clip instead of the default implode.
      const spineMap = cascade.spineMap;
      for (const id of cascade.symbolIds) {
        r.register(id, TimedExplodeSymbol, {
          spineMap,
          scale: SCALE,
          outAnimation: 'explode',
        });
      }
    })
    // The high symbol's head overflows its cell (the plate itself is
    // tile-sized). unmask renders it above the reel mask instead of
    // clipping it.
    .symbolData({ high: { zIndex: 10, unmask: true } })
    .speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 150, bounceDistance: 0, bounceDuration: 0 })
    .tumble({
      fall:   { duration: 267, ease: 'power2.in', cellStagger: 33 },  // 16f, 2f stagger
      dropIn: { duration: 400, ease: 'power2.in', cellStagger: 50, distance: 'perHole' },  // 24f, 3f stagger
    })
    .ticker(app.ticker).build();

  const hud = readout.plaque({
    text: 'unmask: still heads stay out of the mask; a sliding one comes out as it lands',
    align: 'center',
    anchor: { x: 0.5, y: 0 },
    minWidth: REELS * CELL_W,
  });
  hud.position.set((REELS * CELL_W) / 2, ROWS * CELL_H + 6);
  reelSet.addChild(hud);

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    spin: async () => {
      const stage0 = Array.from({ length: REELS }, (_, c) =>
        Array.from({ length: ROWS }, (_, r) =>
          r === HIT_ROW && HIT_COLS.includes(c) ? CLUSTER : randSymbol(CLUSTER),
        ),
      );
      // Under the hole: stays put. At the top: slides into the hole.
      stage0[HIT_COLS[0]][ROWS - 1] = 'high';
      stage0[HIT_COLS[2]][0] = 'high';
      const stage1 = stage0.map((reel, c) => {
        if (!HIT_COLS.includes(c)) return [...reel];
        const next = [...reel];
        for (let r = HIT_ROW; r > 0; r--) next[r] = next[r - 1];
        next[0] = randSymbol(CLUSTER);
        return next;
      });

      // Moment A: drop on click, wait, drop in.
      const spinDone = reelSet.spin();
      reelSet.setDropOrder('ltr');
      await new Promise((r) => setTimeout(r, 220));
      reelSet.setResult(stage0.map((visible) => ({ visible })));
      await spinDone;

      // Moment B: fade winners, then refill. survivors slide, new symbols
      // enter from above into the holes.
      await new Promise((r) => setTimeout(r, 220));
      const winners = HIT_COLS.map((c) => ({ reel: c, cell: HIT_ROW }));
      await reelSet.destroySymbols(winners);
      await new Promise((r) => setTimeout(r, PAUSE_AFTER_REMOVAL_MS));
      await reelSet.refill({ winners, grid: stage1.map((visible) => ({ visible })) });
    },
  });
  return {
    reelSet,
    cleanup: () => { try { hud.destroy({ children: true }); } catch {} },
  };
}
