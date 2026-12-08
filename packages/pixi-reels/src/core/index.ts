// `pixi-reels/core`: everything `pixi-reels` exports, except that its
// `ReelSetBuilder` installs no optional feature. Add the ones a game uses with
// `.use()`, each from its own subpath (`pixi-reels/cascade`, ...), and the
// bundle carries only those. See ADR 025.
//
// The star export brings in the rest of the root entry; the named export below
// takes precedence over the root's all-features builder.
export * from '../index.js';
export { ReelSetBuilder } from './ReelSetBuilder.js';
