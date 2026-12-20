---
'pixi-reels': minor
---

Perf: a faster tweener that makes far less garbage. Named eases are baked into a lookup table once and read by interpolation; a tween keeps its first property inline and plays a no-repeat run without repeat arithmetic; a delayed call or a timeline `call()` is a bare callback, not a tween; and a timeline keeps its children without wrapper objects, skipping the ones already finished. A cascade's fall and drop-in run as one reusable track per reel instead of a timeline with a call and a tween per cell, and the default landing bounce and destroy animation are one baked animation each. A 3-level 6x5 cascade now puts 39 animations on the clock the first time and 33 after (was 213), a 5x3 spin 23 (was 33), and frame CPU for that cascade drops by a third. `delayedCall()` returns an `Animation` (it moves nothing), and a negative `delay` throws.
