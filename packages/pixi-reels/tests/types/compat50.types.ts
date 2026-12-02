/**
 * Compile-time probes: code written against 5.0.0 keeps compiling on 5.1.0.
 * Nothing runs; see profileCompat.types.ts for how the claims are checked.
 */
import type { Reel } from '../../src/core/Reel.js';
import { SpeedPresets } from '../../src/config/SpeedPresets.js';
import { CascadeFallPhase } from '../../src/spin/phases/CascadeFallPhase.js';
import { mergeFallConfig, resolveTumbleConfig } from '../../src/cascade/TumbleConfig.js';
import type { ResolvedTumbleConfig } from '../../src/cascade/TumbleConfig.js';
import type { BoardGrid } from '../../src/board/BoardGrid.js';

declare const reel: Reel;
declare const grid: BoardGrid;

// A fall config written out by hand for 5.0.0: no `overlap`.
const fall50 = { duration: 300, ease: 'sine.in', cellStagger: 0, cellOrder: 'auto' } as const;
new CascadeFallPhase(reel, SpeedPresets.NORMAL, fall50);
mergeFallConfig(fall50, { duration: 100 });
const resolved: ResolvedTumbleConfig = resolveTumbleConfig({});
new CascadeFallPhase(reel, SpeedPresets.NORMAL, resolved.fall, resolved.gravity);

// A 5.0.0 dim option object, typed as the old inline shape.
const dimOpts: { except?: { reel: number; cell: number }[]; amount?: number; fade?: number } = { except: [] };
grid.dim(dimOpts);
grid.dimSymbols(dimOpts);
