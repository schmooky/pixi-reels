# Mechanics

Each section links to the live docs page, where every demo runs with its full source beside it.
Copy the closest recipe instead of inventing a pattern.

## Anticipation (tease)
https://pixi-reels.schmooky.dev/mechanics/anticipation/

```ts
import { anticipationForScatters } from 'pixi-reels';

const spin = reelSet.spin();
const grid = (await server.spin()).map((visible) => ({ visible }));
reelSet.setAnticipation(anticipationForScatters(grid, { symbol: 'SCAT', trigger: 2 }));
reelSet.setResult(grid);
await spin;
```

Call `setAnticipation` in the same tick as `setResult` (either order), while the reels still spin.

`anticipationForScatters(grid, { symbol, trigger = 2, mode = 'all-remaining' })` counts `symbol`
in the visible cells left to right; once the count reaches `trigger`, the reels after that one
tease. `mode: 'scatter-only'` keeps only the later reels that hold the symbol. Returns `[]` when
the count never reaches `trigger`.

`setAnticipation(reels, options)`: `stagger` (ms or `'sequential'`), `slowdown: { from, to }`,
`curve: [{ speed, duration, ease, hold? }]`, `cells` (tease for N symbols of travel),
`protect: 'once' | 'stepwise' | 'always'` (a skip press cannot cut the tease).
Events: `anticipation:reel` `({ reelIndex, order, total })`, `anticipation:reelEnd` `({ reelIndex })`.

## Cascades and tumbles
https://pixi-reels.schmooky.dev/mechanics/cascade/

Needs `.tumble({ fall, dropIn })` on the builder (and `.use(cascade)` from `pixi-reels/cascade`
when building from `pixi-reels/core`).

```ts
reelSet.setDropOrder('ltr');                 // the first land reveals left to right
const spin = reelSet.spin();
reelSet.setResult(firstGrid);
await spin;

reelSet.setDropOrder('all');                 // refills drop together
const summary = await reelSet.runCascade({
  detectWinners: (grid) => findWinningCells(grid),          // [] ends the chain
  nextGrid: (grid, winners) => server.refill(grid, winners), // ColumnTarget[]
  pauseAfterDestroyMs: 250,
});
```

Signatures: `detectWinners(grid: string[][], level: number) => Cell[] | Promise<Cell[]>` where
`Cell = { reel, cell }`; `nextGrid(grid: string[][], winners: Cell[], level: number) =>
ColumnTarget[] | Promise<...>`. Also `presentWinners`, `pauseAfterDestroyMs`, `maxChain`,
`signal`. Resolves with a summary (`chainLength`, `totalWinners`, `wasSkipped`).

`nextGrid` must follow gravity: per reel, `winners.length` new symbols at the entry end,
survivors packed against the exit end in their original order. The engine animates your grid,
it does not reorder it. A symbol class can override `playDestroy({ delay, signal })` for its burst.

## Hold & Win
https://pixi-reels.schmooky.dev/mechanics/hold-and-win/

```ts
import { HoldAndWinBuilder } from 'pixi-reels';

const board = new HoldAndWinBuilder<{ value: number }>()
  .grid(5, 3)
  .cellSize(120, { gap: 6 })
  .symbols((r) => r.register('coin', CoinSymbol, {}))
  .weights({ coin: 1, empty: 3 })
  .respins(3)
  .ticker(app.ticker)
  .build();
app.stage.addChild(board.container);

board.enter(seedCoins);               // HwCoin[]: { cell: { reel, cell }, id, data? }
let res;
do {
  res = await board.respin(await server.respinHits()); // hits reset the counter
} while (!res.done);
```

Events: `coin:locked`, `respins:changed`, `board:full`, `feature:end`. Helpers: `dim()`,
`dimSymbols()`, `lift(cell)`, `playWin(cells)`, `setSymbolAt(cell, id, data)`, `skip()`, `reset()`.
The bonus state machine (when to enter, totals, jackpots) is game code.

## Big symbols
https://pixi-reels.schmooky.dev/mechanics/big-symbols/

Declare the footprint; land it by putting its id at the anchor cell (top-left of the block).

