import * as PIXI from 'pixi.js';
import { ReelSetBuilder, SpeedPresets } from 'pixi-reels';
import type { Cell } from 'pixi-reels';
import {
  GENERIC_ALIASES,
  GENERIC_HUES,
  pickWeighted,
  readout,
  tapToSpin,
  StickerSymbol,
  createAssets,
  presentWithSpotlight,
} from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Pay anywhere',
  topic: 'cascade',
  tags: ['cascade', 'tumble', 'refill', 'anticipation', 'spine', 'thunderkick', 'horizontal', 'reverse', 'orientation', 'gravity'],
  height: 400,
  needs: ['generic-symbols'],
} as const satisfies RecipeMeta;

// PAY ANYWHERE (scatter pays) on a 6x5 board. A win is 8 or more of the same
// symbol anywhere on the board, touching or not. Every symbol that reaches 8
// pays and every one of its cells bursts; survivors fall, new symbols drop
// in, and the board is counted again until no symbol reaches 8.
//
// `runCascade` owns that loop. The game rules are the two callbacks:
// `detectWinners` counts each symbol on the grid, `nextGrid` packs the
// survivors of each reel against the bottom and puts the new symbols on top.
// Both stand in for the server here.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { textures } = await createAssets().genericSymbols();
  const REELS = 6, ROWS = 5, SIZE = 64, GAP = 4;
  const MIN_COUNT = 8;
  const IDS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  // Lows common, highs rare: eight symbols on 30 cells with these weights
  // reach 8 of a kind about one spin in three on their own.
  const W: Record<string, number> = { '7': 4, '8': 5, '9': 6, '10': 9, J: 9, Q: 8, K: 8, A: 7 };
  // A spin with no win of its own gets 8 to 10 of one symbol planted this
  // often, so the demo has something to show on most taps.
  const PLANT = 0.6;
  const BOARD_W = REELS * (SIZE + GAP) - GAP;
  const GOLD = 0xffc94a;
  const hue = (id: string) => GENERIC_HUES[GENERIC_ALIASES[id]];

  // --- Win math, standing in for the server --------------------------------

  function countSymbols(grid: string[][]) {
    const counts: Record<string, number> = Object.fromEntries(IDS.map((id) => [id, 0]));
    for (const column of grid) for (const id of column) counts[id] += 1;
    return counts;
  }

  function payingIds(counts: Record<string, number>) {
    return IDS.filter((id) => counts[id] >= MIN_COUNT);
  }

  function drawBoard() {
    return Array.from({ length: REELS }, () => Array.from({ length: ROWS }, () => pickWeighted(W)));
  }

  function spinResult() {
    const grid = drawBoard();
    if (payingIds(countSymbols(grid)).length === 0 && Math.random() < PLANT) {
      const id = pickWeighted(W);
      const target = MIN_COUNT + Math.floor(Math.random() * 3);
      while (countSymbols(grid)[id] < target) {
        grid[Math.floor(Math.random() * REELS)][Math.floor(Math.random() * ROWS)] = id;
      }
    }
    return grid;
  }

  // Gravity: per reel, the survivors keep their order and pack against the
  // bottom, and one new symbol per cleared cell enters at the top.
  function tumble(grid: string[][], winners: readonly Cell[]) {
    return grid.map((column, reel) => {
      const gone = new Set(winners.filter((w) => w.reel === reel).map((w) => w.cell));
      const survivors = column.filter((_, cell) => !gone.has(cell));
      const fresh = Array.from({ length: gone.size }, () => pickWeighted(W));
      return { visible: [...fresh, ...survivors] };
    });
  }

  // The page opens on a board with nothing on it to pay.
  let opening = drawBoard();
  while (payingIds(countSymbols(opening)).length > 0) opening = drawBoard();

  const reelSet = new ReelSetBuilder()
    .reels(REELS).visibleCells(ROWS).symbolSize(SIZE, SIZE).symbolGap(GAP, GAP)
    .symbols((r) => {
      for (const id of IDS) r.register(id, StickerSymbol, { textures });
    })
    .initialFrame(opening.map((visible) => ({ visible })))
    .speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 120 })
    .tumble({
      fall:   { duration: 283, ease: 'power3.in', cellStagger: 50 },
      dropIn: { duration: 450, ease: 'power2.in', cellStagger: 60, distance: 'perHole' },
    })
    .ticker(app.ticker).build();

  // --- Readouts: a frame on every paying cell, the tally on the side ---------
  const stage = new PIXI.Container();
  stage.addChild(reelSet);
  const frames = readout.graphics();
  stage.addChild(frames);

  // One row per symbol: its count, and a meter that is full at 8. Two status
  // rows under them: the chain, and what the round has cleared.
  const tally = readout.plaque({ title: `pay anywhere: ${MIN_COUNT}+`, fontSize: 12, minWidth: 190, reserveRows: IDS.length + 2 });
  tally.position.set(BOARD_W + 14, 0);
  stage.addChild(tally);
  let counts = countSymbols(opening);
  let status = ['chain -', 'tap to spin'];
  function showTally() {
    tally.setRows([
      ...IDS.map((id) => {
        const pays = counts[id] >= MIN_COUNT;
        return {
          text: `${id.padEnd(3)}${String(counts[id]).padStart(2)}${pays ? '  pays' : ''}`,
          swatch: hue(id),
          meter: counts[id] / MIN_COUNT,
          meterColor: pays ? GOLD : 0x9ca3af,
          color: pays ? GOLD : undefined,
        };
      }),
      ...status,
    ]);
  }
  showTally();

  function showFrames(winners: readonly Cell[]) {
    frames.clear();
    for (const w of winners) {
      const b = reelSet.getCellBounds(w.reel, w.cell);
      frames.roundRect(b.x, b.y, b.width, b.height, 8);
    }
    frames.stroke({ width: 3, color: 0xffffff, alignment: 'inside' });
  }

  // --- The round -------------------------------------------------------------
  const presentSpotlight = presentWithSpotlight(reelSet);
  let cleared = 0;

  async function round() {
    frames.clear();
    status = ['chain -', 'spinning'];
    showTally();

    // The opening drop lands the server's board, left to right.
    reelSet.setDropOrder('ltr');
    const landed = reelSet.spin();
    await new Promise((r) => setTimeout(r, 200));
    reelSet.setResult(spinResult().map((visible) => ({ visible })));
    await landed;
    await new Promise((r) => setTimeout(r, 300));

    // The chain: count, show, burst every symbol at 8+, tumble, count again.
    reelSet.setDropOrder('all');
    cleared = 0;
    const summary = await reelSet.runCascade({
      detectWinners: (grid) => {
        counts = countSymbols(grid);
        showTally();
        const paying = payingIds(counts);
        const winners: Cell[] = [];
        grid.forEach((column, reel) => column.forEach((id, cell) => {
          if (paying.includes(id)) winners.push({ reel, cell });
        }));
        return winners;
      },
      presentWinners: async (info) => {
        cleared += info.winners.length;
        showFrames(info.winners);
        status = [`chain ${info.chain}`, `cleared ${cleared} this round`];
        showTally();
        await presentSpotlight(info);
      },
      // The frames stay up through the burst and go before the refill.
      onCascade: () => { frames.clear(); },
      nextGrid: (grid, winners) => tumble(grid, winners),
      pauseAfterDestroyMs: 200,
    });
    frames.clear();
    status = summary.chainLength === 0
      ? ['chain -', `no symbol reached ${MIN_COUNT}`]
      : [`${summary.chainLength} chain${summary.chainLength === 1 ? '' : 's'}`, `cleared ${summary.totalWinners} this round`];
    showTally();
  }

  app.stage.addChild(stage);
  reelSounds(reelSet);
  tapToSpin(app, { reelSet, spin: round });
  return { reelSet, stage };
}
