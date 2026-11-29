/**
 * `SpinePool`, and `SpineReelSymbol` drawing its instances from a shared pool,
 * on the real pixi-marrow runtime and a real skeleton (see `spineRig.ts`).
 *
 * The point of a shared pool is a count: the instances of a skeleton are as
 * many as were on screen at once, not as many as there are symbols. So most
 * tests here count what the pool made.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Container } from 'pixi.js';
import type { MarrowAsset, MarrowSpine } from 'pixi-marrow';
import { SpineReelSymbol } from '../../src/spine/SpineReelSymbol.js';
import type { SpineReelSymbolOptions, SpineSymbolSource } from '../../src/spine/SpineReelSymbol.js';
import { SpinePool, createSpine } from '../../src/spine/SpinePool.js';
import type { SpineInstancePool } from '../../src/spine/SpinePool.js';
import { DURATION, REACT_LIFT, loadRig, stillTicker } from './spineRig.js';

const FRAME = 1 / 60;

let asset: MarrowAsset;
let source: SpineSymbolSource;
beforeAll(async () => {
  asset = await loadRig();
  source = { asset };
});

const newPool = (): SpinePool => new SpinePool({ spine: { ticker: stillTicker } });

function symbol(pool: SpineInstancePool, options: Partial<SpineReelSymbolOptions> = {}): SpineReelSymbol {
  return new SpineReelSymbol({ spineMap: { test: source }, pool, ...options });
}

describe('SpinePool', () => {
  it('makes an instance when none waits, and hands a returned one out again', () => {
    const pool = newPool();
    const first = pool.take(source);
    expect(pool.made).toBe(1);
    expect(pool.idle).toBe(0);

    pool.give(source, first);
    expect(pool.idle).toBe(1);
    expect(pool.take(source)).toBe(first);
    expect(pool.made).toBe(1);
    pool.destroy();
  });

  it('makes a second instance only while the first is out', () => {
    const pool = newPool();
    const a = pool.take(source);
    const b = pool.take(source);
    expect(b).not.toBe(a);
    expect(pool.made).toBe(2);
    pool.give(source, a);
    pool.give(source, b);
    pool.take(source);
    pool.take(source);
    expect(pool.made).toBe(2);
    pool.destroy();
  });

  it('takes an instance back clean: no parent, stopped, setup pose, off the ticker, untransformed, no tint', async () => {
    const pool = newPool();
    const instance = pool.take(source);
    new Container().addChild(instance);
    instance.autoUpdate = true;
    instance.position.set(40, 60);
    instance.scale.set(0.2);
    instance.rotation = 1;
    instance.tint = 0x6b7080;
    instance.alpha = 0.5;
    const track = instance.play('react_u');
    instance.update(DURATION.react_u + FRAME);
    expect(instance.bone('body').y).toBeCloseTo(REACT_LIFT);

    let why = 'playing';
    void track.finished.then((reason) => {
      why = reason;
    });
    pool.give(source, instance);

    expect(instance.parent).toBeNull();
    expect(instance.autoUpdate).toBe(false);
    expect(instance.bone('body').y).toBeCloseTo(0);
    expect([instance.x, instance.y, instance.scale.x, instance.scale.y, instance.rotation]).toEqual([0, 0, 1, 1, 0]);
    expect(instance.tint).toBe(0xffffff);
    expect(instance.alpha).toBe(1);
    // It had played to its end before it came back; a track that is still
    // going would say 'stopped'.
    await Promise.resolve();
    expect(why).toBe('complete');
    pool.destroy();
  });

  it('keeps instances of different skins apart, and of the same source together', () => {
    const pool = newPool();
    const low1 = pool.take({ asset, skin: 'low1' });
    pool.give({ asset, skin: 'low1' }, low1);

    const low2 = pool.take({ asset, skin: 'low2' });
    expect(low2).not.toBe(low1);
    expect(low2.skin).toBe('low2');
    // Another object that names the same asset and skin is the same source.
    expect(pool.take({ asset, skin: 'low1' })).toBe(low1);
    expect(pool.made).toBe(2);
    pool.destroy();
  });

  it('creates every instance with the pixi-marrow options it was given', () => {
    const pool = new SpinePool({ spine: { ticker: stillTicker, renderMode: 'mesh', perf: 'balanced' } });
    const instance = pool.take(source);
    expect(instance.ticker).toBe(stillTicker);
    expect(instance.renderMode).toBe('mesh');
    expect(instance.perfSettings.preset).toBe('balanced');
    expect(instance.autoUpdate).toBe(false);
    pool.destroy();
  });

  it('asks a function for the options of each source', () => {
    const pool = new SpinePool({
      spine: (s) => ({ ticker: stillTicker, renderMode: s.skin === 'low1' ? 'mesh' : 'batched' }),
    });
    expect(pool.take({ asset, skin: 'low1' }).renderMode).toBe('mesh');
    expect(pool.take({ asset, skin: 'low2' }).renderMode).toBe('batched');
    pool.destroy();
  });

  it('destroys what is given back past maxIdle', () => {
    const pool = new SpinePool({ spine: { ticker: stillTicker }, maxIdle: 1 });
    const a = pool.take(source);
    const b = pool.take(source);
    pool.give(source, a);
    pool.give(source, b);
    expect(pool.idle).toBe(1);
    expect(a.destroyed).toBe(false);
    expect(b.destroyed).toBe(true);
    pool.destroy();
  });

  it('destroy() destroys the instances that wait, and any that comes back later', () => {
    const pool = newPool();
    const waiting = pool.take(source);
    const out = pool.take(source);
    pool.give(source, waiting);

    pool.destroy();
    expect(waiting.destroyed).toBe(true);
    expect(out.destroyed).toBe(false);
    pool.give(source, out);
    expect(out.destroyed).toBe(true);
    expect(() => pool.take(source)).toThrow(/destroy/);
  });

  it('drops an instance that was destroyed while it was out', () => {
    const pool = newPool();
    const instance = pool.take(source);
    instance.destroy();
    pool.give(source, instance);
    expect(pool.idle).toBe(0);
    pool.destroy();
  });

  it('a subclass makes and resets instances its own way', () => {
    const made: MarrowSpine[] = [];
    class TunedPool extends SpinePool {
      protected override create(s: SpineSymbolSource): MarrowSpine {
        const instance = createSpine(s, { ticker: stillTicker, updateRate: 30 });
        made.push(instance);
        return instance;
      }
      protected override reset(instance: MarrowSpine): void {
        super.reset(instance);
        instance.timeScale = 1;
      }
    }
    const pool = new TunedPool();
    const instance = pool.take(source);
    expect(made).toEqual([instance]);
    expect(instance.perfSettings.updateRate).toBe(30);

    instance.timeScale = 3;
    pool.give(source, instance);
    expect(instance.timeScale).toBe(1);
    pool.destroy();
  });
});

describe('SpineReelSymbol with a shared pool', () => {
  it('two symbols that are never on screen together share one instance', () => {
    const pool = newPool();
    const a = symbol(pool);
    const b = symbol(pool);

    a.activate('test');
    const instance = a.spine!;
    expect(instance.parent).toBe(a.view);
    a.deactivate();
    expect(a.spine).toBeNull();

    b.activate('test');
    expect(b.spine).toBe(instance);
    expect(instance.parent).toBe(b.view);
    expect(pool.made).toBe(1);
    pool.destroy();
  });

  it('symbols on screen together each have their own', () => {
    const pool = newPool();
    const a = symbol(pool);
    const b = symbol(pool);
    a.activate('test');
    b.activate('test');
    expect(b.spine).not.toBe(a.spine);
    expect(pool.made).toBe(2);
    pool.destroy();
  });

  it('symbol ids that name one source share its instances', () => {
    const pool = newPool();
    const options = { spineMap: { coin: source, jackpot: source }, pool };
    const coin = new SpineReelSymbol(options);
    const jackpot = new SpineReelSymbol(options);

    coin.activate('coin');
    const instance = coin.spine;
    coin.deactivate();
    jackpot.activate('jackpot');
    expect(jackpot.spine).toBe(instance);
    expect(pool.made).toBe(1);
    pool.destroy();
  });

  it('shows the instance as its own: idle playing, updating, scaled and centred', () => {
    const pool = newPool();
    const big = symbol(pool, { scale: 2 });
    const small = symbol(pool, { scale: 0.5 });

    big.activate('test');
    big.resize(120, 80);
    const instance = big.spine!;
    expect(instance.scale.x).toBe(2);
    expect(instance.autoUpdate).toBe(true);
    expect(big.trackOn(0)?.animation).toBe('idle');
    expect([instance.x, instance.y]).toEqual([60, 40]);
    big.deactivate();

    small.resize(40, 40);
    small.activate('test');
    expect(small.spine).toBe(instance);
    expect(instance.scale.x).toBe(0.5);
    expect([instance.x, instance.y]).toEqual([20, 20]);
    pool.destroy();
  });

  it('gives the instance back without its listeners', async () => {
    const pool = newPool();
    const bare = pool.take(source);
    const listeners = bare.listenerCount('complete');
    pool.give(source, bare);

    const a = symbol(pool);
    const b = symbol(pool);
    a.activate('test');
    const won = a.playWin();
    a.deactivate();
    await expect(won).resolves.toBeUndefined();
    expect(bare.listenerCount('complete')).toBe(listeners);

    // The next symbol's win is its own: nothing of `a` hears it.
    b.activate('test');
    const next = b.playWin();
    bare.update(DURATION.win + FRAME);
    await expect(next).resolves.toBeUndefined();
    expect(b.trackOn(0)?.animation).toBe('idle');
    expect(a.trackOn(0)).toBeNull();
    pool.destroy();
  });

  it('hands back a clean pose: what one symbol ended on, the next does not start on', async () => {
    const pool = newPool();
    const a = symbol(pool);
    a.activate('test');
    const instance = a.spine!;
    const held = a.playOneShot('react_u', { then: 'hold' });
    instance.update(DURATION.react_u + FRAME);
    await held;
    expect(instance.bone('body').y).toBeCloseTo(REACT_LIFT);

    a.deactivate();
    expect(instance.bone('body').y).toBeCloseTo(0);
    pool.destroy();
  });

  it('swapping ids in place gives the old instance back', () => {
    const pool = newPool();
    const sym = new SpineReelSymbol({
      spineMap: { low1: { asset, skin: 'low1' }, low2: { asset, skin: 'low2' } },
      pool,
    });
    sym.activate('low1');
    const first = sym.spine!;
    sym.activate('low2');
    expect(sym.spine).not.toBe(first);
    expect(sym.spine?.skin).toBe('low2');
    expect(first.parent).toBeNull();
    expect(pool.idle).toBe(1);
    pool.destroy();
  });

  it('destroying a symbol gives its instance back, alive', () => {
    const pool = newPool();
    const sym = symbol(pool);
    sym.activate('test');
    const instance = sym.spine!;
    sym.destroy();
    expect(instance.destroyed).toBe(false);
    expect(pool.idle).toBe(1);
    pool.destroy();
    expect(instance.destroyed).toBe(true);
  });

  it('survives a view the game destroyed with its children', () => {
    const pool = newPool();
    const sym = symbol(pool);
    sym.activate('test');
    sym.view.destroy({ children: true });
    expect(() => sym.destroy()).not.toThrow();
    expect(pool.idle).toBe(0);
    pool.destroy();
  });

  it('refuses spine options next to a pool, and says where they go', () => {
    const pool = newPool();
    expect(() => symbol(pool, { spine: { perf: 'fast' } })).toThrow(/new SpinePool\(\{ spine/);
    pool.destroy();
  });

  it('takes any object with take and give: a pool of your own', () => {
    // The pool of the pixi-marrow guide, written out.
    const idle: MarrowSpine[] = [];
    let made = 0;
    const own: SpineInstancePool = {
      take: (s) => {
        const waiting = idle.pop();
        if (waiting) return waiting;
        made += 1;
        return createSpine(s, { ticker: stillTicker, perf: 'fast' });
      },
      give: (_s, instance) => {
        instance.removeFromParent();
        instance.stop();
        instance.setupPose();
        instance.autoUpdate = false;
        idle.push(instance);
      },
    };
    const a = symbol(own);
    const b = symbol(own);
    a.activate('test');
    expect(a.spine?.perfSettings.preset).toBe('fast');
    a.deactivate();
    b.activate('test');
    b.deactivate();
    expect(made).toBe(1);
    expect(idle).toHaveLength(1);
  });
});
