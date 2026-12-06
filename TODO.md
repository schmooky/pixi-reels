# TODO

Deferred follow-ups from the per-reel-geometry / MultiWays / big-symbols PR (#60). Not blockers; each is independently addressable in a follow-up.

## Library

### Pool & memory

- [x] ~~**`maxPoolPerKey` is a global constant** (currently `20`).~~ Resolved — the builder now auto-derives the per-key cap from the strip size (`reelCount * (maxRows + 2·bufferSymbols)`, floored at 20) and exposes a `.poolCapacity(n)` override. At capacity the overflow is disposed (it never silently grows past the cap).
- [ ] **`bufferSymbols` is global, not per-reel.** Pyramid layouts overallocate on short reels. Not a bug — just memory. A per-reel form (`.bufferSymbolsPerReel([...])`) would tighten short reels.
- [ ] **`OccupiedStub` array on `Reel` only grows.** Stubs are reused via `if (!stub.view.parent) return stub` but never released. Bounded by max-ever-concurrent OCCUPIED cells; consider an LRU shrink or just leaving it (we documented in `OccupiedStub` JSDoc).
- [ ] **`SymbolFactory.size(symbolId)` debug accessor.** `__PIXI_REELS_DEBUG.metrics()` now reports each reel's `symbolSwaps` per round (the swap churn), but what the pool holds per id during a MultiWays reshape is still not exposed. A debug-only count would help diagnose thrashing.

### API hygiene

- [x] ~~**`Reel.reshape()` has no guard rails.**~~ Resolved — JSDoc now marks the method `@internal`, calls out direct external calls as unsupported, and points readers at `ReelSet.setShape()` instead.
- [x] ~~**`Reel.reshape()` doesn't update `_reelHeight`.**~~ Resolved — `_reelHeight` is now recomputed from `(newVisibleRows * newSymbolHeight + (newVisibleRows - 1) * gapY)` at the end of `reshape()`. For MultiWays this equals the fixed `multiways.reelPixelHeight` by construction; for non-MultiWays it matches what the builder would have set.
- [x] ~~**`Reel.setOccupancy()` and `Reel.getAnchorRow()` are public.**~~ Resolved — privatized as `_setOccupancy` / `_getAnchorRow` in commit `070220d`.
- [x] ~~**`consumeTargetShape` is misleadingly named.**~~ Resolved — renamed to `_peekTargetShape` in commit `070220d`.
- [x] ~~**`PinOverlayTween` is exported as a public type.**~~ Resolved — no longer re-exported from `index.ts` (a `// Note: ... intentionally not re-exported` comment marks the boundary).
- [ ] **`refreshPinOverlaysForReel` iterates all overlays** and filters by `pin.reel === reelIndex`. O(P) for total pins. Fine in practice; consider keying overlays by reel index for O(K) where K = pins on this reel.

### Mask strategy

- [x] ~~**`MaskStrategy` was specced as "internal in v1, ready to expose"** in ADR 012.~~ Resolved — ADR 014 ("MaskStrategy is a public extension point") records the promotion and the constraints it puts on future viewport changes.
- [ ] **`SharedRectMaskStrategy` has no end-to-end visual test.** The unit test only verifies the strategy is wired; what's actually drawn on the canvas is hand-verified in the browser. A canvas-pixel test (or a screenshot regression test) would catch regressions. **(Out of scope for this pass — needs new test infra.)**
- [x] ~~**`builder.maskStrategy(null)` is not validated.**~~ Resolved — `maskStrategy()` now throws synchronously with a grep-able message when the argument is missing or doesn't have `build()` / `update()` methods.

### Phase orchestration

- [x] ~~**`SpinController.skip()` duplicates the AdjustPhase orchestration logic.**~~ Resolved — both paths now route through `SpinController._applyReshape` (commit `07020d` "deduplicate skip path"). The shared helper is the single source of truth for emit `adjust:start` → `reel.reshape` → refresh overlays → emit `adjust:complete`.
- [x] ~~**AdjustPhase skips `adjust:*` events when there's no work; the skip path always fires them when reshape happens.** Inconsistent~~ Resolved — `_applyReshape` is the single emitter for both paths, and it short-circuits (no events) when `targetRows === fromRows && targetCellH === reel.symbolHeight`. Both code paths now follow the same rule.
- [ ] **`AdjustPhase` is closer to a synchronous orchestration step than a true phase** (the reshape commits synchronously in `SpinController._applyReshape`; the phase only tweens pin overlays). Consider folding it into `SpinController` and removing from `PhaseFactory`. **(Architectural — deferred; deserves its own PR + ADR.)**
- [x] ~~**Skip path with pins but no shape change** — currently doesn't migrate or refresh~~ Resolved — added an explanatory comment in `SpinController.skip()` describing the rationale (overlays are destroyed at land anyway; `pinMigrationDuration` doesn't apply to skip by design).

### Pin semantics

