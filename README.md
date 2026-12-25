<div align="center">

# pixi-reels

**The slot machine reel engine for [PixiJS v8](https://pixijs.com/).**
Fluent builder, typed events, spin phases, speed profiles, anticipation, cascades, Hold & Win,
big symbols, MultiWays, Spine, curved and sideways reels. Every spin also runs headless in Node,
so you can test it.

<sub>GENERAL PARTNER</sub><br>
<a href="https://winspinity.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/winspinity-dark.png">
    <img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/winspinity-light.png" alt="Winspinity" height="36">
  </picture>
</a>

[![npm version](https://img.shields.io/npm/v/pixi-reels?color=cb3837&logo=npm)](https://www.npmjs.com/package/pixi-reels)
[![npm downloads](https://img.shields.io/npm/dm/pixi-reels?color=cb3837&logo=npm)](https://www.npmjs.com/package/pixi-reels)
[![Bundle size](https://img.shields.io/bundlephobia/minzip/pixi-reels?label=gzip)](https://bundlephobia.com/package/pixi-reels)
[![CI](https://github.com/schmooky/pixi-reels/actions/workflows/ci.yml/badge.svg)](https://github.com/schmooky/pixi-reels/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/schmooky/pixi-reels/blob/main/LICENSE)
[![PixiJS v8](https://img.shields.io/badge/PixiJS-v8-e91e63)](https://pixijs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[Docs](https://pixi-reels.schmooky.dev) |
[Getting started](https://pixi-reels.schmooky.dev/learn/getting-started/) |
[Mechanics](https://pixi-reels.schmooky.dev/mechanics/) |
[Studio](https://pixi-reels.schmooky.dev/studio/) |
[API](https://pixi-reels.schmooky.dev/api/) |
[FAQ](https://pixi-reels.schmooky.dev/faq/) |
[llms.txt](https://pixi-reels.schmooky.dev/llms.txt)

<img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/hero.gif" alt="A 5x3 slot spinning and landing with pixi-reels" width="720">

</div>

---

## Contents

- [Why pixi-reels](#why-pixi-reels)
- [Install](#install)
- [AI agent skill](#ai-agent-skill)
- [Quick start](#quick-start)
- [Gallery](#gallery)
- [How a spin works](#how-a-spin-works)
- [Mechanics in code](#mechanics-in-code)
- [Test spins in Node](#test-spins-in-node)
- [Debugging, for people and agents](#debugging-for-people-and-agents)
- [Packages and entry points](#packages-and-entry-points)
- [What pixi-reels does not do](#what-pixi-reels-does-not-do)
- [Upgrading](#upgrading)
- [Partners](#partners)
- [Contributors](#contributors)
- [Contributing](#contributing)
- [License](#license)

## Why pixi-reels

- **One builder, a complete reel set.** `ReelSetBuilder` wires the symbols, the spin phases, the speed profiles, the mask and the ticker in one chain, and checks the configuration when you call `build()`.
- **Server-driven by design.** `spin()` starts the reels and `setResult(grid)` lands them where your server says, with a value per cell (a multiplier, a coin) if the round has one. The engine never decides an outcome. Type your symbol ids and a typo is a compile error.
- **The mechanics slots use.** Anticipation, cascades and tumbles, Hold & Win, big symbols, MultiWays, nudges, sticky and walking wilds, infinity reels, split symbols, curved reels.
- **Any layout.** Vertical or horizontal reels, spinning forward or in reverse, per reel if you like. The art always stays upright.
- **Spin feel you can tune.** Speed profiles (normal, turbo, your own), per-reel stop delays, wind-ups, a braking stop, bounce, live speed changes, pause and time scale, and skip or slam that respect a tease.
- **Typed events for everything.** `spin:reelLanded`, `anticipation:reel`, `win:symbol`, `pin:placed`, `nudge:complete` and more. Wire your sound, HUD and analytics to them.
- **Spine and sprites.** Sprite, animated sprite and card symbols and blurred spin textures in the core; Spine symbols and pooled skeletons on the `pixi-reels/spine` subpath.
- **Tests without a browser.** A full spin runs in Node with a fake ticker and headless symbols.
- **Built for AI agents too.** JSON snapshots, an ASCII grid and per-spin timings on `window.__PIXI_REELS_DEBUG`, an `llms.txt` for the docs, and a [skill](#ai-agent-skill) you can install in one command.

## Install

```bash
npm install pixi-reels pixi.js
# or
pnpm add pixi-reels pixi.js
```

Optional peers, only where you import their subpath:

```bash
pnpm add pixi-marrow     # pixi-reels/spine: Spine symbols
pnpm add -D pixi-silk    # pixi-reels/debug: the canvas debug overlay
```

## AI agent skill

[`skills/pixi-reels`](./skills/pixi-reels/SKILL.md) is an agent skill: it teaches a coding agent the
builder, the spin round, every mechanic, the house patterns and the common mistakes, and maps
about 50 everyday asks to the API and a live recipe. When the library really lacks something,
the agent says so, ships a clearly labelled workaround, and offers to draft a feature request or
open a pull request for it here. It is plain Markdown in the open
[Agent Skills](https://agentskills.io) format, so it works with Claude Code, Codex, Cursor, Gemini
CLI, Copilot and any other agent that reads `SKILL.md` files or plain instructions.

Install it with the [skills](https://skills.sh) CLI, which detects your agents and puts the skill
where each one looks:

```bash
npx skills add schmooky/pixi-reels              # this project, pick your agents
npx skills add schmooky/pixi-reels -g           # every project on this machine
npx skills add schmooky/pixi-reels -a claude-code -y
npx skills update                               # pull the latest version later
```

Or copy the folder by hand: `cp -r skills/pixi-reels ~/.claude/skills/` (or `.agents/skills/`,
`.cursor/skills/`, ...).

Agents without skill support can read [`SKILL.md`](./skills/pixi-reels/SKILL.md) as plain
instructions, or the docs as text: [llms.txt](https://pixi-reels.schmooky.dev/llms.txt),
[llms-full.txt](https://pixi-reels.schmooky.dev/llms-full.txt). Contributors working on this repo
should read [AGENTS.md](./AGENTS.md).

## Quick start

```ts
import { Application, Assets } from 'pixi.js';
import { ReelSetBuilder, SpeedPresets, SpriteSymbol } from 'pixi-reels';
import type { ColumnTarget } from 'pixi-reels';

const app = new Application();
await app.init({ width: 900, height: 540, background: '#0a0d14' });
document.body.appendChild(app.canvas);

const textures = await Assets.load([
  { alias: 'cherry', src: '/cherry.png' },
  { alias: 'seven', src: '/seven.png' },
  { alias: 'bar', src: '/bar.png' },
]); // Record<alias, Texture>

const reelSet = new ReelSetBuilder()
  .reels(5)
  .visibleCells(3)
  .symbolSize(140, 140)
  .symbols((r) => {
    r.register('cherry', SpriteSymbol, { textures });
    r.register('seven', SpriteSymbol, { textures });
    r.register('bar', SpriteSymbol, { textures });
  })
  .weights({ cherry: 40, seven: 10, bar: 20 })
  .speed('normal', SpeedPresets.NORMAL)
  .speed('turbo', SpeedPresets.TURBO)
  .ticker(app.ticker)
  .build();

app.stage.addChild(reelSet);

// Stand-in for your game server: one { visible } column per reel.
const ids = ['cherry', 'seven', 'bar'];
const pick = () => ids[Math.floor(Math.random() * ids.length)];
const fakeServer = async (): Promise<ColumnTarget[]> =>
  Array.from({ length: 5 }, () => ({ visible: [pick(), pick(), pick()] }));

// One round: start the reels, ask the server, land on its answer.
const spin = reelSet.spin();
reelSet.setResult(await fakeServer());
const result = await spin;
```

The [getting started guide](https://pixi-reels.schmooky.dev/learn/getting-started/) goes further, and
[your first cascade slot](https://pixi-reels.schmooky.dev/learn/your-first-cascade/) builds a 6x5
tumble game in about 80 lines.

## Gallery

Each clip is a live recipe from the docs site. Click one to run it in your browser, with its source next to it.

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/anticipation/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/anticipation.gif" alt="Anticipation" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/anticipation/">Anticipation</a></b><br>
      <sub>The last reels slow down and tease when a bonus is one scatter away.</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/cascade/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/cascade.gif" alt="Cascade" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/cascade/">Cascades</a></b><br>
      <sub>Winners burst, the rest fall into the gaps, new symbols drop in.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/hold-and-win/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/hold-and-win.gif" alt="Hold and Win" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/hold-and-win/">Hold & Win</a></b><br>
      <sub>Coins lock where they land; the empty cells respin.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/big-symbols/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/multiways.gif" alt="MultiWays" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/big-symbols/">MultiWays</a></b><br>
      <sub>Every reel shows its own number of rows, every spin.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/big-symbols/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/big-symbols.gif" alt="Big symbols" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/big-symbols/">Big symbols</a></b><br>
      <sub>Symbols that span several reels and cells, in the spin and on the land.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/reel-curvature/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/curved-reels.gif" alt="Curved reels" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/reel-curvature/">Curved reels</a></b><br>
      <sub>The strip bends onto a drum, like a physical machine.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/orientation-and-direction/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/horizontal.gif" alt="Horizontal reels" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/orientation-and-direction/">Sideways and upward reels</a></b><br>
      <sub>Reels that run sideways or upward. The art stays upright.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/nudge/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/nudge.gif" alt="Nudge" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/nudge/">Nudge</a></b><br>
      <sub>Push a landed reel a few places to pull a symbol into view.</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/symbols/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/bees.gif" alt="Spine bee symbols by Winspinity" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/symbols/">Spine symbols</a></b><br>
      <sub>Pooled Spine skeletons. Bee art by <a href="https://winspinity.com">Winspinity</a>.</sub>
    </td>
    <td align="center">
      <a href="https://pixi-reels.schmooky.dev/mechanics/anticipation/"><img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/spine.gif" alt="Spine symbols by Thunderkick" width="100%"></a><br>
      <b><a href="https://pixi-reels.schmooky.dev/mechanics/anticipation/">Spine anticipation</a></b><br>
      <sub>A scatter that reacts while the last reels tease. Art by Thunderkick.</sub>
    </td>
  </tr>
</table>

More than 230 recipes live on [the docs site](https://pixi-reels.schmooky.dev/mechanics/): paylines,
masks, layers, wilds and pins, skip and slam, split symbols, infinity reels, starters for common layouts.

## How a spin works

<div align="center">
<img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/lifecycle.gif" alt="The spin lifecycle: one lane per reel, coloured by phase" width="560">
</div>

Every reel goes through the same phases. In the clip, the last two reels tease because the first
three landed scatters.

| Phase | Lane | What happens |
|---|---|---|
| START | light blue | `spin()` winds the reels up, one after another |
| SPIN | blue | the strip runs until `setResult(grid)` brings the answer |
| ANTICIPATION | amber | optional: reels marked with `setAnticipation()` slow down and tease |
| STOP | purple | each reel decelerates onto your grid and bounces |
| landed | green | the reel rests on exactly the cells you asked for |

The [architecture pages](https://pixi-reels.schmooky.dev/architecture/overview/) follow one spin
millisecond by millisecond, and show how phases, speed profiles, motion and masks fit together.

### The core API

```ts
reelSet.spin(): Promise<SpinResult>              // start a round
reelSet.setResult(grid: ColumnTarget[])          // the server's grid; triggers the stop
reelSet.setAnticipation([3, 4])                  // these reels tease before they land
reelSet.setStopDelays([0, 140, 280, 600, 1100])  // per-reel stop stagger for this round
reelSet.skipSpin()                               // a player's skip press, tease-aware
reelSet.requestSkip()                            // the same, queued until the result arrives
reelSet.slamStop()                               // land everything now
reelSet.setSpeed('turbo', { live: true })        // switch profile, even mid-round
reelSet.nudge(reel, { distance, direction, incoming })
reelSet.runCascade({ detectWinners, nextGrid })  // a whole tumble chain
reelSet.spotlight.show(positions)                // dim the rest, play the winners
reelSet.pause() / reelSet.resume()               // freeze the whole set mid-spin; timeScale too
reelSet.resize({ symbolSize, gap })              // relayout at rest, board kept
reelSet.restore({ grid, pins })                  // put a saved board back in one call
reelSet.events.on('spin:reelLanded', (reel, symbols) => {})
reelSet.destroy()                                // full teardown
```

The [ReelSet reference](https://pixi-reels.schmooky.dev/reference/api-reelset/) and the
[events reference](https://pixi-reels.schmooky.dev/reference/api-events/) list everything, and
[the generated API docs](https://pixi-reels.schmooky.dev/api/) cover all exported symbols.

## Mechanics in code

### Anticipation from the result

```ts
import { anticipationForScatters } from 'pixi-reels';

const grid = serverGrid.map((visible) => ({ visible }));
reelSet.setAnticipation(anticipationForScatters(grid, { symbol: 'SCAT', trigger: 2 }));
reelSet.setResult(grid);
```

### Cascades

```ts
const reelSet = new ReelSetBuilder()
  // ...reels, symbols, speed, ticker
  .tumble({
    fall: { duration: 283, ease: 'power3.in', cellStagger: 67 },
    dropIn: { duration: 450, ease: 'power2.in', cellStagger: 67, distance: 'perHole' },
  })
  .build();

await reelSet.runCascade({
  detectWinners: (grid) => findWinningCells(grid), // your rules, [{ reel, cell }]
  nextGrid: (prev, winners) => server.refill(prev, winners),
});
```

### Hold & Win

```ts
import { HoldAndWinBuilder } from 'pixi-reels';

const board = new HoldAndWinBuilder<{ value: number }>()
  .grid(5, 3)
  .cellSize(120, { gap: 6 })
  .symbols((r) => r.register('coin', CoinSymbol, {}))
  .weights({ coin: 1, empty: 3 })
  .respins(3)
  .ticker(app.ticker)
  .build();

board.events.on('coin:locked', ({ coin }) => showValue(coin.cell, coin.data?.value));
board.events.on('board:full', () => playGrand());
```

### Any orientation, any direction

```ts
new ReelSetBuilder()
  .orientation('horizontal')                           // the strip travels on X
  .direction('reverse')                                // ...right to left
  .directionPerReel(['forward', 'reverse', 'forward']) // or mix per reel
```

|  | `direction('forward')` | `direction('reverse')` |
|---|---|---|
| `orientation('vertical')` | symbols fall (the default) | a roll-up |
| `orientation('horizontal')` | a sideways banner | the banner the other way |

Cell `(reel, cell)` means the same thing whichever way the strip runs, and `symbolSize(width, height)`
stays in screen space, so your own symbol classes need no changes. See
[the guide](https://pixi-reels.schmooky.dev/mechanics/orientation-and-direction/).

### Spine symbols

```ts
import { SpineReelSymbol } from 'pixi-reels/spine';

r.register('wild', SpineReelSymbol, {
  spineMap: { wild: { skeleton: 'wildData', atlas: 'myAtlas' } },
  autoPlayBlur: true,    // plays `blur` while the reel spins
  autoPlayLanding: true, // plays `landing` when the reel stops
});
```

Spine is drawn by [pixi-marrow](https://pixi-marrow.schmooky.dev). Install it, and call its
`registerMarrowAssets()` before the first Spine file loads through Pixi `Assets`. `SpinePool` shares
skeleton instances between symbols.

## Test spins in Node

```ts
import { createTestReelSet, expectGrid } from 'pixi-reels/testing';

const { reelSet, spinAndLand, destroy } = createTestReelSet({
  reels: 5,
  visibleCells: 3,
  symbolIds: ['cherry', 'seven', 'wild'],
});

await spinAndLand([
  { visible: ['cherry', 'cherry', 'cherry'] },
  { visible: ['seven', 'seven', 'seven'] },
  { visible: ['wild', 'wild', 'wild'] },
  { visible: ['cherry', 'cherry', 'cherry'] },
  { visible: ['seven', 'seven', 'seven'] },
]);

expectGrid(reelSet, [
  ['cherry', 'cherry', 'cherry'],
  ['seven', 'seven', 'seven'],
  ['wild', 'wild', 'wild'],
  ['cherry', 'cherry', 'cherry'],
  ['seven', 'seven', 'seven'],
]);
destroy();
```

No renderer, no DOM, no textures: `FakeTicker` steps frames and `HeadlessSymbol` stands in for
the art. See [cheats and testing](https://pixi-reels.schmooky.dev/learn/cheats-and-testing/).

## Debugging, for people and agents

A canvas is opaque to an AI agent, and often to the person debugging it. `enableDebug` puts the
state on `window` as plain JSON:

```ts
import { enableDebug } from 'pixi-reels';
enableDebug(reelSet);
```

```
__PIXI_REELS_DEBUG.log()       // ASCII grid + state snapshot
__PIXI_REELS_DEBUG.snapshot()  // full JSON state
__PIXI_REELS_DEBUG.trace()     // log every domain event as it fires
__PIXI_REELS_DEBUG.metrics()   // per-spin timings: phases, stops, landings, teases, skips
```

To see it on the canvas, draw the overlay from `pixi-reels/debug` (needs pixi-silk):

```ts
import { debugOverlay } from 'pixi-reels/debug';
debugOverlay(reelSet, { layers: 'all', live: true, ticker: app.ticker });
```

## Packages and entry points

| Import | What it holds |
|---|---|
| `pixi-reels` | `ReelSetBuilder`, `ReelSet`, symbols, phases, speed profiles, cascades, pins, Hold & Win, spotlight, win presenter, events, sound cues, `enableDebug` |
| `pixi-reels/spine` | `SpineReelSymbol`, `SpineSymbol`, `SpinePool` (peer: pixi-marrow) |
| `pixi-reels/testing` | `createTestReelSet`, `FakeTicker`, `HeadlessSymbol`, `spinAndLand`, `expectGrid`, `captureEvents` |
| `pixi-reels/debug` | `debugOverlay`, `DebugPlaque`, `SpinMetrics`, `WinLines` (peer: pixi-silk) |
| `pixi-reels/core` | Everything in `pixi-reels`, with a `ReelSetBuilder` that installs no optional feature |
| `pixi-reels/skip`, `/pins`, `/cascade`, `/multiways`, `/grow`, `/layout`, `/nudge`, `/drive`, `/curve`, `/swap`, `/promote` | One feature each, installed with `builder.use()` on the core builder |

`ReelSetBuilder` from `pixi-reels` installs every feature, so nothing above is needed to use
them. A game that skips some can build from `pixi-reels/core` and install only what it calls:
a line slot comes to about 35 KB gzipped that way instead of 54 KB. Most games want `skip`
(reel groups, quicken presses, tease protection).

Production bundles get a quieter build of the same code through the `production` export
condition: errors become short codes (`pixi-reels/messages.json` has the full text) and the
v1 rename guards drop out. Development keeps every message.

```ts
import { ReelSetBuilder } from 'pixi-reels/core';
import { cascade } from 'pixi-reels/cascade';

new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }); // ...
```

A method whose feature is missing throws and names the import to add. See
[Smaller bundles](https://pixi-reels.schmooky.dev/reference/api-builder/#smaller-bundles-pixi-reelscore).

Peer dependencies:

- `pixi.js` ^8.23.0
- `pixi-marrow` ^1.1.0 (optional, only for `pixi-reels/spine`)
- `pixi-silk` ^1.0.1 (optional, only for `pixi-reels/debug`)

The engine has no animation dependency: its tweens run on each reel set's clock, which the set's
ticker (`builder.ticker(app.ticker)`) advances, so they keep time with the reels in hidden tabs
and iframes with nothing to sync.

## What pixi-reels does not do

pixi-reels animates reels and tells you what happened. It deliberately leaves these to your game
([ADR 007](./docs/adr/007-scope.md)):

- win detection, paytables, multipliers and RTP math
- RNG and outcome selection: `setResult(grid)` is the way in
- audio: wire it to the events, or use the `attachReelSounds` cue tables
- bonus state machines, HUD and UI, accessibility, i18n

## Upgrading

Each major version has a migration guide with every breaking change and a before and after:
[1.0](https://pixi-reels.schmooky.dev/reference/migrating-to-1-0/),
[2.0](https://pixi-reels.schmooky.dev/reference/migrating-to-2-0/),
[3.0](https://pixi-reels.schmooky.dev/reference/migrating-to-3-0/),
[4.0](https://pixi-reels.schmooky.dev/reference/migrating-to-4-0/),
[5.0](https://pixi-reels.schmooky.dev/reference/migrating-to-5-0/),
[6.0](https://pixi-reels.schmooky.dev/reference/migrating-to-6-0/).
The [changelog](https://pixi-reels.schmooky.dev/reference/changelog/) has the notes for every release.

## Partners

### General partner

<a href="https://winspinity.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/winspinity-dark.png">
    <img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/winspinity-light.png" alt="Winspinity" height="40">
  </picture>
</a>

[Winspinity](https://winspinity.com) is the general partner of pixi-reels, and provided the bee
symbol art used in the docs and in the gallery above.

### Studios and providers shipping with pixi-reels

<table>
  <tr>
    <td align="center" width="50%">
      <a href="https://pixmove.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/pixmove-dark.svg">
          <img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/pixmove-light.svg" alt="Pixmove Games" height="48">
        </picture>
      </a><br><sub>Pixmove Games</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://playson.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/playson-dark.svg">
          <img src="https://raw.githubusercontent.com/schmooky/pixi-reels/main/.github/media/partners/playson-light.svg" alt="Playson" height="32">
        </picture>
      </a><br><sub>Playson</sub>
    </td>
  </tr>
</table>

Shipping a game on pixi-reels? [Tell us](https://github.com/schmooky/pixi-reels/issues/new?template=partner.yml)
and we will add you here and on the docs site.

### Asset credits

- Bee symbols: [Winspinity](https://winspinity.com)
- Spine symbol set used across the docs: Thunderkick

The game art under `apps/site/public/` is there with its owners' permission, for the docs demos
only. It is not covered by the MIT license; do not use it in your own projects.

## Contributors

Thanks to everyone who has written code, docs and fixes for pixi-reels.

<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
<table>
  <tr>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/schmooky"><img src="https://avatars.githubusercontent.com/u/39442692?v=4" width="72" alt="schmooky"><br><sub><b>schmooky</b></sub></a><br><sub>code, design, docs, maintenance</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/igaming-bulochka"><img src="https://avatars.githubusercontent.com/u/279965791?v=4" width="72" alt="igaming-bulochka"><br><sub><b>igaming-bulochka</b></sub></a><br><sub>code, docs</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/feddorovich"><img src="https://avatars.githubusercontent.com/u/102544750?v=4" width="72" alt="Sergei Fedorovich"><br><sub><b>Sergei Fedorovich</b></sub></a><br><sub>code</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/vyacheslavkozlovbroit"><img src="https://avatars.githubusercontent.com/u/232335254?v=4" width="72" alt="Vyacheslav Kozlov"><br><sub><b>Vyacheslav Kozlov</b></sub></a><br><sub>code, docs</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/caglarenes"><img src="https://github.com/caglarenes.png?size=144" width="72" alt="Enes Caglar"><br><sub><b>Enes Caglar</b></sub></a><br><sub>code</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/MaksimKiselev"><img src="https://avatars.githubusercontent.com/u/4495801?v=4" width="72" alt="Maksim Kiselev"><br><sub><b>Maksim Kiselev</b></sub></a><br><sub>code</sub></td>
    <td align="center" valign="top" width="14.28%"><a href="https://github.com/caesar-v"><img src="https://avatars.githubusercontent.com/u/109313855?v=4" width="72" alt="Pavlo Agoshkov"><br><sub><b>Pavlo Agoshkov</b></sub></a><br><sub>code</sub></td>
  </tr>
</table>
<!-- ALL-CONTRIBUTORS-LIST:END -->

## Contributing

PRs are welcome. [CONTRIBUTING.md](./CONTRIBUTING.md) covers the workflow, changesets and the
style rules the lint guards enforce; [AGENTS.md](./AGENTS.md) is the same for AI agents. Questions
go to [SUPPORT.md](./SUPPORT.md), security reports to [SECURITY.md](./SECURITY.md).

```bash
pnpm install
pnpm site:dev     # the docs site, every recipe a live demo
pnpm test         # lint guards + unit and integration tests
pnpm build        # the library
```

The README and release clips are recorded from the recipes with
[`tools/readme-media`](./tools/readme-media/README.md).

## License

MIT for the code. The game art in the docs site belongs to its owners; see [asset credits](#asset-credits).
