# Mechanics roadmap

A living catalogue of slot mechanics and reel-motion approaches, scored
against what `pixi-reels` ships today. Each non-shipping row has a matching
GitHub issue; epics, stories, and tasks are linked at the end.

Legend:
- **Status**: [done] ships - [partial] partial (recipe exists / workaround) - [todo] not yet
- **Bucket**: what release a gap would land in - `recipe` (no lib change),
  `minor` (additive lib change), `major` (breaking)
- **Priority**: `p0` next release, `p1` soon, `p2` nice, `p3` later

Epics drive major work; stories are single-release features; tasks are
self-contained (usually a recipe + MDX page).

---

## Layer 1 - Reel motion & board structure (engine-level)

| Mechanic | Status | Bucket | Priority | Notes |
|---|---|---|---|---|
| Vertical scroll spin (StandardMode) | [done] | - | - | Core. |
| Cascade / tumble (CascadeMode) | [done] | - | - | Core + CascadeMode + recipes. |
| Immediate mode (no motion) | [done] | - | - | `ImmediateMode`. |
| Anticipation phase | [done] | - | - | `AnticipationPhase`. |
| Mixed direction per reel (up vs down) | [done] | minor | p3 | Shipped in 2.0.0 via `.directionPerReel([...])` (ADR 016). Fell out of the orientation-axis work for free. |
| Drop-in (symbols fall from above, no scroll strip) | [done] | minor | p2 | Shipped as `.tumble({ fall, dropIn })`: the round opens as a cascade, the old board falls out and the new one drops in with no strip motion. Not a new `SpinningMode`. Recipe: `cascade-open-drop`. |
| Roll-up (symbols rise from below) | [done] | minor | p3 | Shipped in 2.0.0 as `.direction('reverse')` (ADR 016). Not a `SpinningMode` after all. direction is a property of the reel's axis, so every mode gets it. |
| Expanding reels at runtime (add rows) | [done] | minor | p3 | Shipped as `addRows()` / `removeRows()` and `expand()` (ADR 023). Recipe: `infinity-reels-rows`. |
| Split symbols (two symbols per cell) | [done] | minor | p2 | Shipped as `reelSet.splitSymbol(reel, cell, ids, { height })`: `'keep'` shrinks the reel's cells to fit, `'grow'` adds cells. Recipes: `split-in-place`, `split-modes`, `split-tap`, `infinity-reels-split`. |
| Horizontal reels | [done] | **major** | p2 | Shipped in 2.0.0 as `.orientation('horizontal')` on the ordinary builder (ADR 016). The standalone `HorizontalReel` subtree is deleted: one engine now runs vertical or horizontal, forward or reverse, and horizontal gets anticipation, tumble, spotlight, pins, big symbols, pyramids and MultiWays for real rather than by mirror. The "high regression risk to the vertical path" was answered by the ADR 018 motion contract, which runs all four orientation x direction combinations in CI. |
| MultiWays (variable `visibleCells` per reel) | [done] | **major** | p1 | Shipped via `.multiways()` + AdjustPhase (ADR 012). |
| Cluster grid (WxH, no reel concept) | [todo] | **major** | p1 | New non-reel mode + viewport. Out of scope (ADR 007). |
| Colossal / big symbols (2x2, 3x3 overlay) | [done] | **major** | p1 | Shipped via registration + OCCUPIED coordinator (ADR 013). |
| Infinity Reels (dynamic column count) | [done] | minor | p3 | Shipped as `addReels()` / `removeReels()` / `expand({ columns, step })` (ADR 023). Steps are one round; MultiWays shapes come from the result; a big symbol widens its step. Recipes: `/recipes/infinity-reels/`. |
| Horizontal-expand (add columns mid-spin) | [partial] | minor | p3 | Columns are added between spins, a step at a time (`expand()`, ADR 023), not while the base spin is still moving. |

## Layer 2 - Symbol mechanics (mostly recipes)

