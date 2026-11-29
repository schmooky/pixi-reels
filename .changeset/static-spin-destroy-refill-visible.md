---
'pixi-reels': patch
---

Fix: a `StaticSpinSymbol` destroyed at rest and then refilled with the same id shows its art again, instead of staying blank until the next spin.
