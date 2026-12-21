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
`initialFrame`. It returns `{ reelSet, ticker, advance(ms), run(promise), spinAndLand(grid), destroy() }`.

### Fast path vs natural stop

`spinAndLand(grid)` slams, so it is deterministic and instant, but it skips the STOP and
ANTICIPATION phases. Use it for pins, grids and state. To test anything that animates
(anticipation, a natural stop, cascades, nudges), tick the fake ticker until it settles with
`run(promise)`: the engine's tweens move only when the set's ticker ticks.

```ts
import { anticipationForScatters } from 'pixi-reels';
import { captureEvents, createTestReelSet } from 'pixi-reels/testing';

const { reelSet, advance, run, destroy } = createTestReelSet({ reels: 5, visibleCells: 3, symbolIds: ['A', 'K', 'SCAT'] });
const events = captureEvents(reelSet, ['anticipation:reel', 'spin:complete']);

const grid = serverGrid.map((visible) => ({ visible }));
const spin = reelSet.spin();
advance(200);
reelSet.setResult(grid);
reelSet.setAnticipation(anticipationForScatters(grid, { symbol: 'SCAT' }));
const result = await run(spin);   // ticks until it settles; result.wasSkipped === false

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
| A custom symbol's tween ignores `pause()` | it was made with your own gsap, not `this.tweens` |
| `spin()` never resolves | `setResult()` was never called or has the wrong number of reels or cells; in a test, the fake ticker is not ticking (`run(promise)`) |
| `skipSpin()` throws | pressed before `setResult()`: use `requestSkip()` |
| Grid lands shifted on a sideways reel | art rotated by hand, or coordinates swapped; keep everything screen space |
| Spine symbol invisible | `registerMarrowAssets()` ran after the asset loaded, or atlas pages not next to the `.atlas` |
| `TypeError` on `string[][]` | wrap grids: `grid.map((visible) => ({ visible }))` |
| Old-looking API (`rows`, `above`, `spine.state`) | code written for pixi-reels 1.x to 4.x; see the migration guides |
