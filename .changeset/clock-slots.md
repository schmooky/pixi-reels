---
'pixi-reels': minor
---

Perf: the engine reuses its own animations instead of making new ones every spin.

- A reel keeps its start speed ramp and its landing bounce, and the clock keeps a pool of the calls behind step waits and cascade staggers. A 5x3 spin after the first puts no new object on the clock (was 23 a spin); a 3-level 6x5 cascade after the first makes 4 (was 33), since each symbol also keeps its destroy animation.
- `StaticSpinSymbol`: blurred snapshots that start a crossfade at the same instant share one clock animation (`BlurRamp`) instead of one tween each: 6 a spin on a 6x5 board with buffers instead of 42, served by 2 reused objects.
- Hold & Win: every cell's reel set runs inside the board's clock, the new `board.clock`. The board takes one ticker subscription instead of one per cell, and `board.clock.pause()` / `timeScale` pause or slow every cell at once. `new ReelClock(otherClock)` runs a clock inside another.
- `ReelBounce.animation` is valid until `done` settles: the reel plays the built-in bounce again on its next landing.
