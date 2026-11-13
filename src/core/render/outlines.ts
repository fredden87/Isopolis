/**
 * Outline pass (docs/GRAPHICS_PLAN.md step 3.1): renders the `surfaceId` vertex attribute of
 * the scene into an id buffer and draws a line where neighbouring pixels belong to different
 * surfaces, mixed with a depth term that catches silhouettes.
 *
 * Id encoding: every fragment writes a 24-bit "surface key" into the RGB channels of an 8-bit
 * RGBA target (alpha 1 = "has a surface"). The key hashes the vertex `surfaceId`, a per-object
 * salt (the Object3D id) and, for instanced meshes, the quantised instance translation, so two
 * neighbouring copies of one model still differ. `surfaceId` 0 (terrain, water, geometry not
 * made by GeoBuilder) and the cleared background both encode as (0, 0, 0, 0) = "no id", which
 * never produces an id edge. `surfaceKey` / `encodeSurfaceKey` are the JavaScript reference of
 * the shader code below.
 *
 * Transparent surfaces: an object whose own material is transparent without depth writes
 * (water, zone tints, disaster effects, highlights), additive, not depth tested, or a point,
 * line or sprite is skipped in the id pass, exactly as it does not occlude in the colour pass.
 * So water draws no lines and casts no silhouette; what lies below it keeps its (flat, silent)
 * depth. `object.userData.outline = true | false` overrides the rule for one object. The same
 * rule makes the underground view work: faded surface materials become transparent without
 * depth writes and drop out of the id pass.
 */
