---
'pixi-reels': patch
---

Fix: a skip press (`skipSpin()`, `slamStop()`, `requestSkip()`) while a MultiWays reshape is migrating a pin no longer throws a `TypeError`; the round lands as it should.
