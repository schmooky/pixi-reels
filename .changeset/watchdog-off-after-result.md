---
'pixi-reels': patch
---

Fix: the `timeoutMs` watchdog of `spin()` is off once `setResult()` is called. A result that arrived just inside the timeout was rejected with "setResult() was never called" while its reels were still landing.
