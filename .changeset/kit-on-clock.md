---
'@pixi-reels/kit': minor
---

The kit's symbols animate on the reel set's clock (`this.tweens`) instead of global gsap, so pausing a set, its `timeScale` and a hidden tab reach `BlurSpriteSymbol`, `CoinSymbol`, `CloverSymbol` and `StickerSymbol` too. `playMotion(rig, name, tweens, on?)` now takes the `Tweener` to run on, as its third argument: pass a symbol's `this.tweens` or a clock's `tweens`. `bezierFly()` still runs on gsap, which stays a kit dependency for it.
