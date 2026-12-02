import { HoldAndWinBuilder } from 'pixi-reels';
import { CLOVER_CELL, CLOVER_SPEED, cloverCellMask, cloverGridBackground, readout, createAssets, tapToSpin } from '@pixi-reels/kit';
import { CloverSpineSymbol } from '@pixi-reels/kit/spine';
import type { HwCell } from 'pixi-reels';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { boardSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Dim just these cells',
  topic: 'hold-and-win',
  tags: ['hold-and-win', 'dim', 'dimSymbols', 'only', 'except', 'spine', 'clovers'],
  height: 400,
  needs: ['hw-clover-spine'],
} as const satisfies RecipeMeta;

// DIM ONLY: `dim({ except })` sinks every cell but a few; `dim({ only })` sinks
// just a few and leaves the board alone - a dead row, a blocker, the cells a
// feature already used. `dimSymbols()` takes the same two options and darkens
// the art instead of the cell. Passing both options throws.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const assets = createAssets();
  const COLS = 5, ROWS = 3;
  const CELL = { width: 101, height: 85 }, GAP = 8;
  const SCALE = CELL.width / CLOVER_CELL.width;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const cell = (reel: number, c: number): HwCell => ({ reel, cell: c });

  await assets.cloverSpines();
  const board = new HoldAndWinBuilder()
    .grid(COLS, ROWS)
    .cellSize(CELL, { columnGap: GAP, rowGap: GAP })
    .symbols((r) => {
      for (const id of ['gold', 'empty']) r.register(id, CloverSpineSymbol, { scale: SCALE });
    })
    .weights({ gold: 1, empty: 3 })
    .symbolData({ gold: { unmask: true } })
    .speedProfile(CLOVER_SPEED)
    .cellMask(cloverCellMask)
    .respins(3)
    .ticker(app.ticker)
    .build();

  const boardW = COLS * CELL.width + (COLS - 1) * GAP;
  const boardH = ROWS * CELL.height + (ROWS - 1) * GAP;
  board.container.position.set((app.screen.width - boardW) / 2, (app.screen.height - boardH) / 2 - 10);
  const grid = cloverGridBackground({ x: board.container.x, y: board.container.y, cols: COLS, rows: ROWS, cell: CELL, columnGap: GAP, rowGap: GAP });
  app.stage.addChild(grid);
  app.stage.addChild(board.container);

  const hud = readout.plaque({ text: 'tap to compare except and only', fontSize: 12, align: 'center', anchor: { x: 0.5, y: 0 }, minWidth: boardW });
  hud.position.set(app.screen.width / 2, board.container.y + boardH + 24);
  app.stage.addChild(hud);

  const COINS = [cell(0, 0), cell(2, 1), cell(4, 2), cell(1, 2)];
  const DEAD_ROW = Array.from({ length: COLS }, (_, r) => cell(r, 0));
  const BLOCKERS = [cell(3, 1), cell(1, 1)];

  async function hold(undim: () => void, text: string) {
    hud.text = text;
    await sleep(1400);
    undim();
    await sleep(450);
  }

  let busy = false;
  boardSounds(board);
  tapToSpin(app, {
    spin: async () => {
      if (busy) return;
      busy = true;
      board.reset();
      board.enter(COINS.map((c) => ({ cell: c, id: 'gold' })));
      await sleep(500);
      await hold(board.dim({ except: COINS }), 'dim({ except: coins }) - everything but the coins sinks');
      await hold(board.dim({ only: DEAD_ROW }), 'dim({ only: topRow }) - just the dead row sinks');
      await hold(board.dimSymbols({ only: BLOCKERS }), 'dimSymbols({ only: blockers }) - just their art sinks');
      hud.text = 'tap to compare again';
      busy = false;
    },
  });
  return {
    board,
    cleanup: () => { try { hud.destroy({ children: true }); } catch {} grid.destroy({ children: true }); board.destroy(); },
  };
}
