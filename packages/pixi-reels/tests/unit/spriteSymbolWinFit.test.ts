/**
 * `SpriteSymbol.resize()` fits the art to its cell through `sprite.scale`, so
 * the fitted scale, not 1, is the sprite's rest pose. The win pulse tweened
 * the scale to an absolute 1.15 and `stopAnimation()` set it back to 1, which
 * threw the fit away: art whose texture is not the cell's size shrank (or
 * swelled) toward its native size mid-win, and once stopped sat at its native
 * size. The same-id refill path calls `stopAnimation()` and does not resize a
 * one-cell symbol, so the cell stayed that way until the next swap.
 */
import { RenderTexture, type Sprite } from 'pixi.js';
import { gsap } from 'gsap';
import { describe, expect, it } from 'vitest';
import { SpriteSymbol } from '../../src/symbols/SpriteSymbol.js';

/** 200 x 100 art in an 80 x 80 cell: a fit of 0.4 x 0.8, nowhere near 1. */
function fitted(): { sym: SpriteSymbol; sprite: Sprite } {
  const sym = new SpriteSymbol({ textures: { a: RenderTexture.create({ width: 200, height: 100 }) } });
  sym.activate('a');
  sym.resize(80, 80);
  const sprite = (sym as unknown as { _sprite: Sprite })._sprite;
  return { sym, sprite };
}

const size = (sprite: Sprite) => ({ width: sprite.width, height: sprite.height });

/** The one win tween running on the sprite's scale. */
function winTween(sprite: Sprite): gsap.core.Tween {
  const tweens = gsap.getTweensOf(sprite.scale);
  expect(tweens).toHaveLength(1);
  return tweens[0];
}

describe('SpriteSymbol keeps its cell fit through a win', () => {
  it('stopAnimation() after a win leaves the art at the cell size', async () => {
    const { sym, sprite } = fitted();
    expect(size(sprite)).toEqual({ width: 80, height: 80 });
    const win = sym.playWin();
    sym.stopAnimation();
    await win;
    expect(size(sprite)).toEqual({ width: 80, height: 80 });
    sym.destroy();
  });

  it('the pulse peaks at 1.15x the fitted size', () => {
    const { sym, sprite } = fitted();
    void sym.playWin();
    // The end of the first yoyo leg is the peak.
    winTween(sprite).totalProgress(0.5);
    expect(sprite.width).toBeCloseTo(92);
    expect(sprite.height).toBeCloseTo(92);
    sym.destroy();
  });

  it('a second win started mid-pulse settles back on the fit', async () => {
    const { sym, sprite } = fitted();
    void sym.playWin();
    winTween(sprite).totalProgress(0.5);
    // A tall symbol listed in two cells of a staggered win is pulsed twice.
    const second = sym.playWin();
    winTween(sprite).totalProgress(1);
    await second;
    expect(size(sprite)).toEqual({ width: 80, height: 80 });
    sym.destroy();
  });
});
