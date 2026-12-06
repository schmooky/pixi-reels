import type { ReelSetFeature } from '../core/features.js';
import { ReelCurve, resolveCurveConfig } from '../core/ReelCurve.js';
import { ReelWarp } from '../core/ReelWarp.js';
import { PerspectiveCell } from '../symbols/PerspectiveCell.js';

/**
 * Curved reels: `builder.curve()` / `curvePerReel()` (with `curveMode`,
 * `curveFocus` and `curveBleed`), `reelSet.setCurve()`, and the perspective
 * mesh `SpriteSymbol` and `AnimatedSpriteSymbol` draw through on a bent reel.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { curve } from 'pixi-reels/curve';
 *
 * new ReelSetBuilder().use(curve).curve(0.4); // ...
 * ```
 */
export const curve: ReelSetFeature = {
  name: 'curve',
  methods: {
    createCurve: (input, axis) => new ReelCurve(resolveCurveConfig(input), axis),
    createWarp: (...args) => new ReelWarp(...args),
    createPerspective: (view, flat) => new PerspectiveCell(view, flat),
  },
};
