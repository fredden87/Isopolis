/**
 * The final post-processing pass: tone mapping and output colour space (like three's
 * OutputPass) plus the time-of-day colour grade (docs/GRAPHICS_PLAN.md step 2.5) and the
 * optional colour-grading LUT experiment (step 3.4a).
 *
 * Order: tone mapping -> `rgb * uGradeTint` (display-referred linear) -> output transfer (sRGB)
 * -> saturation and contrast around mid grey -> LUT. With `grade` and `lut` off the shader is
 * exactly OutputShader. The grade uniforms are the shared objects themselves, so Lighting's
 * per-frame writes reach the shader without copying.
 */
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  ClampToEdgeWrapping,
  ColorManagement,
  Data3DTexture,
  GLSL3,
  LinearFilter,
  LinearToneMapping,
  NeutralToneMapping,
  NoBlending,
  RawShaderMaterial,
  ReinhardToneMapping,
  RGBAFormat,
  SRGBTransfer,
  UnsignedByteType,
  type ColorSpace,
  type Texture,
  type ToneMapping,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import type { SharedUniforms } from './materials';

// ------------------------------------------------------------------ procedural LUT (3.4a)

/** Edge length of the procedural lookup table (16^3 RGBA texels = 16 KiB). */
export const LUT_SIZE = 16;
/** Strength 0..1 of the filmic S-curve (blend between identity and smoothstep). */
export const LUT_CURVE = 0.3;
/** Multiplicative RGB offsets in the shadows (cool) and highlights (warm). */
export const LUT_SHADOW_TINT: readonly [number, number, number] = [-0.03, 0.0, 0.05];
export const LUT_HIGHLIGHT_TINT: readonly [number, number, number] = [0.035, 0.012, -0.035];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * The look baked into the LUT, for a display-referred colour 0..1: a gentle filmic S-curve,
 * then split toning (cool shadows, slightly warm highlights). The tint is multiplicative, so
 * black stays black and white only loses a few per cent of blue.
 */
export function gradeLutColor(r: number, g: number, b: number): [number, number, number] {
  const curve = (x: number): number => {
    const c = clamp01(x);
    return c + LUT_CURVE * (c * c * (3 - 2 * c) - c);
  };
  const cr = curve(r);
  const cg = curve(g);
  const cb = curve(b);
  const l = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const sh = (1 - l) * (1 - l);
  const hi = l * l;
  return [
    clamp01(cr * (1 + sh * LUT_SHADOW_TINT[0] + hi * LUT_HIGHLIGHT_TINT[0])),
    clamp01(cg * (1 + sh * LUT_SHADOW_TINT[1] + hi * LUT_HIGHLIGHT_TINT[1])),
    clamp01(cb * (1 + sh * LUT_SHADOW_TINT[2] + hi * LUT_HIGHLIGHT_TINT[2])),
  ];
}

/** RGBA8 texel data of the LUT: red along x (fastest), green along y, blue along z. */
export function createGradeLutData(size = LUT_SIZE): Uint8Array {
  const n = Math.max(2, Math.floor(size));
  const data = new Uint8Array(n * n * n * 4);
  let k = 0;
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const c = gradeLutColor(r / (n - 1), g / (n - 1), b / (n - 1));
        data[k++] = Math.round(c[0] * 255);
        data[k++] = Math.round(c[1] * 255);
        data[k++] = Math.round(c[2] * 255);
        data[k++] = 255;
      }
    }
  }
  return data;
}

