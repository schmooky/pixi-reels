---
'pixi-reels': minor
---

Add: one clock per reel set. `reelSet.pause()`, `resume()`, `isPaused` and `timeScale` freeze or scale everything the set runs: the ticker delta, its GSAP tweens, stop delays, gravity holds, win-cycle waits, and Spine and animated-sprite symbols. `reelSet.clock` exposes the clocked `gsap` and a pause-aware `wait(ms, signal?)`; symbols can react in `onClockChange(state)`. Fires `clock:changed`.
