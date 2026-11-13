/**
 * Post-processing plan: which passes run, and with which settings, for a quality preset and
 * the player's options (docs/GRAPHICS_PLAN.md phase 1). Pure data, so it can be unit tested
 * without a WebGL context; RenderCore applies it to the composer.
 */
import type { Quality } from '../client/settings';

/** Everything the plan depends on. Changes rarely (options menu, view mode), never per frame. */
export interface PostFxOptions {
  quality: Quality;
  bloom: boolean;
  /** Screen-space ambient occlusion (N8AO). */
  ao: boolean;
  /** Surface-id building outlines (step 3.1). */
  outlines: boolean;
  /** Experiment 3.4b. */
  tiltShift: boolean;
  /** Experiment 3.4a. */
  lut: boolean;
  /** Underground view: the surface is see-through, so AO and outlines would only add noise. */
  underground: boolean;
}

/** N8AO quality modes this pipeline uses (the cheaper half of the package's list). */
export type PostFxAoMode = 'Performance' | 'Low' | 'Medium';

/** Settings of the N8AO pass. Applied only when they change: a new mode recompiles every AO shader. */
export interface PostFxAo {
  halfRes: boolean;
  mode: PostFxAoMode;
  depthAwareUpsampling: boolean;
  /** Occlusion radius in world units (1 unit = 1 tile). */
  radius: number;
  /** Fade-out distance as a share of the radius; lower values cut halos around tall towers. */
  distanceFalloff: number;
  /** Daytime intensity (N8AO raises the AO term to this power); faded at night per frame. */
  intensity: number;
}

export type PostFxAntialias = { mode: 'msaa'; samples: number } | { mode: 'smaa' };

/** Which passes are enabled this frame, in chain order. */
export interface PostFxPasses {
  /** Plain RenderPass; replaced by N8AO, which renders the scene itself, whenever AO runs. */
  render: boolean;
  ao: boolean;
  outlines: boolean;
  bloom: boolean;
  tiltShift: boolean;
  smaa: boolean;
}

export interface PostFxPlan {
  quality: Quality;
  /**
   * N8AO settings when the AO pass exists for this preset and options, else null. Stays set in the
   * underground view (the pass is only switched off there), so leaving it rebuilds nothing.
   */
  ao: PostFxAo | null;
  /** Composer antialiasing: SMAA whenever the AO pass exists (MSAA breaks depth-based AO), else MSAA. */
  antialias: PostFxAntialias;
  /** Passes that should exist (allocated) for this preset and options, independent of the view mode. */
  keep: PostFxPasses;
  /** Passes enabled now. Always a subset of `keep`. */
  passes: PostFxPasses;
  /** Time-of-day colour grade in the final pass (always on; neutral uniforms mean no grade). */
  grade: boolean;
  /** Colour-grading LUT experiment in the final pass. */
  lut: boolean;
  /** Strength of the baked vertex AO (`uBakedAo`): lower while screen-space AO also darkens corners. */
  bakedAo: number;
}

/** Composer MSAA sample count when no depth-based AO runs. */
export const POSTFX_MSAA_SAMPLES = 4;
/** Baked AO strength while N8AO runs, so the two do not double-darken corners. */
export const BAKED_AO_WITH_SSAO = 0.55;
/** Share of the AO intensity removed at deep night, so lit windows and streets are not darkened. */
export const AO_NIGHT_FADE = 0.7;

/**
 * Contact shadows at building bases and between neighbouring buildings: about one tile of reach.
 * A short falloff keeps the ground behind tall towers (far away in depth, close on screen) clean.
 */
const AO_RADIUS = 1.0;
const AO_FALLOFF = 0.45;
const AO_INTENSITY = 2.6;

const BLOOM_DAY_THRESHOLD = 1.0;
const BLOOM_NIGHT_THRESHOLD = 0.8;
const BLOOM_NIGHT_STRENGTH = 0.5;
/** Bloom starts once the night factor passes this, so there is no haze by day. */
const BLOOM_NIGHT_START = 0.12;
/** Below this strength the bloom pass is skipped for the frame. */
export const BLOOM_MIN_STRENGTH = 0.01;

function aoFor(quality: Quality): PostFxAo | null {
  switch (quality) {
    case 'low':
      return null;
    case 'medium':
      return { halfRes: true, mode: 'Low', depthAwareUpsampling: true, radius: AO_RADIUS, distanceFalloff: AO_FALLOFF, intensity: AO_INTENSITY };
    case 'high':
      return { halfRes: false, mode: 'Medium', depthAwareUpsampling: true, radius: AO_RADIUS, distanceFalloff: AO_FALLOFF, intensity: AO_INTENSITY };
  }
}

/** Maps a quality preset and the player's options to the post-processing plan. */
export function planPostFx(o: PostFxOptions): PostFxPlan {
  const low = o.quality === 'low';
  const ao = o.ao ? aoFor(o.quality) : null;
  const keep: PostFxPasses = {
    render: true,
    ao: ao !== null,
    outlines: o.outlines && o.quality === 'high',
    bloom: o.bloom && !low,
    tiltShift: o.tiltShift && !low,
    smaa: ao !== null,
  };
  const passes: PostFxPasses = {
    ...keep,
    ao: keep.ao && !o.underground,
    outlines: keep.outlines && !o.underground,
  };
  passes.render = !passes.ao;
  return {
    quality: o.quality,
    ao,
    antialias: ao ? { mode: 'smaa' } : { mode: 'msaa', samples: POSTFX_MSAA_SAMPLES },
    keep,
    passes,
    grade: true,
    lut: o.lut,
    bakedAo: passes.ao ? BAKED_AO_WITH_SSAO : 1,
  };
}

/** True when two AO settings are equal by value (null means no AO pass). */
export function samePostFxAo(a: PostFxAo | null, b: PostFxAo | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.halfRes === b.halfRes &&
    a.mode === b.mode &&
    a.depthAwareUpsampling === b.depthAwareUpsampling &&
    a.radius === b.radius &&
    a.distanceFalloff === b.distanceFalloff &&
    a.intensity === b.intensity
  );
}

/** Number of composer MSAA samples a plan asks for (0 with SMAA). */
export function postFxSamples(plan: PostFxPlan): number {
  return plan.antialias.mode === 'msaa' ? plan.antialias.samples : 0;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** AO intensity for this frame: faded at night and zero when AO does not run (underground view). */
export function aoIntensityAt(plan: PostFxPlan, night: number): number {
  if (!plan.ao || !plan.passes.ao) return 0;
  return plan.ao.intensity * (1 - clamp01(night) * AO_NIGHT_FADE);
}

/** Bloom luminance threshold for a night factor: high by day, low at night so lit windows glow. */
export function bloomThresholdAt(night: number): number {
  const n = clamp01(night);
  return BLOOM_DAY_THRESHOLD + (BLOOM_NIGHT_THRESHOLD - BLOOM_DAY_THRESHOLD) * n;
}

/** Bloom strength for a night factor: none by day, full at deep night. */
export function bloomStrengthAt(night: number): number {
  const t = clamp01((clamp01(night) - BLOOM_NIGHT_START) / (1 - BLOOM_NIGHT_START));
  return BLOOM_NIGHT_STRENGTH * t * t * (3 - 2 * t);
}
