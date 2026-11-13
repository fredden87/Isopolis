import { MeshLambertMaterial, MeshStandardMaterial, Scene, ShaderLib, Vector3, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { IsoCamera } from './camera';
import { fitShadow, gradeForTime, Lighting, lightBasis, quantiseExtent, snapToTexel, viewFootprint, type ShadowFit } from './lighting';
import { createCityMaterial, createSharedUniforms, setCityShading } from './materials';

function view(zoom = 28, x = 64, z = 64): IsoCamera {
  const cam = new IsoCamera();
  cam.setBounds(128);
  cam.setViewport(1280, 720);
  cam.setZoom(zoom, true);
  cam.focus(x, z, 2, true);
  cam.update(0);
  return cam;
}

/** Light-space coordinates of a point relative to the sun's shadow camera. */
function lightXY(l: Lighting, p: Vector3): { x: number; y: number } {
  const dir = l.sun.position.clone().sub(l.sun.target.position).normalize();
  const right = new Vector3();
  const up = new Vector3();
  lightBasis(dir, right, up);
  const rel = p.clone().sub(l.sun.position);
  return { x: rel.dot(right), y: rel.dot(up) };
}

describe('colour grade', () => {
  it('is exactly neutral at noon', () => {
    const g = gradeForTime(0.5);
    for (const v of [g.r, g.g, g.b, g.saturation, g.contrast]) expect(v).toBeCloseTo(1, 12);
  });

  it('is neutral when the day/night cycle is off', () => {
    const u = createSharedUniforms();
    const l = new Lighting(new Scene(), u);
    l.cycle = false;
    l.timeOfDay = 0.75;
    l.update(0.016, 1, new Vector3(32, 0, 32), 20);
    expect(u.uGradeTint.value.r).toBe(1);
    expect(u.uGradeTint.value.g).toBe(1);
    expect(u.uGradeTint.value.b).toBe(1);
    expect(u.uGradeSaturation.value).toBe(1);
    expect(u.uGradeContrast.value).toBe(1);
  });

  it('is warm at dusk and dawn', () => {
    for (const t of [0.25, 0.75]) {
      const g = gradeForTime(t);
      expect(g.r).toBeGreaterThan(1);
      expect(g.b).toBeLessThan(1);
      expect(g.r).toBeGreaterThan(g.b);
    }
  });

  it('is cool and less saturated at midnight, but not grey', () => {
    const g = gradeForTime(0);
    expect(g.b).toBeGreaterThan(g.r);
    expect(g.saturation).toBeLessThan(1);
    expect(g.saturation).toBeGreaterThan(0.7);
  });

  it('changes continuously over the whole cycle', () => {
    const steps = 4000;
    let prev = { ...gradeForTime(0) };
    let maxJump = 0;
    for (let k = 1; k <= steps; k++) {
      const g = gradeForTime((k / steps) % 1);
      for (const key of ['r', 'g', 'b', 'saturation', 'contrast'] as const) maxJump = Math.max(maxJump, Math.abs(g[key] - prev[key]));
      prev = { ...g };
    }
    expect(maxJump).toBeLessThan(0.005);
  });

  it('is written to the shared uniforms every frame', () => {
    const u = createSharedUniforms();
    const l = new Lighting(new Scene(), u);
    l.timeOfDay = 0.0;
    l.update(0, 0, new Vector3(32, 0, 32), 20);
    expect(u.uGradeTint.value.b).toBeGreaterThan(u.uGradeTint.value.r);
    expect(u.uGradeSaturation.value).toBeLessThan(1);
  });
});

describe('shadow fitting', () => {
  it('finds the ground corners of the view', () => {
    const cam = view();
    const corners = Array.from({ length: 8 }, () => new Vector3());
    viewFootprint(cam.camera, 0, 5, corners, new Vector3());
    for (let k = 0; k < 8; k++) {
      const c = corners[k]!;
      expect(c.y).toBeCloseTo(k < 4 ? 0 : 5, 6);
      const ndc = c.clone().project(cam.camera);
      expect(Math.abs(ndc.x)).toBeCloseTo(1, 4);
      expect(Math.abs(ndc.y)).toBeCloseTo(1, 4);
    }
  });

  it('covers the visible footprint with the fitted shadow camera', () => {
    for (const zoom of [7, 28, 96]) {
      const cam = view(zoom);
      const l = new Lighting(new Scene(), createSharedUniforms());
      l.setShadows(true, 2048);
      for (const t of [0.3, 0.5, 0.7]) {
        l.timeOfDay = t;
        l.update(0, 0, cam.target, cam.viewRadius, cam);
        const sc = l.sun.shadow.camera;
        const corners = Array.from({ length: 8 }, () => new Vector3());
        viewFootprint(cam.camera, cam.target.y, cam.target.y + 3, corners, new Vector3());
        for (const c of corners) {
          const p = lightXY(l, c);
          expect(p.x).toBeGreaterThanOrEqual(sc.left);
          expect(p.x).toBeLessThanOrEqual(sc.right);
          expect(p.y).toBeGreaterThanOrEqual(sc.bottom);
          expect(p.y).toBeLessThanOrEqual(sc.top);
        }
      }
    }
  });

  it('falls back to a square around the focus without a camera', () => {
    const l = new Lighting(new Scene(), createSharedUniforms());
    l.update(0, 0, new Vector3(40, 1, 40), 30);
    const sc = l.sun.shadow.camera;
    expect(sc.right - sc.left).toBeGreaterThanOrEqual(2 * 30 * 1.15);
    expect(sc.right).toBeCloseTo(-sc.left, 9);
  });

  it('keeps the snapped centre on the texel grid while the focus moves by less than a texel', () => {
    const right = new Vector3();
    const up = new Vector3();
    lightBasis(new Vector3(-0.6, 0.6, 0.53).normalize(), right, up);
    const base = [new Vector3(10, 0, 10), new Vector3(50, 0, 12), new Vector3(48, 6, 60), new Vector3(9, 6, 55)];
    const first = fitShadow(base, base.length, right, up, 2048, 1.5, { cx: 0, cy: 0, extent: 0, texel: 0 });
    const out: ShadowFit = { cx: 0, cy: 0, extent: 0, texel: 0 };
    for (const step of [0.1, 0.25, 0.49, 0.8]) {
      const delta = new Vector3(0.7, 0, -0.4).normalize().multiplyScalar(first.texel * step);
      const moved = base.map((p) => p.clone().add(delta));
      fitShadow(moved, moved.length, right, up, 2048, 1.5, out);
      expect(out.extent).toBe(first.extent);
      expect(out.texel).toBe(first.texel);
      expect(Math.abs(out.cx / out.texel - Math.round(out.cx / out.texel))).toBeLessThan(1e-6);
      expect(Math.abs(out.cy / out.texel - Math.round(out.cy / out.texel))).toBeLessThan(1e-6);
      // Never more than one texel away from where it was.
      expect(Math.abs(out.cx - first.cx)).toBeLessThanOrEqual(first.texel * 1.000001);
      expect(Math.abs(out.cy - first.cy)).toBeLessThanOrEqual(first.texel * 1.000001);
    }
  });

  it('snaps the sun to the texel grid in Lighting.update', () => {
    const cam = view(28);
    const l = new Lighting(new Scene(), createSharedUniforms());
    l.setShadows(true, 2048);
    l.update(0, 0, cam.target, cam.viewRadius, cam);
    const sc = l.sun.shadow.camera;
    const texel = (sc.right - sc.left) / 2048;
    for (const shift of [0, 0.2, 0.45]) {
      const focus = cam.target.clone().add(new Vector3(texel * shift, 0, texel * shift * 0.5));
      l.update(0, 0, focus, cam.viewRadius, cam);
      const dir = l.sun.position.clone().sub(l.sun.target.position).normalize();
      const right = new Vector3();
      const up = new Vector3();
      lightBasis(dir, right, up);
      const x = l.sun.position.dot(right) / texel;
      const y = l.sun.position.dot(up) / texel;
      expect(Math.abs(x - Math.round(x))).toBeLessThan(1e-5);
      expect(Math.abs(y - Math.round(y))).toBeLessThan(1e-5);
    }
  });

  it('quantises extents and snaps values', () => {
    expect(quantiseExtent(3)).toBe(8);
    expect(quantiseExtent(16)).toBeCloseTo(16, 9);
    expect(quantiseExtent(17)).toBeGreaterThan(17);
    expect(quantiseExtent(17)).toBe(quantiseExtent(18));
    expect(snapToTexel(1.26, 0.25)).toBeCloseTo(1.25, 12);
  });
});

describe('city material', () => {
  afterEach(() => setCityShading('lambert'));

  const compile = (mat: MeshLambertMaterial | MeshStandardMaterial, lib: { vertexShader: string; fragmentShader: string }) => {
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
    mat.onBeforeCompile(shader as unknown as Parameters<typeof mat.onBeforeCompile>[0], undefined as unknown as WebGLRenderer);
    return shader;
  };
  const count = (s: string, needle: string): number => s.split(needle).length - 1;

  it('is Lambert by default and injects every snippet once', () => {
    const mat = createCityMaterial(createSharedUniforms());
    expect(mat).toBeInstanceOf(MeshLambertMaterial);
    const s = compile(mat, ShaderLib.lambert);
    expect(count(s.vertexShader, 'varying vec3 vCityWorld;')).toBe(1);
    expect(count(s.fragmentShader, 'varying vec3 vCityWorld;')).toBe(1);
    expect(count(s.vertexShader, 'attribute float occlusion;')).toBe(1);
    expect(s.fragmentShader).toContain('uBakedAo');
    expect(s.fragmentShader).toContain('cityWave(vCityWorld.xz, uTime)');
    expect(s.fragmentShader).toContain('uHazeStrength * hazeAmt');
    expect(s.fragmentShader).toContain('vGlow * uNight');
    expect(Object.keys(s.uniforms)).toEqual(expect.arrayContaining(['uBakedAo', 'uSeaY', 'uTime', 'uHazeColor', 'uHazeStrength']));
  });

  it('leaves the shore foam out when asked', () => {
    const s = compile(createCityMaterial(createSharedUniforms(), { shoreFoam: false }), ShaderLib.lambert);
    expect(s.fragmentShader).not.toContain('cityWave(vCityWorld.xz, uTime)');
  });

  it('is a rough, non-metallic Standard material in the PBR experiment', () => {
    setCityShading('standard');
    const mat = createCityMaterial(createSharedUniforms());
    expect(mat).toBeInstanceOf(MeshStandardMaterial);
    const std = mat as MeshStandardMaterial;
    expect(std.metalness).toBe(0);
    expect(std.roughness).toBeGreaterThan(0.5);
    const s = compile(mat, ShaderLib.physical);
    expect(count(s.fragmentShader, 'varying vec3 vCityWorld;')).toBe(1);
    expect(s.fragmentShader).toContain('uHazeStrength * hazeAmt');
    expect(s.fragmentShader).toContain('vGlow * uNight');
    expect(s.fragmentShader).toContain('uBakedAo');
    expect(mat.customProgramCacheKey()).toContain('standard');
  });
});
