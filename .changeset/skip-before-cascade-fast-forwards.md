---
'pixi-reels': patch
---

Fix: a skip press during a cascade's opening spin fast-forwards the whole `runCascade()` chain, every refill landing at once, as the skip docs describe. The first auto-slammed refill counted as a fresh press and ended the chain after one stage with `wasSkipped: true`. A press during the chain still ends it.
