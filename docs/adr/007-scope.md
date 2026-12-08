# ADR 007: Scope — what pixi-reels is, and what it is not

## Status: Accepted (load-bearing), amended 2026-12

**Amended 2026-12.** Two rows moved into scope since this was written, both exported from the main barrel and used only by a game that imports them. Audio cue wiring (`attachReelSounds`, `attachBoardSounds`, `CuePlayer`, `zvukPort`) maps the engine's events to cues through a two-method port; the sounds and the audio engine stay the game's. The Hold & Win board (`BoardGrid`, `HoldAndWinBoard`, `HoldAndWinBuilder`, `HoldAndWinState`) owns the cell grid, the locks, the respin counter and the feature phase, and nothing about coin value. Free spins and other bonus state machines stay out. The tables below are corrected in place, and the bundle-size claim now names what CI measures.

## Context

"Slot machine library" can mean many things. Adopters repeatedly ask for features that aren't in scope, and contributors occasionally open PRs that slowly convert the library into a full gaming framework. We need a single source of truth for *what this library does and does not do*, so those requests can be redirected and those PRs can be declined without debate.

## Decision

`pixi-reels` is a **reel engine for PixiJS v8**. It owns the visual lifecycle of symbols moving on reels and the typed event stream that describes that lifecycle. It does *nothing else*.

### In scope — the library does these

| Concern | API surface |
|---|---|
| Reel construction + configuration | `ReelSetBuilder` |
| Spin lifecycle orchestration | `ReelSet.spin() / .setResult() / .setAnticipation() / .skipSpin()` |
| Per-reel spin phases | `ReelPhase`, `StartPhase`, `SpinPhase`, `AnticipationPhase`, `StopPhase` + `PhaseFactory` |
| Symbol rendering contract | `ReelSymbol` (abstract) + `SpriteSymbol` / `AnimatedSpriteSymbol`; `SpineSymbol` / `SpineReelSymbol` from `pixi-reels/spine`; `HeadlessSymbol` from `pixi-reels/testing` |
| Symbol pooling + recycling | `ObjectPool<T>` (`SymbolFactory` internally); `SpinePool` for Spine instances |
| Speed profiles (timing + easing) | `SpeedManager` + `SpeedPresets` |
| Typed domain events | `reelSet.events`, `reel.events` (typed `EventEmitter<T>`) |
| Frame-preparation pipeline | `FrameBuilder` + `FrameMiddleware` |
| Win visual choreography | `SymbolSpotlight` (dim losers, promote winners, cycle lines) |
| Deterministic testing (`pixi-reels/testing` subpath) | `FakeTicker` + `HeadlessSymbol` + `createTestReelSet` + `spinAndLand` + `expectGrid` + `captureEvents` |
| Debug introspection | `debugSnapshot`, `debugGrid`, `enableDebug`; drawn overlays in the `pixi-reels/debug` subpath (`debugOverlay`, `WinLines`, `SpinMetrics`) |
| Hold & Win board (amended 2026-12) | `BoardGrid` (a grid of independently spinning 1x1 cells), `HoldAndWinBoard` / `HoldAndWinBuilder` / `HoldAndWinState` (locks, respin counter, feature phase) |
| Audio cue wiring (amended 2026-12) | `attachReelSounds`, `attachBoardSounds`, `CuePlayer`, `zvukPort`: engine events mapped to cues through a two-method audio port |
| Spine integration (optional subpath) | `pixi-reels/spine` — `SpineReelSymbol` with `idle / landing / win / disintegration / reactions/react_*` vocabulary |

### Out of scope — the library does not do these

| Concern | Why out of scope | Where it should live |
|---|---|---|
| **Win detection** (line, cluster, scatter, ways) | Pay rules are game-specific and belong with the game server, not the reels. The library accepts an already-computed grid via `setResult()`. | Game code / server. A `detectLineWins` helper may ship as an example but never as library API. |
| **Paytable math** | Money math is regulated, localized, and product-specific. The library has no currency, no bet, no multiplier. | Game server. |
| **Multiplier / RTP logic** | Same as above — math. The library treats multipliers as cosmetic symbols if they land. | Game server. |
| **RNG / outcome selection** | The library does not decide outcomes. Outcomes arrive via `setResult(grid)`. | Game server, or the `CheatEngine` in `packages/cheats` for demos. |
| **Audio playback and sound design** | Slot audio is heavily branded. The library only maps its events to cues (`attachReelSounds`, above); it loads and plays nothing itself. | Consumer's audio engine, behind the cue port (`zvukPort` for `@schmooky/zvuk`). |
| **Bonus round state machines** (Free Spins, pick games, mini-games) | Bonus state is a game-level concern. The library supplies *the primitives* (`spin:complete`, `setResult`, symbol pooling, and the Hold & Win board above) that a bonus controller is built from. | Game code; the `hold-and-win-base-to-feature` recipe is a primitive example. |
| **UI / HUD** | No spin button, no balance readout, no bet selector, no FS counter. The library is a `PIXI.Container`. You place it in your scene. | Game code. |
| **i18n / localization** | No user-facing strings in the library. | Game code. |
| **Accessibility** (ARIA, screen readers, reduced motion) | The library runs inside a canvas; a11y is a concern of the surrounding DOM UI. Consumers can honour `prefers-reduced-motion` by swapping speed profiles. | Consumer's DOM UI + custom `SpeedProfile`. |
| **Asset loading + pipeline** | PixiJS `Assets` already does this. The library receives textures / Spine aliases already loaded. | Consumer, or the loaders in `@pixi-reels/kit` (`packages/kit/`) as a reference. |
| **Analytics, wallet, session** | Nothing about the player. | Game code / platform. |
| **Licence / entitlement / regulatory hooks** | Not a regulated component. | Operator stack. |

### The rule of thumb

> If the feature would appear in a **slot game's design doc**, it probably belongs to the consumer. If it would appear in a **reel widget's changelog**, it probably belongs here.

## Consequences

### Positive

- Zero ambiguity when triaging feature requests. "Does it spin, stop, or show symbols?" — in scope. Anything else — declined, with a pointer to where it belongs.
- Bundle size is tracked, not promised: CI's `pnpm size:check` fails when `dist/index.js` + `dist/index.cjs` grow more than 10% past `ci/size-baseline.json` (about 31 kB gzipped for the two together). The Spine runtime, cheats, server mocks, and win detection all live outside the library and tree-shake out for consumers who don't use them.
- Downstream games can adopt pixi-reels without being forced into its opinions about money, audio, or bonus state.
- Tests never need to mock game logic that isn't there.

### Negative

- Adopters sometimes want a more "batteries-included" framework. The library points them at the examples + recipes, which are copy-pasteable but not library API. Some reimplement the same win-detection or bonus-state code. That's fine — the site documents the common shapes (see `/recipes/` and `/spine/`), so the re-implementation is never from scratch.
- A small category of utilities sits outside the library: `packages/cheats/` (cheats, seeded RNG), intentionally **not** published, and `packages/kit/` (symbol classes, Spine and atlas loaders, the tap-to-spin control, the sound set), laid out to publish as `@pixi-reels/kit` (private until its npm scope exists) so that a recipe copied from the docs resolves its imports. Both are reference code, not engine API. See ADR 009.

## Enforcement

- This ADR is referenced from `AGENTS.md`. Any PR that introduces a feature from the "Out of scope" table must either amend this ADR (with a persuasive rationale) or be declined.
- The core library's `package.json` ships with peer deps only: `pixi.js` and `gsap`, plus optional `pixi-marrow` (the Spine runtime, ADR 024) and `pixi-silk`. Any new runtime dep is a red flag.
