/**
 * Tilt-shift experiment (docs/GRAPHICS_PLAN.md step 3.4b): a screen-space vertical blur that
 * grows towards the top and bottom of the view, since an orthographic camera has no focal falloff.
 *
 * A separable 9-tap Gaussian in two full-screen draws (vertical into a scratch target, then
 * horizontal into the write buffer). The radius per pixel row follows tiltShiftWeight, so the
 * band around `focus` is copied untouched and nothing is drawn at all when `strength` is 0.
 */
import { GLSL3, HalfFloatType, LinearFilter, NoBlending, RawShaderMaterial, Vector2, Vector4, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/** Largest blur radius at `strength` 1, as a share of the view height (about 9 px at 1080p). */
export const TILT_MAX_RADIUS = 0.008;

/**
 * Blur weight 0..strength of a screen row (y: 0 = bottom .. 1 = top): 0 inside
 * `focus +- band`, rising smoothly to `strength` at the top and bottom edge.
 */
export function tiltShiftWeight(y: number, focus: number, band: number, strength: number): number {
  const d = Math.abs(y - focus) - band;
  if (d <= 0 || strength <= 0) return 0;
  const span = (y >= focus ? 1 - focus : focus) - band;
  const t = span > 1e-4 ? Math.min(1, d / span) : 1;
  return strength * t * t * (3 - 2 * t);
}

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
/** One texel along the blur direction. */
uniform vec2 uDir;
/** focus, band, strength, largest radius in pixels. */
uniform vec4 uParams;
in vec2 vUv;
layout(location = 0) out highp vec4 outColor;

float tiltWeight(float y) {
  float d = abs(y - uParams.x) - uParams.y;
  if (d <= 0.0) return 0.0;
  float span = (y >= uParams.x ? 1.0 - uParams.x : uParams.x) - uParams.y;
  float t = span > 1e-4 ? min(1.0, d / span) : 1.0;
  return uParams.z * t * t * (3.0 - 2.0 * t);
}

void main() {
  vec4 c = texture(tDiffuse, vUv);
  float radius = tiltWeight(vUv.y) * uParams.w;
  if (radius < 0.05) {
    // Inside the sharp band: an exact copy.
    outColor = c;
    return;
  }
  // Gaussian with sigma = 2 taps over offsets 1..4; taps are radius / 4 pixels apart and
  // land between texels, where linear filtering smooths the kernel further.
  vec2 stepUv = uDir * (radius * 0.25);
  vec4 sum = c;
  sum += (texture(tDiffuse, vUv + stepUv) + texture(tDiffuse, vUv - stepUv)) * 0.8825;
  sum += (texture(tDiffuse, vUv + stepUv * 2.0) + texture(tDiffuse, vUv - stepUv * 2.0)) * 0.6065;
  sum += (texture(tDiffuse, vUv + stepUv * 3.0) + texture(tDiffuse, vUv - stepUv * 3.0)) * 0.3247;
  sum += (texture(tDiffuse, vUv + stepUv * 4.0) + texture(tDiffuse, vUv - stepUv * 4.0)) * 0.1353;
  outColor = sum / 4.898;
}`;

export class TiltShiftPass extends Pass {
  /** Blur strength 0..1 at the top and bottom edge of the view. */
  strength = 0.6;
  /** Screen Y (0 = bottom .. 1 = top) of the centre of the sharp band. */
  focus = 0.5;
  /** Half height of the fully sharp band, as a share of the view height. */
  band = 0.18;

  private readonly material: RawShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly scratch: WebGLRenderTarget;
  private readonly dir = new Vector2();
  private readonly params = new Vector4();
  private readonly tex: { value: Texture | null } = { value: null };
  private width = 1;
  private height = 1;

  constructor() {
    super();
    this.needsSwap = true;
    // Same format as the composer buffers: the pass runs on linear HDR colour.
    this.scratch = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.scratch.texture.name = 'TiltShiftPass.scratch';
    this.material = new RawShaderMaterial({
      name: 'TiltShiftShader',
      glslVersion: GLSL3,
      uniforms: { tDiffuse: this.tex, uDir: { value: this.dir }, uParams: { value: this.params } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.scratch.setSize(this.width, this.height);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const strength = Math.max(0, Math.min(1, this.strength));
    if (strength <= 0 && !this.renderToScreen) {
      // Leave the frame untouched and skip both draws.
      this.needsSwap = false;
      return;
    }
    this.needsSwap = true;
    this.params.set(this.focus, Math.max(0, this.band), strength, TILT_MAX_RADIUS * this.height);

    // Vertical: read buffer -> scratch.
    this.tex.value = readBuffer.texture;
    this.dir.set(0, 1 / this.height);
    renderer.setRenderTarget(this.scratch);
    this.fsQuad.render(renderer);

    // Horizontal: scratch -> output.
    this.tex.value = this.scratch.texture;
    this.dir.set(1 / this.width, 0);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.scratch.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
