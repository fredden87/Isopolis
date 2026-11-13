import { describe, expect, it } from 'vitest';
import type { Quality } from '../client/settings';
import {
  AO_NIGHT_FADE,
  aoIntensityAt,
  BAKED_AO_WITH_SSAO,
  bloomStrengthAt,
  bloomThresholdAt,
  planPostFx,
  postFxSamples,
  samePostFxAo,
  type PostFxOptions,
} from './postfx';

function opts(quality: Quality, over: Partial<PostFxOptions> = {}): PostFxOptions {
  return { quality, bloom: true, ao: true, outlines: true, tiltShift: false, lut: false, underground: false, ...over };
}

describe('planPostFx', () => {
  it('keeps low down to the scene render into an MSAA target and the final pass', () => {
    const plan = planPostFx(opts('low', { tiltShift: true }));
    expect(plan.ao).toBeNull();
    expect(plan.antialias).toEqual({ mode: 'msaa', samples: 4 });
    expect(postFxSamples(plan)).toBe(4);
    expect(plan.passes).toEqual({ render: true, ao: false, outlines: false, bloom: false, tiltShift: false, smaa: false });
    expect(plan.keep).toEqual(plan.passes);
    expect(plan.bakedAo).toBe(1);
    expect(plan.grade).toBe(true);
  });

  it('runs half-resolution AO with SMAA on medium', () => {
    const plan = planPostFx(opts('medium'));
    expect(plan.ao).toMatchObject({ halfRes: true, depthAwareUpsampling: true });
    expect(['Performance', 'Low']).toContain(plan.ao?.mode);
    expect(plan.antialias).toEqual({ mode: 'smaa' });
    expect(postFxSamples(plan)).toBe(0);
    expect(plan.passes).toEqual({ render: false, ao: true, outlines: false, bloom: true, tiltShift: false, smaa: true });
    expect(plan.bakedAo).toBe(BAKED_AO_WITH_SSAO);
    expect(plan.bakedAo).toBeLessThan(1);
  });

  it('runs full-resolution Medium AO, SMAA and outlines on high', () => {
    const plan = planPostFx(opts('high'));
    expect(plan.ao).toMatchObject({ halfRes: false, mode: 'Medium', depthAwareUpsampling: true });
    expect(plan.antialias).toEqual({ mode: 'smaa' });
    expect(plan.passes).toEqual({ render: false, ao: true, outlines: true, bloom: true, tiltShift: false, smaa: true });
    expect(plan.bakedAo).toBe(BAKED_AO_WITH_SSAO);
  });

  it('sizes the AO to the tile scale on both presets', () => {
    for (const q of ['medium', 'high'] as const) {
      const ao = planPostFx(opts(q)).ao!;
      expect(ao.radius).toBeGreaterThan(0.25);
      expect(ao.radius).toBeLessThanOrEqual(2);
      expect(ao.distanceFalloff).toBeGreaterThan(0);
      expect(ao.distanceFalloff).toBeLessThanOrEqual(1);
      expect(ao.intensity).toBeGreaterThan(0);
    }
  });

  it('falls back to MSAA and full baked AO when the AO option is off', () => {
    for (const q of ['medium', 'high'] as const) {
      const plan = planPostFx(opts(q, { ao: false }));
      expect(plan.ao).toBeNull();
      expect(plan.antialias).toEqual({ mode: 'msaa', samples: 4 });
      expect(plan.passes.render).toBe(true);
      expect(plan.passes.ao).toBe(false);
      expect(plan.passes.smaa).toBe(false);
      expect(plan.bakedAo).toBe(1);
    }
  });

  it('follows the bloom, outline, tilt-shift and LUT options', () => {
    expect(planPostFx(opts('high', { bloom: false })).passes.bloom).toBe(false);
    expect(planPostFx(opts('high', { outlines: false })).passes.outlines).toBe(false);
    expect(planPostFx(opts('medium', { outlines: true })).passes.outlines).toBe(false);
    expect(planPostFx(opts('medium', { tiltShift: true })).passes.tiltShift).toBe(true);
    expect(planPostFx(opts('high', { tiltShift: false })).passes.tiltShift).toBe(false);
    for (const q of ['low', 'medium', 'high'] as const) {
      expect(planPostFx(opts(q, { lut: true })).lut).toBe(true);
      expect(planPostFx(opts(q)).lut).toBe(false);
    }
  });

  it('switches AO and outlines off underground without dropping their passes', () => {
    const above = planPostFx(opts('high'));
    const below = planPostFx(opts('high', { underground: true }));
    expect(below.passes.ao).toBe(false);
    expect(below.passes.render).toBe(true);
    expect(below.passes.outlines).toBe(false);
    expect(below.bakedAo).toBe(1);
    expect(aoIntensityAt(below, 0)).toBe(0);
    // Same allocation and antialiasing, so entering the underground view rebuilds nothing.
    expect(below.keep).toEqual(above.keep);
    expect(below.antialias).toEqual(above.antialias);
    expect(samePostFxAo(below.ao, above.ao)).toBe(true);
  });

  it('compares AO settings by value', () => {
    expect(samePostFxAo(planPostFx(opts('high')).ao, planPostFx(opts('high')).ao)).toBe(true);
    expect(samePostFxAo(planPostFx(opts('high')).ao, planPostFx(opts('medium')).ao)).toBe(false);
    expect(samePostFxAo(null, null)).toBe(true);
    expect(samePostFxAo(null, planPostFx(opts('high')).ao)).toBe(false);
  });
});

describe('night helpers', () => {
  const steps = Array.from({ length: 21 }, (_, k) => k / 20);

  it('fades AO intensity monotonically at night, never to zero above ground', () => {
    const plan = planPostFx(opts('high'));
    const base = plan.ao!.intensity;
    expect(aoIntensityAt(plan, 0)).toBeCloseTo(base);
    expect(aoIntensityAt(plan, 1)).toBeCloseTo(base * (1 - AO_NIGHT_FADE));
    let prev = Infinity;
    for (const n of steps) {
      const v = aoIntensityAt(plan, n);
      expect(v).toBeLessThanOrEqual(prev);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(base);
      prev = v;
    }
    expect(aoIntensityAt(planPostFx(opts('low')), 0)).toBe(0);
    expect(aoIntensityAt(planPostFx(opts('high', { ao: false })), 0)).toBe(0);
  });

  it('lowers the bloom threshold and raises its strength towards night, within range', () => {
    let prevT = Infinity;
    let prevS = -Infinity;
    for (const n of steps) {
      const t = bloomThresholdAt(n);
      const s = bloomStrengthAt(n);
      expect(t).toBeLessThanOrEqual(prevT);
      expect(s).toBeGreaterThanOrEqual(prevS);
      expect(t).toBeGreaterThan(0);
      expect(t).toBeLessThanOrEqual(1.5);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1.5);
      prevT = t;
      prevS = s;
    }
    expect(bloomStrengthAt(0)).toBe(0);
    expect(bloomStrengthAt(1)).toBeGreaterThan(0.3);
    expect(bloomThresholdAt(1)).toBeLessThan(bloomThresholdAt(0));
  });

  it('clamps night factors outside 0..1', () => {
    expect(bloomStrengthAt(-1)).toBe(bloomStrengthAt(0));
    expect(bloomStrengthAt(2)).toBe(bloomStrengthAt(1));
    expect(bloomThresholdAt(2)).toBe(bloomThresholdAt(1));
    const plan = planPostFx(opts('medium'));
    expect(aoIntensityAt(plan, 5)).toBe(aoIntensityAt(plan, 1));
  });
});
