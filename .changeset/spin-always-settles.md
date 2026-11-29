---
'pixi-reels': patch
---

Fix: a `spin()` promise always settles, and a reel set is never left "spinning" with nothing in flight. Five ways it could hang are gone.

- **Autoplay.** `spin()` called from a `spin:complete` (or `spin:allLanded`) listener is a round of its own. The round that had just landed never resolved, and the new one resolved at once with the old round's grid, before its reels moved.
- **A listener that throws.** On `spin:start`, `spin()` and `refill()` reject with the listener's error and the set is at rest; it stayed spinning for good, and every later `spin()` threw "Cannot start a new spin while one is in progress". On `spin:complete` or `spin:allLanded`, the promise still resolves and the error reaches whoever landed the round.
- **A symbol nobody registered.** `setResult()` throws, and `refill()` and `runCascade()` reject, for a target cell that names an unregistered symbol: `setResult() column 0: symbol 'typo' is not registered`. The id was accepted and failed later inside the reel, where the round could no longer end. A cell a big symbol covers still takes any placeholder, and the column of a held reel is not read.
- **A skip with every reel held.** `skipSpin()`, `slamStop()` or an aborted `signal` in the same tick as `spin({ holdReels })` with every reel held ends the round. The same path ends a round whose last reel threw from a `spin:reelLanded` listener.
- **A block that does not fit in `refill()`.** A big symbol whose block runs off the board rejects before the round starts, as the JSDoc said. It rejected after, and left the set spinning.
