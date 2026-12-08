import * as PIXI from 'pixi.js';
import { ReelSetBuilder, SpeedPresets } from 'pixi-reels';
import type { Cell } from 'pixi-reels';
import type { DebugPlaque } from 'pixi-reels/debug';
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
  title: 'Cluster pays',
  topic: 'cascade',
  tags: ['cascade', 'tumble', 'refill', 'anticipation', 'spine', 'thunderkick', 'horizontal', 'reverse', 'orientation', 'gravity'],
  height: 440,
  needs: ['generic-symbols'],
} as const satisfies RecipeMeta;

// CLUSTER PAYS on a 7x7 board. A win is 5 or more of the same symbol joined
// edge to edge (up, down, left, right; diagonals do not count), anywhere on
// the board. Every cluster on the board pays at once and every one of its
// cells bursts; survivors fall, new symbols drop in, and the board is read
// again until no cluster is left.
//
// `runCascade` owns that loop. The game rules are the two callbacks:
// `detectWinners` flood-fills the grid for clusters, `nextGrid` packs the
// survivors of each reel against the bottom and puts the new symbols on top.
// Both stand in for the server here.
export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  const { textures } = await createAssets().genericSymbols();
  const REELS = 7, ROWS = 7, SIZE = 52, GAP = 4;
  const MIN_CLUSTER = 5;
  // Lows common, highs rare: a board of six symbols with these weights
  // lands a cluster about every other spin on its own.
  const W: Record<string, number> = { '10': 10, J: 10, Q: 9, '9': 7, '8': 6, '7': 5 };
  const IDS = Object.keys(W);
  // A spin with no cluster of its own gets one planted this often, so the demo
  // has something to show on most taps.
  const PLANT = 0.6;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const BOARD = REELS * (SIZE + GAP) - GAP;
  const hue = (id: string) => GENERIC_HUES[GENERIC_ALIASES[id]];

  interface Cluster { id: string; cells: Cell[] }

  // --- Win math, standing in for the server --------------------------------

  // Flood fill: every cell not yet visited starts a cluster of its own id,
  // which grows through its four neighbours while they show the same id.
  function findClusters(grid: string[][]): Cluster[] {
    const seen = grid.map((column) => column.map(() => false));
    const clusters: Cluster[] = [];
    for (let reel = 0; reel < grid.length; reel++) {
      for (let cell = 0; cell < grid[reel].length; cell++) {
        if (seen[reel][cell]) continue;
        const id = grid[reel][cell];
        const cells: Cell[] = [];
        const stack: Cell[] = [{ reel, cell }];
        seen[reel][cell] = true;
        while (stack.length > 0) {
          const at = stack.pop()!;
          cells.push(at);
          for (const [dr, dc] of DIRS) {
            const r = at.reel + dr, c = at.cell + dc;
            if (r < 0 || r >= grid.length || c < 0 || c >= grid[r].length) continue;
            if (seen[r][c] || grid[r][c] !== id) continue;
            seen[r][c] = true;
            stack.push({ reel: r, cell: c });
          }
        }
        if (cells.length >= MIN_CLUSTER) clusters.push({ id, cells });
      }
    }
    return clusters;
  }

  // Grow a blob of 5 to 7 cells from a random start, one free neighbour at a time.
  function plantCluster(grid: string[][]) {
    const id = pickWeighted(W);
    const size = MIN_CLUSTER + Math.floor(Math.random() * 3);
    const blob: Cell[] = [{ reel: Math.floor(Math.random() * REELS), cell: Math.floor(Math.random() * ROWS) }];
    while (blob.length < size) {
      const from = blob[Math.floor(Math.random() * blob.length)];
      const [dr, dc] = DIRS[Math.floor(Math.random() * DIRS.length)];
      const next = { reel: from.reel + dr, cell: from.cell + dc };
      if (next.reel < 0 || next.reel >= REELS || next.cell < 0 || next.cell >= ROWS) continue;
      if (blob.some((c) => c.reel === next.reel && c.cell === next.cell)) continue;
      blob.push(next);
    }
    for (const c of blob) grid[c.reel][c.cell] = id;
  }

  function drawBoard() {
    return Array.from({ length: REELS }, () => Array.from({ length: ROWS }, () => pickWeighted(W)));
  }

  function spinResult() {
    const grid = drawBoard();
    if (findClusters(grid).length === 0 && Math.random() < PLANT) plantCluster(grid);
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
  while (findClusters(opening).length > 0) opening = drawBoard();

  const reelSet = new ReelSetBuilder()
    .reels(REELS).visibleCells(ROWS).symbolSize(SIZE, SIZE).symbolGap(GAP, GAP)
    .symbols((r) => {
      for (const id of IDS) r.register(id, StickerSymbol, { textures });
    })
    .initialFrame(opening.map((visible) => ({ visible })))
    .speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 100 })
    .tumble({
      fall:   { duration: 283, ease: 'power3.in', cellStagger: 40 },
      dropIn: { duration: 450, ease: 'power2.in', cellStagger: 50, distance: 'perHole' },
    })
    .ticker(app.ticker).build();

  // --- Readouts: cluster outlines, a size tag on each, the chain on the side --
  const stage = new PIXI.Container();
  stage.addChild(reelSet);
  const outlines = readout.graphics();
  stage.addChild(outlines);
  let tags: DebugPlaque[] = [];

  const hud = readout.plaque({
    title: `cluster pays: ${MIN_CLUSTER}+ touching`,
    rows: ['chain -', 'tap to spin'],
    fontSize: 12,
    minWidth: 200,
    reserveRows: 7,
  });
  hud.position.set(BOARD + 14, 0);
  stage.addChild(hud);

  function clearClusters() {
    outlines.clear();
    for (const tag of tags) tag.destroy();
    tags = [];
  }

  // One outline per cluster: each cell side whose neighbour is not in the
  // cluster, drawn in the middle of the gap. Clamped to the board so the
  // overlay never grows the bounds the host fitted.
  const LINE = 3;
  function showClusters(clusters: Cluster[]) {
    clearClusters();
    for (const { id, cells } of clusters) {
      const has = (reel: number, cell: number) => cells.some((c) => c.reel === reel && c.cell === cell);
      for (const c of cells) {
        const b = reelSet.getCellBounds(c.reel, c.cell);
        const x0 = Math.max(LINE / 2, b.x - GAP / 2), y0 = Math.max(LINE / 2, b.y - GAP / 2);
        const x1 = Math.min(BOARD - LINE / 2, b.x + b.width + GAP / 2), y1 = Math.min(BOARD - LINE / 2, b.y + b.height + GAP / 2);
        if (!has(c.reel, c.cell - 1)) outlines.moveTo(x0, y0).lineTo(x1, y0);
        if (!has(c.reel, c.cell + 1)) outlines.moveTo(x0, y1).lineTo(x1, y1);
        if (!has(c.reel - 1, c.cell)) outlines.moveTo(x0, y0).lineTo(x0, y1);
        if (!has(c.reel + 1, c.cell)) outlines.moveTo(x1, y0).lineTo(x1, y1);
      }
      outlines.stroke({ width: LINE, color: 0xffffff, cap: 'round' });

      // The size tag sits on the cluster cell nearest its centre.
      const mr = cells.reduce((s, c) => s + c.reel, 0) / cells.length;
      const mc = cells.reduce((s, c) => s + c.cell, 0) / cells.length;
      const d = (c: Cell) => (c.reel - mr) ** 2 + (c.cell - mc) ** 2;
      const centre = cells.reduce((best, c) => (d(c) < d(best) ? c : best));
      const b = reelSet.getCellBounds(centre.reel, centre.cell);
      const tag = readout.plaque({ text: `${id} x${cells.length}`, fontSize: 12, radius: 'pill', padding: [6, 2], anchor: 0.5, accent: hue(id) });
      tag.position.set(b.x + b.width / 2, b.y + b.height / 2);
      stage.addChild(tag);
      tags.push(tag);
    }
  }

  // --- The round -------------------------------------------------------------
  const presentSpotlight = presentWithSpotlight(reelSet);
  let clusters: Cluster[] = [];
  let cleared = 0;

  async function round() {
    clearClusters();
    hud.setRows(['chain -', 'spinning']);

    // The opening drop lands the server's board, left to right.
    reelSet.setDropOrder('ltr');
    const landed = reelSet.spin();
    await new Promise((r) => setTimeout(r, 200));
    reelSet.setResult(spinResult().map((visible) => ({ visible })));
    await landed;
    await new Promise((r) => setTimeout(r, 300));

    // The chain: find clusters, show them, burst them, tumble, read again.
    reelSet.setDropOrder('all');
    cleared = 0;
    const summary = await reelSet.runCascade({
      detectWinners: (grid) => {
        clusters = findClusters(grid);
        return clusters.flatMap((c) => c.cells);
      },
      presentWinners: async (info) => {
        cleared += info.winners.length;
        showClusters(clusters);
        hud.setRows([
          `chain ${info.chain}`,
          ...clusters.slice(0, 4).map((c) => ({ text: `${c.id} x${c.cells.length}`, swatch: hue(c.id) })),
          ...(clusters.length > 4 ? [`+${clusters.length - 4} more`] : []),
          `cleared ${cleared} this round`,
        ]);
        await presentSpotlight(info);
      },
      // The outlines stay up through the burst and go before the refill.
      onCascade: () => clearClusters(),
      nextGrid: (grid, winners) => tumble(grid, winners),
      pauseAfterDestroyMs: 200,
    });
    clearClusters();
    hud.setRows(summary.chainLength === 0
      ? ['chain -', 'no cluster this spin']
      : [`${summary.chainLength} chain${summary.chainLength === 1 ? '' : 's'}`, `cleared ${summary.totalWinners} this round`]);
  }

  app.stage.addChild(stage);
  reelSounds(reelSet);
  tapToSpin(app, { reelSet, spin: round });
  return { reelSet, stage };
}
