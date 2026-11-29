import * as PIXI from 'pixi.js';
import { MarrowSpine, registerMarrowAssets } from 'pixi-marrow';
import { CARD_DECK, ReelSetBuilder, SpeedPresets, SpinTextureCache, StaticSpinSymbol } from 'pixi-reels';
import { GoldCoinSymbol } from '@pixi-reels/kit/spine';
import { tapToSpin, StickerSymbol, createAssets } from '@pixi-reels/kit';
import type { RecipeContext, RecipeMeta, RecipeResult } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';

export const meta = {
  title: 'Multiplier wild',
  topic: 'wilds-and-pins',
  tags: ['wild', 'sticky', 'multiplier', 'mystery', 'respin', 'cell-pin', 'horizontal', 'reverse', 'orientation'],
  height: 300,
  needs: ['hw-sprites', 'hw-spine', 'generic-symbols'],
} as const satisfies RecipeMeta;

// Multiplier wild. the wild carries a per-instance multiplier value.
//
// The wild is a production Spine gold coin (GoldCoinSymbol); the multiplier
// (`wild_x2` / `wild_x3` / `wild_x5`) is encoded in the symbol id and shown
// as a ×N badge on the coin face. CellPin's `payload` field also carries the
// numeric multiplier so game-layer win evaluation can read it without parsing
// the id. Filler cards stay rectangular (they're playing-card themed).
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { textures } = await createAssets().genericSymbols();
  // The reels spin a baked motion blur of each sticker: one cache per set, filled on the first spin.
  const cache = new SpinTextureCache({ renderer: app.renderer });
  const FILLER = ['7', '8', '10', 'Q'];
  const COLS = 5, ROWS = 3, SIZE = 90;
  const MULTIPLIERS = [2, 3, 5];
  const STICKY_TURNS = 3;
  const wildId = (m: number) => `wild_x${m}`;

  // the shared Spine coin
  const ASSETS = { 'hw-atlas': '/hw-spine/skeletons.atlas', 'hw-jackpot': '/hw-spine/jackpot.json' };
  for (const [alias, src] of Object.entries(ASSETS)) {
    if (!PIXI.Assets.cache.has(alias)) { try { PIXI.Assets.add({ alias, src }); } catch {} }
  }
  registerMarrowAssets(); // once, before the first Spine file loads through Assets
  await PIXI.Assets.load(Object.keys(ASSETS));
  await PIXI.Assets.load('/hw-sprites/hwfont-mult.fnt'); // the game's ×N multiplier bitmap font
  const SPINE_MAP = Object.fromEntries(MULTIPLIERS.map((m) => [wildId(m), { skeleton: 'hw-jackpot', atlas: 'hw-atlas' }]));
  const probe = MarrowSpine.from({ skeleton: 'hw-jackpot', atlas: 'hw-atlas' });
  probe.play('mini_x', { loop: true });
  probe.update(0);
  const pb = probe.getLocalBounds();
  const COIN_SCALE = (SIZE - 8) / Math.max(1, pb.width, pb.height);
  probe.destroy();

  const reelSet = new ReelSetBuilder()
    .reels(COLS)
    .visibleCells(ROWS)
    .symbolSize(SIZE, SIZE)
    .symbolGap(4, 4)
    .symbols((r) => {
      for (const sym of CARD_DECK) {
        r.register(sym.id, StaticSpinSymbol, { createInner: () => new StickerSymbol({ textures }), cache, blurRampMs: 140 });
      }
      for (const m of MULTIPLIERS) {
        r.register(wildId(m), GoldCoinSymbol, { spineMap: SPINE_MAP, idleAnimation: 'idle', scale: COIN_SCALE, settleSize: SIZE - 10 });
      }
    })
    .weights({
      '7': 22,
      '8': 22,
      '10': 18,
      Q: 18,
      // Wilds land via scripted arrivals only. omit from weights to keep
      // them off the random strip.
    })
    .speed('normal', SpeedPresets.NORMAL)
    .speed('turbo', SpeedPresets.TURBO)
    .ticker(app.ticker)
    .build();

  // ── ×N badges over pinned wilds ───────────────────────────────────────────
  const badges = new PIXI.Container();
  reelSet.addChild(badges);
  const badgeAt = new Map();
  const drawBadge = (reel: number, cell: number, mult: number) => {
    const key = `${reel},${cell}`;
    badgeAt.get(key)?.destroy();
    const b = reelSet.getCellBounds(reel, cell);
    const t = new PIXI.BitmapText({ text: `${mult}x`, style: { fontFamily: 'DiamondMult', fontSize: 56 } });
    t.anchor.set(0.5);
    if (t.width > 0) t.scale.set(Math.min((SIZE * 0.7) / t.width, (SIZE * 0.45) / t.height, 1));
    t.position.set(b.x + b.width / 2, b.y + b.height / 2); // centered on the wild
    badges.addChild(t);
    badgeAt.set(key, t);
  };
  const clearBadge = (reel: number, cell: number) => { const k = `${reel},${cell}`; badgeAt.get(k)?.destroy(); badgeAt.delete(k); };

  // ── Pin wilds with their multiplier on land ───────────────────────────────
  reelSet.events.on('spin:allLanded', ({ symbols }) => {
    for (let c = 0; c < symbols.length; c++) {
      for (let r = 0; r < symbols[c].length; r++) {
        const id = symbols[c][r];
        if (!id?.startsWith?.('wild_x')) continue;
        if (reelSet.getPin(c, r)) continue;
        const multiplier = Number(id.slice('wild_x'.length));
        reelSet.pin(c, r, id, { turns: STICKY_TURNS, payload: { multiplier } });
        drawBadge(c, r, multiplier);
      }
    }
  });
  reelSet.events.on('pin:expired', (pin) => { if (pin?.symbolId?.startsWith?.('wild_x')) clearBadge(pin.reel, pin.cell); });

  // Scripted arrivals - one of each multiplier rung across the demo loop.
  const arrivals = [
    { reel: 1, cell: 1, mult: 2 },
    { reel: 3, cell: 0, mult: 3 },
    { reel: 2, cell: 2, mult: 5 },
  ];
  let spinCount = 0;

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () => {
      const idx = spinCount % arrivals.length;
      const grid = Array.from({ length: COLS }, () =>
        Array.from({ length: ROWS }, () => FILLER[Math.floor(Math.random() * FILLER.length)]),
      );
      const next = arrivals[idx];
      grid[next.reel][next.cell] = wildId(next.mult);
      spinCount++;
      return grid;
    },
  });
  return {
    reelSet,
    cleanup: () => { for (const t of badgeAt.values()) { try { t.destroy(); } catch {} } },
  };
}
