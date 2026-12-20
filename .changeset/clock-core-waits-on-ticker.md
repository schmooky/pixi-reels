---
'pixi-reels': major
---

Change: waits run on the set's ticker. `clock.wait()` and every wait the engine makes (stop stagger, tumble and gravity holds, win presentation pauses, nudge `startDelay`, the spin `timeoutMs` watchdog) count down in clock time instead of on `setTimeout`, so a hidden tab stops them with the strips and tweens, and a headless test moves them by ticking. A wait resolves on the first frame at or past its time. A reel set now subscribes to its ticker once (the clock runs its tweens, waits and then the reels), and the clock and timelines no longer copy their lists every frame. Adds `ReelClock.pendingWaits`. See the 7.0 migration guide.
