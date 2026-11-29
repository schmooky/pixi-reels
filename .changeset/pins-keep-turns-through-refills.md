---
'pixi-reels': major
---

Change: a cascade's refills are part of the round its spin started, so they spend no pin turns. `refill()` fires `spin:start` and `spin:allLanded` like a spin, and each refill took a turn from every numeric pin and cleared every `'eval'` pin: a sticky wild "for 3 spins" could run out inside one cascade round, and an expanding wild held for the round vanished at the first refill. Turns now count spins, as `expand()` steps already did.
