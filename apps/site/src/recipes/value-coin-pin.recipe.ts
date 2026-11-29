import * as PIXI from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';
import { HoldAndWinBuilder } from 'pixi-reels';
import type { HwCell } from 'pixi-reels';
import { pickWeighted, readout, tapToSpin, fitText } from '@pixi-reels/kit';
import { GoldCoinSymbol } from '@pixi-reels/kit/spine';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { boardSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Value-carrying coin (Hold & Win)',
  topic: 'hold-and-win',
  tags: ['hold-and-win', 'coins', 'collector', 'respin', 'spine', 'horizontal', 'reverse', 'orientation', 'rectangular', 'clovers'],
  needs: ['hw-sprites', 'hw-spine'],
} as const satisfies RecipeMeta;

// Value-carrying coins on a Hold & Win board.
//
// Each coin carries a coefficient (×2 ... ×50) in `coin.data`. The board locks
// every hit and respins only the free cells natively - no pins, no
// hand-rolled grid of mini-reels, just `HoldAndWinBuilder`. The ×N badge is
// painted from the data; the running total is summed from `board.lockedCoins`.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const COIN = 'coin', COLS = 5, ROWS = 3, CELL = 64, GAP = 6;
  // a typical coefficient ladder - ×2 common, ×50 rare; the server picks per hit
  const LADDER_W = { 2: 12, 5: 6, 10: 4, 20: 2, 50: 1 };
  const pickValue = () => Number(pickWeighted(LADDER_W));

  const ASSETS = { 'hw-atlas': '/hw-spine/skeletons.atlas', 'hw-jackpot': '/hw-spine/jackpot.json' };
  for (const [alias, src] of Object.entries(ASSETS)) { if (!PIXI.Assets.cache.has(alias)) { try { PIXI.Assets.add({ alias, src }); } catch {} } }
  registerMarrowAssets(); // once, before the first Spine file loads through Assets
  await PIXI.Assets.load(Object.keys(ASSETS));
  await PIXI.Assets.load('/hw-sprites/hwfont-mult.fnt'); // the game's ×N multiplier bitmap font
  const SPINE_MAP = { [COIN]: { skeleton: 'hw-jackpot', atlas: 'hw-atlas' } };
  const probe = MarrowSpine.from({ skeleton: 'hw-jackpot', atlas: 'hw-atlas' });
  probe.play('mini_x', { loop: true });
  probe.update(0);
  const pb = probe.getLocalBounds();
  const COIN_SCALE = (CELL - 6) / Math.max(1, pb.width, pb.height);
  probe.destroy();

  const board = new HoldAndWinBuilder<{ value: number }>()
    .grid(COLS, ROWS)
    .cellSize(CELL, { gap: GAP })
    .symbols((r) => r.register(COIN, GoldCoinSymbol, { spineMap: SPINE_MAP, idleAnimation: 'idle', scale: COIN_SCALE, settleSize: CELL - 8 }))
    .weights({ [COIN]: 1, empty: 3 }) // coins flash past empties on the strip
    .respins(3)
    .cellChrome((g, size) => g.roundRect(0, 0, size, size, 10).fill({ color: 0xfaf6ef, alpha: 0.6 }).stroke({ color: 0xe5dccf, width: 1, alpha: 0.8 }))
    .ticker(app.ticker)
    .build();

  const boardW = COLS * CELL + (COLS - 1) * GAP, boardH = ROWS * CELL + (ROWS - 1) * GAP;
  board.container.x = (app.screen.width - boardW) / 2;
  board.container.y = (app.screen.height - boardH) / 2 - 14;
  app.stage.addChild(board.container);

  // -- ×N badges (from coin.data) + running total (from board.lockedCoins) --
  const labels = new PIXI.Container();
  app.stage.addChild(labels);
  const labelAt = new Map<string, PIXI.BitmapText>();
  const abs = (cell: HwCell) => { const c = board.cellCenter(cell); return { x: board.container.x + c.x, y: board.container.y + c.y }; };
  const badge = (cell: HwCell, value: number) => {
    const k = `${cell.reel},${cell.cell}`; labelAt.get(k)?.destroy();
    const p = abs(cell);
    const t = fitText(new PIXI.BitmapText({ text: `${value}x`, style: { fontFamily: 'DiamondMult', fontSize: 48 } }), CELL * 0.8, CELL * 0.5);
    t.anchor.set(0.5); t.position.set(p.x, p.y);
    labels.addChild(t); labelAt.set(k, t);
  };
  const total = readout.plaque({ text: 'TOTAL: 0', fontSize: 14, color: 0xfef08a, align: 'center', anchor: { x: 0.5, y: 0 }, minWidth: boardW });
  total.position.set(app.screen.width / 2, board.container.y + boardH + 12);
  app.stage.addChild(total);
  const refreshTotal = () => { total.text = `TOTAL: ${board.lockedCoins.reduce((a, c) => a + (c.data?.value ?? 0), 0)}`; };

  board.events.on('coin:locked', ({ coin }) => { badge(coin.cell, coin.data!.value); refreshTotal(); });

  // scripted rounds - low → high so the running total climbs; the server would
  // decide each round's hit cells and coefficients in a real game
  const ROUNDS = [
    [{ reel: 0, cell: 2 }, { reel: 2, cell: 0 }, { reel: 4, cell: 1 }],
    [{ reel: 1, cell: 0 }],
    [{ reel: 3, cell: 2 }],
    [],
  ];

  let busy = false;
  boardSounds(board);
  tapToSpin(app, {
    spin: async () => {
      if (busy) return;
      busy = true;
      for (const t of labelAt.values()) t.destroy(); labelAt.clear();
      board.reset(); board.enter([]); refreshTotal();
      for (const cells of ROUNDS) {
        const res = await board.respin(cells.map((cell) => ({ cell, id: COIN, data: { value: pickValue() } })));
        await new Promise((r) => setTimeout(r, 650));
        if (res.done) break;
      }
      busy = false;
    },
  });
  return {
    board,
    cleanup: () => { for (const t of labelAt.values()) { try { t.destroy(); } catch {} } labelAt.clear(); try { total.destroy({ children: true }); labels.destroy(); } catch {} board.destroy(); },
  };
}
