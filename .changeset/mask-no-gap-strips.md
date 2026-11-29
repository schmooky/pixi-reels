---
'pixi-reels': major
---

Change: the default mask no longer cuts a strip out of the art at the gap between two reels. `RectMaskStrategy` still draws one rect per reel and still clips each reel at its own two ends, so a pyramid keeps its steps and hides its buffer cells, but every rect now reaches the middle of the gap to its neighbour: a glow, a wing or a block two reels wide that crosses a gap draws whole. `RoundedRectMaskStrategy` with `scope: 'outer'` does the same, and `SilhouetteMaskStrategy` draws one outline across a cross gap instead of falling back to a rounded rect per reel.

Curve bleed and `inset()` move only the two outer edges of these masks, so an inset of the default mask no longer opens a slit between every two reels.

The builder no longer switches to `SharedRectMaskStrategy` for blocks wider than one reel or for `unmask: true` symbols: the default covers the gaps they cross, and on a board whose reels change height it keeps hiding the buffer cells the shared box showed. It still switches for a `curveFocus` that leans cells out of their column.

To clip every reel to its own column as 4.x did, pass `.maskStrategy(new RoundedRectMaskStrategy({ radius: 0, scope: 'reel' }))`.
