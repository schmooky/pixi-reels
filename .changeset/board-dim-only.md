---
'pixi-reels': minor
---

Add: `dim({ only })` and `dimSymbols({ only })` on `BoardGrid` and `HoldAndWinBoard` dim just the named cells and leave the rest alone, alongside `except`. Passing both throws, and the new `BoardDimOptions` type rejects it at compile time. `only: []` dims nothing.
