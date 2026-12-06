import { ReelSetBuilder as CoreReelSetBuilder } from './core/ReelSetBuilder.js';
import type { ReelSetFeature } from './core/features.js';
import { cascade } from './cascade/feature.js';
import { curve } from './curve/feature.js';
import { drive } from './drive/feature.js';
import { grow } from './grow/feature.js';
import { layout } from './layout/feature.js';
import { multiways } from './multiways/feature.js';
import { nudge } from './nudge/feature.js';
import { pins } from './pins/feature.js';
import { promote } from './promote/feature.js';
import { skip } from './skip/feature.js';
import { swap } from './swap/feature.js';

/** Every optional feature, in the order `ReelSetBuilder` installs them. */
export const ALL_FEATURES: readonly ReelSetFeature[] = [cascade, curve, drive, grow, layout, multiways, nudge, pins, promote, skip, swap];

/**
 * The builder `pixi-reels` exports: the core builder with every optional
 * feature installed, so nothing a 5.x game calls is missing. Build from
 * `pixi-reels/core` and `.use()` the features you need for a smaller bundle
 * (ADR 025).
 */
export class ReelSetBuilder<Id extends string = string> extends CoreReelSetBuilder<Id> {
  constructor() {
    super();
    this.use(...ALL_FEATURES);
  }
}
