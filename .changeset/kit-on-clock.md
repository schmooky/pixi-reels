---
'@pixi-reels/kit': minor
---

The kit no longer depends on gsap. Its symbols animate on the reel set's clock (`this.tweens`), so pausing a set, its `timeScale` and a hidden tab reach `BlurSpriteSymbol`, `CoinSymbol`, `CloverSymbol` and `StickerSymbol` too. `playMotion(rig, name, tweens, on?)` now takes the `Tweener` to run on as its third argument: pass a symbol's `this.tweens` or a clock's `tweens`. `bezierFly(obj, from, to, opts)` takes it as a required `opts.tweens` (`board.clock.tweens` or `reelSet.clock.tweens`); cut a flight short with `tweens.killTweensOf(obj)` on that clock, which still settles the flight's promise.
