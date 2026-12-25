# ADR 024: Spine symbols are drawn by pixi-marrow

## Status: Accepted, shipped in 5.0.0

## Context

ADR 011 put Spine behind `pixi-reels/spine`, on the official
`@esotericsoftware/spine-pixi-v8`. A reel set is an unusual load for a Spine
runtime: a grid of small skeletons, most of them at rest between wins, hidden
and shown again on every symbol swap. The symbol classes carried code whose
only job was to work around that runtime: completion listeners set and nulled
on pooled `TrackEntry` objects, and a docs runner that imported the runtime
eagerly on every page (176 kB) because its render pipe registers at import and
a lazy import lost the race against the first renderer.

[pixi-marrow](https://pixi-marrow.schmooky.dev) is a Spine runtime for PixiJS
v8 from the same author. It plays Spine 4.1, 4.2 and 4.3 exports, batches small
skeletons into shared draw calls, does no work for a skeleton at rest, and
registers nothing at import.

## Decision

**`pixi-reels/spine` draws with pixi-marrow, and only with it.** `pixi-marrow`
replaces `@esotericsoftware/spine-pixi-v8` as the optional peer. There is no
adapter layer over two runtimes: `SpineReelSymbol.spine` is a `MarrowSpine`,
and a game that needs more than the symbol offers calls pixi-marrow directly.
An adapter would have had to be the lowest common denominator of both APIs,
and every symbol feature would have been written twice.

**No Spine code in the main entry.** `SpineSymbol` loaded the runtime with a
dynamic import at module scope so that the main entry could export it. With an
ESM-only runtime that pattern breaks CommonJS consumers: a `require()` of
`pixi-reels/spine` while that import is in flight makes Node fail an internal
assertion. `SpineSymbol` is exported from the subpath alone and imports the
runtime statically; `whenSpineReady()` is gone.

**The symbol tracks what it plays.** pixi-marrow has no listener on one entry
and no `getCurrent(track)`. A symbol listens to the skeleton's `complete`,
`interrupt` and `end` events, matches each to the `Track` it started, and
exposes that handle as `trackOn(track)`.

**A source can be a loaded asset.** `spineMap` takes `{ asset }` next to the
alias pair, for a game that loads with `MarrowAsset.load()` and for tests,
which run on the real runtime and a real skeleton instead of a mock.

**A pool is two methods, and it is the game's.** `SpineReelSymbol` takes an
optional `pool` and asks it for `take(source)` and `give(source, instance)`,
nothing more. `SpinePool` is the ready-made one, on the library's own
`ObjectPool`. The contract is that small on purpose: pixi-marrow's settings
(`perf`, `renderMode`, `bake`, `instancing` and the rest) are the reason to
use it, and a wrapper that chose them for the game would take them away. So
the pool passes any `MarrowSpine` option through, a subclass can replace how an
instance is made and reset, and a game can skip the class and write the two
methods itself. The library never creates a pool on its own: sharing is
between whatever the game hands the same pool to.

## Consequences

### Positive

- The tests of both Spine symbols run the real pose engine headlessly. The
  mock of the old runtime had hidden that `SpineSymbol.resize()` never produced
  a stable fit.
- The docs runner loads the Spine runtime only on pages that use it.
- `registerMarrowAssets()` is explicit, so load order is the game's to state
  instead of an import side effect.

### Negative

- A major version: the peer changes, pixi.js 8.23 becomes the floor for Spine
  users, and code that reached into `spine.state` or `spine.skeleton` is
  rewritten. The 5.0 migration guide maps each call.
- While pixi-marrow was before 1.0, a minor version of it could change its
  API. The peer range was `^0.3.1`, which npm reads as 0.3.x only, so each new
  minor was a deliberate bump here. Amended 2026-12: pixi-marrow 1.0 keeps its
  API inside a major version, and from pixi-reels 7.0.2 the peer range is
  `^1.1.0`.
- `stop()` without a mix leaves the pose where the track put it, so a symbol
  clears an overlay through a mix too short to see. A reset option on `stop()`
  in pixi-marrow would remove that constant.

## Enforcement

- `pixi-marrow` must not be imported from anywhere outside
  `packages/pixi-reels/src/spine/` or `packages/pixi-reels/src/symbols/SpineSymbol.ts`.
  This replaces the same rule of ADR 011 for the official runtime.
