---
'pixi-reels': major
'@pixi-reels/kit': minor
---

Change: Spine symbols are drawn by [pixi-marrow](https://pixi-marrow.schmooky.dev). `pixi-reels/spine` no longer works with `@esotericsoftware/spine-pixi-v8`: install `pixi-marrow`, which needs pixi.js 8.23 or later, and call its `registerMarrowAssets()` before the first Spine file loads through Pixi `Assets`. The skeleton and atlas files of a game stay as they are. [Migrating to 5.0.0](https://pixi-reels.schmooky.dev/reference/migrating-to-5-0/) maps every call that changes.

**Peer versions.** Change: `pixi.js` is `^8.23.0` (was `^8.18.1`), the version pixi-marrow needs, so the engine has one floor whether or not a game draws Spine. Change: `pixi-silk`, the optional peer of `pixi-reels/debug`, is `^1.0.1` (was `^0.1.0`). pixi-silk 1.0 strokes with mitered joins by default, so the overlay asks for round ones where it drew them before; nothing in the `pixi-reels/debug` API changed.

**`SpineReelSymbol`.** `symbol.spine` is a pixi-marrow `MarrowSpine`: play with `spine.play(name, { track, loop })`, not `spine.state.setAnimation()`. `playOnTrack()` returns a pixi-marrow `Track` instead of a spine-core `TrackEntry`: set `track.speed` where code set `entry.timeScale`, and `await track.finished` where it set `entry.listener`.

- Add: `trackOn(track)` returns what the symbol plays on a track. pixi-marrow has no `getCurrent()`.
- Add: a `spineMap` entry can be `{ asset }`, a `MarrowAsset` from `MarrowAsset.load()`, in place of the two aliases of files Pixi `Assets` loaded.
- Add: the `spine` option hands `ticker`, `renderMode`, `perf` and the other `MarrowSpine` options to every skeleton a symbol creates. Pass `spine: { ticker: app.ticker }` so that the ticker's `speed` and `stop()` reach the skeletons.

**A shared pool of instances.** Add: `SpinePool`, and a `pool` option on `SpineReelSymbol`. Symbols that are given one pool take a skeleton instance from it when they enter a cell and give it back when they leave, as the pixi-marrow guide does in [Keep instances in a pool](https://pixi-marrow.schmooky.dev/guide/assets/). It is opt-in: without `pool` a symbol keeps the instances it made, as before. It pays when several symbol ids share a skeleton, when a reel set is built again, and when several sets or the game itself use the same skeletons; one set whose ids each have their own skeleton makes as many instances either way.

Every pixi-marrow setting stays yours. `new SpinePool({ spine })` takes any `MarrowSpine` option, or a function that picks them per source; a subclass overrides `create()` and `reset()`; and a symbol takes any `SpineInstancePool`, an object with `take(source)` and `give(source, instance)`, so a game can write its own. `createSpine(source, options)` makes one instance the way the library does.

**`SpineSymbol`.**

- Remove: `SpineSymbol`, `SpineSymbolOptions` and `whenSpineReady` from the main entry. Import `SpineSymbol` from `pixi-reels/spine`. The runtime loads with that subpath, so there is nothing to wait for before the first symbol is made. The main entry no longer imports any Spine code.
- Change: `SpineSymbol` takes `assets`, a `MarrowAsset` per symbol id, in place of `skeletonDataMap`. Passing `skeletonDataMap` throws an error that names the new option.
- Add: `SpineSymbol.spine`, the skeleton on screen.
- Fix: `SpineSymbol` fits its skeleton to the cell from the bounds of its setup pose, and moves it into the cell. It measured its own scaled bounds on every symbol swap, so the size flipped between two values, and the skeleton stayed centred on the cell's top-left corner.

**`@pixi-reels/kit`.** Add: the `bzzz` Spine set, `createAssets().spineSet('bzzz')`: nine symbols, each its own skeleton, with a `symbolScale` that fits the two tall ones into a cell. A loaded set now carries `symbolScale` (empty for a set whose art fits as authored). The rigs are used with the leave of the owner of the game and are not under the MIT licence.

**`@pixi-reels/kit/spine`.** `freezeAtEnd()` and `settleMoneyFace()` take a `MarrowSpine` and return a `Track`. `GoldCoinSymbol.playWin()` resolves when the coin is recycled mid-flourish instead of never.

**Cascades.** Fix: `runCascade()` stops when the reel set is destroyed in the middle of a round. A symbol's exit settles when the symbol is destroyed, and the chain went on to refill reels that no longer existed, which threw from the phase chain on every reel.
