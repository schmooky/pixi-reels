import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    dts({
      include: ['src/**/*.ts'],
      outDir: resolve(__dirname, 'dist'),
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        // Subpath export: `import { SpineReelSymbol } from 'pixi-reels/spine'`
        spine: resolve(__dirname, 'src/spine/index.ts'),
        // Subpath export: `import { createTestReelSet } from 'pixi-reels/testing'`
        //. keeps the headless harness out of production bundles.
        testing: resolve(__dirname, 'src/testing/index.ts'),
        // Subpath export: `import { debugOverlay } from 'pixi-reels/debug'`
        //. the only entry that imports pixi-silk, an optional peer.
        debug: resolve(__dirname, 'src/debug/index.ts'),
        // Subpath export: `import { ReelSetBuilder } from 'pixi-reels/core'`,
        // a builder with no optional feature installed (ADR 025).
        core: resolve(__dirname, 'src/core/index.ts'),
        // One entry per optional feature, each exporting its feature object.
        cascade: resolve(__dirname, 'src/cascade/index.ts'),
        drive: resolve(__dirname, 'src/drive/index.ts'),
        grow: resolve(__dirname, 'src/grow/index.ts'),
        layout: resolve(__dirname, 'src/layout/index.ts'),
        nudge: resolve(__dirname, 'src/nudge/index.ts'),
      },
      formats: ['es', 'cjs'],
    },
    rollupOptions: {
      external: [
        'pixi.js',
        'gsap',
        'pixi-marrow',
        'pixi-silk',
      ],
    },
    sourcemap: true,
    outDir: resolve(__dirname, 'dist'),
  },
});