- [x] ~~**No "lock pin, never migrate" option.**~~ Resolved — added `migration: 'origin' | 'frozen'` on `CellPinOptions` (commit `070220d`). `'frozen'` clamps without restoring and rewrites `originRow` on every clamp.
- [x] ~~**Missing test for `pin:placed` payload's `originRow`.**~~ Resolved — added two assertions in `pinMigration.test.ts`: one that `pin:placed` fires with `originRow` defaulting to the placement row, and one that the explicit `originRow` override flows through to the payload.
- [x] ~~**`pin()` called during a reshape window is undefined behaviour.**~~ Resolved — `CellPinOptions` JSDoc now documents the contract: mid-reshape `pin()` is allowed; `originRow` defaults to the post-reshape row; pass an explicit `originRow` to override.

### MultiWays edge cases

- [x] ~~**`setShape([sameAsCurrentShape])` still emits `shape:changed` and runs the migration loop.**~~ Resolved — `ReelSet.setShape` now early-returns when every reel's `visibleRows` already matches the requested shape, so no event fires and no migration loop runs.
- [x] ~~**`pinMigrationDuration` doesn't apply to skip path.**~~ Resolved: an inline comment in `SpinController.skip()` records it, and the big-symbols topic page (`apps/site/src/content/topics/big-symbols.mdx`, "What animates") says the tween covers pin overlays only.
- [ ] **`bufferSymbols: 1` may be too small for very large MultiWays** (`maxRows: 10+`). Reels can wrap with too few buffer symbols visible. Worth empirical testing or an auto-derived default.

## Site / docs

- [x] ~~**Pyramid recipe uses prototype-symbols sprites; MultiWays recipes use card Graphics symbols.**~~ Resolved: `pyramid-shape`, `multiways`, `multiways-cascade` and `sticky-wild-multiways` all draw the generic sticker set (`createAssets().genericSymbols()`).
- [x] ~~**No `getBlockBounds` recipe.**~~ Resolved — added `get-block-bounds` (`apps/site/src/recipes/get-block-bounds.recipe.ts`, on `/mechanics/big-symbols/`) with an interactive demo that plants a 2×2 or 1×3 every spin and outlines the block on land.
- [x] ~~**Recipe `expanding-wild-pin` predates this PR.**~~ Resolved — added cross-links from `expanding-wild-pin` to both `/guides/per-reel-geometry/` and `/recipes/sticky-wild-multiways/`.

## Shipped in 2.0.0

The orientation-axis release (ADRs 016 / 017 / 018) closed several of these
outright. Kept here rather than deleted, because the reasoning is what makes
the remaining rows readable.

- [x] ~~**Horizontal reels.**~~ `.orientation('horizontal')` on the ordinary
  builder; the parallel `HorizontalReel` subtree is deleted. Pyramids,
  MultiWays and big symbols all work on either axis.
- [x] ~~**Mixed direction per reel.**~~ `.directionPerReel([...])`.
- [x] ~~**Roll-up.**~~ `.direction('reverse')` - a property of the reel's
  axis rather than a `SpinningMode`, so every mode inherits it.
- [x] ~~**Delete the legacy `string[][]` negative-index result form.**~~
  `ColumnTarget` is threaded end to end; `Reel.placeStrip` is the strip-form
  entry point.
- [x] ~~**Per-set gsap.**~~ `.gsap()` binds one set, captured at `build()`;
  the `gsapRef` process-global is gone.
- [x] ~~**`SymbolPosition` gains `setId`.**~~ Free in the breaking window.

## Future v2 backlog (already noted in design doc but worth tracking)

- [x] ~~**Stencil/shape mask** for non-rectangular layouts (curved frames, hex grids).~~ Shipped (ADR 019): `RoundedRectMaskStrategy`, `SilhouetteMaskStrategy` and `PathMaskStrategy` (any drawn path, hex boards included). Recipes: `mask-rounded-set`, `mask-silhouette-pyramid`, `mask-path-custom`.
- [ ] **Per-reel cross offsets** / irregular reel spacing. 2.0.0 renamed `offsetY` to `Reel.mainOffset` and made the cross axis first-class, so this is now "the same pattern applied to the cross axis" and subsumes `OffsetCalculator`'s trapezoid as a special case (ADR 016 section 12.2).
- [ ] **Animated cell-resize tween on MultiWays reshape.** Current scope: pin overlays only. The cell tween was attempted in this PR but reverted because it fights the spinning motion layer.
- [ ] **Big symbols on MultiWays.** Game-design guardrail today; a v2 might expose explicit truncation/skip strategies.
- [x] ~~**Cascade + MultiWays.** Niche combination; build-time throw today.~~ Shipped via the per-chain shape rule (ADR 015, issue #74); see `multiwaysCascade` tests.
- [ ] **Big symbols during spin scroll.** A block one reel wide with a weight now streams in whole during the spin (`tall-symbols-in-spin`); blocks wider than one reel still place only at landing.
- [ ] **Big symbols from random fill.** One-reel-wide blocks may carry a weight now (`tall-symbols-in-spin`); wider blocks still need `weight: 0`, because the random fill feeds one reel at a time.
- [ ] **Pool shrink on MultiWays collapse.** High-water mark today.
