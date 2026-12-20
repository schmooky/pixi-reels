/**
 * The scenes that behave differently on PixiJS's Canvas renderer, on one page.
 *
 * `?renderer=canvas|webgl|webgpu` picks the renderer (default `canvas`), so
 * the same page run twice is the side-by-side: standard spin with
 * anticipation, snapshot spin with baked motion blur, a cascade, a warped
 * drum (and one that travels sideways), a per-symbol curve, and a board of
 * cells that dims its symbols.
 * `?scene=<name>` shows one scene alone, which is what the frame timing in
 * `window.__CANVAS` is for; `?resolution=2` renders at two device pixels per
 * unit.
 *
 * Every scene but `sticker` draws `CardSymbol` (Graphics and Text) and loads
 * no image. `sticker` is the kit's `StickerSymbol` on the generic art: a
 * nine-slice frame, an additive flash and a sprite-masked shine on a win.
 */
import { Application, Container, Rectangle, Text, type Texture, UPDATE_PRIORITY } from 'pixi.js';
import { gsap } from 'gsap';
import {
  BoardGrid,
  CARD_DECK,
  CardSymbol,
  ReelSetBuilder,
  SpeedPresets,
  SpinTextureCache,
  SpriteSymbol,
  StaticSpinSymbol,
  enableDebug,
  type ReelSet,
} from 'pixi-reels';
import { StickerSymbol, createAssets } from '@pixi-reels/kit';

const REELS = 5;
const CELLS = 3;
const CELL = 84;
const GAP = 4;
const IDS = CARD_DECK.map((card) => card.id);

type Preference = 'canvas' | 'webgl' | 'webgpu';
interface Scene {
  name: string;
  view: Container;
  set?: ReelSet;
  /** One round. Resolves when the scene is at rest again. */
  play(): Promise<void>;
  /** The scene's spin-texture cache, for reading a baked texture back. */
  cache?: SpinTextureCache;
}

const params = new URLSearchParams(location.search);
const preference = (params.get('renderer') ?? 'canvas') as Preference;
const only = params.get('scene');
const resolution = Number(params.get('resolution') ?? 1);

const pick = (): string => IDS[Math.floor(Math.random() * IDS.length)];
const randomGrid = (): string[][] =>
  Array.from({ length: REELS }, () => Array.from({ length: CELLS }, pick));
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function base(app: Application): ReelSetBuilder {
  return new ReelSetBuilder()
    .reels(REELS)
    .visibleCells(CELLS)
    .symbolSize(CELL, CELL)
    .symbolGap(GAP, GAP)
    .weights(Object.fromEntries(IDS.map((id) => [id, 10])))
    .speed('normal', SpeedPresets.NORMAL)
    .ticker(app.ticker);
}

const cards = (r: { register: (id: string, cls: typeof CardSymbol, opts: unknown) => void }): void => {
  for (const card of CARD_DECK) r.register(card.id, CardSymbol, card);
};

async function spinTo(set: ReelSet, anticipate?: number[]): Promise<void> {
  const round = set.spin();
  await wait(220);
  if (anticipate) set.setAnticipation(anticipate);
  set.setResult(randomGrid().map((visible) => ({ visible })));
  await round;
}

/** Plain strip spin; the last two reels tease. Sprites, Graphics, Text, the mask. */
function standard(app: Application): Scene {
  const set = base(app).symbols(cards).build();
  set.speed.addProfile('tease', { ...SpeedPresets.NORMAL, anticipationDelay: 900 });
  set.setSpeed('tease');
  return { name: 'standard', view: set, set, play: () => spinTo(set, [3, 4]) };
}

/** Snapshot spin: each card is captured once and spun as a baked motion-blur texture. */
function blur(app: Application): Scene {
  const cache = new SpinTextureCache({ renderer: app.renderer });
  const set = base(app)
    .symbols((r) => {
      for (const card of CARD_DECK) {
        r.register(card.id, StaticSpinSymbol, {
          createInner: () => new CardSymbol(card),
          cache,
          blurRampMs: 140,
        });
      }
    })
    .build();
  return { name: 'blur', view: set, set, cache, play: () => spinTo(set) };
}

