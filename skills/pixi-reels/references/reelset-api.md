# ReelSet API

Synchronous unless the return type is a Promise. Errors throw at the call site.
On a set built from `pixi-reels/core`, a method whose feature was not `.use()`d throws and names
it: `cascade` (refill, destroySymbols, runCascade), `grow` (addReels, removeReels, addRows,
removeRows, setColumn, splitSymbol, resetColumns, expand), `layout` (resize, restore), `nudge`,
`pins` (pin, unpin, movePin, refreshPinOverlaysForReel), `skip` (setReelGroups, quicken presses,
tease protection), `multiways` (setShape), `curve` (setCurve), `swap` (swapSymbols), `promote`.
Full reference: https://pixi-reels.schmooky.dev/reference/api-reelset/

## The round

| Method | Notes |
|---|---|
| `spin(options?)` | `Promise<SpinResult>`, resolves on `spin:complete`. Options: `holdReels: number[]` (those reels stay still), `mode: 'standard' \| 'cascade'`, `signal` (abort). |
| `setResult(ColumnTarget[])` | the target grid; triggers the stop. Call once per round. `data: unknown[]` on a column lands on `symbol.data` per visible cell. Throws on a wrong column count or length. |
| `setAnticipation(reels, options?)` | reels that tease before they stop. Options: `stagger`, `slowdown`, `duration`, `protect: 'once' \| 'stepwise' \| 'always'` (a skip press cannot hide the tease). |
| `setStopDelays(ms[] \| null)` | per-reel stop delay for this round |
| `setDropOrder('ltr' \| 'rtl' \| 'all' \| number[] \| null, stepMs?)` | stop or refill order, wraps `setStopDelays` |
| `setMinimumSpinTime(ms \| ms[] \| null)` | per-reel spin floor |
| `isSpinning` | true between `spin:start` and `spin:complete` |
| `abortSpin(reason?)` | end the round when the server fails: no result yet, the reels go back to the board they started from; `spin:aborted` fires, `spin()` rejects. The watchdog (`builder.spinTimeout(ms)`, default 30 s) and `spin({ signal })` do the same. |

`SpinResult` has `symbols` (the visible grid), `wasSkipped`, `skipMode`, `skipContext`.

## Skip and slam

| Method | When |
|---|---|
| `requestSkip(options?)` | the safe button handler: queues until `setResult()` arrives |
| `skipSpin(options?)` | round-aware press: first press boosts (or auto-slams cascade refills), later presses free the rest. Throws before `setResult()`. `options.mode: 'slam' \| 'quicken'`. |
| `slamStop({ reels? \| except? })` | land now, no boost, no tease protection. Throws before `setResult()`. |
| `skipNudge(reel?)` | land a running `nudge()` |
| `skipStage` | `0` no press yet, `1` a protected tease still runs (keep the button live), `2` done |

## Speed

`speed` (SpeedManager), `setSpeed(name, { live? })`. A profile's `brake: { perSymbol?, crawl? }` slows the spin-out as the result scrolls in.

## Clock

`pause()`, `resume()`, `isPaused`, `timeScale` (get/set) freeze or scale the whole set: ticker delta, tweens
made through `reelSet.clock.tweens`, engine waits, Spine and animated sprites. `clock.wait(ms, signal?)`
is a pause-aware delay. Fires `clock:changed`.

## Layout and saved boards

- `resize({ symbolSize?, gap? })` at rest: new cell size and gap, board and data kept. Fires `layout:changed`.
- `restore({ grid, pins? })`: put back a board saved as `{ grid: getTargets(), pins: [...pins.values()] }`.
  Validates everything before it changes anything.

## Linked sets

`new ReelSetLink([grid, multiplier], { stop: 'together' | 'sequence' })`: `spin()` resolves with one
`SpinResult` per set, `setResult([gridA, gridB])`, `skip()`, `pause()`, `resume()`, `timeScale`.
If one set's spin rejects, the others are aborted.

## Wins

`spotlight.show(positions, options?)` dims the rest and plays `playWin()` on the winners;
`spotlight.hide()` ends it. `WinPresenter` cycles groups of wins and emits `win:start`,
`win:group`, `win:symbol`, `win:end`, and dims through `symbol.applyDim(alpha)`.
`viewport.showDim(alpha)` / `hideDim()` dims the board.

