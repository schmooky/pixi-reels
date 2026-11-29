---
'pixi-reels': patch
---

Fix: a phase step that throws after an asynchronous step no longer leaves its reel halted and `spin()` pending for ever; like a throw from the first step, it logs `phase-chain-threw` and the spin resolves with `wasSkipped: true`.
