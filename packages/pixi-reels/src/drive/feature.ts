import type { ReelSetFeature } from '../core/features.js';
import {
  assertDriveConfig,
  isRelativeDriveConfig,
  resolveDriveConfig,
  stepDrive,
  type ReelDriveConfig,
  type ResolvedDriveConfig,
} from '../core/ReelDrive.js';

/**
 * The bounds for the current reference speed, or `null` when the
 * profile-relative form has no profile to resolve against yet.
 */
function resolveDrive(config: ReelDriveConfig, referenceSpeed: number): ResolvedDriveConfig | null {
  if (isRelativeDriveConfig(config) && referenceSpeed <= 0) return null;
  return resolveDriveConfig(config, referenceSpeed);
}

/**
 * The `'drive'` motion model: reels integrate toward a target speed under
 * acceleration bounds instead of tweening it. Enables
 * `builder.motionModel('drive', config)`.
 *
 * ```ts
 * import { ReelSetBuilder } from 'pixi-reels/core';
 * import { drive } from 'pixi-reels/drive';
 *
 * new ReelSetBuilder().use(drive).motionModel('drive', { accelFrames: 20 });
 * ```
 */
export const drive: ReelSetFeature = {
  name: 'drive',
  methods: { assertDrive: assertDriveConfig, resolveDrive, stepDrive },
};
