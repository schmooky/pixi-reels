/**
 * Compile-time probes for the core entry and the feature entries (ADR 025).
 * The core builder keeps its typed chain through `use()`, builds the same
 * `ReelSet` the root entry does, and still types every feature method.
 * Nothing runs; see
 * profileCompat.types.ts for how the claims are checked.
 */
import { ReelSetBuilder as CoreBuilder, type ReelSet as CoreReelSet } from '../../src/core/index.js';
import { ReelSetBuilder, type ReelSet, type ReelSetFeature } from '../../src/index.js';
import { cascade } from '../../src/cascade/index.js';
import { curve } from '../../src/curve/index.js';
import { drive } from '../../src/drive/index.js';
import { grow } from '../../src/grow/index.js';
import { layout } from '../../src/layout/index.js';
import { multiways } from '../../src/multiways/index.js';
import { nudge } from '../../src/nudge/index.js';
import { pins } from '../../src/pins/index.js';
import { promote } from '../../src/promote/index.js';
import { skip } from '../../src/skip/index.js';
import { swap } from '../../src/swap/index.js';

const features: ReelSetFeature[] = [cascade, curve, drive, grow, layout, multiways, nudge, pins, promote, skip, swap];

// `use()` returns the builder, ids and all.
const typed: CoreBuilder<'a' | 'b'> = new CoreBuilder<'a' | 'b'>().use(...features).reels(5);
const fromCore: CoreReelSet = typed.build();
const fromRoot: ReelSet = new ReelSetBuilder().use(cascade).build();

// One class: a set from either entry fits the other's type.
const crossA: ReelSet = fromCore;
const crossB: CoreReelSet = fromRoot;

// The root builder is a core builder.
const asCore: CoreBuilder = new ReelSetBuilder();

// Feature methods stay typed on a core set; they throw at runtime when missing.
const refilled: Promise<unknown> = fromCore.refill({ winners: [], nextGrid: [] } as never);
fromCore.reels[0].nudge({ distance: 1, direction: 'forward', incoming: ['a'] });
const pinned: { reel: number; cell: number } = fromCore.pin(0, 0, 'a');
fromCore.setReelGroups([[0], [1]]);

void crossA; void crossB; void asCore; void refilled; void pinned;
