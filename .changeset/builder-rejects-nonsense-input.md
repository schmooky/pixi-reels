---
'pixi-reels': major
---

Change: `ReelSetBuilder.build()` throws, naming the input, where it used to build something broken: a `symbolSize()` that is zero, negative or not a number; a weight in `weights()`, `randomSymbols()` or `symbolData()` that is negative, infinite or not a number; a `size` that is not a whole number of cells of at least 1 (a 0-cell size hung `splitSymbol()`); and `symbolData()` for an id that is not registered. A game that shares one `symbolData` table between sets that register different symbols must pass each set only its own ids.
