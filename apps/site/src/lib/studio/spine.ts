/**
 * Spine-specific loading utilities for the studio.
 *
 * Loading a Spine bundle from user-uploaded blobs needs three things to
 * line up: the skeleton JSON, the atlas text, and one texture page per
 * filename the atlas references. The atlas names its pages by relative
 * filename, which would not resolve from a blob URL, so nothing is loaded
 * by URL: each part is read here and handed to pixi-marrow as data.
 */

import { Application, ImageSource, Texture } from 'pixi.js';
import { MarrowAsset, MarrowSpine } from 'pixi-marrow';
import { importAtlas, importSkeleton } from 'pixi-marrow/core';
import type { SpineSymbolConfig, StoredAsset } from './types.js';
import { getAsset as getAssetFromIDB } from './db.js';

type AssetGetter = (hash: string) => Promise<StoredAsset | null>;

/**
 * Pull the texture-page filenames out of an atlas text. The atlas format
 * starts each page with the texture filename on its own non-indented line
 * (e.g. `wild.webp`), followed by indented metadata. Region blocks within
 * a page have arbitrary names that may contain dots, but they're always
 * indented or contain a colon. so the heuristic below is reliable for
 * standard Spine atlas output.
 */
export function parseAtlasTexturePages(atlasText: string): string[] {
  const out: string[] = [];
  const lines = atlasText.split(/\r?\n/);
  for (const line of lines) {
    if (line.length === 0) continue;
    if (line !== line.trimStart()) continue; // indented = not a page header
    if (line.includes(':')) continue;        // metadata like "size: 256, 128"
    if (/\.(png|webp|jpe?g)$/i.test(line.trim())) {
      out.push(line.trim());
    }
  }
  return out;
}

/**
 * Pull the animation names out of a Spine skeleton JSON.
 * The runtime JSON format keeps animations under `.animations` keyed by name.
 */
export function parseSpineAnimations(jsonText: string): string[] {
  try {
    const parsed = JSON.parse(jsonText) as { animations?: Record<string, unknown> };
    return Object.keys(parsed.animations ?? {});
  } catch {
    return [];
  }
}

/**
 * Studio's event vocabulary maps onto SpineReelSymbol's overrides:
 *
 *   studio.spin    → engine.blur
 *   studio.destroy → engine.out
 *   (idle, landing, win match by name)
 */
export function studioEventsToEngineOverrides(
  events: SpineSymbolConfig['events'],
): { idle?: string; blur?: string; landing?: string; win?: string; out?: string } {
  return {
    idle: events.idle,
    blur: events.spin,
    landing: events.landing,
    win: events.win,
    out: events.destroy,
  };
}

/**
 * Load a single studio spine symbol from its uploaded blobs and return the
 * `MarrowAsset` that `SpineReelSymbol` takes as `spineMap.<id>.asset`.
 *
 * Nothing goes through a URL: a blob has no file name for a loader to go by,
 * and a page image named in the atlas would not resolve next to one. So the
 * three parts are read here and handed to pixi-marrow as data:
 *
 *   - Atlas: its text, parsed by `importAtlas`.
 *   - Pages: one texture per atlas page, in page order, each built from the
 *     blob uploaded under that page's file name. pixi-marrow sets the alpha
 *     mode and the filters of each from its atlas page.
 *   - Skeleton: the JSON, parsed by `importSkeleton`.
 *
 * The caller owns the asset and its page textures: see `destroyStudioSpine`.
 */
export async function loadStudioSpine(
  symbol: SpineSymbolConfig,
  getAsset: AssetGetter = getAssetFromIDB,
): Promise<MarrowAsset> {
  const atlasAsset = await getAsset(symbol.atlasHash);
  if (!atlasAsset) throw new Error(`Spine atlas blob missing: ${symbol.atlasHash}`);
  const atlas = importAtlas(await atlasAsset.blob.text());

  // Every page the atlas names needs a texture uploaded under that name.
  const textures: Texture[] = [];
  for (const page of atlas.pages) {
    const hash = symbol.textureHashes[page.name];
    if (!hash) {
      throw new Error(
        `Spine symbol "${symbol.id}" is missing texture page "${page.name}". ` +
        `Upload it under that exact filename in the Symbols tab.`,
      );
    }
    const asset = await getAsset(hash);
    if (!asset) throw new Error(`Spine texture page missing: ${page.name} (hash ${hash})`);
    textures.push(new Texture({ source: new ImageSource({ resource: await createImageBitmap(asset.blob) }) }));
  }

  const skelAsset = await getAsset(symbol.skeletonHash);
  if (!skelAsset) throw new Error(`Spine skeleton blob missing: ${symbol.skeletonHash}`);
  let skelData: object;
  try {
    skelData = JSON.parse(await skelAsset.blob.text());
  } catch (e) {
    throw new Error(
      `Spine symbol "${symbol.id}" skeleton is not valid JSON: ${(e as Error).message}`,
    );
  }

  return MarrowAsset.fromData({ model: await importSkeleton(skelData), atlas, textures, name: symbol.id });
}

