# @pixi-reels/kit

## 0.3.2

### Patch Changes

- Updated dependencies [[`0108d8d`](https://github.com/schmooky/pixi-reels/commit/0108d8d3edb39d945008bfe11662cadcb39cf560)]:
  - pixi-reels@7.0.2

## 0.3.1

### Patch Changes

- Updated dependencies [[`3ea2c68`](https://github.com/schmooky/pixi-reels/commit/3ea2c6857d41a1d49715a53d0d18364210c32648)]:
  - pixi-reels@7.0.1

## 0.3.0

### Minor Changes

- [#331](https://github.com/schmooky/pixi-reels/pull/331) [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - The kit no longer depends on gsap. Its symbols animate on the reel set's clock (`this.tweens`), so pausing a set, its `timeScale` and a hidden tab reach `BlurSpriteSymbol`, `CoinSymbol`, `CloverSymbol` and `StickerSymbol` too. `playMotion(rig, name, tweens, on?)` now takes the `Tweener` to run on as its third argument: pass a symbol's `this.tweens` or a clock's `tweens`. `bezierFly(obj, from, to, opts)` takes it as a required `opts.tweens` (`board.clock.tweens` or `reelSet.clock.tweens`); cut a flight short with `tweens.killTweensOf(obj)` on that clock, which still settles the flight's promise.

### Patch Changes

- Updated dependencies [[`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad), [`062b5d3`](https://github.com/schmooky/pixi-reels/commit/062b5d34f27adc960e3418279da0b9d538be16ad)]:
  - pixi-reels@7.0.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`f9a1d17`](https://github.com/schmooky/pixi-reels/commit/f9a1d17a8ef8413bff2d6e734f95f83b3f885c5d)]:
  - pixi-reels@6.1.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`de67fd1`](https://github.com/schmooky/pixi-reels/commit/de67fd14fda9f110fddbe5e9f91df34eb25e57fe), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa), [`1f488ff`](https://github.com/schmooky/pixi-reels/commit/1f488ff10d75439eb8fde9f20e428cace01c1baa)]:
  - pixi-reels@6.0.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810), [`7313775`](https://github.com/schmooky/pixi-reels/commit/73137753f214abf103b31d227ffe47f4d28b5810)]:
  - pixi-reels@5.1.0

## 0.2.0

### Minor Changes

- [#304](https://github.com/schmooky/pixi-reels/pull/304) [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - Change: Spine symbols are drawn by [pixi-marrow](https://pixi-marrow.schmooky.dev). `pixi-reels/spine` no longer works with `@esotericsoftware/spine-pixi-v8`: install `pixi-marrow`, which needs pixi.js 8.23 or later, and call its `registerMarrowAssets()` before the first Spine file loads through Pixi `Assets`. The skeleton and atlas files of a game stay as they are. [Migrating to 5.0.0](https://pixi-reels.schmooky.dev/reference/migrating-to-5-0/) maps every call that changes.
  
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

### Patch Changes

- [#304](https://github.com/schmooky/pixi-reels/pull/304) [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - Fix: `tapToSpin()`'s default round handles its spin promise from the start, so a host that destroys the reel set during the round's short wait for its result no longer logs an unhandled `AbortError` (5.0 rejects a round that a `destroy()` cuts off).
- Updated dependencies [[`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d), [`c5b957f`](https://github.com/schmooky/pixi-reels/commit/c5b957f611a6626c0703ac99cd76dc30ce447b9d)]:
  - pixi-reels@5.0.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`33dbe0d`](https://github.com/schmooky/pixi-reels/commit/33dbe0df4eb938e22e864b242e3fb7d95a05cd6a), [`152c001`](https://github.com/schmooky/pixi-reels/commit/152c001e215fa0b60d99ef903007a78fa0beea3a)]:
  - pixi-reels@4.4.1

## 0.1.2

### Patch Changes

- [#296](https://github.com/schmooky/pixi-reels/pull/296) [`230fb61`](https://github.com/schmooky/pixi-reels/commit/230fb61b951c93570bce6a6434695aaab5ee3788) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - Fix: the generic sticker symbols no longer speckle on phones. `loadGenericSymbols` picks the half-size copies whenever the cells come out under about 150 device pixels, which covers small 2x and 3x screens as well as 1x ones. Before, only screens under 1.5x got them.

- [#291](https://github.com/schmooky/pixi-reels/pull/291) [`4da6723`](https://github.com/schmooky/pixi-reels/commit/4da6723e8702ace67cdfa0fd8ef614e2ff8376f3) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - Fix: the `tapToSpin` cue reads on a light canvas background. Its plate is now nearly opaque, and the "tap to skip" state fades to 80% instead of 60%.
- Updated dependencies [[`4af027f`](https://github.com/schmooky/pixi-reels/commit/4af027f79b4aadf1b27567ab810641aa1e63493e), [`9f0b508`](https://github.com/schmooky/pixi-reels/commit/9f0b508fd8ec9534a1aaa98860065cd7b19b9c24)]:
  - pixi-reels@4.4.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`05bed07`](https://github.com/schmooky/pixi-reels/commit/05bed07592da0113e3ca2e94ae2fcb06955ecbe1)]:
  - pixi-reels@4.3.1

## 0.1.0

### Minor Changes

- [#278](https://github.com/schmooky/pixi-reels/pull/278) [`4f53570`](https://github.com/schmooky/pixi-reels/commit/4f5357030124c0866c0176d5661f8dfcb5513b6c) Thanks [@igaming-bulochka](https://github.com/igaming-bulochka)! - Add: `@pixi-reels/kit` is ready to publish (private until its npm scope exists). It holds what the docs recipes run on besides the engine: `tapToSpin` (the canvas as the spin button, with the default round, skip and cue), `createAssets` (the bundled asset kits by name), `readout`, the example symbols and loaders, the recipe contract types, and three subpaths: `@pixi-reels/kit/spine`, `@pixi-reels/kit/sound` (one zvuk engine, the sound set and the default cue tables: `reelSounds`, `boardSounds`) and `@pixi-reels/kit/ways` (moved from `@pixi-reels/cheats/ways`). A recipe copied from the site resolves every import from here. The sound set carries a tick for a split, a shove for a nudge and a sweep for a growing set, wired as default cues on `column:set`, `nudge:start`, `expand:stepAdded`, `reels:added` and `rows:added`, with a soft pop on `pin:placed`; `CUE_STRIP` is the strip under the reels a host keeps clear for the tap cue. `StickerSymbol` is one flat sticker on a two-container rig with the studio motion from `playMotion` (`impact` on land, `wowL` with an additive flash and a masked shine on a win); the generic set (`loadGenericSymbols`, `GENERIC_SYMBOL_IDS`, `GENERIC_WEIGHTS`) is eleven such stickers, and the starters spin them through the library's `StaticSpinSymbol` blur. The set also carries seven 9-slice frames for blocks, the 5-slice WILD pillar (`WildPillar`) and `GENERIC_ALIASES` for the card deck's ids; the docs recipes that drew cards draw the stickers now, their block symbols framed.

### Patch Changes

- Updated dependencies []:
  - pixi-reels@4.3.0
