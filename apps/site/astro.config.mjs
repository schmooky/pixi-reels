import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import react from '@astrojs/react';
import keystatic from '@keystatic/astro';
import tailwindcss from '@tailwindcss/vite';
import { rehypeHeadingIds } from '@astrojs/markdown-remark';
import { rehypeHeadingAnchors } from './src/lib/rehypeHeadingAnchors.mjs';
import { buildRedirects } from './src/content/redirects.mjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../..');

// Keystatic's admin UI + API are injected as non-prerendered routes, which would
// force a server adapter onto an otherwise fully static build. Storage is local,
// so editing only happens under `astro dev` — register the integration for the
// dev/start commands only and keep `astro build` static. Open /keystatic in dev.
const isDev = process.argv.includes('dev') || process.argv.includes('start');

// https://astro.build/config
export default defineConfig({
  site: 'https://pixi-reels.schmooky.dev',
  // Every URL the site has ever served still answers. The table lives in
  // src/content/redirects.mjs: the v1 single-recipe slugs land on their demo's
  // anchor, the old guides on their topic's Concept, /guides/ and /docs/ pages
  // on /learn/ and /reference/.
  redirects: buildRedirects(here),
  // Prefetch on hover for instant subsequent navigations. Doesn't affect
  // the initial paint, but turns sub-200ms transitions into 0ms ones for
  // anyone reading the docs.
  prefetch: {
    defaultStrategy: 'hover',
    prefetchAll: false,
  },
  // Astro already slugs headings into `id`s; this makes those anchors visible
  // and clickable. `mdx()` extends this config by default, so .md and .mdx get
  // the same treatment.
  markdown: {
    // `rehypeHeadingIds` runs explicitly first: Astro applies it AFTER user
    // rehype plugins by default, so the anchor plugin would otherwise read an
    // id that does not exist yet. Astro's own later pass skips headings that
    // already have one.
    rehypePlugins: [rehypeHeadingIds, rehypeHeadingAnchors],
  },
  integrations: [
    mdx(),
    react(),
    ...(isDev ? [keystatic()] : []),
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: [
        // The subpath alias must win over the bare one, so order matters:
        // '@rollup/plugin-alias' style arrays respect order of definition.
        // Both point at THIS branch's source. the site is always built
        // against the local library, never against a published npm version.
        { find: /^pixi-reels\/spine$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/spine/index.ts') },
        { find: /^pixi-reels\/testing$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/testing/index.ts') },
        { find: /^pixi-reels\/debug$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/debug/index.ts') },
        // The featureless core and the feature entries (ADR 025).
        { find: /^pixi-reels\/(core|cascade|curve|drive|grow|layout|multiways|nudge|pins|promote|skip|swap)$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src') + '/$1/index.ts' },
        { find: /^pixi-reels$/, replacement: resolve(repoRoot, 'packages/pixi-reels/src/index.ts') },
        // The recipe kit the same way: always this branch's source.
        { find: /^@pixi-reels\/kit\/spine$/, replacement: resolve(repoRoot, 'packages/kit/src/spine.ts') },
        { find: /^@pixi-reels\/kit$/, replacement: resolve(repoRoot, 'packages/kit/src/index.ts') },
        { find: '@', replacement: resolve(here, 'src') },
        // gsap is a peer dep pulled in by the kit (BlurSpriteSymbol);
        // point it at the site's hoisted copy.
        { find: /^gsap$/, replacement: resolve(here, 'node_modules/gsap/index.js') },
      ],
      dedupe: ['react', 'react-dom', 'pixi.js', 'gsap'],
    },
    ssr: { noExternal: ['pixi-reels', 'gsap'] },
    server: { fs: { allow: [repoRoot] } },
  },
});
