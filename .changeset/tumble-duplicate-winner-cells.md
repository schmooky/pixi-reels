---
'pixi-reels': patch
---

Fix: a winner cell listed twice in `refill()` or `runCascade()` (two overlapping wins on one cell) is refilled once, so untouched survivors no longer jump up the reel and slide back; `computeDropOffsets` counts distinct cells.
