---
'pixi-reels': major
---

Change: the viewport dim draws as dark as asked. `spotlight.show({ dimAmount })`, `viewport.showDim(alpha)` and `destroySymbols({ dim })` drew half their value: the default `dimAmount: 0.5` drew 25 percent black. To keep the 4.x look, pass half the value you passed before, and `dimAmount: 0.25` where you relied on the default.
