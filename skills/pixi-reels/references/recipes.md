# Goal map

What people ask for, the API that does it, and a live recipe to read before writing code.

- Docs page: `https://pixi-reels.schmooky.dev/mechanics/<page>/` (add `.md` instead of the
  trailing `/` for Markdown).
- Recipe source: `https://github.com/schmooky/pixi-reels/blob/main/apps/site/src/recipes/<slug>.recipe.ts`.
  Recipes import helpers from `@pixi-reels/kit` (`tapToSpin`, `createAssets`, `pickWeighted`,
  `readout`). Those are demo scaffolding, not engine API: replace them with your game's button,
  assets and server.

## Starting a game

| Goal | API | Page | Recipe |
|---|---|---|---|
| A 5x3 slot to copy | `ReelSetBuilder`, `spin`, `setResult` | starters | `classic-5x3` |
| Sideways banner reels | `.orientation('horizontal')` | orientation-and-direction | `starter-horizontal-5x3`, `horizontal-banner` |
| Reels that roll upward | `.direction('reverse')` | orientation-and-direction | `starter-reverse-5x3`, `roll-up` |
| Pyramid / jagged rows | `.visibleCellsPerReel([3, 4, 5, 4, 3])` | big-symbols | `pyramid-shape` |
| Texture atlas symbols | `SpriteSymbol` with atlas textures | symbols | `texture-atlas-symbols` |
| Cheap blurred spin for heavy art | `StaticSpinSymbol`, `SpinTextureCache` | spinning-art | `static-spin-blur` |

## Spin feel and controls

| Goal | API | Page | Recipe |
|---|---|---|---|
| Spin / skip button | `isSpinning ? requestSkip() : playRound()` | skip | `skip-queued-request` |
| Button label per press | `reelSet.skipStage` (0, 1, 2) | skip | `skip-stage-button` |
| Slam everything now | `slamStop()` | skip | `slam-stop` |
| Skip that still plays the bounce | `.skipMode('quicken')` or `skipSpin({ mode: 'quicken' })` | skip | `skip-quicken` |
| Land reels in groups per press | `setReelGroups([[0, 1], [2, 3], [4]])` | skip | `reel-groups` |
| Turbo toggle, even mid-spin | `setSpeed('turbo', { live: true })` | feel | `turbo-mid-spin` |
| Wind-up before the spin | phase steps on START | feel | `steps-windup-start` |
| Heavier landing kick | phase steps on STOP | feel | `steps-land-impact` |
| Stop that brakes into its result | `SpeedProfile.brake` | feel | `stop-brake` |
| Custom stop behaviour | subclass `StopPhase`, `.phases(f => f.register('stop', MyStop))` | feel | `phase-subclass-stop` |

## Anticipation

| Goal | API | Page | Recipe |
|---|---|---|---|
| Tease the last reels | `setAnticipation([3, 4])` right after `setResult` | anticipation | `anticipation-teaser` |
| Tease from scatters in the result | `anticipationForScatters(grid, { symbol, trigger })` | anticipation | `scatter-anticipation` |
| Skip must not cut the tease | `setAnticipation(reels, { protect: 'once' })` | anticipation | `protected-anticipation` |
| Teases one after another | `setAnticipation(reels, { stagger })` | anticipation | `staggered-anticipation` |
| Near miss | anticipation plus a result that misses | anticipation | `near-miss` |

## Cascades

| Goal | API | Page | Recipe |
|---|---|---|---|
| Tumble chain until no wins | `.tumble(...)`, `runCascade({ detectWinners, nextGrid })` | cascade | `cascade-6x5` |
| Spin, then cascade | `spin()` then `runCascade` | cascade | `spin-then-cascade` |
| Show the win before the burst | `runCascade({ presentWinners })` | cascade | `destroy-winpresenter` |
| Board never looks empty | `tumble({ handover: 'reel' })` | cascade | `tumble-handover` |
| Refill as a wave | `setDropOrder('ltr', stepMs)` | cascade | `refill-ltr-wave` |

## Hold & Win

| Goal | API | Page | Recipe |
|---|---|---|---|
| Coins lock, others respin | `HoldAndWinBuilder`, `board.enter`, `board.respin` | hold-and-win | `hold-and-win` |
| Collector coin | board events plus `lift`, `setSymbolAt` | hold-and-win | `hold-and-win-collector` |
| Multiplier coin | coin `data` plus `setSymbolAt` | hold-and-win | `hold-and-win-multiplier` |
| Value labels on coins | `board.cellCenter(cell)` | hold-and-win | `coin-value-overlay` |
| Respin meter | `respins:changed` event | hold-and-win | `hold-and-win-meter` |

## Board shapes and big symbols

| Goal | API | Page | Recipe |
|---|---|---|---|
| 2x2, 3x3 symbols | `.symbolData({ BIG: { size: { reels: 2, cells: 2 } } })` | big-symbols | `big-symbols-mxn-square` |
| MultiWays (rows per reel per spin) | `.multiways(...)`, `setShape([...])` | big-symbols | `multiways` |
| Board grows reels (infinity) | `expand({ columns, step })` | infinity-reels | `infinity-reels` |
| A symbol splits into copies | `splitSymbol(reel, cell, ids)` | split-symbols | `split-tap` |

## Wilds, pins and features

| Goal | API | Page | Recipe |
|---|---|---|---|
| Sticky wild for N spins | `pin(reel, cell, 'WILD', { turns: N })` | wilds-and-pins | `sticky-wild-pin` |
| Walking wild | `movePin(from, to)` | wilds-and-pins | `walking-wild-pin` |
| Expanding wild | pin plus `setColumn` | wilds-and-pins | `expanding-wild-pin` |
| Multiplier wild | pin `payload` | wilds-and-pins | `multiplier-wild-pin` |
| Mystery symbols reveal | land a placeholder, then `setSymbolAt` | wilds-and-pins | `mystery-reveal-pin` |
| Transform a symbol in place | `setSymbolAt` at rest | wilds-and-pins | `symbol-transform` |
| Nudge a reel after landing | `nudge(reel, { distance, direction, incoming })` | nudge | `nudge`, `nudge-sequential` |
| Feature-mode strips | `frame.use(middleware)` / `frame.remove(name)` | symbols | `feature-mode-swap` |
| Which symbols may spawn where | `randomSymbols.set(pool, scope)` | symbols | `per-reel-symbol-pool`, `buffer-pool-exclude` |

## Wins, overlays and looks

| Goal | API | Page | Recipe |
|---|---|---|---|
| Highlight winning cells | `spotlight.show(positions)` with `{ reelIndex, cellIndex }` | cells-and-banners | `win-lines` |
| Paylines | `getCellBounds(reel, cell)` centres | cells-and-banners | `win-lines`, `paylines-custom-animation` |
| Tappable cells | `getCellBounds` hit areas | cells-and-banners | `cell-hit-areas`, `cell-bounds` |
| Rounded reel window | `.maskStrategy(...)` | masks | `mask-rounded-reels` |
| Symbol over the frame | `.symbolData({ id: { unmask: true, zIndex } })` | layers | `layering-unmask` |
| Curved drum reels | `.curve(...)` | reel-curvature | `curved-reels` |
| Spine landing animation rule | `autoPlayLanding: (ctx) => ...` | symbols | `spine-landing-rule` |
| Share Spine instances | `SpinePool` | symbols | `spine-pool-shared` |

Not here? Search https://pixi-reels.schmooky.dev/llms-faq.txt and the 230+ recipes in
`apps/site/src/recipes/` before deciding the library lacks it (see SKILL.md, "When the library falls short").
