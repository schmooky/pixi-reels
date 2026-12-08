#!/usr/bin/env node
// Bundles real consumers of the built production build (dist/prod, what a
// bundler in production mode resolves through the `production` export
// condition, ADR 026) with esbuild and compares their gzipped size against
// ci/size-baseline.json.
//
// Usage:
//   node scripts/size-check.mjs                # report only
//   node scripts/size-check.mjs --check        # fail CI on regression
//   node scripts/size-check.mjs --update       # rewrite the baseline
//
// Gzipping dist/index.js alone measured a thin entry chunk: the engine sits in
// a shared chunk that file only imports. A consumer bundle is what a game
// actually ships, so that is what this measures (ADR 025):
//
//   - `core`: a line slot on `pixi-reels/core`, the smallest real game
//   - `root`: the same game on `pixi-reels`, which installs every feature
//   - `core + <feature>`: the core plus one feature entry
//   - `everything`: every export of `pixi-reels`
//
// esbuild comes from vite, which the library already builds with.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const pkgDir = path.join(repoRoot, 'packages/pixi-reels');
const dist = path.join(pkgDir, 'dist/prod');

const fromPkg = createRequire(path.join(pkgDir, 'package.json'));
const esbuild = createRequire(fromPkg.resolve('vite'))('esbuild');

// Every feature entry. Keep in step with the `exports` map.
const FEATURES = ['cascade', 'curve', 'drive', 'grow', 'layout', 'multiways', 'nudge', 'pins', 'promote', 'skip', 'swap'];

const lineSlot = (entry) =>
  `import { ReelSetBuilder, SpriteSymbol } from '${path.join(dist, entry)}';\n` +
  'console.log(ReelSetBuilder, SpriteSymbol);';

const CONSUMERS = {
  core: lineSlot('core.js'),
  root: lineSlot('index.js'),
  ...Object.fromEntries(
    FEATURES.map((f) => [
      `core + ${f}`,
      `${lineSlot('core.js')}\nimport { ${f} } from '${path.join(dist, `${f}.js`)}';\nconsole.log(${f});`,
    ]),
  ),
  everything: `export * from '${path.join(dist, 'index.js')}';`,
};

// How much a consumer may grow (gzipped, percent) before --check fails.
const DRIFT_TOLERANCE_PCT = 5;

const mode = process.argv[2] ?? '--report';
const baselinePath = path.join(repoRoot, 'ci', 'size-baseline.json');

function gzipSize(buf) {
  return zlib.gzipSync(buf, { level: zlib.constants.Z_BEST_COMPRESSION }).length;
}

async function measure(contents) {
  const result = await esbuild.build({
    stdin: { contents, resolveDir: pkgDir, loader: 'js' },
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
    external: ['pixi.js', 'gsap', 'pixi-marrow', 'pixi-silk'],
    logLevel: 'silent',
  });
  const buf = result.outputFiles[0].contents;
  return { raw: buf.length, gz: gzipSize(buf) };
}

function fmtKb(n) {
  return (n / 1024).toFixed(2) + ' KB';
}

function loadBaseline() {
  if (!fs.existsSync(baselinePath)) return {};
  return JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
}

if (!fs.existsSync(path.join(dist, 'core.js'))) {
  console.error('size-check: packages/pixi-reels/dist/prod is missing or stale. Run `pnpm build` first.');
  process.exit(1);
}

const baseline = loadBaseline();
const next = {};
let failed = false;

console.log('\nBundle size report (production build, minified, gzipped; pixi.js, gsap, pixi-marrow, pixi-silk external)');
console.log('------------------');
for (const [name, contents] of Object.entries(CONSUMERS)) {
  const m = await measure(contents);
  next[name] = m;
  const prev = baseline[name];
  const delta = prev ? ((m.gz - prev.gz) / prev.gz) * 100 : null;
  const base = prev ? `  (baseline ${fmtKb(prev.gz)})` : '  (no baseline)';
  const deltaStr = delta != null ? `  ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%` : '';
  console.log(`  ${name.padEnd(16)} raw: ${fmtKb(m.raw).padStart(10)}  gz: ${fmtKb(m.gz).padStart(9)}${base}${deltaStr}`);
  if (mode === '--check' && delta !== null && delta > DRIFT_TOLERANCE_PCT) failed = true;
}
console.log('');

if (mode === '--update') {
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, JSON.stringify(next, null, 2) + '\n');
  console.log(`Baseline written to ${path.relative(repoRoot, baselinePath)}`);
  process.exit(0);
}

if (failed) {
  console.error(`\nSize regression: a consumer grew more than ${DRIFT_TOLERANCE_PCT}% gzipped vs baseline.`);
  console.error('Investigate (a feature leaking into the core shows as `core` growing), or if the growth is intentional:');
  console.error('  node scripts/size-check.mjs --update && git add ci/size-baseline.json');
  process.exit(1);
}

process.exit(0);
