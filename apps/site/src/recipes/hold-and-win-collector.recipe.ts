import * as PIXI from 'pixi.js';
import { gsap } from 'gsap';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';
import { HoldAndWinBuilder } from 'pixi-reels';
import type { HwCell, HwCoin } from 'pixi-reels';
import { SpineReelSymbol } from 'pixi-reels/spine';
import { readout, tapToSpin } from '@pixi-reels/kit';
import { bezierFly, coinWaves, GoldCoinSymbol } from '@pixi-reels/kit/spine';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { boardSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Hold & Win: collector + flight choreography',
  topic: 'hold-and-win',
  tags: ['hold-and-win', 'coins', 'collector', 'respin', 'spine', 'horizontal', 'reverse', 'orientation', 'rectangular', 'clovers'],
  height: 420,
  needs: ['hw-spine'],
} as const satisfies RecipeMeta;

// Collector demo. The board starts holding three 5.00 coins. Spin one:
// every free cell respins and a 10.00 lands. Spin again: a collector orb
// lands, and a clone of each coin's VALUE flies into it along a bezier
// arc, ticking the collector's total up on every arrival. The next press
// resets the board back to the opening state with a column-wave sweep.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const COLS = 5, ROWS = 3, CELL = 72, GAP = 6;
  const COIN = 'coin';
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const fmt = (v: number) => v.toFixed(2);

  // -- Spine assets (idempotent across recipe remounts) --
  const ASSETS = {
    'hw-atlas': '/hw-spine/skeletons.atlas',
    'hw-goldfont': '/hw-spine/goldfont.fnt',
    'hw-jackpot': '/hw-spine/jackpot.json',
    'hw-collector': '/hw-spine/collector.json',
  };
  for (const [alias, src] of Object.entries(ASSETS)) {
    if (!PIXI.Assets.cache.has(alias)) {
      try { PIXI.Assets.add({ alias, src }); } catch {}
    }
  }
  registerMarrowAssets(); // once, before the first Spine file loads through Assets
  await PIXI.Assets.load(Object.keys(ASSETS));

  const goldText = (text: string, size: number) => {
    const t = new PIXI.BitmapText({ text, style: { fontFamily: 'GoldDigits', fontSize: size, letterSpacing: -1 } });
    t.anchor.set(0.5);
    return t;
  };

  const SETTLE_SIZE = CELL - 10;
  const SPINE_MAP = {
    [COIN]: { skeleton: 'hw-jackpot', atlas: 'hw-atlas' },
    collector: { skeleton: 'hw-collector', atlas: 'hw-atlas' },
  };

  // fit scales: gold coin at the clean mini_x pose, collector at its idle
  const scaleFor: Record<string, number> = {};
  {
    const coinProbe = MarrowSpine.from({ skeleton: 'hw-jackpot', atlas: 'hw-atlas' });
    coinProbe.play('mini_x', { loop: true });
    coinProbe.update(0);
    let b = coinProbe.getLocalBounds();
    scaleFor[COIN] = (CELL - 6) / Math.max(1, b.width, b.height);
    coinProbe.destroy();

    const orbProbe = MarrowSpine.from({ skeleton: 'hw-collector', atlas: 'hw-atlas' });
    if (orbProbe.info.animations.some((a) => a.name === 'idle_counter')) orbProbe.play('idle_counter', { loop: true });
    orbProbe.update(0);
    b = orbProbe.getLocalBounds();
    scaleFor.collector = (CELL + 6) / Math.max(1, b.width, b.height); // the orb may breathe past the cell
    orbProbe.destroy();
  }

  // -- board --
  const board = new HoldAndWinBuilder<{ value?: number; collector?: boolean }>()
    .grid(COLS, ROWS)
    .cellSize(CELL, { gap: GAP })
    .symbols((r) => {
      r.register(COIN, GoldCoinSymbol, {
        spineMap: SPINE_MAP,
        idleAnimation: 'idle',
        scale: scaleFor[COIN],
        settleSize: SETTLE_SIZE,
      });
      r.register('collector', SpineReelSymbol, {
        spineMap: SPINE_MAP,
        idleAnimation: 'idle_counter',
        winAnimation: 'win',
        landingAnimation: 'fall',
        autoPlayLanding: true,
        scale: scaleFor.collector,
      });
    })
    .weights({ [COIN]: 1, empty: 3, collector: 0 })
    .symbolData({ collector: { unmask: true } }) // its reactions breathe past the cell
    .respins(3)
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
  board.container.y = 64;
  app.stage.addChild(board.container);

  const hud = readout.plaque({ text: 'The collector gathers values as the coins fly in.', fontSize: 12, align: 'center', anchor: { x: 0.5, y: 0 }, minWidth: boardW });
  hud.position.set(app.screen.width / 2, board.container.y + boardH + 14);
  app.stage.addChild(hud);

  // -- value labels + the collector's running total, all event-driven --
  const labels = new PIXI.Container();
  app.stage.addChild(labels);
  const labelAt = new Map();
  const abs = (cell: HwCell) => {
    const c = board.cellCenter(cell);
    return { x: board.container.x + c.x, y: board.container.y + c.y };
  };
  // Fit by font size (not scale) so scale-pop tweens stay correct: the
  // amount spans the coin face like the source game.
  const fitGold = (t: PIXI.BitmapText, maxW: number, maxH: number) => {
    if (t.width > 0 && t.height > 0) {
      const k = Math.min(maxW / t.width, maxH / t.height);
      t.style.fontSize = Math.max(8, Math.floor(t.style.fontSize * k));
    }
    return t;
  };
  const paintLabel = (coin: HwCoin<{ value?: number; collector?: boolean }>) => {
    const p = abs(coin.cell);
    const t = fitGold(goldText(fmt(coin.data?.value ?? 0), 32), SETTLE_SIZE * 0.84, SETTLE_SIZE * 0.46);
    t.position.set(p.x, p.y);
    labels.addChild(t);
    labelAt.set(`${coin.cell.reel},${coin.cell.cell}`, t);
    return t;
  };

  const pendingFx: Promise<unknown>[] = [];
  let sumText: PIXI.BitmapText | null = null;
  board.events.on('coin:locked', ({ coin }) => {
    if (coin.data?.collector) {
      // the orb's own total, born at 0.00
      sumText = fitGold(goldText('0.00', 32), SETTLE_SIZE * 0.8, SETTLE_SIZE * 0.42);
      const p = abs(coin.cell);
      sumText.position.set(p.x, p.y);
      labels.addChild(sumText);
      pendingFx.push(sleep(650)); // let the fall + activation read
      return;
    }
    paintLabel(coin);
    pendingFx.push(sleep(450)); // lock flourish
  });
  board.events.on('coin:released', ({ coin }) => {
    const k = `${coin.cell.reel},${coin.cell.cell}`;
    labelAt.get(k)?.destroy();
    labelAt.delete(k);
  });

  // -- scripted scenario --
  const SEED = [
    { cell: { reel: 0, cell: 1 }, id: COIN, data: { value: 5 } },
    { cell: { reel: 2, cell: 2 }, id: COIN, data: { value: 5 } },
    { cell: { reel: 4, cell: 0 }, id: COIN, data: { value: 5 } },
  ];
  const HIT_TEN = [{ cell: { reel: 3, cell: 1 }, id: COIN, data: { value: 10 } }];
  const HIT_COLLECTOR = [{ cell: { reel: 1, cell: 1 }, id: 'collector', data: { collector: true } }];

  const seedBoard = () => {
    board.enter(SEED);
    for (const coin of SEED) paintLabel(coin);
  };
  seedBoard(); // the opening state: three 5.00 coins before any spin

  // -- the collect moment: VALUE CLONES fly into the orb over bezier arcs --
  const flyers = new Set<PIXI.BitmapText>();
  async function collectIntoOrb() {
    const orbCell = HIT_COLLECTOR[0].cell;
    const target = abs(orbCell);
    const valueCoins = board.lockedCoins.filter((c) => !c.data?.collector);
    let sum = 0;
    for (const wave of coinWaves(valueCoins, 'sequence')) {
      await Promise.all(wave.map((coin) => {
        const from = abs(coin.cell);
        const clone = fitGold(goldText(fmt(coin.data!.value!), 32), SETTLE_SIZE * 0.84, SETTLE_SIZE * 0.46); // the value itself flies
        clone.position.set(from.x, from.y);
        app.stage.addChild(clone);
        flyers.add(clone);
        return bezierFly(clone, from, target, {
          tweens: board.clock.tweens,
          lean: 'up',
          curvature: 0.4,
          arriveScale: 0.45,
          duration: 0.55,
        }).then(() => {
          flyers.delete(clone);
          try { clone.destroy(); } catch {}
          sum += coin.data!.value!;
          if (sumText) {
            sumText.text = fmt(sum);
            sumText.style.fontSize = 32; // refit: the digit count grows
            fitGold(sumText, SETTLE_SIZE * 0.8, SETTLE_SIZE * 0.42);
            gsap.fromTo(sumText.scale, { x: 1.45, y: 1.45 }, { x: 1, y: 1, duration: 0.22, ease: 'power2.out' });
          }
        });
      }));
      await sleep(90);
    }
    void board.symbolAt(orbCell).playWin(); // the orb celebrates once the sweep is in; calling it per-arrival restarts 'win' before it can play through
    await sleep(500);
  }

  // -- the slick reset: column-wave sweep out, reseed, pop back in --
  async function slickReset() {
    const sweep = coinWaves(board.lockedCoins, 'by-reel');
    for (const wave of sweep) {
      wave.forEach((coin) => {
        const k = `${coin.cell.reel},${coin.cell.cell}`;
        const label = labelAt.get(k);
        if (label) gsap.to(label.scale, { x: 0, y: 0, duration: 0.16, ease: 'back.in(2)' });
      });
      await sleep(70);
    }
    if (sumText) gsap.to(sumText.scale, { x: 0, y: 0, duration: 0.16, ease: 'back.in(2)' });
    await new Promise((res) => gsap.to(board.container, { alpha: 0, duration: 0.22, ease: 'power2.in', onComplete: res }));

    for (const t of labelAt.values()) { try { gsap.killTweensOf(t.scale); } catch {} t.destroy(); }
    labelAt.clear();
    if (sumText) { try { gsap.killTweensOf(sumText.scale); sumText.destroy(); } catch {} sumText = null; }
    pendingFx.length = 0;
    board.reset();
    seedBoard();

    // pop back: board fades in, labels arrive in a column wave
    for (const t of labelAt.values()) t.scale.set(0);
    gsap.to(board.container, { alpha: 1, duration: 0.25, ease: 'power2.out' });
    for (const wave of coinWaves(SEED, 'by-reel')) {
      wave.forEach((coin) => {
        const label = labelAt.get(`${coin.cell.reel},${coin.cell.cell}`);
        if (label) gsap.to(label.scale, { x: 1, y: 1, duration: 0.28, ease: 'back.out(2.5)' });
      });
      await sleep(80);
    }
  }

  let phase = 'ready'; // ready -> done -> (reset) -> ready

  boardSounds(board);
  tapToSpin(app, {
    spin: async () => {
      if (phase === 'done') {
        await slickReset();
        phase = 'ready';
        hud.text = 'The collector gathers values as the coins fly in.';
        return;
      }
      phase = 'running';
      hud.text = 'Respin, held cells stay';
      await board.respin(HIT_TEN);            // free cells spin, a 10.00 lands
      await Promise.all(pendingFx.splice(0)); // no new spin while coins animate
      await sleep(350);

      hud.text = 'collector incoming';
      await board.respin(HIT_COLLECTOR);      // free cells spin, the orb lands
      await Promise.all(pendingFx.splice(0));
      await sleep(250);

      hud.text = 'collecting';
      await collectIntoOrb();
      phase = 'done';
      hud.text = 'Collected 25.00.';
    },
  });
  return {
    board,
    cleanup: () => {
      for (const f of flyers) { try { board.clock.tweens.killTweensOf(f); f.destroy(); } catch {} }
      flyers.clear();
      for (const t of labelAt.values()) { try { gsap.killTweensOf(t.scale); t.destroy(); } catch {} }
      labelAt.clear();
      if (sumText) { try { gsap.killTweensOf(sumText.scale); sumText.destroy(); } catch {} }
      pendingFx.length = 0;
      try { gsap.killTweensOf(board.container); } catch {}
      try { hud.destroy({ children: true }); labels.destroy(); } catch {}
      board.destroy();
    },
  };
}
