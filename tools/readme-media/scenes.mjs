// The clips the README and release notes use. Shared by the page (src/main.ts) and capture.mjs.
//
//   recipe   a docs recipe slug (apps/site/src/recipes/<slug>.recipe.ts), run as the docs run it
//   scene    a module of our own under src/scenes/ (same RecipeContext contract)
//   taps     ms after the scene is ready at which the canvas is tapped (spin, or skip mid-round)
//   duration ms of recording after the scene is ready
//   seed     Math.random is seeded, so a re-run records the same rounds
//   readouts keep the recipe's explanation plaques and the "tap to spin" cue (default false)
/**
 * @typedef {object} SceneDef
 * @property {string} name
 * @property {string} [recipe]
 * @property {string} [scene]
 * @property {[number, number]} size
 * @property {number[]} taps
 * @property {number} duration
 * @property {number} seed
 * @property {boolean} [readouts]
 */

/** @type {SceneDef[]} */
export const SCENES = [
  { name: 'hero', recipe: 'classic-5x3', size: [960, 540], taps: [400, 3600], duration: 6600, seed: 7 },
  { name: 'anticipation', recipe: 'anticipation-teaser', size: [960, 540], taps: [400], duration: 6500, seed: 3 },
  { name: 'cascade', recipe: 'cascade-6x5', size: [960, 540], taps: [400], duration: 7000, seed: 11 },
  { name: 'multiways', recipe: 'multiways', size: [960, 540], taps: [400, 3400], duration: 6200, seed: 2 },
  { name: 'big-symbols', recipe: 'big-symbols-mxn-giant', size: [960, 540], taps: [400, 3400], duration: 6200, seed: 4 },
  { name: 'curved-reels', recipe: 'curved-reels', size: [960, 540], taps: [400, 3400], duration: 6200, seed: 9 },
  { name: 'horizontal', recipe: 'starter-horizontal-5x3', size: [960, 540], taps: [400, 3400], duration: 6200, seed: 6 },
  { name: 'nudge', recipe: 'nudge', size: [960, 540], taps: [400], duration: 5500, seed: 8 },
  { name: 'hold-and-win', recipe: 'hold-and-win-clover-bonus', size: [960, 540], taps: [400, 3000, 5600, 8200], duration: 10500, seed: 5 },
  { name: 'spine', recipe: 'spine-scatter-jaw-anticipation', size: [960, 540], taps: [400], duration: 7000, seed: 3 },
  { name: 'bees', recipe: 'spine-pool-shared', size: [960, 540], taps: [400, 3600], duration: 7000, seed: 12 },
  { name: 'lifecycle', scene: 'lifecycle', size: [960, 540], taps: [], duration: 6500, seed: 1 },
];
