# ADR 025: Optional mechanics live on subpaths of the one package

## Status: Accepted (6.0: cascade, grow, layout, nudge, drive, swap, promote, curve, multiways, pins, skip)

## Context

A game that spins plain line reels pays for every mechanic the engine has.
Measured on 6.0 with esbuild (minified, `pixi.js` / `gsap` external):

| Consumer | Minified | Gzipped |
|---|---|---|
| `ReelSetBuilder` + `SpriteSymbol` only | 198 KB | 57.1 KB |
| Everything `pixi-reels` exports | 261 KB | 75.8 KB |

Tree-shaking already drops what nothing references. A line slot pays nothing
for `HoldAndWinBoard` (24 KB), `SpinTextureCache` (7 KB), the debug tools, the
extra symbol classes, the sound tables, `WinPresenter` or `ReelSetLink`. What
tree-shaking cannot drop is a method. `ReelSet` (46 KB), `SpinController`
(38 KB), `Reel` (28 KB) and `ReelSetBuilder` (18 KB) are 64% of the minimal
bundle, and the builder registers every phase and mode.

The figures below are estimated from method sizes and scaled to minified:

| Mechanic | Est. minified | Coupling |
|---|---|---|
| Cascade: `refill`, `runCascade`, `destroySymbols`, tumble phases, gravity | ~19 KB | low: own phases, mode, methods |
| Growth: `addReels`, `addRows`, `setColumn`, `splitSymbol`, `expand` | ~15 KB | medium |
| `nudge`, `swapSymbols`, `promote` | ~10 KB | low |
| Curve and perspective: `ReelCurve`, `ReelWarp`, `PerspectiveCell` | ~7 KB | medium: runs in `Reel` layout |
| Pins: `pin`, `movePin`, overlays | ~6 KB | medium: landing, reshape, survivors |
| Layered random pools (per reel, buffer, side) | ~4 KB | low |
| Skip extras: reel groups, quicken, the tease-protect walk | ~4 KB | medium |
| `motionModel('drive')`, `ReelDrive` | ~3.8 KB | low |
| `resize()`, `restore()` | ~3.7 KB | low |
| MultiWays: `setShape`, `AdjustPhase`, pin migration | ~3.5 KB | medium |
| Big symbols | ~4-5 KB+ | high: woven into landing and `Reel` |
| Unmask, strip editing, z-layering | ~2.3 KB | high: tied to masks |

Together, the rows rated low and medium come to about 80 KB, 40% of the
minimal bundle.

The CI size check sees none of this. It gzips `dist/index.js` and
`dist/index.cjs`, which are thin entry chunks; the engine itself sits in a
shared chunk the check never reads.

## Decision

There is one package and one install. Optional mechanics move behind subpath
entries that a game opts into. The root entry keeps installing all of them,
so no existing import changes.

```ts
// Today, unchanged: everything, as in 5.x.
import { ReelSetBuilder } from 'pixi-reels';

// Smaller: the core, plus only what the game uses.
import { ReelSetBuilder } from 'pixi-reels/core';
import { cascade } from 'pixi-reels/cascade';

const reelSet = new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }).build();
await reelSet.runCascade({ detectWinners, nextGrid }); // same method as today
```

- **Entries.** `pixi-reels/core` plus one entry per feature. 6.0 ships
  `/cascade`, `/grow`, `/layout`, `/nudge` and `/drive`; `/curve`, `/pins`,
  `/multiways`, `/pools` and `/skip` are planned (see Implementation). Each
  feature entry exports one feature object.
- **What stays in core.** The standard spin (start, spin, basic tease, stop),
  slam and boost, the tween motion model, a plain weighted draw, speed,
  symbols, spotlight, events, pools, frame middleware, the clock, the axis,
  and for now big symbols, unmask and the anticipation extras.
- **Installing.** `builder.use(...features)` installs features. A feature
  registers its phases and modes and attaches to internal seams such as reel
  start, slam, landing and board change. A seam with nothing attached costs
  one property check.
- **Methods.** Public methods stay on `ReelSet` with their types, as one-line
  stubs that call the installed feature. Without the feature they throw and
  name the import. Builder options for a missing feature (`.tumble()` without
  `cascade`) fail at `build()`. Each feature takes its own `build()`
  validation with it.
- **Root entry.** `pixi-reels` exports the core plus a `ReelSetBuilder` that
  installs every feature. Both entries share one `ReelSet` class, so
  `instanceof` and types agree.
- **Size check.** It bundles real consumers with esbuild: core-minimal,
  everything, and core plus each feature, each with a budget.

## Implementation (6.0)

Five features moved. Measured by `scripts/size-check.mjs` on the built
`dist/` (esbuild, minified; `pixi.js`, `gsap`, `pixi-marrow`, `pixi-silk`
external):

| Consumer | Minified | Gzipped |
|---|---|---|
| `pixi-reels`: `ReelSetBuilder` + `SpriteSymbol` | 197.7 KB | 58.5 KB |
| `pixi-reels/core`: the same | 154.5 KB | 45.5 KB |
| core + `cascade` | 171.8 KB | 50.1 KB |
| core + `grow` | 169.4 KB | 50.3 KB |
| core + `layout` | 160.4 KB | 47.6 KB |
| core + `nudge` | 160.1 KB | 47.3 KB |
| core + `drive` | 156.8 KB | 46.3 KB |
| everything `pixi-reels` exports | 260.2 KB | 77.4 KB |

A line slot on the core is 22% smaller than on the root, gzipped. Features
overlap (`layout` reuses the column geometry `grow` owns), so the sum of the
rows is more than everything together.

How it is built:

