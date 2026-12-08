import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

/**
 * The engine on PixiJS's Canvas renderer, in a real browser.
 *
 * That renderer draws no mesh and runs no filter, so the warp and the spin
 * blur take another path there (ADR 027). The unit tests cover the planning
 * and the pass schedule with recording canvases; only a browser has a 2D
 * context that holds pixels. This reads those pixels back: the warp's canvas
 * has to be narrower at the rim of the drum than in the middle, and the baked
 * blur has to have smeared into its padding.
 *
 * No screenshot baselines, for the reason `orientation-matrix.spec.ts` gives.
 */

let server: ChildProcess | null = null;
const PORT = 5181;
const BASE = `http://localhost:${PORT}/canvas.html`;

test.beforeAll(async () => {
  let occupied = false;
  try { occupied = (await fetch(BASE)).ok; } catch { /* free, as wanted */ }
  if (occupied) {
    throw new Error(
      `${BASE} is already served by a process this spec did not start. ` +
      `Kill it: pkill -f "vite --port ${PORT}"`,
    );
  }
  server = spawn(
    'pnpm',
    ['--filter', 'orientation-matrix', 'exec', 'vite', '--port', String(PORT), '--strictPort'],
    { stdio: 'pipe', cwd: process.cwd(), detached: true },
  );
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await wait(500);
  }
  throw new Error(`orientation-matrix dev server never came up on ${PORT}`);
});

test.afterAll(() => {
  // Negative pid = the process group, so the vite child goes with the wrapper.
  if (server?.pid) {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  server = null;
});

/** Open the page on one renderer and collect everything that reaches the console as an error. */
async function open(page: Page, renderer: 'canvas' | 'webgl'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${BASE}?renderer=${renderer}&scene=all&resolution=1`);
  await page.waitForFunction('window.__CANVAS || window.__CANVAS_ERROR', null, { timeout: 30_000 });
  expect(await page.evaluate('window.__CANVAS_ERROR ?? null')).toBeNull();
  return errors;
}

/** One round on every scene at once. */
async function playRound(page: Page): Promise<void> {
  await page.click('#spin');
  await page.waitForFunction('!document.getElementById("spin").disabled', null, { timeout: 45_000 });
}

/**
 * The widest drawn span near the rim of a warp's canvas and in its middle,
 * measured across the reel. `along` is the screen axis the reel travels on.
 */
const warpProbe = (scene: string, along: 'y' | 'x') =>
  `(() => {
     const set = window.__CANVAS.scenes.find((s) => s.name === '${scene}').set;
     const warp = set.viewport.maskedContainer.children.find((c) => typeof c.bandCount === 'number');
     if (!warp) return null;
     const canvas = warp.children[0].texture.source.resource;
     const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
     const vertical = '${along}' === 'y';
     const length = vertical ? height : width;
     const across = vertical ? width : height;
     const alpha = (main, cross) => data[((vertical ? main * width + cross : cross * width + main) * 4) + 3];
     const span = (main) => {
       let first = -1, last = -1;
       for (let cross = 0; cross < across; cross++) {
         if (alpha(main, cross) > 0) { if (first < 0) first = cross; last = cross; }
       }
       return first < 0 ? 0 : last - first + 1;
     };
     const widest = (from, to) => {
       let best = 0;
       for (let main = Math.floor(from * length); main < Math.floor(to * length); main++) best = Math.max(best, span(main));
       return best;
     };
     return { bands: warp.bandCount, rim: widest(0, 0.1), middle: widest(0.4, 0.6), across };
   })()`;

test('a round runs clean on the Canvas renderer', async ({ page }) => {
  const errors = await open(page, 'canvas');
  expect(await page.evaluate('window.__CANVAS.rendererName')).toBe('canvas');
  await playRound(page);
  const spinning = await page.evaluate(
    'window.__CANVAS.scenes.filter((s) => s.set).map((s) => s.set.isSpinning)',
  );
  expect(spinning.every((value: boolean) => value === false)).toBe(true);
  expect(errors).toEqual([]);
});

test('the warp draws the drum in bands, narrower at the rim', async ({ page }) => {
  const errors = await open(page, 'canvas');
  await playRound(page);
  for (const [scene, along] of [['warp', 'y'], ['warp-sideways', 'x']] as const) {
    const probe = (await page.evaluate(warpProbe(scene, along))) as {
      bands: number; rim: number; middle: number; across: number;
    } | null;
    expect(probe, `${scene} has a canvas warp`).not.toBeNull();
    expect(probe!.bands, `${scene} bands`).toBeGreaterThan(20);
    // Something is drawn at the rim, the middle fills the reel, and the rim
    // is pulled in toward the focus by more than a rounding.
    expect(probe!.rim, `${scene} rim`).toBeGreaterThan(0);
    expect(probe!.middle, `${scene} middle`).toBeGreaterThan(probe!.across * 0.6);
    expect(probe!.rim, `${scene} rim against middle`).toBeLessThan(probe!.middle * 0.97);
  }
  expect(errors).toEqual([]);
});

test('the spin blur is baked on a 2D canvas and smears into its padding', async ({ page }) => {
  const errors = await open(page, 'canvas');
  await playRound(page);
  const blur = (await page.evaluate(`(() => {
    const scene = window.__CANVAS.scenes.find((s) => s.name === 'blur');
    const id = scene.set.getVisibleGrid()[0][0];
    const sharp = scene.cache.getStatic(id);
    const blurred = scene.cache.getBlurred(id);
    const canvas = blurred.source.resource;
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const padding = Math.round((height - sharp.height * blurred.source.resolution) / 2);
    // Alpha down the middle column: how much landed in the padding band, and
    // how many different values the falloff passes through.
    const column = [];
    for (let y = 0; y < height; y++) column.push(data[(y * width + (width >> 1)) * 4 + 3]);
    return {
      sharpHeight: sharp.height,
      blurredHeight: blurred.height,
      isCanvas: typeof canvas.getContext === 'function',
      inPadding: column.slice(0, padding).reduce((sum, a) => sum + a, 0),
      levels: new Set(column).size,
    };
  })()`)) as { sharpHeight: number; blurredHeight: number; isCanvas: boolean; inPadding: number; levels: number };

  expect(blur.isCanvas).toBe(true);
  expect(blur.blurredHeight).toBeGreaterThan(blur.sharpHeight);
  // A sharp texture cached as the blur, which is what the skipped filter used
  // to leave, has an empty padding band and a hard edge.
  expect(blur.inPadding).toBeGreaterThan(0);
  expect(blur.levels).toBeGreaterThan(16);
  expect(errors).toEqual([]);
});

test('WebGL keeps the mesh warp and runs the same round clean', async ({ page }) => {
  const errors = await open(page, 'webgl');
  expect(await page.evaluate('window.__CANVAS.rendererName')).toBe('webgl');
  await playRound(page);
  expect(await page.evaluate(warpProbe('warp', 'y'))).toBeNull();
  expect(errors).toEqual([]);
});
