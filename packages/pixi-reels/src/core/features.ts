import type {
  DestroySymbolsOptions,
  SwapSymbolsOptions,
  SymbolSwap,
  RefillOptions,
  RefillResult,
  ReelSet,
  ResizeOptions,
  RestoreState,
  RunCascadeOptions,
  RunCascadeResult,
} from './ReelSet.js';
import type { NudgeOptions, Reel } from './Reel.js';
import type {
  AddReelsOptions,
  AddRowsOptions,
  ExpandOptions,
  ExpandResult,
  SetColumnOptions,
} from './expand.js';
import type { ColumnTarget } from '../frame/ColumnTarget.js';
import type { PhaseFactory } from '../spin/phases/PhaseFactory.js';
import type { TumbleConfig } from '../cascade/TumbleConfig.js';
import type { Cell } from '../cascade/tumbleAlgorithm.js';
import type { MultiWaysConfig, SkipContext, SymbolPosition } from '../config/types.js';
import type { SpinController } from '../spin/SpinController.js';
import type { ReelAxis } from './ReelAxis.js';
import type { ReelCurve, ReelCurveInput } from './ReelCurve.js';
import type { ReelWarp } from './ReelWarp.js';
import type { CanvasReelWarp } from '../curve/CanvasReelWarp.js';
import type { PerspectiveFactory } from '../symbols/PerspectiveCell.js';
import type { CellCoord, CellPin, CellPinOptions, MovePinOptions } from '../pins/CellPin.js';
import type { PinOverlayTween } from '../spin/phases/AdjustPhase.js';
import type { ReelDriveConfig, ReelDriveState, ResolvedDriveConfig } from './ReelDrive.js';

/**
 * The `ReelSet` methods a feature supplies. `ReelSet` keeps each one as a
 * typed stub that calls the installed feature's function, with the set as
 * the first argument. This is the contract between the core and the features
 * this package ships, not a plugin API.
 *
 * @internal
 */
export interface FeatureMethods {
  refill(set: ReelSet, opts: RefillOptions): Promise<RefillResult>;
  destroySymbols(set: ReelSet, cells: ReadonlyArray<Cell>, opts?: DestroySymbolsOptions): Promise<void>;
  runCascade(set: ReelSet, opts: RunCascadeOptions): Promise<RunCascadeResult>;

  // grow
  addReels(set: ReelSet, count: number, options?: AddReelsOptions): readonly Reel[];
  removeReels(set: ReelSet, count?: number): void;
  addRows(set: ReelSet, count: number, options?: AddRowsOptions): void;
  removeRows(set: ReelSet, count?: number): void;
  setColumn(set: ReelSet, reel: number, column: ColumnTarget, options?: SetColumnOptions): void;
  splitSymbol(
    set: ReelSet,
    reel: number,
    cell: number,
    ids: readonly string[],
    options?: SetColumnOptions,
  ): { reelIndex: number; from: number; count: number };
  resetColumns(set: ReelSet): void;
  expand(set: ReelSet, options: ExpandOptions): Promise<ExpandResult>;

  // layout
  resize(set: ReelSet, options: ResizeOptions): void;
  restore(set: ReelSet, state: RestoreState): void;

  // nudge
  nudge(set: ReelSet, reel: number, options: NudgeOptions): Promise<{ symbols: string[] }>;
  nudgeReel(reel: Reel, options: NudgeOptions, onPrepared?: () => void): Promise<{ symbols: string[] }>;

  // multiways
  setShape(set: ReelSet, cellsPerReel: number[]): void;

  // pins
  pin(set: ReelSet, reel: number, cell: number, symbolId: string, options?: CellPinOptions): CellPin;
  unpin(set: ReelSet, reel: number, cell: number): void;
  movePin(set: ReelSet, from: CellCoord, to: CellCoord, opts?: MovePinOptions): Promise<void>;
  refreshPinOverlaysForReel(set: ReelSet, reelIndex: number): void;
  migratePins(
    set: ReelSet,
    reelIndex: number,
    newCells: number,
  ): { pin: CellPin; fromCell: number; toCell: number; clamped: boolean }[];
  pinOverlayTweens(set: ReelSet, reelIndex: number, targetCellMain: number): PinOverlayTween[];
  pinsSpinStart(set: ReelSet): void;
  pinsLanded(set: ReelSet): void;

