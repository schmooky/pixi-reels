---
'pixi-reels': patch
---

Fix: a `once()` listener runs at most once, even when a listener before it re-emits the same event during dispatch.
