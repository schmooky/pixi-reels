# Testing and debugging

## Headless tests (Node, no renderer)

```ts
import { describe, expect, it } from 'vitest';
import { captureEvents, createTestReelSet, expectGrid } from 'pixi-reels/testing';

describe('my mechanic', () => {
  it('lands the server grid', async () => {
    const { reelSet, spinAndLand, destroy } = createTestReelSet({
      reels: 3,
      visibleCells: 3,
      symbolIds: ['A', 'B', 'WILD'],
    });
    const events = captureEvents(reelSet, ['spin:reelLanded', 'spin:complete']);

    await spinAndLand([
      { visible: ['A', 'A', 'A'] },
      { visible: ['B', 'WILD', 'B'] },
      { visible: ['A', 'B', 'A'] },
    ]);

    expectGrid(reelSet, [['A', 'A', 'A'], ['B', 'WILD', 'B'], ['A', 'B', 'A']]);
    expect(events.length).toBeGreaterThan(0);
    destroy();
  });
});
```

`createTestReelSet(options)` builds a set with `HeadlessSymbol` and a `FakeTicker`: no renderer,
DOM or textures. Options: `reels`, `visibleCells` (number or per reel), `multiways`,
`symbolIds`, `weights`, `symbolData`, `symbolSize`, `symbolGap`, `orientation`, `direction`,
`directionPerReel`, `curve`, `tumble` (`{}` for defaults, needed for `runCascade`),
`initialFrame`, `gsap`. It returns `{ reelSet, ticker, advance(ms), spinAndLand(grid), destroy() }`.

### Fast path vs natural stop

`spinAndLand(grid)` slams, so it is deterministic and instant, but it skips the STOP and
ANTICIPATION phases. Use it for pins, grids and state. To test anything that animates
(anticipation, a natural stop, cascades, nudges), drive GSAP from the fake ticker first,
or the promise never settles:

```ts
import type { Ticker } from 'pixi.js';
import { anticipationForScatters, driveGsapWithTicker } from 'pixi-reels';
import { captureEvents, createTestReelSet } from 'pixi-reels/testing';

/** Step the fake clock until `promise` settles. */
async function pump<T>(advance: (ms: number) => void, promise: Promise<T>, limitMs = 30_000): Promise<T> {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let t = 0; t < limitMs && !done; t += 50) {
    advance(50);
    await new Promise((r) => setTimeout(r, 0)); // let engine promises resolve between frames
  }
  if (!done) throw new Error(`did not settle within ${limitMs} ms of fake time`);
  return promise;
}

const { reelSet, ticker, advance, destroy } = createTestReelSet({ reels: 5, visibleCells: 3, symbolIds: ['A', 'K', 'SCAT'] });
const stopGsap = driveGsapWithTicker(ticker as unknown as Ticker); // one clock for GSAP and the reels
const events = captureEvents(reelSet, ['anticipation:reel', 'spin:complete']);

const grid = serverGrid.map((visible) => ({ visible }));
const spin = reelSet.spin();
advance(200);
reelSet.setResult(grid);
reelSet.setAnticipation(anticipationForScatters(grid, { symbol: 'SCAT' }));
const result = await pump(advance, spin);   // result.wasSkipped === false

stopGsap();
destroy();
```

`captureEvents(reelSet, names)` returns a live array of `{ event, args }`. `expectGrid(reelSet, rows)`
compares the visible grid, one array per reel. `countSymbol(reelSet, id)` counts visible ids.

## Runtime snapshot (browser)

```ts
import { enableDebug } from 'pixi-reels';
enableDebug(reelSet); // window.__PIXI_REELS_DEBUG
```

| Call | Gives |
|---|---|
| `__PIXI_REELS_DEBUG.log()` | ASCII grid + state |
| `__PIXI_REELS_DEBUG.snapshot()` | JSON: `isSpinning`, `currentSpeed`, `visibleCells`, `grid`, per-reel `speed`, `isStopping`, `visibleSymbols` |
| `__PIXI_REELS_DEBUG.trace()` | logs every domain event as it fires |
| `__PIXI_REELS_DEBUG.metrics()` | per spin: each phase's start and end per reel, stop request, landing, tease window, skips |

With a browser tool, evaluate these instead of reading pixels.

## Canvas overlay

```ts
import { debugOverlay } from 'pixi-reels/debug'; // needs pixi-silk
const overlay = debugOverlay(reelSet, { layers: 'all', live: true, ticker: app.ticker });
// layers: mask, cells, buffers, thresholds, axis, feed, bounds, blocks, pins, hud, metrics, timeline
overlay.describe(); // the overlay as JSON
```

## Failure patterns

| Symptom | Usual cause |
|---|---|
| Symbols scatter or jump after a few spins | custom symbol does layout outside `resize()` |
| Tweens freeze in a background tab or iframe | GSAP not driven by the Pixi ticker: `driveGsapWithTicker(app.ticker)` |
| Win animation never plays | two gsap copies: pass one to `builder.gsap()` and `driveGsapWithTicker` |
| `spin()` never resolves | `setResult()` was never called or has the wrong number of reels or cells; in a test, GSAP is not driven by the fake ticker |
| `skipSpin()` throws | pressed before `setResult()`: use `requestSkip()` |
| Grid lands shifted on a sideways reel | art rotated by hand, or coordinates swapped; keep everything screen space |
| Spine symbol invisible | `registerMarrowAssets()` ran after the asset loaded, or atlas pages not next to the `.atlas` |
| `TypeError` on `string[][]` | wrap grids: `grid.map((visible) => ({ visible }))` |
| Old-looking API (`rows`, `above`, `spine.state`) | code written for pixi-reels 1.x to 4.x; see the migration guides |
