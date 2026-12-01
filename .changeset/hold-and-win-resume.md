---
'pixi-reels': minor
---

Add: `HoldAndWinBoard.resume()` continues a feature that ended only because the board filled, once `release()` or `activate()` has freed a cell. The coins, the respin counter and the round stay as they were, and a new `feature:resume` event fires. Boards whose symbols can leave their cell after landing (a Mystery revealing into nothing) no longer need the undocumented `enter([])` workaround to take one more respin. `resume()` throws after a feature that ran out of respins, and on a board that is still full.
