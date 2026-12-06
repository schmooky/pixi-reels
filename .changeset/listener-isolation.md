---
'pixi-reels': minor
---

Change: a listener that throws no longer breaks the engine. `EventEmitter` catches it, runs the remaining listeners, and reports it: as `listener:error` on `reelSet.events` (with `reelIndex` for a `reel.events` listener), or logged with code `listener-threw` when nothing listens. `emitter.setErrorHandler(fn)` routes errors for any emitter. A `spin:start` listener that throws no longer rejects the spin.
