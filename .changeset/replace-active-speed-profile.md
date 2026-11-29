---
'pixi-reels': patch
---

Fix: `reelSet.speed.addProfile(name, profile)` under the active profile's name now makes the new profile the active one at once (a spin already running finishes on the old one) instead of keeping the old one until the next `setSpeed()`; it fires no `speed:changed`.