/** A tumble: land a row of three, destroy it, let the column fall and refill. */
function cascade(app: Application): Scene {
  const HIT = '10';
  const other = (): string => {
    let id = pick();
    while (id === HIT) id = pick();
    return id;
  };
  const set = base(app)
    .symbols(cards)
    .tumble({
      fall: { duration: 283, ease: 'power3.in', cellStagger: 67 },
      dropIn: { duration: 450, ease: 'power2.in', cellStagger: 67, distance: 'perHole' },
    })
    .build();
  const play = async (): Promise<void> => {
    const landing = Array.from({ length: REELS }, (_, reel) =>
      Array.from({ length: CELLS }, (_, cell) => (cell === 1 && reel < 3 ? HIT : other())),
    );
    const round = set.spin();
    await wait(220);
    set.setResult(landing.map((visible) => ({ visible })));
    await round;
    let detected = false;
    await set.runCascade({
      detectWinners: () => {
        if (detected) return [];
        detected = true;
        return [0, 1, 2].map((reel) => ({ reel, cell: 1 }));
      },
      nextGrid: (previous, winners) => {
        const next = previous.map((reel) => [...reel]);
        for (const winner of winners) {
          for (let cell = winner.cell; cell > 0; cell--) next[winner.reel][cell] = next[winner.reel][cell - 1];
          next[winner.reel][0] = other();
        }
        return next.map((visible) => ({ visible }));
      },
      pauseAfterDestroyMs: 200,
    });
  };
  return { name: 'cascade', view: set, set, play };
}

/** `curveMode('warp')`: a mesh on WebGL / WebGPU, bands on a 2D canvas on Canvas. */
function warp(app: Application): Scene {
  const set = base(app)
    .symbols(cards)
    .bufferSymbols(2)
    .curve(0.5)
    .curveFocus('set-lean')
    .curveMode('warp')
    .renderer(app.renderer)
    .build();
  return { name: 'warp', view: set, set, play: () => spinTo(set) };
}

/** The same warp on reels that travel sideways: the bands are columns, not rows. */
function warpSideways(app: Application): Scene {
  const set = base(app)
    .reels(3)
    .visibleCells(5)
    .orientation('horizontal')
    .symbols(cards)
    .bufferSymbols(2)
    .curve(0.5)
    .curveFocus('set-lean')
    .curveMode('warp')
    .renderer(app.renderer)
    .build();
  const play = async (): Promise<void> => {
    const round = set.spin();
    await wait(220);
    set.setResult(Array.from({ length: 3 }, () => ({ visible: Array.from({ length: 5 }, pick) })));
    await round;
  };
  return { name: 'warp-sideways', view: set, set, play };
}

/**
 * The per-symbol curve, on sprites whose texture owns its whole source: the
 * one case that takes the perspective mesh on WebGL / WebGPU. Canvas has no
 * mesh, so the builder is told the renderer and fits each cell with a scale.
 */
function curved(app: Application): Scene {
  const textures: Record<string, Texture> = {};
  for (const card of CARD_DECK) {
    const symbol = new CardSymbol(card);
    symbol.activate(card.id);
    symbol.resize(CELL, CELL);
    textures[card.id] = app.renderer.generateTexture({
      target: symbol.view,
      frame: new Rectangle(0, 0, CELL, CELL),
    });
    symbol.destroy();
  }
  const set = base(app)
    .symbols((r) => {
      for (const id of IDS) r.register(id, SpriteSymbol, { textures, anchor: { x: 0, y: 0 } });
    })
    .bufferSymbols(2)
    .curve(0.5)
    .renderer(app.renderer)
    .build();
  return { name: 'curve', view: set, set, play: () => spinTo(set) };
}

/**
 * The kit's sticker symbols, then a spotlight on the middle row: the dim
 * overlay, symbols lifted above the mask, and the sticker's own win motion.
 */
async function sticker(app: Application): Promise<Scene> {
  const { textures, frames } = await createAssets().genericSymbols();
  const set = base(app)
    .symbols((r) => {
      for (const id of IDS) r.register(id, StickerSymbol, { textures, frames });
    })
    .build();
  const play = async (): Promise<void> => {
    await spinTo(set);
    const row = Array.from({ length: REELS }, (_, reelIndex) => ({ reelIndex, cellIndex: 1 }));
    await set.spotlight.show(row, { dimAmount: 0.7, playWinAnimation: true });
    await wait(350);
    set.spotlight.hide();
  };
  return { name: 'sticker', view: set, set, play };
}

/** A board of one-cell reel sets: a mask per cell, render layers, and a symbol dim. */
function board(app: Application): Scene & { dim(): void } {
  const grid = new BoardGrid({
    cols: 5,
    rows: 3,
    cellSize: CELL,
    gap: GAP,
    symbols: cards,
    weights: Object.fromEntries(IDS.map((id) => [id, 10])),
    ticker: app.ticker,
  });
  for (const cell of grid.cells()) grid.place(cell, pick());
  let release: (() => void) | null = null;
  const dim = (): void => {
    if (release) {
      release();
      release = null;
      return;
    }
    release = grid.dimSymbols({ except: [{ reel: 2, cell: 1 }], amount: 0.65, fade: 400 });
  };
  const play = async (): Promise<void> => {
    await grid.spinCells(grid.cells().map((cell) => ({ cell, id: pick() })));
  };
  return { name: 'board', view: grid.container, play, dim };
}

