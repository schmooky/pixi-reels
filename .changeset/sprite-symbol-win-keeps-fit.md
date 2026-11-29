---
'pixi-reels': patch
---

Fix: `SpriteSymbol` art no longer jumps to its native texture size after a win; the pulse swells from the size `resize()` fitted it to, and `stopAnimation()` returns to that size.
