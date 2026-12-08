---
'pixi-reels': minor
---

Add: `SpeedProfile.brake` (`{ perSymbol?, crawl?, response? }`), a built-in braking stop. The spin-out slows with the symbols it still has to feed in instead of running at full speed until the bounce. Replaces the `StopPhase` subclass the stop-brake recipe used to need.
