---
'pixi-reels': minor
---

Add: `ReelSetLink` drives several reel sets as one round (a grid and a multiplier reel, a bonus strip above a grid). `spin()` resolves with every set's result, `setResult()` hands each set its grid together or in sequence, one `skip()` lands them all, and a failure in one set aborts the rest.
