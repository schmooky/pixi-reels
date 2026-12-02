// Mounts one scene full-window for capture.mjs: ?scene=<name> from scenes.mjs.
import { setReadouts } from '@pixi-reels/kit';
import type { RecipeModule, RecipeResult } from '@pixi-reels/kit';
import { gsap } from 'gsap';
import { Application, type Container } from 'pixi.js';
import { SCENES } from '../scenes.mjs';

declare global {
  interface Window {
    __media?: { ready: boolean; error?: string };
  }
}

const recipes = import.meta.glob<RecipeModule>('../../../apps/site/src/recipes/*.recipe.ts');
const scenes = import.meta.glob<RecipeModule>('./scenes/*.ts');
const PAD = 28;

async function main(): Promise<void> {
  const name = new URLSearchParams(location.search).get('scene');
  const def = SCENES.find((s) => s.name === name);
  if (!def) throw new Error(`No scene '${name}' in scenes.mjs.`);

  const [w, h] = def.size;
  const host = document.getElementById('stage') as HTMLElement;
  host.style.width = `${w}px`;
  host.style.height = `${h}px`;

  const app = new Application();
  await app.init({ width: w, height: h, background: 0x0b0e14, antialias: true, resolution: 2, autoDensity: true, preserveDrawingBuffer: true });
  host.appendChild(app.canvas);

  // GSAP runs off app.ticker, as on the docs site.
  gsap.ticker.remove(gsap.updateRoot);
  app.ticker.add((t) => gsap.updateRoot(t.lastTime / 1000));

  setReadouts(def.readouts ?? false);

  const path = def.recipe ? `../../../apps/site/src/recipes/${def.recipe}.recipe.ts` : `./scenes/${def.scene}.ts`;
  const load = def.recipe ? recipes[path] : scenes[path];
  if (!load) throw new Error(`Scene '${name}' points at ${path}, which does not exist.`);
  const mod = await load();
  const result: RecipeResult = (await mod.default({ app })) ?? {};

  const fitted: Container | undefined = result.stage ?? result.reelSet ?? undefined;
  if (fitted) {
    const fit = () => {
      fitted.scale.set(1);
      const b = fitted.getLocalBounds();
      if (!(b.width > 0) || !(b.height > 0)) return;
      const s = Math.min((w - PAD * 2) / b.width, (h - PAD * 2) / b.height, 1.8);
      fitted.scale.set(s);
      fitted.position.set((w - b.width * s) / 2 - b.x * s, (h - b.height * s) / 2 - b.y * s);
    };
    fit();
  }
  // Let first-frame texture uploads settle before the recorder starts.
  await new Promise((r) => setTimeout(r, 300));
  window.__media = { ready: true };
}

main().catch((e: unknown) => {
  console.error(e);
  window.__media = { ready: false, error: e instanceof Error ? e.message : String(e) };
});