```ts
.symbolData({ BIG: { size: { reels: 2, cells: 2 } } })
```

`reels` spans the cross axis and `cells` the main axis, in every orientation. A big symbol has
weight 0 by default, so it only lands. Query it with `getSymbolFootprint` / `getBlockBounds`.

## MultiWays
https://pixi-reels.schmooky.dev/mechanics/big-symbols/

```ts
.multiways({ minCells: 2, maxCells: 7, reelExtent: 600 })

const spin = reelSet.spin();
reelSet.setShape([3, 5, 7, 4, 6, 2]);   // between spin() and setResult()
reelSet.setResult(grid);                  // each column's length matches its shape
await spin;
```

## Nudge
https://pixi-reels.schmooky.dev/mechanics/nudge/

```ts
await reelSet.nudge(2, { distance: 1, direction: 'forward', incoming: ['WILD'] });
```

`incoming.length` must equal `distance`. `skipNudge(reel?)` lands it now.

## Wilds, pins and mystery symbols
https://pixi-reels.schmooky.dev/mechanics/wilds-and-pins/

```ts
reelSet.pin(2, 1, 'WILD', { turns: 3 });           // sticky for 3 spins
reelSet.pin(4, 0, 'WILD', { turns: 'permanent' });
await reelSet.movePin({ reel: 2, cell: 1 }, { reel: 1, cell: 1 }); // walking wild
```

A pin wins over `setResult` for its cell. `turns` defaults to `'permanent'`. Placed at rest, a
pin shows at once; each landing (`spin:allLanded`) spends one turn, and the pin expires on the
landing of its last turn, so `{ turns: 2 }` holds the cell for the next two spins and the third
spin lands your result there. `pin:placed`, `pin:moved`, `pin:expired` fire. `getPin()` returns
the live pin object: copy fields you want to compare later.
Mystery symbols: land a placeholder id, then `setSymbolAt` every placeholder to the revealed id.

## Orientation and direction
https://pixi-reels.schmooky.dev/mechanics/orientation-and-direction/

`.orientation('horizontal')`, `.direction('reverse')`, `.directionPerReel([...])`.
Cell `(reel, cell)` and all sizes stay screen space; art stays upright. Big symbols that span
reels cannot be combined with `directionPerReel`.

## Curved reels
https://pixi-reels.schmooky.dev/mechanics/reel-curvature/

`.curve(0.35)` or `.curve({ amount, ... })`, `.curvePerReel([...])`, `.curveFocus('reel' | 'set-lean' | 'set')`,
`reelSet.setCurve(...)` at run time.

## Masks and layers
https://pixi-reels.schmooky.dev/mechanics/masks/ and /mechanics/layers/

`.maskStrategy(...)` for rounded or custom windows. `.symbolData({ SCAT: { unmask: true, zIndex: 10 } })`
draws a symbol over the frame. `.symbolLayering('grid')` sorts symbols across reels.

## Skip and slam
https://pixi-reels.schmooky.dev/mechanics/skip/

Button handler: `reelSet.isSpinning ? reelSet.requestSkip() : startRound()`.
`builder.skipMode('quicken')` lands reels sooner but keeps spin-out and bounce;
`setReelGroups(...)` lands reels in groups per press.

## Infinity reels and split symbols
https://pixi-reels.schmooky.dev/mechanics/infinity-reels/ and /mechanics/split-symbols/

`reelSet.expand({ columns, step, onStepLanded })` grows the board as the result asks.
`reelSet.splitSymbol(reel, cell, ids)` breaks one symbol into several cells.

## Wins and paylines
https://pixi-reels.schmooky.dev/mechanics/cells-and-banners/

Evaluate wins in game code. Present them with `reelSet.spotlight.show(cells)` or `WinPresenter`,
and draw paylines from `getCellBounds(reel, cell)` centres (`WinLines` in `pixi-reels/debug`
is a reference implementation).

## Sound

Wire audio to events, or use `attachReelSounds(reelSet, cues)` / `attachBoardSounds(board, cues)`
with your own player (`zvukPort` adapts a zvuk engine).
