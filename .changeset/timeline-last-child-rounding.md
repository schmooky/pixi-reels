---
'pixi-reels': patch
---

Fix: a timeline always finishes its last child. Rounding in the sum of the children's times could leave that child just short of its end when the timeline completed, so its `onComplete` or a `delayedCall` placed last never ran, and a default anticipation of some lengths (`anticipationDelay: 2250`) kept the reel spinning forever.
