import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../..');

// Same aliases as the docs site: always this branch's source, never a published build.
export default defineConfig({
  root: here,
  publicDir: resolve(repoRoot, 'apps/site/public'),
  resolve: {
    alias: [
      { find: /^pixi-reels\/spine$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/spine/index.ts') },
      { find: /^pixi-reels\/debug$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/debug/index.ts') },
      { find: /^pixi-reels$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/index.ts') },
      { find: /^@pixi-reels\/kit\/spine$/, replacement: resolve(repoRoot, 'packages/kit/src/spine.ts') },
      { find: /^@pixi-reels\/kit\/sound$/, replacement: resolve(repoRoot, 'packages/kit/src/sound.ts') },
      { find: /^@pixi-reels\/kit\/ways$/, replacement: resolve(repoRoot, 'packages/kit/src/ways.ts') },
      { find: /^@pixi-reels\/kit$/, replacement: resolve(repoRoot, 'packages/kit/src/index.ts') },
    ],
    dedupe: ['pixi.js', 'gsap'],
  },
  server: { fs: { allow: [repoRoot] } },
});
