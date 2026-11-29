---
'pixi-reels': patch
---

Fix: a symbol whose `onReelLanded()` throws (a missing landing animation, say) no longer leaves `spin()` pending for good. The throw is reported on the notice channel as `symbol-hook-threw` and the reel lands anyway; it used to escape the landing, and the recovery slam called the same hook again.
