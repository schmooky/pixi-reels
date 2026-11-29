---
'pixi-reels': patch
---

Fix: overlapping `playDestroy()`, `playIn()` or `playOut()` calls on one symbol, such as a cascade destroying every cell of a tall symbol, restore its original pivot and position, so it is no longer drawn half a block off in the cells that reuse it.
