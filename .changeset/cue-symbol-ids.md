---
'pixi-reels': minor
---

Add: sound cues know what landed. The `reelStop` context carries the reel's `symbols`, a new `symbolLand: { [id]: cue }` table plays once per reel for each listed id that landed, and the board `cellLanded` / `coinLocked` contexts carry `symbolId`.
