---
'pixi-reels': minor
---

Add: `pixi-reels/core` and eleven feature entries, `pixi-reels/skip`, `/pins`, `/cascade`, `/multiways`, `/grow`, `/layout`, `/nudge`, `/drive`, `/curve`, `/swap` and `/promote` (ADR 025). `pixi-reels/core` exports everything `pixi-reels` does, but its `ReelSetBuilder` installs no optional mechanic; add the ones a game calls with the new `builder.use(...features)`:

```ts
import { ReelSetBuilder } from 'pixi-reels/core';
import { skip } from 'pixi-reels/skip';
import { pins } from 'pixi-reels/pins';

const reelSet = new ReelSetBuilder().use(skip, pins) /* ... */.build();
```

A line slot built this way bundles to about 35 KB gzipped instead of 53 KB (production build). Nothing changes for imports from `pixi-reels`: its builder installs every feature, and both entries build the same `ReelSet` class. On a set built without a feature, that feature's methods throw an error naming the import to add:

- `skip`: `setReelGroups()`, `'quicken'` presses, `setAnticipation(reels, { protect })`. Most games want it; a plain skip press, `skipSpin()` and `slamStop()` work without it.
- `pins`: `pin()`, `unpin()`, `movePin()`, `refreshPinOverlaysForReel()`. Reading `pins` and `getPin()` works without it.
- `cascade`: `refill()`, `runCascade()`, `destroySymbols()`.
- `multiways`: `setShape()`.
- `grow`: `addReels()`, `addRows()`, `setColumn()`, `splitSymbol()`, `expand()` and the rest of growth.
- `layout`: `resize()`, `restore()`.
- `nudge`: `reelSet.nudge()`, `reel.nudge()`.
- `curve`: `setCurve()`.
- `swap`: `swapSymbols()`. `promote`: `promote()`.

Builder options whose feature is missing throw at `build()`: `.tumble()`, `.multiways()`, `.curve()` / `.curvePerReel()`, `motionModel('drive')` and `skipMode('quicken')`.
