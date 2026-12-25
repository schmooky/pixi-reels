---
'pixi-reels': patch
---

The optional peer `pixi-marrow` is now `^1.1.0`, the stable line of the Spine runtime. Before, the range was `^0.3.1`, so a game on pixi-marrow 1 got a peer warning on install.

`pixi-reels/spine` needs no change in a game: `SpineReelSymbol`, `SpineSymbol` and `SpinePool` call the same pixi-marrow API. A game that stays on pixi-marrow 0.3 gets the warning instead and should update. Read the pixi-marrow 1.0 changelog first: `MarrowAsset.from` is gone, and some calls now throw for values they took before, such as a negative `timeScale` or `mix`.

pixi-marrow has a canvas mode since 0.4, which loads on demand. A game on the Canvas renderer calls `preloadMarrowCode(['canvas'])` on the loading screen.
