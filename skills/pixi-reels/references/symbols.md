# Symbols

Docs: https://pixi-reels.schmooky.dev/mechanics/symbols/

## Built-in classes

| Class | Import | Options |
|---|---|---|
| `SpriteSymbol` | `pixi-reels` | `{ textures: Record<id, Texture>, anchor? }` |
| `AnimatedSpriteSymbol` | `pixi-reels` | `{ frames: Record<id, Texture[]>, animationSpeed?, anchor? }` |
| `CardSymbol` | `pixi-reels` | `{ color, label, textColor? }`: drawn, no assets, good for prototypes |
| `PhaseCardSymbol` | `pixi-reels` | a card that takes the colour of its reel's phase, for debugging |
| `EmptySymbol` | `pixi-reels` | an empty cell |
| `StaticSpinSymbol` | `pixi-reels` | wraps any symbol and spins on a cached, blurred still (`SpinTextureCache`, `prewarmSpinTextures`) |
| `SpineReelSymbol` | `pixi-reels/spine` | `{ spineMap, idleAnimation?, winAnimation?, landingAnimation?, blurAnimation?, autoPlayBlur?, autoPlayLanding?, scale?, pool? }` |
| `SpineSymbol` | `pixi-reels/spine` | a Spine symbol stretched over the cell |

One registration per id; one class instance serves many ids (`onActivate(id)` swaps the art).

## Writing your own

```ts
import { ReelSymbol } from 'pixi-reels';
import { Sprite, type Texture } from 'pixi.js';

export class MySymbol extends ReelSymbol {
  private sprite = new Sprite();
  private w = 0;
  private h = 0;

  constructor(private textures: Record<string, Texture>) {
    super();
    this.view.addChild(this.sprite);
  }

  protected onActivate(id: string): void {
    this.sprite.texture = this.textures[id];   // new identity from the pool
    this.layout();
  }

  protected onDeactivate(): void {
    this.tweens.killTweensOf(this.sprite.scale); // leave a clean state for the next id
    this.sprite.scale.set(1);
  }

  async playWin(): Promise<void> {
    await this.tweens.to(this.sprite.scale, { x: 1.15, y: 1.15, yoyo: true, repeat: 1, duration: 0.2 });
  }

  stopAnimation(): void {
    this.tweens.killTweensOf(this.sprite.scale);
    this.layout();
  }

  resize(width: number, height: number): void {
    this.w = width;                             // called on EVERY swap: layout lives here
    this.h = height;
    this.layout();
  }

  private layout(): void {
    this.sprite.width = this.w;
    this.sprite.height = this.h;
  }
}
```

Rules:
- Draw into `this.view`. Never move `this.view` along the travel axis; the reel owns that.
- `resize()` runs on every identity swap. Forgetting it is the classic "symbols scatter" bug.
- Animate with `this.tweens`, the set's clock: its tweens advance with the set's ticker and pause
  and scale with the set.
- Optional overrides: `playDestroy({ delay, signal })` (cascade burst), `playOut` / `playIn`,
  `onDestroy()` for resources you own. Respect `signal` so a skip can abort.
- Reel hooks, all no-ops by default: `onReelSpinStart()`, `onReelSpinEnd()`, `onReelLanded(ctx)`,
  `onReelAnticipationStart()` / `onReelAnticipationEnd()` (the tease on this reel), `onReelIdle()`
  (round over or win presentation ended: start an idle loop here).
- `applyDim(alpha)`: how the win presenter dims this symbol. Default `view.alpha = alpha`;
  override for a tint or a Spine "dim" animation.
- `this.data` is the per-cell value a result carried (`ColumnTarget.data`); override
  `onDataChange(data)` to draw it (a multiplier label, a coin value). Cleared on deactivate.
- `onClockChange({ paused, timeScale })` for animation that runs on its own time; the built-in
  Spine and animated-sprite symbols already follow `reelSet.pause()` and `timeScale`.

## Spine

```ts
import { registerMarrowAssets } from 'pixi-marrow';
import { SpinePool, SpineReelSymbol } from 'pixi-reels/spine';

registerMarrowAssets();                       // before the first Spine asset loads
await Assets.load([{ alias: 'wildData', src: '/wild.skel' }, { alias: 'symbols', src: '/symbols.atlas' }]);

const pool = new SpinePool({ spine: { ticker: app.ticker } }); // optional: share skeletons
r.register('wild', SpineReelSymbol, {
  spineMap: { wild: { skeleton: 'wildData', atlas: 'symbols' } },
  autoPlayBlur: true,
  autoPlayLanding: true,
  pool,
});
```

pixi-marrow has no `spine.state` or `spine.skeleton`: use `spine.play(name, { track, loop })`
and `trackOn(track)`. Atlas texture pages must be served next to the `.atlas` file.
`autoPlayLanding` also takes a function of `ReelLandingContext` to decide per landing.
