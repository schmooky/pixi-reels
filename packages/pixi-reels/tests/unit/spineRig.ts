/**
 * A real Spine 4.2 skeleton for the Spine symbol tests, small enough to read:
 * two bones, one region, three skins and one animation per role, each a
 * different length. The symbols run on the real pixi-marrow runtime, so what
 * the tests pin is what a game gets.
 */
import { Texture } from 'pixi.js';
import { MarrowAsset } from 'pixi-marrow';
import { importAtlas, importSkeleton } from 'pixi-marrow/core';

/** Seconds each animation of the rig lasts. */
export const DURATION = {
  idle: 1,
  win: 0.5,
  landing: 0.25,
  disintegration: 0.4,
  blur: 0.2,
  spin: 0.3,
  react_u: 0.3,
  glow: 0.6,
} as const;

/** How far `react_u` lifts the `body` bone by its last frame. */
export const REACT_LIFT = 20;

const rotate = (seconds: number) => ({
  bones: { body: { rotate: [{ value: 0 }, { time: seconds, value: 10 }] } },
});

const SKELETON = {
  skeleton: { hash: 'pixi-reels-test-rig', spine: '4.2.43', x: -50, y: -25, width: 100, height: 50 },
  bones: [{ name: 'root' }, { name: 'body', parent: 'root' }],
  slots: [{ name: 'body', bone: 'body', attachment: 'body' }],
  skins: [
    { name: 'default', attachments: { body: { body: { width: 100, height: 50 } } } },
    { name: 'low1' },
    { name: 'low2' },
  ],
  animations: {
    idle: rotate(DURATION.idle),
    win: rotate(DURATION.win),
    landing: rotate(DURATION.landing),
    disintegration: rotate(DURATION.disintegration),
    blur: rotate(DURATION.blur),
    spin: rotate(DURATION.spin),
    glow: rotate(DURATION.glow),
    react_u: {
      bones: { body: { translate: [{ x: 0, y: 0 }, { time: DURATION.react_u, x: 0, y: REACT_LIFT }] } },
    },
  },
};

const ATLAS = ['page.png', 'size: 128, 64', 'filter: Linear, Linear', 'body', 'bounds: 0, 0, 100, 50', ''].join('\n');

let rig: Promise<MarrowAsset> | null = null;

/** The rig as a loaded asset, made once per test file. */
export function loadRig(): Promise<MarrowAsset> {
  rig ??= (async () =>
    MarrowAsset.fromData({
      model: await importSkeleton(SKELETON),
      atlas: importAtlas(ATLAS),
      textures: [Texture.WHITE],
      name: 'rig',
    }))();
  return rig;
}

/**
 * A ticker that never ticks: the tests call `spine.update(seconds)` themselves.
 * Pixi's shared ticker, the default, asks for animation frames Node lacks.
 */
export const stillTicker = { add: () => undefined, remove: () => undefined };
