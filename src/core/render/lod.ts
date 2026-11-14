/**
 * Level-of-detail policy of crafted models (docs/BLENDER_ASSETS_PLAN.md phase 5).
 *
 * Every crafted model has a near version (`lod0`) and a far version (`lod1`). Which one is drawn
 * depends on the quality preset and on the camera zoom (pixels per tile):
 *
 *   preset   zone buildings, props ("mass")   landmarks ("hero")   chunk layers (trees, street furniture)
 *   low      always far                       always far           far
 *   medium   always far                       near from the        far
 *                                             normal zoom
 *   high     near from the normal zoom        near from the        near
 *                                             normal zoom
 *
 * So `low` never draws more than the far models, the far zoom level never draws near models on
 * any preset, and `medium` spends its extra triangles on the few landmarks. Near zone buildings
 * on `medium` would put the demo city at 349,659 instanced triangles against the preset's limit
 * of 300,000 (measured; docs/BLENDER_ASSETS_PLAN.md, budgets), so they wait for the profiling
 * pass on real hardware (step 5.4): LOD_ZOOM_CLOSE is the threshold to return here then. A switch needs the
 * zoom to pass the threshold by LOD_HYSTERESIS, so it cannot flicker while the zoom animates
 * around a threshold.
 */
import type { Quality } from '../client/settings';
import { ZOOM_LEVELS } from './constants';

/** Zoom from which the near models are drawn at the normal zoom level and closer. */
export const LOD_ZOOM_NORMAL = Math.sqrt(ZOOM_LEVELS[0] * ZOOM_LEVELS[1]);
/** Zoom from which near models are drawn at the close zoom level only (kept for step 5.4, see above). */
export const LOD_ZOOM_CLOSE = Math.sqrt(ZOOM_LEVELS[1] * ZOOM_LEVELS[2]);
/** Relative distance the zoom must pass a threshold by before the level switches. */
export const LOD_HYSTERESIS = 0.08;

export type Lod = 0 | 1;

/** Zoom thresholds [mass, hero] of a preset; Infinity = never near. */
export function lodThresholds(quality: Quality): readonly [number, number] {
  if (quality === 'low') return [Infinity, Infinity];
  if (quality === 'medium') return [Infinity, LOD_ZOOM_NORMAL];
  return [LOD_ZOOM_NORMAL, LOD_ZOOM_NORMAL];
}

function step(current: Lod, zoom: number, threshold: number): Lod {
  if (!Number.isFinite(threshold)) return 1;
  if (current === 1) return zoom > threshold * (1 + LOD_HYSTERESIS) ? 0 : 1;
  return zoom < threshold * (1 - LOD_HYSTERESIS) ? 1 : 0;
}

/** Next levels [mass, hero] for a zoom, given the levels in force (hysteresis). */
export function nextLods(quality: Quality, zoom: number, current: readonly [Lod, Lod]): [Lod, Lod] {
  const [mass, hero] = lodThresholds(quality);
  return [step(current[0], zoom, mass), step(current[1], zoom, hero)];
}

/** Level of detail of chunk layers, which cannot swap geometry per frame: near only on `high`. */
export function chunkLod(quality: Quality): Lod {
  return quality === 'high' ? 0 : 1;
}
