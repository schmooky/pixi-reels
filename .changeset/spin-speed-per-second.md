---
'pixi-reels': major
---

Change: a reel spins at the same speed on every display. `StandardMode` capped each frame's step at half a slot, so the speed depended on the refresh rate: at 60 Hz every profile above 30 slots a second (Turbo's 50, SuperTurbo's 80) spun at exactly 30, no faster than Normal; at 120 Hz they reached 50 and 60; below 60 fps Normal slowed down. The cap is per second now, at what 60 Hz allowed: `MAX_SPIN_SPEED`, 30 slots a second, newly exported. At 60 Hz nothing changes; on a faster display a profile above 30 spins at 30, and below 60 fps a reel keeps its speed. `CascadeMode` gets the same treatment at `MAX_CASCADE_SPEED`, 60 slots a second (a slot a frame at 60 Hz). However long a frame is, the strip moves in steps of at most half a slot, so a stopping reel still lands exactly on its target frame.
