---
'pixi-reels': major
---

Change: every spin now has a watchdog. `ReelSetBuilder.spinTimeout(ms)` sets it (default 30 000 clock ms; `null` turns it off) and `SpinOptions.timeoutMs` overrides it per spin (`0` for none). A spin with no `setResult()` within it is voided and rejects with a `TimeoutError` instead of spinning forever. See [Migrating to 6.0.0](https://pixi-reels.schmooky.dev/reference/migrating-to-6-0/).
