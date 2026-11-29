/**
 * Teach Pixi `Assets` to load Spine skeletons and atlases, once.
 *
 * pixi-marrow registers nothing when it is imported: a game calls
 * `registerMarrowAssets()` before its first Spine load. The loaders of the
 * bundled sets call this instead, and it fetches the runtime on demand, so a
 * page that loads no Spine set never downloads it.
 */
export async function registerSpineAssets(): Promise<void> {
  const { registerMarrowAssets } = await import('pixi-marrow');
  registerMarrowAssets();
}
