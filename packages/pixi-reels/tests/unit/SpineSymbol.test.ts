/**
 * `SpineSymbol` on the real pixi-marrow runtime and a real skeleton (see
 * `spineRig.ts`): the win promise, the game's own listeners on the skeleton,
 * and the fit of the skeleton to its cell.
 *
 * pixi-marrow emits a skeleton's events at the end of `update()`, so a test
 * moves time with `spine.update(seconds)`.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Ticker } from 'pixi.js';
import type { MarrowAsset, MarrowSpine } from 'pixi-marrow';
import { SpineSymbol } from '../../src/symbols/SpineSymbol.js';
import { DURATION, loadRig } from './spineRig.js';

const FRAME = 1 / 60;

let asset: MarrowAsset;
beforeAll(async () => {
  asset = await loadRig();
  // The symbol's skeleton updates itself from Pixi's shared ticker, which
  // asks for animation frames Node lacks. The tests move time themselves.
  Ticker.shared.autoStart = false;
  Ticker.shared.stop();
});

function makeSymbol(): { symbol: SpineSymbol; spine: MarrowSpine } {
  const symbol = new SpineSymbol({ assets: { coin: asset } });
  symbol.activate('coin');
  return { symbol, spine: symbol.spine! };
}

describe('SpineSymbol and the listeners on its skeleton', () => {
  it("leaves a game's own listener on the skeleton through a whole win", async () => {
    const { symbol, spine } = makeSymbol();
    const completed: string[] = [];
    spine.on('complete', (track) => completed.push(track.animation));

    const win = symbol.playWin();
    spine.update(DURATION.win + FRAME);
    await expect(win).resolves.toBeUndefined();
    expect(completed).toContain('win');

    // Still there for the next one.
    const again = symbol.playWin();
    spine.update(DURATION.win + FRAME);
    await again;
    expect(completed.filter((name) => name === 'win')).toHaveLength(2);
  });

  it('settles a win whose track something else takes', async () => {
    const { symbol, spine } = makeSymbol();
    const win = symbol.playWin();
    spine.play('glow');
    spine.update(FRAME);
    await expect(win).resolves.toBeUndefined();
  });

  it('a second playWin settles the first, and completes on its own', async () => {
    const { symbol, spine } = makeSymbol();
    const first = symbol.playWin();
    const second = symbol.playWin();
    await expect(first).resolves.toBeUndefined();

    let done = false;
    void second.then(() => {
      done = true;
    });
    // The first win's late `interrupt` must not settle the second.
    spine.update(FRAME);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(done).toBe(false);

    spine.update(DURATION.win);
    await expect(second).resolves.toBeUndefined();
  });

  it('stopAnimation and a recycle settle a pending win', async () => {
    const { symbol } = makeSymbol();
    const stopped = symbol.playWin();
    symbol.stopAnimation();
    await expect(stopped).resolves.toBeUndefined();

    const recycled = symbol.playWin();
    symbol.deactivate();
    await expect(recycled).resolves.toBeUndefined();
  });
});

describe('SpineSymbol options', () => {
  it('throws for the option of the runtime it used before', () => {
    expect(() => new SpineSymbol({ skeletonDataMap: { coin: {} } } as never)).toThrow(/assets/);
  });

  it('strict: a missing idle or win animation throws', async () => {
    const lenient = new SpineSymbol({ assets: { coin: asset }, winAnimation: 'no-such-win' });
    lenient.activate('coin');
    await expect(lenient.playWin()).resolves.toBeUndefined();

    const strictWin = new SpineSymbol({ assets: { coin: asset }, winAnimation: 'no-such-win', strict: true });
    strictWin.activate('coin');
    await expect(strictWin.playWin()).rejects.toThrow(/no-such-win/);

    const strictIdle = new SpineSymbol({ assets: { coin: asset }, idleAnimation: 'no-such-idle', strict: true });
    expect(() => strictIdle.activate('coin')).toThrow(/no-such-idle/);
  });

  it('applies the default skin when the skeleton has it', () => {
    const symbol = new SpineSymbol({ assets: { coin: asset }, defaultSkin: 'low2' });
    symbol.activate('coin');
    expect(symbol.spine?.skin).toBe('low2');
  });
});

describe('SpineSymbol fit', () => {
  // The rig's setup pose is a 100x50 box around its origin.
  it('stretches the skeleton over the cell, and puts it inside the cell', () => {
    const { symbol, spine } = makeSymbol();
    symbol.resize(200, 200);
    expect(spine.scale.x).toBeCloseTo(2);
    expect(spine.scale.y).toBeCloseTo(4);
    const box = spine.getBounds();
    expect(box.x).toBeCloseTo(0);
    expect(box.y).toBeCloseTo(0);
    expect(box.width).toBeCloseTo(200);
    expect(box.height).toBeCloseTo(200);
  });

  it('gives the same fit on every resize, at any frame of an animation', () => {
    const { symbol, spine } = makeSymbol();
    symbol.resize(200, 200);
    // `resize()` runs on every symbol swap: the fit must not feed on itself,
    // nor follow the pose the animation is at.
    spine.update(DURATION.idle / 2);
    symbol.resize(200, 200);
    symbol.resize(200, 200);
    expect(spine.scale.x).toBeCloseTo(2);
    expect(spine.scale.y).toBeCloseTo(4);

    // A recycle onto the same skeleton keeps it too.
    symbol.deactivate();
    symbol.activate('coin');
    symbol.resize(200, 200);
    expect(spine.scale.x).toBeCloseTo(2);
  });
});
