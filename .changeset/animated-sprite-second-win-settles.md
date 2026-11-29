---
'pixi-reels': patch
---

Fix: a second `AnimatedSpriteSymbol.playWin()` settles the first call's promise, so a win that lists two cells of one tall symbol no longer hangs `WinPresenter.show()`.
