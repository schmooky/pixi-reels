---
name: pixi-reels
description: Build, extend and debug slot machine reels with pixi-reels, the reel engine for PixiJS v8. Use whenever code imports pixi-reels (ReelSetBuilder, ReelSet, HoldAndWinBuilder, SpineReelSymbol, createTestReelSet) or the task is a slot game or reel UI - spin and stop, anticipation or tease, cascades or tumbles, Hold & Win, MultiWays, big symbols, nudge, sticky or walking wilds, paylines and win presentation, skip or slam stop, turbo, a custom reel symbol, Spine symbols, or testing a reel mechanic.
license: MIT
metadata:
  version: "6.0"
  homepage: https://pixi-reels.schmooky.dev
  repository: https://github.com/schmooky/pixi-reels
---

# pixi-reels

pixi-reels animates slot reels on PixiJS v8 and reports what happened through typed events.
**The game decides every outcome; the engine lands the reels exactly on the grid it is given.**

Your job with this skill: ship reel code that a senior slot developer would approve. Use the
documented API, the house patterns below, and a test or a debug snapshot as proof.

## Workflow for any pixi-reels task

1. **Check the version.** `npm ls pixi-reels`. This skill targets 5.x. Older code (`rows`,
   `above`/`below`, `spine.state`) is 1.x-4.x: read the migration guides at
   https://pixi-reels.schmooky.dev/reference/ before touching it.
2. **Find the goal in [references/recipes.md](references/recipes.md).** It maps what people
   want ("tease the last reels", "sticky wild for 3 spins", "skip button") to the API, the docs
   page and a live recipe. Read that recipe's source before writing anything: it is real,
   tested code that runs on the docs site.
3. **Confirm signatures.** Grep the installed types for every method you call:
   `node_modules/pixi-reels/dist/index.d.ts` (plus `dist/spine/`, `dist/testing/`, `dist/debug/`,
   and `dist/core/` with one directory per feature).
   Inside the pixi-reels repo itself, read `packages/pixi-reels/src/` instead. Without either,
   use https://pixi-reels.schmooky.dev/reference/api-reelset.md and `/api/`. Never write an API from memory.
4. **Write it with the quality bar below.**
5. **Prove it.** A headless test for logic, `__PIXI_REELS_DEBUG` for a running canvas.
   If you could not run it, say so.
