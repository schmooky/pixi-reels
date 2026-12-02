# readme-media

Records the clips in the root README and in release posts. Each clip is either a docs recipe
(`apps/site/src/recipes/<slug>.recipe.ts`, run exactly as the docs run it) or a scene of our own
under `src/scenes/`, drawn with pixi-reels and pixi-silk.

The capture script serves this folder with Vite, opens each scene in headless Chrome, taps the
canvas on a schedule, records it with `canvas.captureStream()` and `MediaRecorder`, and encodes
with ffmpeg. `Math.random` is seeded per scene, so a re-run records the same rounds.

## Requirements

- Google Chrome (or set `CHROME_PATH`; falls back to Playwright's Chromium)
- `ffmpeg` on `PATH`

## Usage

```bash
pnpm --filter @pixi-reels/readme-media capture             # every scene
pnpm --filter @pixi-reels/readme-media capture hero bees   # some scenes
pnpm --filter @pixi-reels/readme-media capture --no-gif    # MP4 only
pnpm --filter @pixi-reels/readme-media capture --encode-only  # GIFs again from out/*.mp4
pnpm --filter @pixi-reels/readme-media dev                 # open http://localhost:5173/?scene=hero
```

Output:

- `out/<name>.mp4`: 1920x1080, 60 fps, for release posts and social media (not committed)
- `.github/media/<name>.gif`: the README copy, 560 px wide at 18 fps by default
  (`GIF_WIDTH`, `GIF_FPS` override it). Keep each one small: every re-record adds to the repo.

## Adding a scene

Add an entry to [scenes.mjs](./scenes.mjs): a `recipe` slug or a `scene` module name, the
canvas `size`, the `taps` (ms after the scene is ready), the `duration` and a `seed`.
Explanation plaques and the "tap to spin" cue are off unless `readouts: true`.

A scene of our own is a module in `src/scenes/` with the recipe contract: a default export
`async ({ app }) => ({ reelSet?, stage?, cleanup? })` that adds its root to `app.stage`.
`lifecycle.ts` is the example: a live phase timeline under the reels, drawn with `SilkGraphics`.
