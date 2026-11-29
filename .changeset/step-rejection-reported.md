---
'pixi-reels': patch
---

Fix: a phase step whose promise rejects is reported on the notice channel as `phase-step-rejected`. It was swallowed without a trace and the round went on as if the step had worked; the round still goes on. A step cancelled through `ctx.signal` stays quiet.
