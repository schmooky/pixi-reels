import { Assets } from 'pixi.js';
import type { SpineSymbolSource } from 'pixi-reels/spine';
import { registerSpineAssets } from './registerSpine.js';

/**
 * Loads the symbol rigs of the slot game Bzzz (Spine 4.2 binary skeletons,
 * used with the leave of the owner of the game; see the README beside them).
 *
 * One skeleton per symbol, all on one atlas with one page. Every base-game
 * symbol has the same animation vocabulary: `idle`, `landing`, `win`, and
 * `blur_in` / `blur_out` one-shots around the spin.
 *
 * The card symbols are authored on a 140x140 plate. The bee and the wild are
 * drawn a cell and a quarter tall: {@link BZZZ_SYMBOL_SCALE} fits them into one.
 *
 * Served from `apps/site/public/bzzz-spine/`, so the default `/bzzz-spine/`
 * basePath resolves on the docs site.
 */
export const BZZZ_ATLAS = 'bzzz-symbols-atlas';

/** The base-game symbols, lowest first. */
export const BZZZ_SYMBOL_IDS = [
  'j', 'q', 'k', 'a',
  'blue_flower', 'purple_flower', 'rose_flower',
  'bee', 'wild',
] as const;

export type BzzzSymbolId = (typeof BZZZ_SYMBOL_IDS)[number];

/** The plate the card symbols are authored on: size cells from this. */
export const BZZZ_PLATE = 140;

/**
 * The scale that fits a symbol into a {@link BZZZ_PLATE} cell, for the
 * `scale` option of `SpineReelSymbol`. A symbol not listed fits as authored.
 */
export const BZZZ_SYMBOL_SCALE: Readonly<Record<string, number>> = { bee: 0.8, wild: 0.8 };

const skeletonAlias = (id: BzzzSymbolId): string => `bzzz-${id}`;

const DEFAULT_BASE = '/bzzz-spine/';

const loaded = new Map<string, Promise<void>>();

/** Idempotent per basePath: safe to call from multiple boot() invocations. */
export async function loadBzzzSpines(basePath: string = DEFAULT_BASE): Promise<void> {
  const cached = loaded.get(basePath);
  if (cached) return cached;
  const work = (async () => {
    await registerSpineAssets();
    await Assets.load({ alias: BZZZ_ATLAS, src: `${basePath}symbols.atlas` });
    for (const id of BZZZ_SYMBOL_IDS) {
      await Assets.load({ alias: skeletonAlias(id), src: `${basePath}animation_${id}.skel` });
    }
  })();
  loaded.set(basePath, work);
  return work;
}

/** Build the `spineMap` for `SpineReelSymbol`: every symbol its own skeleton. */
export function buildBzzzSpineMap(): Record<string, SpineSymbolSource> {
  const out: Record<string, SpineSymbolSource> = {};
  for (const id of BZZZ_SYMBOL_IDS) out[id] = { skeleton: skeletonAlias(id), atlas: BZZZ_ATLAS };
  return out;
}
