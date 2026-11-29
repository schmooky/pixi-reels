/**
 * Load converted 4.2 JSON skeletons with pixi-marrow, the Spine runtime the
 * engine draws with, and play every animation through, so a bad timeline
 * fails here rather than in a browser. The reader needs no atlas, which is
 * all a data-shape check needs.
 *
 *   node tools/spine-3.8-to-4.2/validate42.mjs out/*.json
 *
 * Resolves pixi-marrow out of this repo's pnpm store; run from the repo root.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const store = join(process.cwd(), 'node_modules', '.pnpm');
const dir = readdirSync(store).find((d) => d.startsWith('pixi-marrow@'));
if (!dir) throw new Error('pixi-marrow not found under node_modules/.pnpm - run pnpm install first');
const { createPoseEngine, importSkeleton } = await import(
  pathToFileURL(join(store, dir, 'node_modules', 'pixi-marrow', 'dist', 'core.js')).href
);

let failed = 0;
for (const file of process.argv.slice(2)) {
  try {
    const model = await importSkeleton(JSON.parse(readFileSync(file, 'utf8')));
    const engine = await createPoseEngine(model);
    let frames = 0;
    for (const [index, anim] of model.animations.entries()) {
      for (let skin = 0; skin < model.skins.length; skin++) {
        engine.setSkin(skin);
        engine.setupPose();
        engine.setAnimation(0, index, false);
        const step = Math.max(anim.duration / 24, 1 / 60);
        for (let t = 0; t <= anim.duration + step; t += step) {
          engine.update(step);
          frames += 1;
        }
      }
    }
    console.log(`ok   ${file}: ${model.bones.count} bones, ${model.skins.length} skins, ${model.animations.length} animations, ${frames} frames applied`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${file}: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`);
  }
}
process.exit(failed ? 1 : 0);