  // skip
  setReelGroups(sc: SpinController, groups: number[][] | null): void;
  awaitGroupTurn(sc: SpinController, reelIndex: number, generation: number): Promise<boolean>;
  nextSlamGroup(sc: SpinController, released: (reelIndex: number) => boolean): number[] | null;
  quicken(sc: SpinController, reels: readonly number[] | undefined, ctx: SkipContext): void;

  // swap, promote
  swapSymbols(set: ReelSet, swaps: ReadonlyArray<SymbolSwap>, opts?: SwapSymbolsOptions): Promise<void>;
  promote(set: ReelSet, positions: SymbolPosition[]): () => void;

  // curve
  createCurve(input: ReelCurveInput, axis: ReelAxis): ReelCurve;
  createWarp(...args: ConstructorParameters<typeof ReelWarp>): ReelWarp | CanvasReelWarp;
  createPerspective: PerspectiveFactory;

  // drive
  assertDrive(config: ReelDriveConfig): void;
  /** `null` for the profile-relative form before any profile has landed. */
  resolveDrive(config: ReelDriveConfig, referenceSpeed: number): ResolvedDriveConfig | null;
  stepDrive(
    state: ReelDriveState,
    target: number,
    config: ResolvedDriveConfig,
    deltaMs: number,
  ): ReelDriveState;
}

/**
 * What a feature sees of the builder inside `build()`. It runs before the
 * game's own `.phases(...)` configurators, so a feature's phases are defaults
 * the game can still replace.
 *
 * @internal
 */
export interface FeatureBuildContext {
  readonly phaseFactory: PhaseFactory;
  /** The `.tumble(...)` config, `undefined` when the builder never called it. */
  readonly tumble: TumbleConfig | undefined;
  /** The `.multiways(...)` config, `undefined` when the builder never called it. */
  readonly multiways: MultiWaysConfig | undefined;
  /** `.pinMigrationDuration()` and `.pinMigrationEase()`, for the AdjustPhase. */
  readonly adjust: { duration: number | ((reelIndex: number) => number); ease: string };
}

/**
 * An optional mechanic. Install it with `ReelSetBuilder.use()`:
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { cascade } from 'pixi-reels/cascade';
 *
 * const reelSet = new ReelSetBuilder().use(cascade).tumble({ fall, dropIn }).build();
 * ```
 *
 * `ReelSetBuilder` from `pixi-reels` installs every feature, so only a game
 * that builds from `pixi-reels/core` installs them itself. See ADR 025.
 */
export interface ReelSetFeature {
  /** The feature's name, which is also its subpath: `pixi-reels/<name>`. */
  readonly name: string;
  /** @internal */
  readonly methods?: Partial<FeatureMethods>;
  /** @internal Runs inside `build()`, before the reel set exists. */
  build?(ctx: FeatureBuildContext): void;
}

/**
 * The installed implementation of feature method `name`, or the error that
 * names the import to add. `owner` is how the caller reads in the message:
 * `'reelSet'`, `'reel'`.
 *
 * @internal
 */
export function requireMethod<K extends keyof FeatureMethods>(
  methods: Partial<FeatureMethods>,
  name: K,
  feature: string,
  owner: string,
): FeatureMethods[K] {
  const fn = methods[name];
  if (!fn) throw missingFeature(`${owner}.${name}()`, feature);
  return fn as FeatureMethods[K];
}

/**
 * The error for a feature method or builder option on a set built without
 * that feature. Names the import that fixes it.
 *
 * @internal
 */
export function missingFeature(what: string, feature: string): Error {
  return new Error(
    `${what} needs the '${feature}' feature, which this reel set was built without. ` +
      `Add it with import { ${feature} } from 'pixi-reels/${feature}' and .use(${feature}) on ` +
      "the builder, or build with ReelSetBuilder from 'pixi-reels', which installs every feature.",
  );
}
