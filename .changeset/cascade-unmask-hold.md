---
'pixi-reels': minor
---

Fix: an `unmask: true` symbol is no longer clipped by the mask during a cascade refill. A cell that does not move keeps its symbol above the mask through the place and drop-in, and a symbol that falls comes out from under the mask on its own landing instead of when its whole reel lands. For custom phases: `Reel.beginMotion(keep)` names the visible cells that stay put, and `Reel.liftUnmasked(cell)` lifts one cell whose symbol has settled.
