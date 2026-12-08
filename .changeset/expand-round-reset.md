---
'pixi-reels': patch
---

Fix: `expand()` starts a round of its own. Its steps used to continue the previous round, so after a slammed base round `skipStage` read `2` through the first press of the expansion and a group-by-group walk ended a press early.
