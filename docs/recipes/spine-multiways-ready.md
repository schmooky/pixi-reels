# Spine recipe. MultiWays- and big-symbol-ready skeletons

Pixi-reels resizes Spine symbols on every cell-size change. For MultiWays slots that means every reshape; for big symbols that means landing on an `N×M` block; even for non-uniform pyramids it means each reel may have its own cell height. This recipe captures what your skeleton needs to provide so the engine can scale it cleanly across all those cases.

If you're building a 1×1 symbol for a fixed-shape slot, only sections "Skeleton geometry" and "Required animations" matter. The rest is about how to behave under reshape.

## Skeleton geometry

- **Root bone at origin `(0, 0)`**, representing the **center of the cell**. The library positions `spine.position` to `(cellW/2, cellH/2)` and applies a uniform scale around that origin.
- Art is positioned around root such that the natural bounding box is centered. Off-center authoring is allowed; the lib will scale uniformly around the skeleton origin and any offset bakes in.
- **Know which class you use.** `SpineReelSymbol` applies the constructor-time `scale` option uniformly (`spine.scale.set(s)`) and only repositions on resize; `SpineSymbol.resize()` stretches non-uniformly to fill the cell (`spine.scale.set(w/bw, h/bh)`). The `Math.min` pattern below is for your own subclass. Non-uniform scale applied internally by the skeleton (e.g. squash-and-stretch animations) is fine; non-uniform scale applied externally is not.
- **Root bone MUST NOT move during `idle`.** Motion belongs to child bones. Root drift breaks cell alignment.

## Required animations

| Name | Type | Description |
|---|---|---|
| `idle` | loop | Default state. Plays whenever the symbol is visible and not winning/landing. Seamless loop. root returns to origin on the loop boundary. |
| `win` | loop or one-shot | Called by `playWin()`. Loops if the animation is set as looping in the skeleton; otherwise plays once and holds the last frame. |

## Optional animations

| Name | Type | Trigger | Notes |
|---|---|---|---|
| `landing` | one-shot | After AdjustPhase + StopPhase bounce. Auto-fires only with `autoPlayLanding: true`; otherwise call `playLanding()` | Keep under ~400 ms. End at the idle baseline or `idle` will snap. |
| `intro` | one-shot | First visible entry into the reel window | Played by the consumer via a custom symbol subclass; the lib does not trigger by default. |
| _(no `win_end` hook)_ | -- | -- | `stopAnimation()` always hard-cuts to `idle`. There is no transition slot; author one inside your own subclass if you need it. |
| `expand` | one-shot | Expanding wild (`1×1` → `1×N`) | Visual tween only; the size change is lib-driven via `resize()`. |
| `big_idle` | loop | Big-symbol variant | Purely a naming convention. The library never selects it -- read `size.reels * size.cells > 1` and dispatch yourself. |

## Texture and atlas

- Use a single `.atlas` + `.webp` page per symbol, OR a shared atlas across all symbols (preferred for drawcall reduction). Textures are served from `apps/site/public/`.
- Author at the **largest** size the symbol will render at:
  - Non-MultiWays 1×1: ~300 px tall.
  - MultiWays with `minCells=2, reelExtent=600`: ~300 px tall (`reelExtent / minCells`) -- the LARGEST cell the symbol ever occupies. At `maxCells: 7` the same reel gives it only ~86 px.
  - Big symbol 2×2: ~600 px tall.
- Down-scaling looks fine. Up-scaling past authoring size looks bad.

## `resize()` for maintainers and subclass authors

```ts
resize(w: number, h: number): void {
  this._cellWidth = w;
  this._cellHeight = h;
  this.spine.position.set(w / 2, h / 2);
  const scale = Math.min(w / this._naturalW, h / this._naturalH);
  this.spine.scale.set(scale);
}
```

- Capture `this._naturalW/H` from `spine.getLocalBounds()` in the setup pose, on construction (`SpineSymbol` does the same).
- `Math.min` preserves aspect. If the cell aspect ratio differs from the skeleton aspect ratio, the symbol letterboxes within the cell.
- Called on every swap AND every AdjustPhase reshape. **Be idempotent**. calling `resize(x, x)` twice must yield the same result.
- Called on big-symbol landing with `(w*cellW, h*cellH)`.

## Update driver

- The `MarrowSpine` instance updates itself on the ticker you hand pixi-marrow (the symbol's `spine: { ticker: app.ticker }` option); the symbol turns `autoUpdate` on while it shows and off while it is hidden, and installs no loop of its own. Do not add a second update loop, and don't call `spine.update()` from your animations.
- The docs site's recipe runner already does `gsap.ticker.remove(gsap.updateRoot)` and drives GSAP from `app.ticker` so animations don't freeze in hidden tabs. Don't add a second GSAP driver.

## Spinning on snapshots (`StaticSpinSymbol`)

Wrap the skeleton in `StaticSpinSymbol` and the reels spin on baked textures instead of live Spine. On MultiWays, share ONE `SpinTextureCache` across the set: it keeps a capture per symbol id AND cell size, side by side, because every reel sizes the same id differently at the same time. To keep the first spins free of capture hitches, prewarm once per cell size a reel can land on:

```ts
const cache = new SpinTextureCache({ renderer: app.renderer });
for (let cells = minCells; cells <= maxCells; cells++) {
  const height = (reelExtent - (cells - 1) * gapY) / cells; // the cell a `cells`-high reel lands on
  prewarmSpinTextures({ cache, ids, createSymbol, width: cellW, height });
}
```

Before 4.0 the cache kept one capture per id, and a capture at a new size destroyed the one another reel was spinning on: a crash on the next render. If a build works around that by spinning MultiWays reels on plain symbols, the workaround can go.

## Skins

Use Spine skins for palette/variant swaps. Pass `skin` per symbol in `spineMap` (`{ wild: { skeleton, atlas, skin: 'gold' } }`), or `defaultSkin` on `SpineSymbol`. No subclass needed. (On a raw pixi-marrow instance, assign `spine.skin = 'gold'`; `spine.info.skins` lists the names.)

## Failure modes (how to spot a broken skeleton)

| Symptom | Likely cause |
|---|---|
| Symbol drifts out of cell during idle | Root bone animated in `idle`. Remove root motion. |
| Distortion at small MultiWays sizes | Non-uniform scale inside the skeleton, OR aspect mismatch with the cell. |
| Blurry at 2×2 / 2-row MultiWays | Texture authored too small. Re-export atlas at 2×. |
| Flicker on reshape | `resize()` not idempotent, or constructor-only positioning not re-applied in `resize()`. |
| Win animation never ends | `playWin()`'s promise never settles -- usually a non-looping clip whose `complete` event was consumed elsewhere. Check `stopAnimation()` and track collisions. |
| Double-update feel (too fast) | A second ticker is installed somewhere. Remove it. |

## Anti-patterns (definite breakage)

- Animating root position in `idle`.
- Non-uniform external scale (different X/Y).
- Hardcoded pixel offsets in animations (offsets should be relative to the skeleton's natural size).
- Multiple skeletons per symbol. composite via slots/skins, or build a custom `ReelSymbol` subclass.
- Adding a second ticker inside the skeleton.
- Using specific bone names from outside the subclass.
