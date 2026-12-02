---
'pixi-reels': minor
---

Add: `reelSet.setSpeed(name, { live: true })` moves the round in flight onto the new profile, not just the next spin. Running phases retime what they have left (the start and stop stagger, the ramp, the spin speed, the bounce, a tumble's fall, place delay and drop-in) and the phases still to come run on the new profile, so a turbo pressed mid-spin takes effect at once. Two things keep the profile the round started with: anticipation teases (whether a reel teases, for how long, and the skip protection around it), and a reel a `'quicken'` press sent to land on a named profile. Without `live` nothing changes. Custom phases opt in by overriding `ReelPhase.onRespeed(previous)`, with `retime()`, `retimeStep()`, `currentStep`, `timingFor()` and the exported `respeedRate()` to help.
