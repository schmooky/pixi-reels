import * as PIXI from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';
import { HoldAndWinBuilder } from 'pixi-reels';
import { readout, tapToSpin } from '@pixi-reels/kit';
import { GoldCoinSymbol } from '@pixi-reels/kit/spine';
import type { HwCell } from 'pixi-reels';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { boardSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Hold & Win: last-cell anticipation',
  topic: 'hold-and-win',
  tags: ['hold-and-win', 'coins', 'collector', 'respin', 'spine', 'horizontal', 'reverse', 'orientation', 'rectangular', 'clovers'],
  height: 440,
  needs: ['hw-sprites', 'hw-spine'],
} as const satisfies RecipeMeta;

// Last-cell anticipation. The board's `anticipateWhen(...)` predicate flips
// every still-spinning cell to a drawn-out tension profile when only one
// cell is left to fill - the "one more for the full-board jackpot" moment.
// The whole feature is one builder knob; the recipe only listens to events.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const COLS = 4, ROWS = 3, CELL = 76, GAP = 6;
  const COIN = 'coin';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const fmt = (v: number) => v.toFixed(2);

  const ASSETS = {
    'hw-atlas': '/hw-spine/skeletons.atlas',
    'hw-goldfont': '/hw-spine/goldfont.fnt',
    'hw-jackpot': '/hw-spine/jackpot.json',
  };
  for (const [alias, src] of Object.entries(ASSETS)) {
    if (!PIXI.Assets.cache.has(alias)) { try { PIXI.Assets.add({ alias, src }); } catch {} }
  }
  registerMarrowAssets(); // once, before the first Spine file loads through Assets
  await PIXI.Assets.load(Object.keys(ASSETS));

  // the source game's anticipation glow FX (sprite frames): a build-up `in`
  // burst that hands off to a sustained `loop` while the last cell spins
  const antSheet = await PIXI.Assets.load<PIXI.Spritesheet>('/hw-sprites/anticipation.json');
  const antFrames = (pre: string) => Object.entries(antSheet.textures).filter(([k]) => k.startsWith(pre)).sort(([a], [b]) => a.localeCompare(b)).map(([, t]) => t);
  const ANT_IN = antFrames('in/'), ANT_LOOP = antFrames('loop/');

  const goldText = (text: string, size: number) => {
    const t = new PIXI.BitmapText({ text, style: { fontFamily: 'GoldDigits', fontSize: size, letterSpacing: -1 } });
    t.anchor.set(0.5);
    return t;
  };

  const SETTLE_SIZE = CELL - 10;
  const SPINE_MAP = { [COIN]: { skeleton: 'hw-jackpot', atlas: 'hw-atlas' } };

  const scaleFor: Record<string, number> = {};
  {
    const probe = MarrowSpine.from({ skeleton: 'hw-jackpot', atlas: 'hw-atlas' });
    probe.play('mini_x', { loop: true });
    probe.update(0);
    const b = probe.getLocalBounds();
    scaleFor[COIN] = (CELL - 6) / Math.max(1, b.width, b.height);
    probe.destroy();
  }

  // The single knob: when capacity - locked === 1, the last spinning cell runs
  // the 'tension' profile (the builder slows it by ~1.1s on top of the base).
  const board = new HoldAndWinBuilder<{ value: number }>()
    .grid(COLS, ROWS)
    .cellSize(CELL, { gap: GAP })
    .symbols((r) => r.register(COIN, GoldCoinSymbol, {
      spineMap: SPINE_MAP, idleAnimation: 'idle', scale: scaleFor[COIN], settleSize: SETTLE_SIZE,
    }))
    .weights({ [COIN]: 1, empty: 3 })
    .respins(4)
    .anticipateWhen(({ locked, capacity }) => capacity - locked === 1)
    .cellChrome((g, size) => {
      g.roundRect(0, 0, size, size, 10)
        .fill({ color: 0xfaf6ef, alpha: 0.6 })
        .stroke({ color: 0xe5dccf, width: 1, alpha: 0.8 });
    })
    .ticker(app.ticker)
    .build();

  const boardW = COLS * CELL + (COLS - 1) * GAP;
  const boardH = ROWS * CELL + (ROWS - 1) * GAP;
  board.container.x = (app.screen.width - boardW) / 2;
  board.container.y = (app.screen.height - boardH) / 2 - 6;
  app.stage.addChild(board.container);

  const hud = readout.plaque({ text: 'Fill the board for the jackpot.', fontSize: 12, align: 'center', anchor: { x: 0.5, y: 0 }, minWidth: boardW });
  hud.position.set(app.screen.width / 2, board.container.y + boardH + 12);
  app.stage.addChild(hud);

  const labels = new PIXI.Container();
  app.stage.addChild(labels);
  const labelAt = new Map<string, PIXI.BitmapText>();
  const abs = (cell: HwCell) => {
    const c = board.cellCenter(cell);
    return { x: board.container.x + c.x, y: board.container.y + c.y };
  };
  const fitGold = (t: PIXI.BitmapText, maxW: number, maxH: number) => {
    if (t.width > 0 && t.height > 0) {
      const k = Math.min(maxW / t.width, maxH / t.height);
      t.style.fontSize = Math.max(8, Math.floor(t.style.fontSize * k));
    }
    return t;
  };
  const paintLabel = (cell: HwCell, value: number) => {
    const k = `${cell.reel},${cell.cell}`;
    labelAt.get(k)?.destroy();
    const p = abs(cell);
    const t = fitGold(goldText(fmt(value), 32), SETTLE_SIZE * 0.84, SETTLE_SIZE * 0.46);
    t.position.set(p.x, p.y);
    labels.addChild(t);
    labelAt.set(k, t);
    return t;
  };

  // the real anticipation glow over the last cell: play `in` once, then hold on `loop`
  let pulse: PIXI.AnimatedSprite | null = null;
  const startPulse = (cell: HwCell) => {
    stopPulse();
    const p = abs(cell);
    pulse = new PIXI.AnimatedSprite(ANT_IN.length ? ANT_IN : ANT_LOOP);
    pulse.anchor.set(0.5);
    pulse.position.set(p.x, p.y);
    pulse.width = pulse.height = CELL * 1.9; // the glow spills past the cell
    pulse.blendMode = 'add';                 // additive: reads as a glow, not a sticker
    pulse.animationSpeed = 0.5;
    pulse.loop = false;
    pulse.onComplete = () => { if (pulse && ANT_LOOP.length) { pulse.textures = ANT_LOOP; pulse.loop = true; pulse.play(); } };
    app.stage.addChild(pulse);
    pulse.play();
  };
  const stopPulse = () => { if (pulse) { try { pulse.destroy(); } catch {} pulse = null; } };

  board.events.on('respin:start', ({ spinning }) => {
    if (board.capacity - board.lockedCoins.length === 1 && spinning.length === 1) {
      hud.text = '1 to fill, anticipation!';
      startPulse(spinning[0]);
    } else {
      hud.text = `respin, held ${board.lockedCoins.length} of ${board.capacity}`;
    }
  });
  board.events.on('coin:locked', ({ coin }) => { paintLabel(coin.cell, coin.data?.value ?? 0); });
  board.events.on('cell:landed', () => { stopPulse(); });

  // Scripted fill: seed two, then land coins until a single empty cell remains,
  // then land into it under anticipation. A real server decides each round.
  const SEED = [
    { cell: { reel: 0, cell: 0 }, id: COIN, data: { value: 5 } },
    { cell: { reel: 3, cell: 2 }, id: COIN, data: { value: 10 } },
  ];
  const FILL = [
    [{ reel: 1, cell: 0 }, { reel: 2, cell: 0 }, { reel: 3, cell: 0 }],
    [{ reel: 0, cell: 1 }, { reel: 1, cell: 1 }, { reel: 2, cell: 1 }, { reel: 3, cell: 1 }],
    [{ reel: 0, cell: 2 }, { reel: 1, cell: 2 }],
    [{ reel: 2, cell: 2 }], // the last cell - lands under anticipation
  ];
  const val = () => [5, 10, 15, 25][Math.floor(Math.random() * 4)];

  let busy = false;
  boardSounds(board);
  tapToSpin(app, {
    spin: async () => {
      if (busy) return;
      busy = true;
      for (const t of labelAt.values()) t.destroy();
      labelAt.clear();
      board.reset();
      board.enter(SEED);
      for (const coin of SEED) paintLabel(coin.cell, coin.data.value);
      await sleep(300);

      for (const cells of FILL) {
        const hits = cells.map((cell) => ({ cell, id: COIN, data: { value: val() } }));
        const result = await board.respin(hits);
        await sleep(350);
        if (result.done) break;
      }
      stopPulse();
      hud.text = board.isFull
        ? 'Board full, jackpot.'
        : 'Feature over.';
      busy = false;
    },
  });
  return {
    board,
    cleanup: () => { stopPulse(); for (const t of labelAt.values()) { try { t.destroy(); } catch {} } labelAt.clear(); try { hud.destroy({ children: true }); labels.destroy(); } catch {} board.destroy(); },
  };
}
