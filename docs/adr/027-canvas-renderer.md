# ADR 027: On the Canvas renderer the warp is drawn in bands and the blur is baked in 2D

## Status: Accepted

## Context

PixiJS 8 has a Canvas 2D renderer, and falls back to it when neither WebGL nor
WebGPU starts. It draws sprites, graphics and text and clips with a Graphics
mask. It has no mesh pipe, runs no filter and applies no sprite mask: a mesh
is skipped without a word, a filter with one console warning.

Most of pixi-reels is containers and sprites and ran there already. Three
things did not:

- `curveMode('warp')` shows each reel through a `MeshPlane`. On Canvas the
  reel was rendered to its texture and then nothing was drawn.
- `SpinTextureCache.captureBlurred()` bakes motion blur with `BlurFilter`.
  On Canvas the filter was skipped and a sharp texture was cached as the blur.
- `curveMode('symbol')` gives a sprite a `PerspectiveMesh`, which vanished.

A fourth costs memory and draws correctly: the Canvas renderer tints by
building one copy of a texture per colour and never drops it, and
`BoardGrid.dimSymbols()` fades a tint.

## Decision

Every branch asks `isCanvasRenderer(renderer)`, which reads
`renderer.type & RendererType.CANVAS`. The GPU paths are not touched.

**The warp is redrawn in bands.** `CanvasReelWarp` renders the reel to a
texture exactly as `ReelWarp` does, then copies it onto a second 2D canvas in
bands a few pixel rows deep, each with one `setTransform` (scale across, shear
toward the focus) and one `drawImage`. `planWarpBands` lays the bands on whole
destination rows and finds their source rows by inverting the curve, pins each
band's centreline at both of its edges, and halves a band until its error
against the mesh's projection is under half a pixel. The canvas is shown by
one sprite.

Two alternatives lost. Turning the warp off with a warning leaves a game with
a flat board where it asked for a drum, and the cost of the bands turned out
small. Slicing the reel texture into strip sprites needs no second canvas but
leaves hairline seams where neighbouring strips round differently, and blends
twice where they overlap.

**The blur is baked with 2D draws.** `bakeBlurOnCanvas` follows `BlurFilter`'s own
schedule: five taps per pass with its weights, drawn with `lighter`
compositing, the tap spacing halving from pass to pass. It works on a margin
of `2 * strength + 1`, the filter's padding, and crops to the requested
padding in the last pass, so the texture has the size the GPU bake has.

**Per-symbol curve keeps the scale and drops the keystone.** On Canvas the
builder does not hand symbols the perspective factory, so each gets the
uniform fit atlas frames already get on a GPU. Drawing a keystone needs the
band technique per symbol per frame; the warp does that for a whole reel at
once and is the answer for a game that wants the bend.

**The symbol dim stays a tint, and its cost is documented.** An overlay
darkens the cell around the art as well, which a cell's own `dim()` already
does, and alpha shows the cell through the symbol, so the tint is still
right. On Canvas a fade costs a cached copy of each dimmed texture per grey
it passes through. `fade: 0` and `dim()` avoid it, and the reference page
says so. Snapping the fade to a few levels would bound the cache but needs a
new option, which this change does not add.

**Each path sits with the code it serves.** `CanvasReelWarp` and its band
plan are in the `curve` feature, whose `createWarp` picks between the mesh
and the bands by renderer. The bake is in `src/snapshot/`, called by
`SpinTextureCache`. There is no separate entry to install and no new export:
a game on `pixi-reels/core` that does not `use(curve)` ships no warp of either
kind, and one that never imports `SpinTextureCache` ships no bake (ADR 025).

## Consequences

- No public API changed. `isCanvasRenderer` is internal.
- The `curve` feature grows by the Canvas warp for every game that installs
  it, GPU-only ones included: about 1.2 KB gzipped.
- The Canvas warp costs a render pass per reel, as the mesh does, plus one
  `drawImage` per band: 110 for a reel of three 84 px cells with two buffer
  cells at each end, at a curve of 0.5.
- The baked blur is about 1% darker than the GPU's, from rounding each tap to
  8 bits.
- `curveMode('symbol')` on Canvas raises one `curve-flat-on-canvas` notice.
- Spine symbols and the debug overlay are drawn by pixi-marrow and pixi-silk.
  Whether they show on Canvas is decided there, and pixi-reels has no
  fallback for either. Amended 2026-12: the peer range of pixi-marrow is
  `^1.1.0` from pixi-reels 7.0.2, and pixi-marrow has had a canvas mode
  since 0.4.
- The kit's `StickerSymbol` turns its win shine off on Canvas, since the
  shine is clipped by a sprite mask.