/** The procedural LUT as a linearly filtered 3D texture. */
export function createGradeLut(size = LUT_SIZE): Data3DTexture {
  const n = Math.max(2, Math.floor(size));
  const tex = new Data3DTexture(createGradeLutData(n), n, n, n);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.wrapR = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ shader

const VERTEX = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

#ifdef GRADE
uniform vec3 uGradeTint;
uniform float uGradeSaturation;
uniform float uGradeContrast;
#endif

#ifdef LUT
precision highp sampler3D;
uniform sampler3D tLut;
uniform float uLutSize;
#endif

in vec2 vUv;
layout(location = 0) out highp vec4 outColor;

void main() {
  vec4 c = texture(tDiffuse, vUv);

  #ifdef LINEAR_TONE_MAPPING
    c.rgb = LinearToneMapping(c.rgb);
  #elif defined(REINHARD_TONE_MAPPING)
    c.rgb = ReinhardToneMapping(c.rgb);
  #elif defined(CINEON_TONE_MAPPING)
    c.rgb = CineonToneMapping(c.rgb);
  #elif defined(ACES_FILMIC_TONE_MAPPING)
    c.rgb = ACESFilmicToneMapping(c.rgb);
  #elif defined(AGX_TONE_MAPPING)
    c.rgb = AgXToneMapping(c.rgb);
  #elif defined(NEUTRAL_TONE_MAPPING)
    c.rgb = NeutralToneMapping(c.rgb);
  #endif

  #ifdef GRADE
    c.rgb *= uGradeTint;
  #endif

  #ifdef SRGB_TRANSFER
    c = sRGBTransferOETF(c);
  #endif

  #ifdef GRADE
    #ifdef SRGB_TRANSFER
      const float pivot = 0.5;
    #else
      const float pivot = 0.214;
    #endif
    float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    c.rgb = mix(vec3(luma), c.rgb, uGradeSaturation);
    c.rgb = max((c.rgb - pivot) * uGradeContrast + pivot, 0.0);
  #endif

  #ifdef LUT
    // Sample texel centres: 0 maps to the first texel, 1 to the last.
    vec3 lutCoord = clamp(c.rgb, 0.0, 1.0) * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize;
    c.rgb = texture(tLut, lutCoord).rgb;
  #endif

  outColor = c;
}`;

/** Shader defines for an output colour space, tone mapping and the two grade switches. */
export function gradeDefines(
  outputColorSpace: string,
  toneMapping: ToneMapping,
  grade: boolean,
  lut: boolean,
): Record<string, string> {
  const d: Record<string, string> = {};
  if (ColorManagement.getTransfer(outputColorSpace as ColorSpace) === SRGBTransfer) d['SRGB_TRANSFER'] = '';
  if (toneMapping === LinearToneMapping) d['LINEAR_TONE_MAPPING'] = '';
  else if (toneMapping === ReinhardToneMapping) d['REINHARD_TONE_MAPPING'] = '';
  else if (toneMapping === CineonToneMapping) d['CINEON_TONE_MAPPING'] = '';
  else if (toneMapping === ACESFilmicToneMapping) d['ACES_FILMIC_TONE_MAPPING'] = '';
  else if (toneMapping === AgXToneMapping) d['AGX_TONE_MAPPING'] = '';
  else if (toneMapping === NeutralToneMapping) d['NEUTRAL_TONE_MAPPING'] = '';
  if (grade) d['GRADE'] = '';
  if (lut) d['LUT'] = '';
  return d;
}

interface GradeUniforms {
  tDiffuse: { value: Texture | null };
  toneMappingExposure: { value: number };
  tLut: { value: Data3DTexture | null };
  uLutSize: { value: number };
}

export class GradeOutputPass extends Pass {
  /** Applies the time-of-day grade from the shared uniforms (uGradeTint, uGradeSaturation, uGradeContrast). */
  grade = true;
  /** Experiment 3.4a: also runs the colour through a procedural lookup table. Off by default. */
  lut = false;

  private readonly material: RawShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly u: GradeUniforms;
  private lutTexture: Data3DTexture | null = null;
  // Last compiled state; the shader is rebuilt only when one of these changes.
  private outputColorSpace: string | null = null;
  private toneMapping: ToneMapping | null = null;
  private builtGrade: boolean | null = null;
  private builtLut: boolean | null = null;

  constructor(protected readonly shared: SharedUniforms) {
    super();
    this.u = {
      tDiffuse: { value: null },
      toneMappingExposure: { value: 1 },
      tLut: { value: null },
      uLutSize: { value: LUT_SIZE },
    };
    this.material = new RawShaderMaterial({
      name: 'GradeOutputShader',
      glslVersion: GLSL3,
      uniforms: {
        ...this.u,
        // By reference: Lighting writes these every frame.
        uGradeTint: shared.uGradeTint,
        uGradeSaturation: shared.uGradeSaturation,
        uGradeContrast: shared.uGradeContrast,
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.u.tDiffuse.value = readBuffer.texture;
    this.u.toneMappingExposure.value = renderer.toneMappingExposure;

    if (
      this.outputColorSpace !== renderer.outputColorSpace ||
      this.toneMapping !== renderer.toneMapping ||
      this.builtGrade !== this.grade ||
      this.builtLut !== this.lut
    ) {
      this.outputColorSpace = renderer.outputColorSpace;
      this.toneMapping = renderer.toneMapping;
      this.builtGrade = this.grade;
      this.builtLut = this.lut;
      if (this.lut && !this.lutTexture) {
        this.lutTexture = createGradeLut(LUT_SIZE);
        this.u.tLut.value = this.lutTexture;
      }
      this.material.defines = gradeDefines(renderer.outputColorSpace, renderer.toneMapping, this.grade, this.lut);
      this.material.needsUpdate = true;
    }

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this.fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil);
      this.fsQuad.render(renderer);
    }
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
    this.lutTexture?.dispose();
    this.lutTexture = null;
    this.u.tLut.value = null;
  }
}
