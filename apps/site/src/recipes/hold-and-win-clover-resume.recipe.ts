import { gsap } from 'gsap';
import { HoldAndWinBuilder } from 'pixi-reels';
import { CLOVER_CELL, CLOVER_SPEED, cloverCellMask, cloverGridBackground, readout, createAssets, tapToSpin } from '@pixi-reels/kit';
import { CloverSpineSymbol } from '@pixi-reels/kit/spine';
import type { HwCell } from 'pixi-reels';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { boardSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'A full board that opens up again',
  topic: 'hold-and-win',
  tags: ['hold-and-win', 'coins', 'respin', 'mystery', 'resume', 'release', 'server-driven', 'spine', 'clovers'],
  height: 400,
  needs: ['hw-clover-spine'],
} as const satisfies RecipeMeta;

// RESUME: the last wave fills the board with a coin and a Mystery, so the
// board ends the feature (`board:full`, `feature:end { full: true }`). Then the
// Mystery reveals into nothing and leaves its cell - the game `release()`s it -
// and the server sends one more respin for that cell. `resume()` takes the
// board back to active with its coins, counter and round as they were, fires
// `feature:resume`, and the respin goes through. Before 5.1.0 it threw
// "respin() before enter()".
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const assets = createAssets();
  const COLS = 3, ROWS = 2;
  const CELL = { width: 101, height: 85 }, GAP = 8;
  const SCALE = CELL.width / CLOVER_CELL.width;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const cell = (reel: number, c: number): HwCell => ({ reel, cell: c });

  await assets.cloverSpines();
  const board = new HoldAndWinBuilder()
    .grid(COLS, ROWS)
    .cellSize(CELL, { columnGap: GAP, rowGap: GAP })
    .symbols((r) => {
      for (const id of ['gold', 'mystery', 'empty']) r.register(id, CloverSpineSymbol, { scale: SCALE });
    })
    .weights({ gold: 1, mystery: 0.5, empty: 4 })
    .symbolData({ gold: { unmask: true }, mystery: { unmask: true } })
    .speedProfile(CLOVER_SPEED)
    .cellMask(cloverCellMask)
    // Server-driven: the server, not the counter, decides when the bonus ends.
    .respins(Number.POSITIVE_INFINITY)
    .lockAnimation('landing')
    .ticker(app.ticker)
    .build();

  const boardW = COLS * CELL.width + (COLS - 1) * GAP;
  const boardH = ROWS * CELL.height + (ROWS - 1) * GAP;
  board.container.position.set((app.screen.width - boardW) / 2, (app.screen.height - boardH) / 2 - 10);
  const grid = cloverGridBackground({ x: board.container.x, y: board.container.y, cols: COLS, rows: ROWS, cell: CELL, columnGap: GAP, rowGap: GAP });
  app.stage.addChild(grid);
  app.stage.addChild(board.container);

  const hud = readout.plaque({ text: 'tap to play the bonus', fontSize: 12, align: 'center', anchor: { x: 0.5, y: 0 }, minWidth: 360 });
  hud.position.set(app.screen.width / 2, board.container.y + boardH + 24);
  app.stage.addChild(hud);

  const say = (text: string) => { hud.text = text; };
  board.events.on('board:full', () => say('board:full - every cell is locked'));
  board.events.on('feature:end', ({ full }) => say(`feature:end { full: ${full} } - the board is idle`));
  board.events.on('feature:resume', ({ free, round }) => say(`feature:resume - ${free.length} free cell, round ${round} goes on`));

  const MYSTERY = cell(2, 1);
  let busy = false;
  boardSounds(board);
  tapToSpin(app, {
    spin: async () => {
      if (busy) return;
      busy = true;
      board.reset();
      board.enter([cell(0, 0), cell(1, 0), cell(2, 0), cell(0, 1)].map((c) => ({ cell: c, id: 'gold' })));
      say('four coins seeded, two cells free');
      await sleep(700);

      // The last two free cells land: a coin and a Mystery. Full board.
      await board.respin([{ cell: cell(1, 1), id: 'gold' }, { cell: MYSTERY, id: 'mystery' }]);
      await sleep(1100);

      // The Mystery reveals into nothing: it leaves its cell.
      say('the Mystery reveals into nothing - release() frees its cell');
      const view = board.symbolAt(MYSTERY).view;
      await gsap.to(view, { alpha: 0, duration: 0.4 });
      board.release([MYSTERY]);
      view.alpha = 1;
      await sleep(900);

      // The server sends one more respin for that cell.
      board.resume();
      await sleep(1000);
      say('respin() goes through on the freed cell');
      await board.respin([{ cell: MYSTERY, id: 'gold' }]);
      await sleep(400);
      await board.playWin();
      say('full again - tap to replay');
      busy = false;
    },
  });
  return {
    board,
    cleanup: () => { try { hud.destroy({ children: true }); } catch {} grid.destroy({ children: true }); board.destroy(); },
  };
}
