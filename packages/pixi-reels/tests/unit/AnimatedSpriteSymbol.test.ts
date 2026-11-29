import { Texture } from 'pixi.js';
import { describe, it, expect } from 'vitest';
import { AnimatedSpriteSymbol } from '../../src/index.js';

function mkTex(): Texture {
  // EMPTY is a 1x1 transparent texture safe to use in headless tests.
  return Texture.EMPTY;
}

describe('AnimatedSpriteSymbol.resize — anchor-aware positioning', () => {
  it('anchor (0,0): sprite sits at (0,0) — top-left of cell', () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex(), mkTex()] },
      anchor: { x: 0, y: 0 },
    });
    s.activate('a');
    s.resize(100, 80);
    const spr = (s as unknown as { _animSprite: { x: number; y: number } })._animSprite;
    expect(spr.x).toBe(0);
    expect(spr.y).toBe(0);
  });

  it('anchor (0.5, 0.5): sprite is centred in the cell', () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex(), mkTex()] },
      anchor: { x: 0.5, y: 0.5 },
    });
    s.activate('a');
    s.resize(100, 80);
    const spr = (s as unknown as { _animSprite: { x: number; y: number } })._animSprite;
    expect(spr.x).toBe(50);
    expect(spr.y).toBe(40);
  });

  it('anchor (1, 1): sprite bottom-right corner is at the cell top-left + cell size (used for right-justify)', () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex()] },
      anchor: { x: 1, y: 1 },
    });
    s.activate('a');
    s.resize(120, 90);
    const spr = (s as unknown as { _animSprite: { x: number; y: number } })._animSprite;
    expect(spr.x).toBe(120);
    expect(spr.y).toBe(90);
  });

  it('resize is idempotent — calling twice with same dims keeps position stable', () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex()] },
      anchor: { x: 0.5, y: 0.5 },
    });
    s.activate('a');
    s.resize(64, 64);
    s.resize(64, 64);
    const spr = (s as unknown as { _animSprite: { x: number; y: number } })._animSprite;
    expect(spr.x).toBe(32);
    expect(spr.y).toBe(32);
  });
});

describe('AnimatedSpriteSymbol.playWin — returns to frame 0 on completion', () => {
  it('calls gotoAndStop(0) from the onComplete handler', async () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex(), mkTex(), mkTex(), mkTex()] },
    });
    s.activate('a');
    const spr = (s as unknown as {
      _animSprite: {
        onComplete?: () => void;
        gotoAndPlay: (i: number) => void;
        gotoAndStop: (i: number) => void;
      };
    })._animSprite;

    // Stub gotoAndPlay (starts the PIXI shared ticker -> needs RAF in node)
    // and capture gotoAndStop calls. Testing completion-time behaviour,
    // not the PIXI playback loop.
    const stopCalls: number[] = [];
    spr.gotoAndPlay = () => {};
    spr.gotoAndStop = (i: number) => stopCalls.push(i);

    const win = s.playWin();
    // The real PIXI ticker would fire onComplete at the end of the sequence.
    expect(typeof spr.onComplete).toBe('function');
    spr.onComplete!();
    await win;
    expect(stopCalls).toEqual([0]);
  });

  it('a second playWin settles the first (a tall symbol listed in two cells of one win)', async () => {
    const s = new AnimatedSpriteSymbol({
      frames: { a: [mkTex(), mkTex(), mkTex()] },
    });
    s.activate('a');
    const spr = (s as unknown as {
      _animSprite: { onComplete?: () => void; gotoAndPlay: (i: number) => void };
    })._animSprite;
    // As above: no PIXI shared ticker in node, the test fires the end itself.
    spr.gotoAndPlay = () => {};
    const settled = (p: Promise<void>) =>
      Promise.race([
        p.then(() => 'settled'),
        new Promise<string>((r) => setTimeout(() => r('pending'), 20)),
      ]);

    const first = s.playWin();
    const second = s.playWin();
    expect(await settled(first)).toBe('settled');
    expect(await settled(second)).toBe('pending');
    spr.onComplete!();
    expect(await settled(second)).toBe('settled');
  });
});
