---
'@pixi-reels/kit': patch
---

Fix: `tapToSpin()`'s default round handles its spin promise from the start, so a host that destroys the reel set during the round's short wait for its result no longer logs an unhandled `AbortError` (5.0 rejects a round that a `destroy()` cuts off).
