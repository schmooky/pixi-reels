---
'pixi-reels': minor
---

`ReelClock.pauseWhenHidden(page?)` pauses a clock while the page is hidden and resumes it when the page is visible again, resuming only a pause it made itself. `clock.paused` and `clock.subscribe()` report it, so a game can mute sound or show a paused state, and it stops time where a hidden page still gets frames. Call it on `reelSet.clock` or `board.clock`; it returns the function that stops watching, and destroying the clock stops it too. New tests cover a hidden tab with a real Pixi ticker: tweens, waits and the spin watchdog hold through the gap and carry on by one capped frame.
