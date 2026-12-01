---
'pixi-reels': minor
---

Add: `reelSet.setSpeed(name, { live: true })` moves the round in flight onto the new profile, not just the next spin. Running phases retime what they have left (the start and stop stagger, the ramp, the spin speed, the bounce, a tumble's fall, place delay and drop-in) and the phases still to come run on the new profile, so a turbo pressed mid-spin takes effect at once. Without `live` nothing changes. Custom phases opt in by overriding `ReelPhase.onRespeed(previous)`, with `retime()`, `retimeStep()`, `currentStep`, `timingFor()` and the exported `respeedRate()` to help.
