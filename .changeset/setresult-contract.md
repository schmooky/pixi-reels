---
'pixi-reels': major
---

Fix: `setResult()` throws on the wrong number of columns, on a column whose visible length does not fit its reel, on more `data` entries than visible cells, and when no spin is in flight. A result that arrives after an aborted round warns (`late-result`) and is dropped instead of throwing from a stale server callback. See [Migrating to 6.0.0](https://pixi-reels.schmooky.dev/reference/migrating-to-6-0/).