import {
  AdditiveBlending,
  Color,
  DepthTexture,
  DoubleSide,
  GLSL3,
  NearestFilter,
  NoBlending,
  RawShaderMaterial,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type BufferGeometry,
  type Camera,
  type Group,
  type Material,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

export interface OutlinePassOptions {
  /** Objects hidden while the surface ids are rendered (particles, highlights, icons). */
  hidden?: Object3D[];
}

// ------------------------------------------------------------------ tunables

/** Surface keys live in 1..SURFACE_KEY_RANGE (24 bits, the RGB channels of the id buffer). */
export const SURFACE_KEY_RANGE = 0xffffff;
/** Instance translations are quantised to this many steps per tile before hashing. */
export const INSTANCE_QUANT = 4;
/** Weight of an id edge (two different surfaces touch); silhouettes from depth weigh 1. */
export const OUTLINE_ID_WEIGHT = 0.55;
/** Depth jump (world units along the view axis) that always counts as a silhouette. */
export const OUTLINE_DEPTH_BASE = 0.06;
/**
 * Extra depth threshold per world unit of line offset. A crease between two planes gives a
 * second derivative of (slope change) x (offset); ground against a wall facing the camera is
 * about 2.3 at 30 degrees elevation, so 4 keeps every crease silent and only real jumps draw.
 */
export const OUTLINE_DEPTH_SLOPE = 4;
/** Device pixels per world unit (divided by the line thickness) where the lines start to fade in... */
export const OUTLINE_FADE_START = 10;
/** ...and where they reach full strength. */
export const OUTLINE_FADE_END = 24;

// ------------------------------------------------------------------ JavaScript reference

/** 32-bit integer hash (lowbias32); the shader uses the same code. */
export function hash32(x: number): number {
  let h = x >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

/** Keeps quantised instance coordinates positive before they are hashed as unsigned integers. */
export const INSTANCE_OFFSET = 1 << 20;

/** Quantises one instance translation component like the shader does (a non-negative integer). */
export function quantiseInstance(v: number): number {
  return (Math.floor(v * INSTANCE_QUANT + 0.5) + INSTANCE_OFFSET) >>> 0;
}

/**
 * Surface key of a fragment: 0 for `surfaceId` 0, otherwise 1..SURFACE_KEY_RANGE.
 * `instance` holds the quantised instance translation (see quantiseInstance) for instanced meshes.
 */
export function surfaceKey(surfaceId: number, salt: number, instance?: readonly [number, number, number]): number {
  const id = Math.round(surfaceId);
  if (id <= 0) return 0;
  let h = hash32(id);
  h = hash32(h ^ (salt >>> 0));
  if (instance) {
    h = hash32(h ^ (instance[0] >>> 0));
    h = hash32(h ^ (instance[1] >>> 0));
    h = hash32(h ^ (instance[2] >>> 0));
  }
  return (h % SURFACE_KEY_RANGE) + 1;
}

/** RGBA bytes of a surface key as stored in the id buffer; key 0 is (0, 0, 0, 0) = "no id". */
export function encodeSurfaceKey(key: number): [number, number, number, number] {
  if (key <= 0) return [0, 0, 0, 0];
  return [(key >>> 16) & 255, (key >>> 8) & 255, key & 255, 255];
}

/** Inverse of encodeSurfaceKey; 0 means "no id". */
export function decodeSurfaceKey(rgba: readonly number[]): number {
  if ((rgba[3] ?? 0) < 128) return 0;
  return (((rgba[0] ?? 0) << 16) | ((rgba[1] ?? 0) << 8) | (rgba[2] ?? 0)) >>> 0;
}

/** Line opacity factor 0..1 for a zoom given in device pixels per world unit. */
export function outlineFade(pixelsPerUnit: number, thickness = 1): number {
  const t = Math.min(1, Math.max(0, (pixelsPerUnit / Math.max(1, thickness) - OUTLINE_FADE_START) / (OUTLINE_FADE_END - OUTLINE_FADE_START)));
  return t * t * (3 - 2 * t);
}

/** Depth threshold (world units) of a silhouette for a pixel size in world units and a line offset in pixels. */
export function outlineDepthThreshold(pixelWorldSize: number, thickness = 1): number {
  return OUTLINE_DEPTH_BASE + OUTLINE_DEPTH_SLOPE * pixelWorldSize * Math.max(1, thickness);
}

// ------------------------------------------------------------------ shaders

const HASH_GLSL = /* glsl */ `
uint outlineHash(uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}`;

/** Id pass: a ShaderMaterial so three adds the instancing prefix (instanceMatrix, USE_INSTANCING). */
const ID_VERTEX = /* glsl */ `
in float surfaceId;
uniform float uSalt;
uniform float uSkip;
flat out uint vKey;
${HASH_GLSL}
void main() {
  vec4 local = vec4(position, 1.0);
  uint h = 0u;
  uint sid = uint(max(surfaceId, 0.0) + 0.5);
  if (sid > 0u) {
    h = outlineHash(sid);
    h = outlineHash(h ^ uint(uSalt));
  }
  #ifdef USE_INSTANCING
    local = instanceMatrix * local;
    if (sid > 0u) {
      // Salt with the instance translation so neighbouring copies of one model differ.
      ivec3 q = ivec3(floor(instanceMatrix[3].xyz * ${INSTANCE_QUANT.toFixed(1)} + 0.5)) + ${INSTANCE_OFFSET};
      h = outlineHash(h ^ uint(q.x));
      h = outlineHash(h ^ uint(q.y));
      h = outlineHash(h ^ uint(q.z));
    }
  #endif
  vKey = sid > 0u ? h % ${SURFACE_KEY_RANGE}u + 1u : 0u;
  gl_Position = projectionMatrix * modelViewMatrix * local;
  // Skipped objects (transparent, effects): move every vertex outside the clip volume.
  if (uSkip > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const ID_FRAGMENT = /* glsl */ `
flat in uint vKey;
layout(location = 0) out highp vec4 outlineKey;
void main() {
  if (vKey == 0u) {
    outlineKey = vec4(0.0);
  } else {
    outlineKey = vec4(float((vKey >> 16) & 255u), float((vKey >> 8) & 255u), float(vKey & 255u), 255.0) / 255.0;
  }
}`;

const QUAD_VERTEX = /* glsl */ `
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

const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tDiffuse;
uniform sampler2D tId;
uniform sampler2D tDepth;
/** Texel size times the line offset in pixels. */
uniform vec2 uStep;
uniform vec3 uLineColor;
uniform float uOpacity;
/** near, far, 1 = orthographic, silhouette threshold (world units). */
uniform vec4 uDepthParams;
in vec2 vUv;
layout(location = 0) out highp vec4 outColor;

float viewDistance(vec2 uv) {
  float d = texture(tDepth, uv).x;
  float n = uDepthParams.x;
  float f = uDepthParams.y;
  if (uDepthParams.z > 0.5) return n + d * (f - n);
  return (n * f) / (f - d * (f - n));
}

float keyValue(vec4 c) {
  return dot(floor(c.rgb * 255.0 + 0.5), vec3(65536.0, 256.0, 1.0));
}

/**
 * 1 when the centre pixel draws the id edge towards a neighbour: both have a surface, the
 * surfaces differ and the centre is the nearer one (ties go to the larger key), so every
 * boundary is drawn on one side only and lines stay exactly one offset wide.
 */
float idEdge(vec4 c, float kc, float dc, vec4 n, float dn) {
  if (c.a < 0.5 || n.a < 0.5) return 0.0;
  float kn = keyValue(n);
  if (kn == kc) return 0.0;
  if (dc < dn) return 1.0;
  if (dc > dn) return 0.0;
  return kc > kn ? 1.0 : 0.0;
}

void main() {
  vec4 base = texture(tDiffuse, vUv);
  vec2 ox = vec2(uStep.x, 0.0);
  vec2 oy = vec2(0.0, uStep.y);

  vec4 ic = texture(tId, vUv);
  vec4 il = texture(tId, vUv - ox);
  vec4 ir = texture(tId, vUv + ox);
  vec4 ib = texture(tId, vUv - oy);
  vec4 it = texture(tId, vUv + oy);

  float dc = viewDistance(vUv);
  float dl = viewDistance(vUv - ox);
  float dr = viewDistance(vUv + ox);
  float db = viewDistance(vUv - oy);
  float dt = viewDistance(vUv + oy);

  // Second derivative of the view distance: exactly zero on any plane (depth is linear across
  // a plane in an orthographic view), positive on the near side of a silhouette.
  float lap = max(dl + dr - 2.0 * dc, db + dt - 2.0 * dc);
  float th = uDepthParams.w;
  float depthEdge = smoothstep(th, th * 2.0, lap);

  float kc = keyValue(ic);
  float ids = max(max(idEdge(ic, kc, dc, il, dl), idEdge(ic, kc, dc, ir, dr)), max(idEdge(ic, kc, dc, ib, db), idEdge(ic, kc, dc, it, dt)));

  float edge = max(depthEdge, ids * ${OUTLINE_ID_WEIGHT.toFixed(3)});
  outColor = vec4(mix(base.rgb, uLineColor, edge * uOpacity), base.a);
}`;

// ------------------------------------------------------------------ pass

interface MaybeOrthographic {
  isOrthographicCamera?: boolean;
  isPerspectiveCamera?: boolean;
  near?: number;
  far?: number;
  top?: number;
  bottom?: number;
  zoom?: number;
}

interface MaybeSpecialObject {
  isPoints?: boolean;
  isLine?: boolean;
  isSprite?: boolean;
  material?: Material | Material[];
}

/** True when an object must not appear in the id pass (see the file comment). */
export function skipInIdPass(object: Object3D, groupMaterialIndex = 0): boolean {
  const forced = object.userData['outline'] as unknown;
  if (forced === true) return false;
  if (forced === false) return true;
  const o = object as Object3D & MaybeSpecialObject;
  if (o.isPoints || o.isLine || o.isSprite) return true;
  const m = Array.isArray(o.material) ? o.material[groupMaterialIndex] : o.material;
  if (!m) return false;
  if (m.transparent && !m.depthWrite) return true;
  return !m.depthTest || !m.colorWrite || m.blending === AdditiveBlending;
}

export class OutlinePass extends Pass {
  /** Opacity of the lines, 0..1. */
  strength = 0.6;
  /** Line thickness in device pixels. */
  thickness = 1;
  /** Line colour (linear), blended over the scene colour. */
  readonly color = new Color(0x1c2530);

  private readonly idTarget: WebGLRenderTarget;
  private readonly idMaterial: ShaderMaterial;
  private readonly compositeMaterial: RawShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly hiddenObjects: Object3D[];
  private readonly hiddenVisible: boolean[];
  private readonly savedClear = new Color();
  private width = 1;
  private height = 1;

  constructor(
    protected readonly scene: Scene,
    protected readonly camera: Camera,
    protected readonly options: OutlinePassOptions = {},
  ) {
    super();
    this.needsSwap = true;
    this.hiddenObjects = options.hidden ? [...options.hidden] : [];
    this.hiddenVisible = this.hiddenObjects.map(() => true);

    // 8-bit ids (exact, unlike half floats), nearest filtering and no multisampling, so a
    // texel is always one whole surface; the depth texture feeds the silhouette term.
    const depthTexture = new DepthTexture(1, 1, UnsignedIntType);
    this.idTarget = new WebGLRenderTarget(1, 1, {
      type: UnsignedByteType,
      format: RGBAFormat,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
      depthTexture,
    });
    this.idTarget.texture.name = 'OutlinePass.ids';

    this.idMaterial = new ShaderMaterial({
      name: 'OutlineIds',
      glslVersion: GLSL3,
      uniforms: { uSalt: { value: 0 }, uSkip: { value: 0 } },
      vertexShader: ID_VERTEX,
      fragmentShader: ID_FRAGMENT,
      side: DoubleSide,
      blending: NoBlending,
      toneMapped: false,
      fog: false,
      lights: false,
    });
    // Geometry without the attribute must read 0, whatever an earlier program left in the
    // generic attribute slot.
    this.idMaterial.defaultAttributeValues = { color: [1, 1, 1], uv: [0, 0], uv1: [0, 0], surfaceId: [0] };
    const idUniforms = this.idMaterial.uniforms as { uSalt: { value: number }; uSkip: { value: number } };
    // Called by three for every object while the override material is active: per-object salt
    // and the skip rule, written into the uniforms without allocating.
    this.idMaterial.onBeforeRender = (
      _renderer: WebGLRenderer,
      _scene: Scene,
      _camera: Camera,
      _geometry: BufferGeometry,
      object: Object3D,
      group: Group,
    ): void => {
      const index = (group as unknown as { materialIndex?: number } | null)?.materialIndex ?? 0;
      idUniforms.uSkip.value = skipInIdPass(object, index) ? 1 : 0;
      idUniforms.uSalt.value = object.id & 0xffffff;
      this.idMaterial.uniformsNeedUpdate = true;
    };

    this.compositeMaterial = new RawShaderMaterial({
      name: 'OutlineComposite',
      glslVersion: GLSL3,
      uniforms: {
        tDiffuse: { value: null },
        tId: { value: this.idTarget.texture },
        tDepth: { value: depthTexture },
        uStep: { value: new Vector2(1, 1) },
        uLineColor: { value: this.color },
        uOpacity: { value: 0 },
        uDepthParams: { value: new Vector4(1, 2000, 1, OUTLINE_DEPTH_BASE) },
      },
      vertexShader: QUAD_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.compositeMaterial);
  }

  override setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.idTarget.setSize(this.width, this.height);
  }

  /** Device pixels per world unit at the current zoom (orthographic), or a large value otherwise. */
  pixelsPerUnit(): number {
    const cam = this.camera as Camera & MaybeOrthographic;
    if (cam.isOrthographicCamera && cam.top !== undefined && cam.bottom !== undefined) {
      const span = (cam.top - cam.bottom) / (cam.zoom ?? 1);
      if (span > 0) return this.height / span;
    }
    return 1e6;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const thickness = Math.max(1, Math.round(this.thickness));
    const ppu = this.pixelsPerUnit();
    const opacity = Math.max(0, Math.min(1, this.strength)) * outlineFade(ppu, thickness);
    if (opacity <= 0.001 && !this.renderToScreen) {
      // Nothing to draw: leave the frame where it is and do not swap.
      this.needsSwap = false;
      return;
    }
    this.needsSwap = true;
    if (opacity > 0.001) this.renderIds(renderer);

    const u = this.compositeMaterial.uniforms as {
      tDiffuse: { value: Texture | null };
      uStep: { value: Vector2 };
      uOpacity: { value: number };
      uDepthParams: { value: Vector4 };
    };
    const cam = this.camera as Camera & MaybeOrthographic;
    u.tDiffuse.value = readBuffer.texture;
    u.uStep.value.x = thickness / this.width;
    u.uStep.value.y = thickness / this.height;
    u.uOpacity.value = opacity;
    u.uDepthParams.value.x = cam.near ?? 0.1;
    u.uDepthParams.value.y = cam.far ?? 2000;
    u.uDepthParams.value.z = cam.isPerspectiveCamera ? 0 : 1;
    u.uDepthParams.value.w = outlineDepthThreshold(1 / ppu, thickness);

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.fsQuad.render(renderer);
  }

  /** Renders the surface keys and depth of the scene into the id target, restoring all state. */
  private renderIds(renderer: WebGLRenderer): void {
    const scene = this.scene;
    const hidden = this.hiddenObjects;
    for (let i = 0; i < hidden.length; i++) {
      const o = hidden[i]!;
      this.hiddenVisible[i] = o.visible;
      o.visible = false;
    }
    const background = scene.background;
    const override = scene.overrideMaterial;
    const autoClear = renderer.autoClear;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    const shadowNeeds = renderer.shadowMap.needsUpdate;
    const target = renderer.getRenderTarget();
    renderer.getClearColor(this.savedClear);
    const clearAlpha = renderer.getClearAlpha();

    scene.background = null;
    scene.overrideMaterial = this.idMaterial;
    renderer.autoClear = false;
    // The shadow map was already rendered for this frame by the colour pass.
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(this.idTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, this.camera);

    renderer.setClearColor(this.savedClear, clearAlpha);
    renderer.setRenderTarget(target);
    renderer.shadowMap.autoUpdate = shadowAuto;
    renderer.shadowMap.needsUpdate = shadowNeeds;
    renderer.autoClear = autoClear;
    scene.overrideMaterial = override;
    scene.background = background;
    for (let i = 0; i < hidden.length; i++) hidden[i]!.visible = this.hiddenVisible[i]!;
  }

  override dispose(): void {
    this.idTarget.depthTexture?.dispose();
    this.idTarget.dispose();
    this.idMaterial.dispose();
    this.compositeMaterial.dispose();
    this.fsQuad.dispose();
  }
}
