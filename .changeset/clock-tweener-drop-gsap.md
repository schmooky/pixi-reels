---
'pixi-reels': major
---

Remove: the engine no longer depends on GSAP. Every engine tween (spin ramps, landing bounces, anticipation, cascades, nudges, pin flights, symbol win pulses) runs on the reel set's own clock, advanced by the set's ticker, so strips and tweens move on the same frame and pause and time scale reach every tween. `gsap` is no longer a peer dependency. `ReelSetBuilder.gsap()`, `driveGsapWithTicker()`, the `Gsap` type, `ReelConfig.gsap`, `ReelSymbol.bindGsap()`, `ReelClock.adopt()` and the harness `gsap` option are removed; `reel.gsap`, `ctx.gsap`, a symbol's `this.gsap` and `clock.gsap` are now `reel.tweens`, `ctx.tweens`, `this.tweens` and `clock.tweens`, a tweener with `to`, `fromTo`, `timeline`, `delayedCall` and `killTweensOf`. GSAP ease names keep working, and an ease may also be a function. Headless tests await engine tweens with the new `h.run(promise)` / `FakeTicker.runUntil(promise)`. See the 7.0 migration guide.