## Cells and the board

| Method | Notes |
|---|---|
| `getVisibleGrid()` | `string[][]` of visible ids (big-symbol stubs resolve to the anchor id) |
| `getTargets()` | the board as `ColumnTarget[]`; `setResult(reelSet.getTargets())` reproduces it |
| `getCellBounds(reel, cell)` | ReelSet-local rect, for paylines, hit areas, overlays |
| `getBlockBounds(reel, cell)` / `getSymbolFootprint(reel, cell)` | big symbol rect and anchor |
| `setSymbolAt(reel, cell, id)` | swap one cell at rest (throws on a pinned cell) |
| `getReel(i)` / `reels` | per-reel access; `reel.events`, `reel.getVisibleSymbols()` |
| `randomSymbols.set(pool, scope)` | narrow random filler at run time |
| `frame.use(mw)` / `frame.remove(name)` | frame middleware at run time |

## Pins

`pin(reel, cell, id, { turns, payload, ... })` places a sticky claim (`turns`: a number,
`'eval'` or `'permanent'`), applied now if idle or at the next `setResult()`. `unpin`, `getPin`,
`pins` (map keyed `"reel:cell"`), `movePin(from, to, opts)` animates a walking wild.

## Cascades

`runCascade({ detectWinners, nextGrid, presentWinners?, pauseAfterDestroyMs? })` runs a whole
chain: detect, present, destroy, refill, repeat until `detectWinners` returns `[]`.
`detectWinners(grid, level)` returns `{ reel, cell }[]`; `nextGrid(grid, winners, level)` returns
`ColumnTarget[]` with new symbols at the gravity-entry end and survivors packed in order.
`refill(...)` is the single-step version. Needs `.tumble()`.

## MultiWays and growing the board

- `setShape(rowsPerReel)` between `spin()` and `setResult()` (needs `.multiways()`).
- `addReels`, `removeReels`, `addRows`, `removeRows`, `setColumn`, `splitSymbol`, `resetColumns` at rest.
- `expand({ columns, step, anticipation, onStepAdded, onStepLanded, signal })` for infinity reels.
- `nudge(reel, { distance, direction, incoming })` pushes a landed reel; `incoming.length === distance`.

## Events (reelSet.events)

`spin:start`, `spin:allStarted`, `spin:stopping`, `spin:reelLanding`, `spin:reelLanded`,
`spin:allLanded`, `spin:complete`, `spin:aborted`, `listener:error`, `anticipation:reel`, `anticipation:reelEnd`,
`skip:requested`, `skip:completed`, `skip:queued`, `speed:changed`, `clock:changed`,
`layout:changed`, `spotlight:start`,
`spotlight:end`, `win:start`, `win:group`, `win:symbol`, `win:end`, `pin:placed`, `pin:moved`,
`pin:expired`, `shape:changed`, `nudge:start`, `nudge:complete`, `reels:added`,
`expand:complete`, and the `cascade:*` family. Per reel: `phase:enter`, `phase:exit`.
Unsubscribe with `events.off(name, fn)`. A listener that throws is caught and reported as
`listener:error`; it never breaks the round.

Payloads you will use most:

| Event | Arguments |
|---|---|
| `spin:start`, `spin:allStarted` | none |
| `spin:stopping` | `(reelIndex)`, a reel begins its stop |
| `spin:reelLanding` | `(reelIndex, symbols)`, touchdown, before the bounce |
| `spin:reelLanded` | `(reelIndex, symbols)`, fully at rest |
| `spin:allLanded`, `spin:complete` | `(result: SpinResult)` |
| `anticipation:reel` | `({ reelIndex, order, total })` |
| `anticipation:reelEnd` | `({ reelIndex })` |
| `speed:changed` | `(profile, previous)` |
| `pin:placed` / `pin:expired` | `(pin)` / `(pin, reason)` |
| Hold & Win `coin:locked` | `({ coin, locked, capacity })` |
| Hold & Win `respins:changed` | `({ value, reason })` |
| Hold & Win `board:full` / `feature:end` | `({ coins })` / `({ coins, rounds, full })` |

Full list: https://pixi-reels.schmooky.dev/reference/api-events/

## Teardown

`destroy()` releases pools, ticker callbacks, pin overlays and listeners. `isDestroyed` after.
