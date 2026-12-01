---
'pixi-reels': minor
---

Add: `Reel.stopFeedRemaining`, the number of wraps a stopping reel has left until its result frame is fully on the strip, counting the tail of a tall block that is still feeding in. A custom stop phase that scrolls its result in (a braking stop, an entrance that starts as a symbol scrolls in) can now read it instead of the internal `stopSequencer`. The built-in `spinOut` step waits on it too.
