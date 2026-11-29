---
'pixi-reels': patch
---

Fix: Hold & Win `enter(seed)` and `activate(cells)` that throw on a bad entry now change nothing. `enter()` locked the coins listed before the bad one, so a retry carried them into the feature and its `feature:end`; `activate()` woke the cells listed before the bad one without reporting them, so a retry skipped them as already active and their `cells:activated` never fired.
