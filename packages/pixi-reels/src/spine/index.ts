// The Spine subpath. Importing `pixi-reels/spine` lets non-Spine consumers
// tree-shake both this module and the `pixi-marrow`
// runtime out of their production bundle.

export { SpineSymbol } from '../symbols/SpineSymbol.js';
export type { SpineSymbolOptions } from '../symbols/SpineSymbol.js';

export { SpineReelSymbol } from './SpineReelSymbol.js';
export type {
  SpineReelSymbolOptions,
  SpineSymbolSource,
  SymbolAnimOverrides,
  LandingDecision,
  OneShotEnd,
  OneShotOptions,
} from './SpineReelSymbol.js';
export { SpinePool, createSpine } from './SpinePool.js';
export type { SpineInstancePool, SpineInstanceOptions, SpinePoolOptions } from './SpinePool.js';
export type { ReelLandingContext } from '../config/types.js';