/**
 * Let go of an asset `loadStudioSpine` made, with the page textures built
 * for it. Call it once every skeleton made from the asset is destroyed.
 */
export function destroyStudioSpine(asset: MarrowAsset): void {
  const { textures } = asset;
  asset.destroy();
  for (const texture of textures) texture.destroy(true);
}


export interface SpinePreviewResult {
  /** PNG data URL captured from the offscreen render. */
  dataUrl: string;
  /**
   * Fit scale we used at preview time. the spine's drawn bounds
   * scaled into a ~160px reference box. The studio reuses this as the
   * default `SpineReelSymbol.scale` so spines render at a sane size in
   * the user's cell instead of their setup-pose size (which is often
   * hundreds of pixels).
   */
  scale: number;
}

/**
 * Render a spine symbol to an offscreen canvas and return a PNG data URL.
 * Called from `SpineForm.handleSave` after the asset blobs are ingested,
 * so the cell in the Symbols tab shows a real thumbnail instead of a
 * generic bone icon.
 *
 * Uses the same `loadStudioSpine` pipeline as the runtime, so if the
 * preview generates cleanly the actual Run will too. A failure here is
 * swallowed by the caller (preview is best-effort).
 *
 * Each call creates and tears down its own `Application`. overhead is
 * a fraction of a second per save, and we never accumulate canvases.
 */
export async function generateSpinePreview(
  symbol: SpineSymbolConfig,
  opts: { size?: number } = {},
): Promise<SpinePreviewResult> {
  const size = opts.size ?? 192;
  const app = new Application();
  await app.init({
    width: size,
    height: size,
    backgroundAlpha: 0,
    antialias: true,
    autoStart: false,
  });

  const asset = await loadStudioSpine(symbol);

  try {
    const spine = new MarrowSpine(asset, { autoUpdate: false });
    app.stage.addChild(spine);

    if (symbol.events.idle && spine.info.animations.some((a) => a.name === symbol.events.idle)) {
      spine.play(symbol.events.idle, { loop: true });
      spine.update(0.12);
    }

    const pad = 16;
    const drawable = Math.max(size - pad * 2, 1);

    // Fit what the skeleton draws at this pose into the box. pixi-marrow's
    // bounds are those of the drawn attachments, so the fit needs no margin
    // of error; the user can still fine-tune in the Symbols-tab cell.
    const bounds = spine.getBounds();
    const maxDim = Math.max(bounds.width, bounds.height, 1);
    const scale = drawable / maxDim;
    spine.scale.set(scale);

    const scaledBounds = spine.getBounds();
    spine.x = size / 2 - (scaledBounds.x + scaledBounds.width / 2) + spine.x;
    spine.y = size / 2 - (scaledBounds.y + scaledBounds.height / 2) + spine.y;

    app.renderer.render(app.stage);
    const dataUrl = await app.renderer.extract.base64(app.stage);
    return { dataUrl, scale };
  } finally {
    // Tear down regardless of success. leaving an offscreen Application
    // around per save would balloon GPU contexts.
    //
    // `{ removeView: true }`, NOT the bare `true` that reads as "destroy it
    // all": in PixiJS v8 `true` also means `releaseGlobalResources`, and
    // AbstractRenderer.destroy then calls GlobalResourceRegistry.release(),
    // clearing PROCESS-global pools (BigPool, TexturePool, CanvasPool, the
    // batcher's batchPool) and destroying every pooled object in them. This
    // preview Application is offscreen and short-lived, but the Studio's own
    // Application is live and rendering on the same page the whole time, and
    // its built instruction sets still hold those pooled objects -- so the
    // bare `true` crashed the Studio canvas one frame later with
    // "Cannot read properties of null (reading 'geometry')".
    app.destroy({ removeView: true }, { children: true, texture: false });
    // After the stage: the skeleton on it held the asset.
    destroyStudioSpine(asset);
  }
}