| Mechanic | Status | Bucket | Priority | Notes |
|---|---|---|---|---|
| Standard wild / scatter | [done] | - | - | Register and go. |
| Sticky wild | [done] | - | - | Recipe + component. |
| Walking wild | [done] | - | - | Recipe + component. |
| Single-reel respin | [done] | - | - | Recipe (uses 1-reel ReelSets). |
| Hold & Win | [done] | - | - | `HoldAndWinBuilder` / `HoldAndWinBoard` on `BoardGrid`, plus the `hold-and-win` recipes. |
| Stacked full-column symbol | [partial] | recipe | p1 | A stack drawn as one block ships through big symbols one reel wide (`size: { reels: 1, cells: 3 }`): `big-symbols-mxn-tall`, `tall-symbols-in-spin`, `infinity-reels-split`. No recipe feeds the same id 3x as separate symbols. |
| Expanding wild (grows to full reel) | [done] | recipe | p1 | Recipes: `expanding-wild-pin`, `wilds-horizontal-expanding`. |
| Multiplier wild (number overlay) | [done] | recipe | p1 | Recipes: `multiplier-wild-pin`, `positional-multiplier-pin`. |
| Mystery symbol (reveal to matching) | [done] | recipe | p1 | Recipes: `mystery-reveal-pin`, `spine-mystery-reveal`, `symbol-swap-reveal`. |
| Mystery stacks (stacked mystery reveal) | [todo] | recipe | p2 | Combine stacked + mystery. |
| Symbol upgrade / morph | [done] | recipe | p2 | Recipes: `symbol-transform`, `hold-and-win-tier-swap`, `hold-and-win-upgrade-coin`. |
| Nudge (shift a reel by N rows) | [done] | recipe | p2 | Shipped: `reel.nudge()` / `reelSet.nudge()`. |
| Chain-reaction wilds | [todo] | recipe | p2 | Win spawns a wild; cascade triggers chain. |
| Portal / symbol teleport | [todo] | recipe | p3 | Swap two cells with motion. |
| Reel modifiers pre-spin (random wilds, locked reels) | [done] | recipe | p2 | Random wilds from frame middleware: `feature-mode-swap`. Locked reels with `spin({ holdReels })`: `big-symbol-held-respin`. |
| Reel clone / mirror outcome | [todo] | recipe | p3 | Two reels end with identical columns. |
| Sticky multiplier ladder | [partial] | recipe | p2 | Position-locked multipliers that persist: `positional-multiplier-pin`. Values that climb from spin to spin have no recipe yet. |

## Layer 3 - Win feedback & presentation (recipes)

| Mechanic | Status | Bucket | Priority | Notes |
|---|---|---|---|---|
| Symbol spotlight (win highlight) | [done] | - | - | `SymbolSpotlight`. |
| Near-miss / anticipation visual | [done] | - | - | Via `AnticipationPhase`. |
| Payline visualization | [done] | minor | p0 | `WinLines.line(cells)` in `pixi-reels/debug`, drawn with pixi-silk. Recipe: `win-lines`. |
| Ways-to-win highlighting | [done] | minor | p1 | `WinLines.ways(perReel)` draws the winning lattice; the `@pixi-reels/kit/ways` evaluator stands in for the server. Recipes: `win-lines`, `infinity-reels*`. |
| Cluster connection lines | [todo] | recipe | p1 | Connected cluster -> animated links. |
| Big-win celebration (zoom + scale) | [todo] | recipe | p1 | Tiered reveal (win / mega / super). |
| Coin collect / aggregated value | [done] | recipe | p2 | Recipes: `hold-and-win-collector`, `hold-and-win-collector-particles`, `hold-and-win-meter`, `hold-and-win-clover-collect`. |
| Multiplier meter accumulator | [todo] | recipe | p2 | Increments per cascade; resets on non-win. |
| Pay Both Ways | [todo] | recipe | p3 | Left->right + right->left evaluation demo. |

## Recipe / site infrastructure (UX of the docs)

| Item | Status | Bucket | Priority | Notes |
|---|---|---|---|---|
| Single spin button with slam-stop on re-click | [done] | recipe | p0 | Shipped via round-aware `skipSpin()`: one button, second click slams the reels. First click in a round also boosts speed (standard) or auto-slams refills (cascade). |
| Remove "Live recipe" footer text | [done] | recipe | p0 | Chrome cleanup. The text is gone from the site. |

## Out of scope (game-logic, not engine)

Not tracked as issues: free spins counter, buy-feature button, bonus-pick
games, jackpot wheels, pay-tables, bet management. These belong in a game
integration on top of `pixi-reels`, not in the library.

---

## Planning conventions

- **Epics** (type/epic) map to the four Layer 1 `major` rows. Each epic
  links its child stories via a task list in the issue body.
- **Stories** (type/story) are the Layer 1 `minor` rows and any story-sized
  library work discovered under epics.
- **Tasks** (type/task) are Layer 2 and Layer 3 recipe rows, plus the
  recipe-infra rows above.
- **Labels per issue**: `mechanic`, exactly one of `type/*`, one of
  `priority/*`, one of `release/*`, one of `size/*`, plus any applicable
  `area/*`.
- **Estimates** are T-shirt sizes; no story points.
- **GitHub Project v2**: "Mechanics backlog" (create once, bulk-add all
  issues tagged `mechanic`).
