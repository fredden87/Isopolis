import {
  ACESFilmicToneMapping,
  Data3DTexture,
  LinearSRGBColorSpace,
  Mesh,
  MeshBasicMaterial,
  NoToneMapping,
  Object3D,
  OrthographicCamera,
  Points,
  Scene,
  SRGBColorSpace,
  WebGLRenderTarget,
  type ShaderMaterial,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { GradeOutputPass, createGradeLut, createGradeLutData, gradeDefines, gradeLutColor, LUT_SIZE } from './gradePass';
import { createSharedUniforms } from './materials';
import {
  decodeSurfaceKey,
  encodeSurfaceKey,
  hash32,
  OutlinePass,
  outlineDepthThreshold,
  outlineFade,
  quantiseInstance,
  skipInIdPass,
  SURFACE_KEY_RANGE,
  surfaceKey,
} from './outlines';
import { tiltShiftWeight, TiltShiftPass } from './tiltShift';

/** A renderer stand-in that throws on any use, to prove that a pass does no GPU work. */
const untouchable = new Proxy({} as WebGLRenderer, {
  get(_t, prop) {
    throw new Error(`renderer.${String(prop)} used`);
  },
});

function target(): WebGLRenderTarget {
  return new WebGLRenderTarget(4, 4);
}

describe('outline surface ids', () => {
  it('hashes like lowbias32', () => {
    expect(hash32(0)).toBe(0);
    expect(hash32(1)).not.toBe(hash32(2));
    expect(hash32(0xffffffff)).toBeGreaterThanOrEqual(0);
    expect(hash32(0xffffffff)).toBeLessThanOrEqual(0xffffffff);
  });

  it('maps surface id 0 to "no id" and every other id into 1..SURFACE_KEY_RANGE', () => {
    expect(surfaceKey(0, 123)).toBe(0);
    expect(surfaceKey(0, 123, [1, 2, 3])).toBe(0);
    for (let id = 1; id <= 65535; id += 7) {
      for (const salt of [0, 1, 99, 0xffffff]) {
        const k = surfaceKey(id, salt);
        expect(k).toBeGreaterThanOrEqual(1);
        expect(k).toBeLessThanOrEqual(SURFACE_KEY_RANGE);
      }
    }
  });

  it('round-trips through the 8-bit RGBA encoding and never encodes a surface as "no id"', () => {
    expect(encodeSurfaceKey(0)).toEqual([0, 0, 0, 0]);
    expect(decodeSurfaceKey([0, 0, 0, 0])).toBe(0);
    for (const key of [1, 2, 255, 256, 65535, 65536, 0x123456, SURFACE_KEY_RANGE]) {
      const rgba = encodeSurfaceKey(key);
      for (const c of rgba) {
        expect(Number.isInteger(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(255);
      }
      expect(rgba[3]).toBe(255);
      expect(decodeSurfaceKey(rgba)).toBe(key);
    }
    for (let id = 1; id < 5000; id++) {
      const rgba = encodeSurfaceKey(surfaceKey(id, id * 31, [quantiseInstance(id * 0.5), 0, quantiseInstance(-id)]));
      expect(decodeSurfaceKey(rgba)).not.toBe(0);
    }
  });

  it('gives neighbouring instances of one model different keys', () => {
    const at = (x: number, z: number): number =>
      surfaceKey(17, 5, [quantiseInstance(x), quantiseInstance(0), quantiseInstance(z)]);
    expect(at(10, 10)).not.toBe(at(11, 10));
    expect(at(10, 10)).not.toBe(at(10, 11));
    expect(at(10, 10)).toBe(at(10, 10));
    expect(quantiseInstance(-3)).toBeGreaterThan(0);
  });

  it('fades lines out when tiles get small on screen', () => {
    expect(outlineFade(4)).toBe(0);
    expect(outlineFade(200)).toBe(1);
    expect(outlineFade(17)).toBeGreaterThan(0);
    expect(outlineFade(17)).toBeLessThan(1);
    expect(outlineFade(40, 2)).toBeLessThan(outlineFade(40, 1));
    // Thresholds grow with the pixel footprint so plane creases stay silent at any zoom.
    expect(outlineDepthThreshold(0.1)).toBeGreaterThan(outlineDepthThreshold(0.01));
  });

  it('skips transparent, additive and point objects in the id pass', () => {
    const solid = new Mesh(undefined, new MeshBasicMaterial());
    const water = new Mesh(undefined, new MeshBasicMaterial({ transparent: true, depthWrite: false }));
    const points = new Points();
    expect(skipInIdPass(solid)).toBe(false);
    expect(skipInIdPass(water)).toBe(true);
    expect(skipInIdPass(points)).toBe(true);
    water.userData['outline'] = true;
    expect(skipInIdPass(water)).toBe(false);
    solid.userData['outline'] = false;
    expect(skipInIdPass(solid)).toBe(true);
  });
});

describe('OutlinePass', () => {
  it('exposes the contract fields, resizes and disposes', () => {
    const hidden = new Object3D();
    const pass = new OutlinePass(new Scene(), new OrthographicCamera(-1, 1, 1, -1, 1, 2000), { hidden: [hidden] });
    expect(pass.enabled).toBe(true);
    expect(pass.strength).toBeGreaterThan(0);
    expect(pass.thickness).toBeGreaterThanOrEqual(1);
    expect(pass.color.isColor).toBe(true);
    expect(pass.needsSwap).toBe(true);
    pass.setSize(640, 360);
    pass.setSize(1280, 720);
    pass.dispose();
  });

  it('derives pixels per world unit from the orthographic frustum', () => {
    const cam = new OrthographicCamera(-8, 8, 4.5, -4.5, 1, 2000);
    cam.zoom = 2;
    const pass = new OutlinePass(new Scene(), cam);
    pass.setSize(1600, 900);
    expect(pass.pixelsPerUnit()).toBeCloseTo((900 * 2) / 9);
    pass.dispose();
  });

  it('declares the hash and the default attribute value in the id shader', () => {
    const pass = new OutlinePass(new Scene(), new OrthographicCamera());
    const mat = (pass as unknown as { idMaterial: ShaderMaterial }).idMaterial;
    expect(mat.vertexShader).toContain('0x7feb352du');
    expect(mat.vertexShader).toContain('0x846ca68bu');
    expect((mat.defaultAttributeValues as Record<string, number[]>)['surfaceId']).toEqual([0]);
    pass.dispose();
  });

  it('costs nothing at strength 0 or when zoomed far out', () => {
    const pass = new OutlinePass(new Scene(), new OrthographicCamera(-100, 100, 100, -100, 1, 2000));
    pass.setSize(800, 600);
    pass.strength = 0;
    pass.render(untouchable, target(), target());
    expect(pass.needsSwap).toBe(false);
    pass.strength = 1; // 3 device pixels per unit: fully faded
    pass.render(untouchable, target(), target());
    expect(pass.needsSwap).toBe(false);
    pass.dispose();
  });
});

describe('GradeOutputPass', () => {
  it('binds the shared grade uniforms by reference', () => {
    const shared = createSharedUniforms();
    const pass = new GradeOutputPass(shared);
    expect(pass.grade).toBe(true);
    expect(pass.lut).toBe(false);
    const mat = (pass as unknown as { material: ShaderMaterial }).material;
    expect(mat.uniforms['uGradeTint']).toBe(shared.uGradeTint);
    expect(mat.uniforms['uGradeSaturation']).toBe(shared.uGradeSaturation);
    expect(mat.uniforms['uGradeContrast']).toBe(shared.uGradeContrast);
    pass.setSize(100, 100);
    pass.dispose();
  });

  it('uses the OutputPass defines with grade and LUT off', () => {
    expect(gradeDefines(SRGBColorSpace, ACESFilmicToneMapping, false, false)).toEqual({
      SRGB_TRANSFER: '',
      ACES_FILMIC_TONE_MAPPING: '',
    });
    expect(gradeDefines(LinearSRGBColorSpace, NoToneMapping, false, false)).toEqual({});
    expect(gradeDefines(SRGBColorSpace, ACESFilmicToneMapping, true, true)).toEqual({
      SRGB_TRANSFER: '',
      ACES_FILMIC_TONE_MAPPING: '',
      GRADE: '',
      LUT: '',
    });
  });

  it('recompiles only when an option changes, never per frame', () => {
    const calls: string[] = [];
    const renderer = {
      toneMappingExposure: 1,
      outputColorSpace: SRGBColorSpace,
      toneMapping: ACESFilmicToneMapping,
      autoClearColor: true,
      autoClearDepth: true,
      autoClearStencil: true,
      setRenderTarget: () => calls.push('target'),
      clear: () => calls.push('clear'),
      render: () => calls.push('render'),
    } as unknown as WebGLRenderer;
    const pass = new GradeOutputPass(createSharedUniforms());
    const mat = (pass as unknown as { material: ShaderMaterial }).material;
    pass.render(renderer, target(), target());
    const v = mat.version;
    pass.render(renderer, target(), target());
    pass.render(renderer, target(), target());
    expect(mat.version).toBe(v);
    pass.lut = true;
    pass.render(renderer, target(), target());
    expect(mat.version).toBe(v + 1);
    expect(mat.uniforms['tLut']?.value).toBeInstanceOf(Data3DTexture);
    expect(calls.filter((c) => c === 'render')).toHaveLength(4);
    pass.dispose();
  });
});

describe('procedural grading LUT', () => {
  it('has the right size and stays in range', () => {
    const data = createGradeLutData(LUT_SIZE);
    expect(data.length).toBe(LUT_SIZE * LUT_SIZE * LUT_SIZE * 4);
    for (const v of data) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
    const tex = createGradeLut(8);
    expect(tex.image.width).toBe(8);
    expect(tex.image.depth).toBe(8);
    tex.dispose();
  });

  it('maps black to near black and white to near white', () => {
    const black = gradeLutColor(0, 0, 0);
    const white = gradeLutColor(1, 1, 1);
    for (const c of black) expect(c).toBeLessThan(0.02);
    for (const c of white) expect(c).toBeGreaterThan(0.94);
    const data = createGradeLutData(LUT_SIZE);
    expect(data[0]).toBeLessThan(6);
    const last = data.length - 4;
    expect(data[last]).toBeGreaterThan(240);
    expect(data[last + 2]).toBeGreaterThan(240);
  });

  it('is monotonic along the grey axis and tints shadows cool and highlights warm', () => {
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const g = gradeLutColor(i / 20, i / 20, i / 20);
      const l = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
      expect(l).toBeGreaterThan(prev);
      prev = l;
    }
    const dark = gradeLutColor(0.2, 0.2, 0.2);
    expect(dark[2]).toBeGreaterThan(dark[0]);
    const bright = gradeLutColor(0.8, 0.8, 0.8);
    expect(bright[0]).toBeGreaterThan(bright[2]);
  });
});

describe('TiltShiftPass', () => {
  it('weights 0 inside the band and reaches strength at the edges', () => {
    const focus = 0.5;
    const band = 0.18;
    for (const y of [0.4, 0.5, 0.6]) expect(tiltShiftWeight(y, focus, band, 0.6)).toBe(0);
    // The band limits themselves are subject to rounding (0.68 - 0.5 is a hair over 0.18).
    for (const y of [0.32, 0.68]) expect(tiltShiftWeight(y, focus, band, 0.6)).toBeCloseTo(0, 10);
    expect(tiltShiftWeight(1, focus, band, 0.6)).toBeCloseTo(0.6);
    expect(tiltShiftWeight(0, focus, band, 0.6)).toBeCloseTo(0.6);
    expect(tiltShiftWeight(0.85, focus, band, 0.6)).toBeGreaterThan(0);
    expect(tiltShiftWeight(0.85, focus, band, 0.6)).toBeLessThan(0.6);
    expect(tiltShiftWeight(0.9, focus, band, 0)).toBe(0);
    // Off-centre focus still reaches full strength at both edges.
    expect(tiltShiftWeight(0, 0.3, 0.1, 1)).toBeCloseTo(1);
    expect(tiltShiftWeight(1, 0.3, 0.1, 1)).toBeCloseTo(1);
  });

  it('exposes the contract fields, resizes and disposes', () => {
    const pass = new TiltShiftPass();
    expect(pass.strength).toBeGreaterThan(0);
    expect(pass.focus).toBeGreaterThan(0);
    expect(pass.band).toBeGreaterThan(0);
    expect(pass.needsSwap).toBe(true);
    pass.setSize(1920, 1080);
    pass.dispose();
  });

  it('leaves the frame untouched at strength 0', () => {
    const pass = new TiltShiftPass();
    pass.setSize(320, 200);
    pass.strength = 0;
    pass.render(untouchable, target(), target());
    expect(pass.needsSwap).toBe(false);
    pass.dispose();
  });
});
