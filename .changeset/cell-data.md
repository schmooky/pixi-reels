---
'pixi-reels': minor
---

Add: `ColumnTarget.data`, one value per visible cell (a multiplier, a coin value, a mystery reveal). It lands with the result on `symbol.data`; a symbol class draws it in `onDataChange(data)`. `getTargets()` returns it, `initialFrame()` accepts it, and it is cleared when the symbol returns to the pool.
