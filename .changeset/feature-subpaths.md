---
'pixi-reels': minor
---

Add: `pixi-reels/core` and five feature entries, `pixi-reels/cascade`, `/grow`, `/layout`, `/nudge` and `/drive` (ADR 025). `pixi-reels/core` exports everything `pixi-reels` does, but its `ReelSetBuilder` installs no optional mechanic; add the ones a game calls with the new `builder.use(...features)`:

```ts
import { ReelSetBuilder } from 'pixi-reels/core';
import { cascade } from 'pixi-reels/cascade';

const reelSet = new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }) /* ... */.build();
```

A line slot built this way bundles to about 45 KB gzipped instead of 58 KB. Nothing changes for imports from `pixi-reels`: its builder installs every feature, and both entries build the same `ReelSet` class. On a set built without a feature, that feature's methods (`refill`, `runCascade`, `destroySymbols`; `addReels`, `addRows`, `setColumn`, `splitSymbol`, `expand` and the rest of growth; `resize`, `restore`; `nudge`) throw an error naming the import to add, and `.tumble()` or `motionModel('drive')` throw at `build()`.