6. **If the library cannot do it cleanly,** follow [When the library falls short](#when-the-library-falls-short).
   Never hide a workaround.

Docs for agents: every page under `/mechanics/`, `/learn/`, `/reference/` and `/faq/` is also
served as Markdown (replace the trailing `/` with `.md`). Index: https://pixi-reels.schmooky.dev/llms.txt.
331 answered questions: https://pixi-reels.schmooky.dev/llms-faq.txt.

## Mental model

```
ReelSetBuilder --build()--> ReelSet (a PIXI.Container you add to the stage)
  events      typed bus: spin:*, anticipation:*, cascade:*, pin:*, win:*, nudge:*
  reels[]     one Reel per column (a row when horizontal), each with its own events
  speed       named profiles: normal, turbo, your own
  spotlight   dims the board, plays winners
per reel:  START -> SPIN -> [ANTICIPATION] -> STOP -> landed
```

A grid is always `ColumnTarget[]`: one entry per reel, `{ visible: string[], bufferStart?, bufferEnd? }`.
Wrap a server's `string[][]` with `grid.map((visible) => ({ visible }))`.

## Minimal set

```ts
import { Application, Assets } from 'pixi.js';
import { ReelSetBuilder, SpeedPresets, SpriteSymbol, driveGsapWithTicker } from 'pixi-reels';

const app = new Application();
await app.init({ width: 900, height: 540 });
document.body.appendChild(app.canvas);
driveGsapWithTicker(app.ticker); // one clock for Pixi and GSAP, also in hidden tabs

const textures = await Assets.load([
  { alias: 'A', src: '/a.png' },
  { alias: 'K', src: '/k.png' },
  { alias: 'WILD', src: '/wild.png' },
]); // Record<alias, Texture>

const reelSet = new ReelSetBuilder()
  .reels(5)
  .visibleCells(3)
  .symbolSize(140, 140)
  .symbols((r) => {
    for (const id of ['A', 'K', 'WILD']) r.register(id, SpriteSymbol, { textures });
  })
  .weights({ A: 30, K: 30, WILD: 5 }) // random filler only, never the outcome
  .speed('normal', SpeedPresets.NORMAL)
  .speed('turbo', SpeedPresets.TURBO)
  .ticker(app.ticker)
  .build();
app.stage.addChild(reelSet);
```

Required builder calls: `reels`, one of `visibleCells` / `visibleCellsPerReel` / `multiways`,
`symbolSize`, `symbols`, `ticker`. `build()` throws one error that lists everything missing.

## The round and the button

Write one round function and one button handler. Most slot bugs come from scattering these.

```ts
async function playRound(): Promise<void> {
  const spin = reelSet.spin();                        // reels start, staggered
  const { grid, tease } = await server.spin();        // your backend decides
  reelSet.setResult(grid.map((visible) => ({ visible })));
  if (tease.length) reelSet.setAnticipation(tease);   // optional, same tick as setResult
  const result = await spin;                          // resolves on spin:complete
  await presentWins(result);                          // your rules, see recipes.md
}

spinButton.onclick = () => {
  if (reelSet.isSpinning) reelSet.requestSkip();      // safe at any moment of the round
  else void playRound();
};
```

`requestSkip()` queues until the result arrives. `skipSpin()` and `slamStop()` throw before
`setResult()`, so do not wire them to a button directly.

## Quality bar

Good pixi-reels code:

- **Is server-driven.** Outcomes come from `setResult`; `weights` and `rng` only fill the strip.
- **Waits on promises and events, never on timers.** `await spin`, `await reelSet.runCascade(...)`,
  `reelSet.events.on('spin:reelLanded', ...)`. A `setTimeout` guessing when reels land breaks
  on turbo, skip and slow devices.
- **Keeps game rules out of the engine.** Win evaluation, paytables, bonus state, balance and
  audio decisions live in game code, driven by events and `SpinResult`.
- **Uses the sanctioned extension points** (custom `ReelSymbol`, speed profiles, phase options
  and steps, frame middleware, mask strategies, pins) instead of reaching into internals.
- **Writes pool-safe symbols.** Layout in `resize()`, reset in `onActivate`/`onDeactivate`,
  animate with `this.gsap`. Instances are reused for every id.
- **Tears down.** `reelSet.destroy()` (and `board.destroy()`) on unmount or scene change, and
  `events.off(...)` for listeners that outlive the set.
- **Is typed.** `ColumnTarget`, `SpinResult`, `SpeedProfile`, `Win` from `pixi-reels`. No `any`.
- **Is tested.** A mechanic gets a `createTestReelSet` test that lands a known grid and checks
  the outcome and the events.

## Rules that prevent most bugs

- **One GSAP clock.** `driveGsapWithTicker(app.ticker)` once. If the app and the engine resolve
  different `gsap` copies (npm link, symlinked workspaces), pass one instance to both
  `builder.gsap(instance)` and `driveGsapWithTicker(ticker, instance)`.
- **Screen space everywhere.** `symbolSize(w, h)`, `resize(w, h)` and `getCellBounds` mean the
  same in every orientation, and `(reel, cell)` never changes meaning. Never rotate art for a
  sideways reel.
- **Never move symbols on the travel axis yourself.** Change the board at rest with
  `setSymbolAt`, `setColumn`, `nudge`, pins.
- **Two position shapes.** Cascades and Hold & Win use `{ reel, cell }`; the spotlight and wins
  use `SymbolPosition` = `{ reelIndex, cellIndex }`. Check the type you pass.
- **Features on `pixi-reels/core`.** `ReelSetBuilder` from `pixi-reels` installs every optional
  mechanic. From `pixi-reels/core` it installs none: an error saying a call "needs the 'grow'
  feature" means `import { grow } from 'pixi-reels/grow'` and `.use(grow)`, nothing else.
  Features: `skip`, `pins`, `cascade`, `multiways`, `grow`, `layout`, `nudge`, `drive`, `curve`,
  `swap`, `promote`.
- **Production errors are codes.** A production bundle resolves the package's quiet build: an
  error reads `pixi-reels E1a2b3c [values]`. Reproduce on the development build for the full
  text, or look the code up in `pixi-reels/messages.json`.
- **Spine** is on `pixi-reels/spine`, drawn by `pixi-marrow`. Call `registerMarrowAssets()`
  before the first Spine asset loads. There is no `spine.state`: use `spine.play(name, { track, loop })`.

## When the library falls short

Work down this ladder and tell the user which rung you landed on.

1. **It probably exists.** Search the FAQ (`llms-faq.txt`), the mechanic pages and the `.d.ts`
   before concluding something is missing. Commonly missed: `requestSkip`, `spin({ holdReels })`,
   `setAnticipation(reels, { protect })`, `setReelGroups`, `skipMode('quicken')`,
   `randomSymbols`, `getCellBounds`, `getTargets`, `setColumn`, `splitSymbol`, `expand`,
   frame middleware, phase `steps`.
2. **Use an extension point.** A custom symbol, phase, step, speed profile, middleware or mask
   strategy is the intended way to go further. That is not a workaround.
3. **A workaround, labelled as one.** If the only way is private members (`_` prefix),
   patching prototypes, timers racing the engine, or digging into a reel's children: put it
   in one small module, add a comment saying what it works around and why, and tell the user
   it may break on a minor release.
4. **A real gap: take it upstream.** Say plainly what the library lacks and why the workaround
   is fragile. Then offer the user both:
   - **A feature request** to the maintainers, which you can draft:
     https://github.com/schmooky/pixi-reels/issues/new?template=feature_request.yml
     (the problem, a proposed API, alternatives considered).
   - **A pull request** with the improvement, which you can prepare in a fork following
     [references/contributing-upstream.md](references/contributing-upstream.md).

   Open an issue or a PR only after the user says yes: both are public, and they speak for
   the user. Meanwhile, ship the cleanest workaround from rung 3 so the user is not blocked.

## Verify, do not guess

- **Logic:** `pixi-reels/testing` runs a full spin in Node (`createTestReelSet`, `spinAndLand`,
  `expectGrid`, `captureEvents`). See [references/testing-and-debug.md](references/testing-and-debug.md).
- **Canvas:** `enableDebug(reelSet)`, then `__PIXI_REELS_DEBUG.log()`, `.snapshot()`, `.trace()`,
  `.metrics()` from a browser tool. A canvas is opaque to you; this is how you see it.

## References

Read only what the task needs:

- [references/recipes.md](references/recipes.md): goal to API to live recipe, for about 50 common asks
- [references/builder.md](references/builder.md): every builder option, speed profiles, tumble feel, Hold & Win builder
- [references/reelset-api.md](references/reelset-api.md): the round, skip and slam, pins, cells, cascades, MultiWays, growing the board, events
- [references/mechanics.md](references/mechanics.md): working code for each mechanic
- [references/symbols.md](references/symbols.md): built-in symbols, writing your own, Spine and pools
- [references/testing-and-debug.md](references/testing-and-debug.md): headless tests, debug snapshot, overlay, symptom table
- [references/contributing-upstream.md](references/contributing-upstream.md): proposing and building a library improvement
