# ReelSetBuilder

Every method returns `this`. `build()` validates and returns a `ReelSet`; a missing required
call throws one error listing every problem. `new ReelSetBuilder<'a' | 'b' | 'wild'>()` checks
symbol ids at compile time in `register`, `weights`, `symbolData`, `initialFrame`, `setResult`, `pin`. Full table:
https://pixi-reels.schmooky.dev/reference/api-builder/

## Required

| Call | Meaning |
|---|---|
| `.reels(n)` | number of reels (columns when vertical, rows when horizontal) |
| `.visibleCells(n)` / `.visibleCellsPerReel([n, ...])` / `.multiways({ minCells, maxCells, reelExtent })` | the row layout: uniform, jagged (pyramids), or MultiWays |
| `.symbolSize(w, h)` | cell size in px, screen space in every orientation |
| `.symbols((r) => r.register(id, SymbolClass, options))` | at least one symbol id |
| `.ticker(app.ticker)` | the clock |

## Common options

| Call | Default and notes |
|---|---|
| `.symbolGap(x, y)` | `0, 0` |
| `.weights({ id: n })` | `10` per id (`0` for a big symbol). Only affects random filler, never the result you set. |
| `.randomSymbols(pool, scope?)` | narrow the random draw, e.g. `({ exclude: ['COIN'] }, { slots: 'buffer' })` |
| `.symbolData({ id: { zIndex, unmask, size, weight } })` | `size: { reels, cells }` above 1x1 makes a big symbol (weight defaults to 0, it only lands) |
| `.bufferSymbols(n \| { start, end })` | `1`; minimum 1 per side |
| `.speed(name, profile)` / `.initialSpeed(name)` | `SpeedPresets.NORMAL` as `'normal'` |
| `.skipMode('slam' \| 'quicken')` | `'slam'`: what a skip press does to freed reels |
| `.tumble({ fall, dropIn })` | enables cascades (`runCascade`, `refill`, `spin({ mode: 'cascade' })`) |
| `.orientation('vertical' \| 'horizontal')`, `.direction('forward' \| 'reverse')`, `.directionPerReel([...])` | travel axis and direction |
| `.curve(amount \| config)`, `.curvePerReel([...])`, `.curveMode(...)`, `.curveFocus(...)` | bend the strip onto a drum |
| `.reelExtents([...])`, `.reelAnchor('start' \| 'center' \| 'end')` | pyramid layouts |
| `.cellStacking(...)`, `.reelStacking(...)`, `.symbolLayering('reel' \| 'grid')`, `.symbolZIndex(fn)` | draw order |
| `.maskStrategy(strategy)` | per-reel rect mask by default; rounded, inset and custom strategies exist |
| `.phases((f) => f.register(key, PhaseClass, options))` | replace or tune START / SPIN / ANTICIPATION / STOP |
| `.frameMiddleware(mw)` | edit the strip before it lands (feature-mode strips) |
| `.initialFrame(ColumnTarget[])` | the board shown before the first spin |
| `.rng(fn)` | source for random filler only. Outcomes come from `setResult`. |
| `.gsap(instance)` | when the app and engine resolve different gsap copies |
| `.poolCapacity(n)` | cap symbol pool size on very large grids |
| `.motionModel('tween' \| 'drive', config?)` | how the strip moves |
| `.use(...features)` | install optional mechanics on the `pixi-reels/core` builder (below) |

## Smaller bundles: `pixi-reels/core`

`ReelSetBuilder` from `pixi-reels` installs every optional mechanic, so most code never needs
this. `pixi-reels/core` exports the same things with a builder that installs none; add the ones
the game calls:

```ts
import { ReelSetBuilder } from 'pixi-reels/core';
import { cascade } from 'pixi-reels/cascade';

new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }) // ...
```

| Entry | Needed for |
|---|---|
| `pixi-reels/cascade` | `.tumble()`, cascade spins, `refill`, `destroySymbols`, `runCascade` |
| `pixi-reels/grow` | `addReels`, `removeReels`, `addRows`, `removeRows`, `setColumn`, `splitSymbol`, `resetColumns`, `expand` |
| `pixi-reels/layout` | `resize`, `restore` |
| `pixi-reels/nudge` | `reelSet.nudge`, `reel.nudge` |
| `pixi-reels/drive` | `.motionModel('drive', config)` |
| `pixi-reels/skip` | `setReelGroups`, `'quicken'` presses and `skipMode('quicken')`, `setAnticipation(reels, { protect })` |
| `pixi-reels/pins` | `pin`, `unpin`, `movePin`, `refreshPinOverlaysForReel` (reading `pins` / `getPin` needs nothing) |
| `pixi-reels/multiways` | `.multiways()`, `setShape` |
| `pixi-reels/curve` | `.curve()`, `.curvePerReel()`, `setCurve` |
| `pixi-reels/swap` | `swapSymbols` |
| `pixi-reels/promote` | `promote` |

A missing feature's method throws and names the import; a missing feature's builder option
throws at `build()`. Most games want `skip`.

The package has a development build (default: full messages, v1 rename guards) and a
production build (the `production` export condition: errors as `pixi-reels E1a2b3c [values]`,
notices without text, no rename guards). Codes map to messages in `pixi-reels/messages.json`.

## Speed profiles

`SpeedPresets.NORMAL`, `TURBO`, `SUPER_TURBO`. A profile is a plain object; spread a preset to tune it:

```ts
.speed('normal', { ...SpeedPresets.NORMAL, stopDelay: 150 })
```

Fields on `NORMAL`: `spinDelay` (start stagger, ms), `spinSpeed`, `stopDelay` (stop stagger, ms),
`anticipationDelay`, `bounceDistance`, `bounceDuration`, `accelerationEase`,
`decelerationEase`, `accelerationDuration`, `minimumSpinTime`.

Optional `brake: { perSymbol, crawl, response }` on any profile slows the spin-out as the result
scrolls in (a "braking" stop) instead of running at full speed until the bounce.

At run time: `reelSet.setSpeed('turbo')`, or `setSpeed('turbo', { live: true })` to retime the
round in flight. `reelSet.speed.addProfile(name, profile)` adds one after build.

## Tumble config

```ts
.tumble({
  fall:   { duration: 280, ease: 'sine.in', cellStagger: 40 },
  dropIn: { duration: 480, ease: 'back.out(1.6)', cellStagger: 50, distance: 'perHole' },
})
```

`fall`: `duration` (300), `ease` ('sine.in'), `cellStagger` (0), `cellOrder` ('auto').
`dropIn`: `duration` (600), `ease` ('power2.out'), `cellStagger` (60), `cellOrder`,
`distance` ('perHole' = gravity, 'auto' = whole column rains, or px).

Feels: classic `sine.in` + `back.out(1.6)`; cartoon `bounce.out`; slam `power4.in` + `expo.out`
with 25 ms stagger; rain column `sine.in` both with `distance: 'auto'`.

## Hold & Win board

`HoldAndWinBuilder<TData>` builds a `HoldAndWinBoard` (a grid of one-cell reels), not a ReelSet:
`.grid(cols, rows)`, `.cellSize(size, { gap })`, `.symbols(...)`, `.weights(...)` (`empty` is
auto-registered), `.respins(n)`, `.lockAnimation(...)`, `.cellChrome((g, w, h) => ...)`,
`.speeds({...})`, `.skipMode(...)`, `.stagger(fn)`, `.axis(orientation, direction)`, `.ticker(...)`.
See mechanics.md for the round loop.
