---
'pixi-reels': minor
---

Add: symbol hooks `onReelAnticipationEnd()` (the tease on this reel ended) and `onReelIdle()` (the round completed or a win presentation ended), and `applyDim(alpha)`, which `WinPresenter` now dims through instead of writing `view.alpha`. Override it for a tint or a Spine dim animation.
