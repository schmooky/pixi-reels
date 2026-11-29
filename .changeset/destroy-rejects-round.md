---
'pixi-reels': major
---

Change: `destroy()` in the middle of a round rejects the round's promise with an `AbortError`, as `nudge()` already did: `spin()`, `refill()`, and the `runCascade()`, `expand()` and Hold & Win `respin()` calls that wait on them. The promise used to stay pending for good, so the code after its `await` never ran. A game that tears a set down mid-round and awaits the round should catch it: `.catch((e) => { if (e.name !== 'AbortError') throw e; })`.
