---
'pixi-reels': minor
---

Add: a defined recovery for a round that cannot finish. `reelSet.abortSpin(reason)` ends it; with no result yet the round is void and the reels go back to the board they started from (never onto symbols no server sent), with a result they land on it. `spin:aborted` (`{ cause, error, voided }`) fires instead of `spin:complete`, no skip events fire, and `spin()` rejects. The spin `signal` and the watchdog run the same path. `ReelSetLink.abortSpin()` does it for every linked set.