async function main(): Promise<void> {
  const app = new Application();
  await app.init({
    background: 0x12121f,
    resizeTo: window,
    antialias: true,
    preference,
    resolution,
    autoDensity: true,
  });
  document.body.appendChild(app.canvas);
  // The engine's tweens run on each set's ticker; this drives the kit symbols'
  // own gsap tweens off the same ticker.
  gsap.ticker.remove(gsap.updateRoot);
  app.ticker.add((t) => gsap.updateRoot(t.lastTime / 1000));

  const boardScene = board(app);
  const all: Scene[] = [
    standard(app),
    blur(app),
    cascade(app),
    warp(app),
    warpSideways(app),
    curved(app),
    boardScene,
    await sticker(app),
  ];
  const scenes = only && only !== 'all' ? all.filter((scene) => scene.name === only) : all;
  if (scenes.length === 0) throw new Error(`?scene=${only}: expected one of ${all.map((s) => s.name).join(', ')}.`);

  const root = new Container();
  app.stage.addChild(root);
  const boardW = REELS * CELL + (REELS - 1) * GAP;
  const boardH = CELLS * CELL + (CELLS - 1) * GAP;
  const colW = boardW + 48;
  const rowH = boardH + 70;
  const columns = Math.min(3, scenes.length);
  scenes.forEach((scene, i) => {
    const slot = new Container();
    const label = new Text({
      text: scene.name,
      style: { fontFamily: 'monospace', fontSize: 13, fill: 0x9f9fc0 },
    });
    label.y = -22;
    slot.addChild(label, scene.view);
    slot.x = (i % columns) * colW;
    slot.y = Math.floor(i / columns) * rowH + 28;
    root.addChild(slot);
    if (scene.set) enableDebug(scene.set);
  });
  const layout = (): void => {
    const w = colW * columns - 48;
    const h = rowH * Math.ceil(scenes.length / columns);
    const scale = Math.min(1, (app.screen.width - 32) / w, (app.screen.height - 90) / h);
    root.scale.set(scale);
    root.x = Math.round((app.screen.width - w * scale) / 2);
    root.y = Math.round((app.screen.height - 60 - h * scale) / 2);
  };
  layout();
  app.renderer.on('resize', layout);

  // Frame cost: the time from the first ticker listener of a frame to the
  // last, which brackets the engine's update and PixiJS's render. It is CPU
  // time on the main thread; what the GPU or the browser's canvas raster does
  // afterwards shows up in `interval` (frame to frame), not here.
  const frames: { cost: number; interval: number }[] = [];
  let recording = false;
  let started = 0;
  let previous = 0;
  app.ticker.add(() => { started = performance.now(); }, undefined, UPDATE_PRIORITY.INTERACTION + 1);
  app.ticker.add(() => {
    const now = performance.now();
    if (recording && previous > 0) frames.push({ cost: now - started, interval: now - previous });
    previous = now;
  }, undefined, UPDATE_PRIORITY.UTILITY - 1);

  const summary = (values: number[]): { mean: number; p95: number; max: number } => {
    const sorted = [...values].sort((a, b) => a - b);
    const mean = sorted.reduce((sum, v) => sum + v, 0) / Math.max(1, sorted.length);
    return {
      mean: +mean.toFixed(3),
      p95: +(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(3),
      max: +(sorted[sorted.length - 1] ?? 0).toFixed(3),
    };
  };

  let busy = false;
  const play = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await Promise.all(scenes.map((scene) => scene.play()));
    } finally {
      busy = false;
    }
  };
  /** Play `rounds` rounds and report the frame cost over them. */
  const measure = async (rounds = 5): Promise<unknown> => {
    frames.length = 0;
    previous = 0;
    recording = true;
    for (let i = 0; i < rounds; i++) await play();
    recording = false;
    return {
      renderer: app.renderer.name,
      scenes: scenes.map((scene) => scene.name),
      frames: frames.length,
      cost: summary(frames.map((frame) => frame.cost)),
      interval: summary(frames.map((frame) => frame.interval)),
    };
  };

  const spin = document.getElementById('spin') as HTMLButtonElement;
  spin.addEventListener('click', () => {
    spin.disabled = true;
    void play().finally(() => { spin.disabled = false; });
  });
  (document.getElementById('dim') as HTMLButtonElement).addEventListener('click', () => boardScene.dim());
  (document.getElementById('info') as HTMLSpanElement).textContent =
    `${app.renderer.name} renderer, resolution ${app.renderer.resolution}`;

  (window as unknown as { __CANVAS: unknown }).__CANVAS = {
    app,
    scenes,
    play,
    measure,
    dim: () => boardScene.dim(),
    rendererName: app.renderer.name,
    isBusy: () => busy,
  };
}

void main().catch((error) => {
  (window as unknown as { __CANVAS_ERROR: unknown }).__CANVAS_ERROR = String(error?.stack ?? error);
  throw error;
});