- `ReelSetFeature` is `{ name, methods?, build? }`; `methods` and `build`
  are `@internal`. `builder.use()` keys features by name, so installing one
  twice is harmless. `build()` merges every feature's methods into one object
  that the set and each reel share, and runs each `build(ctx)` (the cascade
  feature registers the tumble phases there) before the game's own
  `.phases(...)`, so a game can still replace a feature's phase.
- A moved method's body is a module function taking the set (or the reel) as
  its first argument. The class keeps the public signature and JSDoc; the
  body is one line through `requireMethod`, which throws `missingFeature`:
  "`reelSet.addReels() needs the 'grow' feature, which this reel set was
  built without. Add it with import { grow } from 'pixi-reels/grow' and
  .use(grow) on the builder, or build with ReelSetBuilder from 'pixi-reels',
  which installs every feature.`" Async methods stay async, so a missing
  feature rejects rather than throwing synchronously.
- Fields and helpers a feature reads moved from `private` to `@internal`.
  `stripInternal` keeps them out of the published `.d.ts`.
- `.tumble()` without `cascade` and `motionModel('drive')` without `drive`
  throw at `build()`. `motionModel('drive')` still checks its config at the
  call when `drive` is already installed, as it always does on the root
  builder.
- `src/allFeatures.ts` is the root `ReelSetBuilder`: the core builder with
  every feature installed in its constructor. `src/core/index.ts` is
  `export * from '../index.js'` with the core builder exported over it, so
  the two entries share every other export, `ReelSet` included.
- The size check bundles the consumers in the table above, each against a
  baseline with a 5% budget. The API-surface check and the type probes cover
  the new entries.

Then six more, in the same PR:

- `swap` and `promote`: `swapSymbols()` and `promote()`, each its own entry,
  since neither is a nudge.
- `curve`: `ReelCurve`, `ReelWarp` and `PerspectiveCell`. The perspective
  mesh reaches `SpriteSymbol` and `AnimatedSpriteSymbol` as a factory the
  `SymbolFactory` binds at create (like the gsap and clock bindings), and the
  symbol builds it the first time a cell quad arrives, so neither class
  imports it. `.curve()` / `.curvePerReel()` without the feature throw at
  `build()`.
- `multiways`: `setShape()`, and the `AdjustPhase`, which the feature
  registers from `build()` (it gets `.multiways()` and the pin-migration
  tuning through the build context). The reshape orchestration in
  `SpinController` stays: it runs only on a MultiWays set and is shared by
  the skip path and `addReels()`.
- `pins`: `pin()`, `unpin()`, `movePin()`, `refreshPinOverlaysForReel()`,
  the spin overlays, turn and `'eval'` expiry, and pin migration. The pin
  map and the reads (`pins`, `getPin()`, the overlay of pins onto a result)
  stay in the core. The landing, spin-start and MultiWays seams call the
  feature only when the set holds pins, and a set holds pins only through
  it.
- `skip`: `setReelGroups()`, the `'quicken'` press and tease protection.
  `SpinController` gets the installed methods from `ReelSet`. A plain press,
  `skipSpin()`, `requestSkip()` and `slamStop()` stay in the core.
  `skipMode('quicken')` throws at `build()`, a `'quicken'` press and
  `setAnticipation(reels, { protect })` throw at the call. Board cells
  install `skip`, since a board's `'quicken'` press needs it. Most games
  want this one; it is a feature so a game that has decided against all
  three can drop it.

Measured on the production build (ADR 026):

| Consumer | Minified | Gzipped |
|---|---|---|
| `pixi-reels`: `ReelSetBuilder` + `SpriteSymbol` | 181.5 KB | 52.5 KB |
| `pixi-reels/core`: the same | 124.8 KB | 35.4 KB |
| everything `pixi-reels` exports | 241.3 KB | 70.4 KB |

The size check also measures the core plus each feature.

What stayed in core, and why:

- Layered random pools. The layers are part of how `RandomSymbolProvider`
  compiles its draw table, and `builder.randomSymbols()` and
  `reelSet.randomSymbols` read them. Splitting them means a plain core
  provider and a layered one installed by the feature.
- Big symbols and unmask, as planned.

## Consequences

- A line slot on `pixi-reels/core` was estimated at about 118 KB minified
  with every low and medium row moved; with the eleven moved in 6.0 it is
  136.8 KB on the development build (39.6 KB gzipped) and 124.8 KB on the
  production build (35.4 KB). Imports from `pixi-reels` do not change, so
  this ships as a minor.
- Each feature is a separate refactor of the three largest classes. The
  plan was one PR each; 6.0 moved eleven in one PR. The order was:
  1. cascade (the largest, and the most separate)
  2. growth
  3. nudge
  4. the remaining low and medium rows
  5. big symbols and unmask last, if ever
  The minimal bundle is measured after each.
- Features touch each other: pins migrate on a MultiWays reshape and ride
  cascade survivors. A feature uses another's seam when that feature is
  installed, and never imports it.
- The v1 rename guards (about 1.1 KB) date from two majors ago. They are
  development-only since ADR 026.
- The core entry gets its own API-surface and type-probe checks.

## Related: production error messages

[ADR 026](./026-production-build.md): the package ships a production build
with short error codes, which takes the core line slot from 39.6 KB to
35.4 KB gzipped, close to the 33-35 KB estimated here.

## Alternatives considered

1. **Separate npm packages** (`@pixi-reels/cascade`): more installs, and
   versions can drift. Rejected, because one install is a requirement.
2. **Root entry becomes the core**: the smallest default, but it breaks every
   cascade, pin and growth user, and would be a sixth major in seven months.
3. **Free functions** (`runCascade(reelSet, opts)`): tree-shakes with no
   seams, but every call site changes.
4. **Many tiny entries** (one per row of the table): finer control, but more
   imports to learn than the bytes justify. Small related pieces share an
   entry (`/skip`, `/layout`).
