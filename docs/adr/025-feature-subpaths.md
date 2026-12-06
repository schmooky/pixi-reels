# ADR 025: Optional mechanics live on subpaths of the one package

## Status: Proposed

## Context

A game that spins plain line reels pays for every mechanic the engine has.
Measured on 5.2 with esbuild (minified, `pixi.js` / `gsap` external):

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

- **Entries.** `pixi-reels/core` plus `/cascade`, `/grow`, `/nudge`, `/curve`,
  `/pins`, `/multiways`, `/pools`, `/skip`, `/drive` and `/layout`. Each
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

## Consequences

- A line slot on `pixi-reels/core` comes to about 118 KB minified (estimated).
  Imports from `pixi-reels` do not change, so this ships as a minor.
- Each feature is a separate refactor of the three largest classes, and ships
  as its own PR. The order is:
  1. cascade (the largest, and the most separate)
  2. growth
  3. nudge
  4. the remaining low and medium rows
  5. big symbols and unmask last, if ever
  The minimal bundle is measured after each.
- Features touch each other: pins migrate on a MultiWays reshape and ride
  cascade survivors. A feature uses another's seam when that feature is
  installed, and never imports it.
- The v1 rename guards (about 1.1 KB) date from two majors ago. They become
  dev-only, or go in the next major.
- The core entry gets its own API-surface and type-probe checks.

## Related: production error messages

Long message strings make up 13% of the minified bundle. Replacing them with
codes would take the minimal bundle from 57.1 KB to 48.5 KB gzipped (an upper
bound). That is more than any single subpath saves. The idea:

- development builds keep the full text
- production builds (`NODE_ENV=production`) throw `pixi-reels E123` with a
  docs link
- the checks still run either way, so the engine still fails loud

This is its own decision, with its own ADR, and it can land before any
feature moves. Combined with the subpaths, the estimate is about 33-35 KB
gzipped for a line slot.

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
