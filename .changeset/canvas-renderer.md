---
'pixi-reels': minor
---

Add: PixiJS's Canvas renderer (`app.init({ preference: 'canvas' })`, and the fallback when neither WebGL nor WebGPU starts) is supported. It draws no mesh and runs no filter, so three things take another path there. WebGL and WebGPU draw exactly as before, and no API changed:

- `curveMode('warp')` draws each reel onto the drum in thin bands on a 2D canvas instead of through a mesh, within half a pixel of the mesh's projection. Before, a warped reel drew nothing on Canvas.
- `SpinTextureCache.captureBlurred()` and `prewarmSpinTextures()` bake the motion blur with 2D draws on the kernel `BlurFilter` runs. Before, the filter was skipped and a sharp texture was cached as the blur.
- `curveMode('symbol')` no longer gives sprites a `PerspectiveMesh` the renderer cannot draw. Cells follow the drum with a scale and no keystone, and the builder says so in a `curve-flat-on-canvas` notice; use `'warp'` for the full bend.

Pass `.renderer(app.renderer)` to any curved set on Canvas, in both curve modes, so the builder knows what it draws on. The warp's Canvas path ships with the `curve` feature and the bake with `SpinTextureCache`, so there is nothing to install on `pixi-reels/core`.

A tint that animates costs memory on Canvas, which keeps one tinted copy of a texture per colour: for `BoardGrid.dimSymbols()` use `fade: 0` there, or `dim()`. In `@pixi-reels/kit`, `StickerSymbol` draws no win shine on Canvas, where the sprite mask that clips it is not applied. The support table is at `/reference/canvas-renderer/`.
