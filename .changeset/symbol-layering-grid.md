---
'pixi-reels': minor
---

Add: `builder.symbolLayering('grid')` draws every reel through one sorted layer inside the mask, so `symbolData.zIndex` (and a `symbolZIndex` resolver's reel term) orders symbols across reels: an oversized symbol draws over its neighbours on both sides, while the reels spin and while a cascade moves them. Only draw order changes; reels keep their containers and transforms. Ties between reels follow `reelStacking`. Under `'grid'` a filter on a reel container no longer reaches its symbols, and it cannot be combined with `curveMode('warp')` (the builder throws). The default `'reel'` is unchanged.
