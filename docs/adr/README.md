# Architecture Decision Records

ADRs for pixi-reels. Each one captures a decision that shapes how the code is written. Read in order the first time through.

| # | Title | Status |
|---|---|---|
| [001](./001-builder-pattern.md) | Builder pattern for ReelSet construction | Accepted |
| [002](./002-typed-event-emitter.md) | Custom typed event emitter | Accepted |
| [003](./003-spin-lifecycle.md) | Decoupled spin/result lifecycle | Accepted |
| [004](./004-disposable-tickerref.md) | Disposable pattern + TickerRef for memory safety | Accepted |
| [005](./005-symbol-plugins.md) | Symbol plugin architecture | Accepted |
| [006](./006-debug-mode.md) | AI-friendly debug mode | Accepted |
| [007](./007-scope.md) | **Scope — what pixi-reels is, and what it is not** | Accepted (load-bearing), amended 2026-12 |
| [008](./008-deterministic-testing.md) | Deterministic testing harness | Accepted |
| [009](./009-cheats-live-outside-lib.md) | Cheats live outside the library | Accepted |
| [010](./010-cascade-physics.md) | Cascade physics — per-survivor fall distance | Accepted (load-bearing) |
| [011](./011-spine-subpath-and-vocabulary.md) | Spine subpath export + canonical animation vocabulary | Accepted |
| [012](./012-per-reel-geometry-and-adjust-phase.md) | Per-reel geometry and the Adjust phase | Accepted (load-bearing) |
| [013](./013-big-symbols-via-registration.md) | Big symbols via registration, not result data | Accepted |
| [014](./014-mask-strategy-public.md) | MaskStrategy is a public extension point | Accepted |
| [015](./015-cascade-multiways-interplay.md) | Cascade × MultiWays interplay | Accepted |
| [016](./016-orientation-axis.md) | Orientation axis and travel direction | Accepted, shipped in 2.0.0 |
| [017](./017-facing-travel-and-the-reel-stage.md) | Facing vs travel, and a composition layer over ReelSets | Partially accepted, shipped in 2.0.0 |
| [018](./018-motion-contract.md) | The motion contract | Accepted, shipped in 2.0.0 |
| [019](./019-mask-primitives.md) | Built-in mask primitives beyond the rectangle | Accepted, shipped in 2.4.0 |
| [020](./020-anticipation-feel.md) | Anticipation should model acceleration, not speed | Accepted, shipped in 2.4.0 |
| [021](./021-phase-sections-on-speed-profiles.md) | A speed profile is sectioned by phase, not flattened | Accepted, shipped in 3.1.0 |
| [022](./022-debug-subpath-on-pixi-silk.md) | The visual debug tools are a subpath drawn with pixi-silk | Accepted, shipped in 4.0.0 |
| [023](./023-growing-reel-sets.md) | A reel set grows by building real reels, and an expansion is one round | Accepted, shipped in 4.0.0 |
| [024](./024-spine-runtime-pixi-marrow.md) | Spine symbols are drawn by pixi-marrow | Accepted, shipped in 5.0.0 |
| [025](./025-feature-subpaths.md) | Optional mechanics live on subpaths of the one package | Accepted |
| [026](./026-production-build.md) | A production build with short error codes | Accepted |
| [027](./027-canvas-renderer.md) | On the Canvas renderer the warp is drawn in bands and the blur is baked in 2D | Accepted |

## Writing a new ADR

1. Copy an existing file as a template.
2. Number it sequentially (the next is 028).
3. Status is one of: `Proposed` / `Accepted` / `Superseded by #NNN`.
4. Mark it **load-bearing** if reversing the decision would break consumers or invalidate tests.
5. Link it in the table above.
6. Open a PR. ADRs don't need a changeset — they're not code.

## What an ADR is not

An ADR is not a feature design doc and it is not an API reference. It is one decision, its context, and its consequences — in a few hundred words. If an ADR runs over 800 words, it probably contains two decisions and should be split.
