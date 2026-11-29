---
'pixi-reels': patch
---

Fix: `slamStop()` called from a `spin:reelLanded` listener finishes the round once. The landing that ran the listener finished it again, so `spin:allLanded` and `spin:complete` fired several times and every pin counted several turns for one spin.
