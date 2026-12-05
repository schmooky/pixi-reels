---
'pixi-reels': minor
---

Add: `reelSet.resize({ symbolSize, gap })` lays the board out at a new cell size or gap at rest, keeping every symbol and its data, and fires `layout:changed`. `reelSet.restore({ grid, pins })` puts a saved board back in one call (grid, cell data, pins, and the MultiWays shape from the column lengths), validating everything before it changes anything.
