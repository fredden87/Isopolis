/**
 * Sun, sky and the day/night cycle. The mood of the hour comes mostly from a colour grade
 * (GRAPHICS_PLAN 2.5) that the final post-processing pass applies; the sun itself stays simple.
 * The sun shadow is fitted to what is on screen and snapped to whole shadow-map texels (2.6).
 */
import {
  BackSide,
  BufferAttribute,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Vector3,
  type OrthographicCamera,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { IsoCamera } from './camera';
import { getCityShading, type SharedUniforms } from './materials';

const DAY_SKY = new Color(0x9fd0ee);
const DUSK_SKY = new Color(0xe9a36b);
const NIGHT_SKY = new Color(0x0c1424);
const SUN_DAY = new Color(0xfff2dc);
const SUN_DUSK = new Color(0xffb070);
const MOON = new Color(0x8fa8ff);
const HEMI_SKY = new Color(0xcfe6ff);
/** Ground colour of the hemisphere light, also the lower half of the PMREM environment. */
const HEMI_GROUND = new Color(0x6a5f4b);

// ------------------------------------------------------------------ colour grade

/** The time-of-day colour grade (linear multipliers; 1 = unchanged). */
export interface Grade {
  r: number;
  g: number;
  b: number;
  saturation: number;
  contrast: number;
}

/** Tint, saturation and contrast at the warmest moment of dusk and dawn. */
const GRADE_DUSK = { r: 1.07, g: 0.97, b: 0.85, saturation: 1.08, contrast: 1.03 };
/** At deep night: cool and somewhat desaturated, mild enough that lit windows stay warm. */
const GRADE_NIGHT = { r: 0.86, g: 0.93, b: 1.1, saturation: 0.8, contrast: 1.05 };

/** Sun elevation for a time of day: -1 at midnight, 0 at sunrise and sunset, 1 at noon. */
export function sunElevation(timeOfDay: number): number {
  return Math.sin((timeOfDay - 0.25) * Math.PI * 2);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Maps the time of day (0 = midnight, 0.5 = noon) to the colour grade: exactly neutral in full
 * day, warm around sunrise and sunset, cool and less saturated at night, continuous throughout.
 */
export function gradeForTime(timeOfDay: number, out: Grade = { r: 1, g: 1, b: 1, saturation: 1, contrast: 1 }): Grade {
  const e = sunElevation(timeOfDay);
  // Compact bell around the horizon: exactly 0 once the sun is well up (|e| >= 0.4).
  const q = Math.max(0, 1 - (e / 0.4) ** 2);
  const dusk = q * q;
  const night = smoothstep(-0.05, -0.5, e);
  out.r = 1 + (GRADE_DUSK.r - 1) * dusk + (GRADE_NIGHT.r - 1) * night;
  out.g = 1 + (GRADE_DUSK.g - 1) * dusk + (GRADE_NIGHT.g - 1) * night;
  out.b = 1 + (GRADE_DUSK.b - 1) * dusk + (GRADE_NIGHT.b - 1) * night;
  out.saturation = 1 + (GRADE_DUSK.saturation - 1) * dusk + (GRADE_NIGHT.saturation - 1) * night;
  out.contrast = 1 + (GRADE_DUSK.contrast - 1) * dusk + (GRADE_NIGHT.contrast - 1) * night;
  return out;
}

// ------------------------------------------------------------------ shadow fitting

/** Light-space basis exactly as three builds it for the shadow camera (lookAt with up = +Y). */
export function lightBasis(dir: Vector3, right: Vector3, up: Vector3): void {
  // z = dir (from target towards the light), x = up × z, y = z × x.
  right.set(dir.z, 0, -dir.x).normalize();
  up.crossVectors(dir, right);
}

/**
 * Fills `out[0..7]` with the corners of the world region seen by an orthographic camera between
 * the horizontal planes y = yLow and y = yHigh (the four screen corners on each plane).
 */
export function viewFootprint(camera: OrthographicCamera, yLow: number, yHigh: number, out: Vector3[], fwd: Vector3): void {
  fwd.set(0, 0, -1).transformDirection(camera.matrixWorld);
  const fy = Math.abs(fwd.y) < 1e-4 ? -1e-4 : fwd.y;
  for (let k = 0; k < 4; k++) {
    const sx = k & 1 ? 1 : -1;
    const sy = k & 2 ? 1 : -1;
    const o = out[k]!;
    o.set(sx, sy, -1).unproject(camera);
    const ox = o.x;
    const oy = o.y;
    const oz = o.z;
    const tl = (yLow - oy) / fy;
    o.set(ox + fwd.x * tl, yLow, oz + fwd.z * tl);
    const th = (yHigh - oy) / fy;
    out[k + 4]!.set(ox + fwd.x * th, yHigh, oz + fwd.z * th);
  }
}

/** Result of a shadow fit: centre in light-space XY (world units) and the square extent. */
export interface ShadowFit {
  cx: number;
  cy: number;
  /** Full width (= height) of the shadow camera frustum. */
  extent: number;
  /** World units per shadow-map texel. */
  texel: number;
}

/** Steps per doubling of the shadow extent: coarse enough that zooming rarely changes the texel size. */
const EXTENT_STEPS = 4;

/** Rounds an extent up to the next of a fixed geometric series (2^(k/EXTENT_STEPS)), at least 8 units. */
export function quantiseExtent(extent: number): number {
  const e = Math.max(8, extent);
  return 2 ** (Math.ceil(Math.log2(e) * EXTENT_STEPS - 1e-9) / EXTENT_STEPS);
}

/** Snaps a light-space coordinate to whole shadow-map texels. */
export function snapToTexel(v: number, texel: number): number {
  return Math.round(v / texel) * texel;
}

/**
 * Fits a square shadow frustum around points (world space) in the light basis: bounds plus a
 * margin, the extent quantised so the texel size stays put, the centre snapped to whole texels so
 * the shadow does not shimmer while the view pans.
 */
export function fitShadow(points: readonly Vector3[], count: number, right: Vector3, up: Vector3, mapSize: number, margin: number, out: ShadowFit): ShadowFit {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < count; k++) {
    const p = points[k]!;
    const x = p.dot(right);
    const y = p.dot(up);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const raw = Math.max(maxX - minX, maxY - minY) + 2 * margin;
  // Leave room for the half-texel the snapping may move the centre.
  const extent = quantiseExtent(raw * (1 + 2 / mapSize));
  const texel = extent / mapSize;
  out.extent = extent;
  out.texel = texel;
  out.cx = snapToTexel((minX + maxX) / 2, texel);
  out.cy = snapToTexel((minY + maxY) / 2, texel);
  return out;
}

/** How far below and above the focus height receivers are expected (hills, tall buildings). */
const SHADOW_Y_BELOW = 4;
const SHADOW_Y_ABOVE = 9;
/** Extra light-space margin around the view footprint (filter kernel, structures at the frame edge). */
const SHADOW_MARGIN = 1.5;
/** Distance of the sun from its target, and the shadow camera depth range around it. */
const SUN_DISTANCE = 260;
const SHADOW_NEAR = 20;
const SHADOW_FAR = 600;

/** Edge haze strength by day and at night, and its colour relative to the sky. */
const HAZE_DAY = 0.12;
const HAZE_NIGHT = 0.08;
const HAZE_SKY_SCALE = 0.85;

// ------------------------------------------------------------------ environment (PBR experiment)

/** Minimum time between two PMREM rebuilds, and the sky change (sum of linear RGB) that triggers one. */
const ENV_INTERVAL = 0.75;
const ENV_THRESHOLD = 0.03;

/** Small sky/ground gradient environment for the Standard shading experiment (GRAPHICS_PLAN 3.4c). */
class SkyEnvironment {
  private readonly pmrem: PMREMGenerator;
  private readonly envScene = new Scene();
  private readonly colors: BufferAttribute;
  private readonly normalsY: Float32Array;
  private target: WebGLRenderTarget | null = null;
  private readonly last = new Color(-1, -1, -1);
  private since = Infinity;

  constructor(
    renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {
    this.pmrem = new PMREMGenerator(renderer);
    const sphere = new SphereGeometry(10, 16, 8);
    const pos = sphere.getAttribute('position');
    this.normalsY = new Float32Array(pos.count);
    for (let k = 0; k < pos.count; k++) this.normalsY[k] = pos.getY(k) / 10;
    this.colors = new BufferAttribute(new Float32Array(pos.count * 3), 3);
    sphere.setAttribute('color', this.colors);
    this.envScene.add(new Mesh(sphere, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));
  }

  /** Rebuilds the environment when the sky has changed noticeably, at most every ENV_INTERVAL seconds. */
  update(dt: number, sky: Color, ground: Color): void {
    this.since += dt;
    if (this.since < ENV_INTERVAL) return;
    const diff = Math.abs(sky.r - this.last.r) + Math.abs(sky.g - this.last.g) + Math.abs(sky.b - this.last.b);
    if (diff < ENV_THRESHOLD) return;
    this.since = 0;
    this.last.copy(sky);
    const c = this.colors.array as Float32Array;
    for (let k = 0; k < this.normalsY.length; k++) {
      // Sky above the horizon, ground below, blended over a narrow band.
      const t = smoothstep(-0.15, 0.2, this.normalsY[k]!);
      c[k * 3] = ground.r + (sky.r - ground.r) * t;
      c[k * 3 + 1] = ground.g + (sky.g - ground.g) * t;
      c[k * 3 + 2] = ground.b + (sky.b - ground.b) * t;
    }
    this.colors.needsUpdate = true;
    const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
    this.target?.dispose();
    this.target = next;
    this.scene.environment = next.texture;
  }
}

// ------------------------------------------------------------------ lighting

export class Lighting {
  readonly sun = new DirectionalLight(0xffffff, 2.4);
  readonly hemi = new HemisphereLight(0xcfe6ff, 0x6a5f4b, 0.9);
  /** 0..1 through the day: 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  timeOfDay = 0.42;
  /** When false the scene stays at a fixed mid-morning light. */
  cycle = true;
  private sky = new Color();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly fwd = new Vector3();
  private readonly corners: Vector3[] = Array.from({ length: 8 }, () => new Vector3());
  private readonly fit: ShadowFit = { cx: 0, cy: 0, extent: 0, texel: 0 };
  private readonly grade: Grade = { r: 1, g: 1, b: 1, saturation: 1, contrast: 1 };
  private readonly envGround = new Color();
  private env: SkyEnvironment | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly uniforms: SharedUniforms,
  ) {
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.03;
    const cam = this.sun.shadow.camera;
    cam.near = SHADOW_NEAR;
    cam.far = SHADOW_FAR;
    cam.updateProjectionMatrix();
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.background = this.sky;
  }

  /** Night factor 0..1 for the current time of day. */
  get night(): number {
    return this.uniforms.uNight.value;
  }

  setShadows(enabled: boolean, mapSize: number): void {
    this.sun.castShadow = enabled;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  /** Called once when the WebGL renderer exists: builds the sky environment for Standard shading. */
  attachRenderer(renderer: WebGLRenderer): void {
    if (getCityShading() !== 'standard' || this.env) return;
    this.env = new SkyEnvironment(renderer, this.scene);
  }

  /**
   * Advances the cycle and positions the sun.
   * @param simRate months of simulated time per real second (0 when paused)
   * @param camera the view, when known: lets the sun shadow fit what is on screen
   */
  update(dt: number, simRate: number, focus: Vector3, viewRadius: number, camera?: IsoCamera): void {
    if (this.cycle) {
      // A full day takes between 40 s (slow speeds) and 3 minutes; it pauses with the simulation.
      const rate = simRate <= 0 ? 0 : Math.min(1 / 40, Math.max(1 / 180, simRate / 12));
      this.timeOfDay = (this.timeOfDay + dt * rate) % 1;
    } else {
      this.timeOfDay = 0.42;
    }
    const t = this.timeOfDay;
    const elevation = sunElevation(t);
    const day = Math.max(0, Math.min(1, (elevation + 0.12) / 0.3));
    const night = 1 - day;
    this.uniforms.uNight.value = night * night * (3 - 2 * night);
    const dusk = Math.max(0, 1 - Math.abs(elevation) / 0.28) * (elevation > -0.2 ? 1 : 0);

    // Colour grade: the grade carries the warm dusk and the cool night.
    const u = this.uniforms;
    if (this.cycle) gradeForTime(t, this.grade);
    else {
      const g = this.grade;
      g.r = g.g = g.b = g.saturation = g.contrast = 1;
    }
    u.uGradeTint.value.setRGB(this.grade.r, this.grade.g, this.grade.b);
    u.uGradeSaturation.value = this.grade.saturation;
    u.uGradeContrast.value = this.grade.contrast;

    // The sun travels across the side of the default view, so shadows fall where they can be seen.
    const azimuth = 2.55 + (t - 0.5) * 1.5;
    const el = Math.max(0.3, Math.abs(elevation)) * 0.82;
    this.dir.set(Math.cos(azimuth) * Math.cos(el), Math.sin(el), Math.sin(azimuth) * Math.cos(el)).normalize();

    // With the grade doing the mood, the sun only leans a little towards orange at dusk.
    if (day > 0.02) {
      this.sun.color.copy(SUN_DAY).lerp(SUN_DUSK, dusk * 0.45);
      this.sun.intensity = 0.5 + 1.75 * day;
    } else {
      this.sun.color.copy(MOON);
      this.sun.intensity = 0.55;
    }
    const standard = this.env !== null;
    // In the Standard experiment the environment map supplies part of the ambient light.
    this.hemi.intensity = (0.36 + 0.86 * day) * (standard ? 0.6 : 1);
    this.hemi.color.copy(HEMI_SKY).lerp(MOON, night * 0.7);
    this.sky.copy(NIGHT_SKY).lerp(DAY_SKY, day).lerp(DUSK_SKY, dusk * 0.3 * (1 - night * 0.5));

    // Edge haze in the colour of the sky, a little thinner at night.
    u.uHazeColor.value.copy(this.sky).multiplyScalar(HAZE_SKY_SCALE);
    u.uHazeStrength.value = HAZE_DAY - (HAZE_DAY - HAZE_NIGHT) * u.uNight.value;

    this.fitShadowCamera(focus, viewRadius, camera);

    if (this.env) {
      this.envGround.copy(HEMI_GROUND).multiplyScalar(0.25 + 0.75 * day);
      this.env.update(dt, this.sky, this.envGround);
      this.scene.environmentIntensity = 0.35 + 0.4 * day;
    }
  }

  /** Fits the shadow camera to the visible ground and snaps it to whole shadow-map texels. */
  private fitShadowCamera(focus: Vector3, viewRadius: number, camera?: IsoCamera): void {
    const right = this.right;
    const up = this.up;
    lightBasis(this.dir, right, up);
    const mapSize = this.sun.shadow.mapSize.x;
    const fit = this.fit;
    if (camera) {
      viewFootprint(camera.camera, focus.y - SHADOW_Y_BELOW, focus.y + SHADOW_Y_ABOVE, this.corners, this.fwd);
      fitShadow(this.corners, 8, right, up, mapSize, SHADOW_MARGIN, fit);
    } else {
      // No view known: the old square of viewRadius * 1.15 around the focus.
      const r = Math.max(12, viewRadius * 1.15);
      const extent = quantiseExtent(2 * r);
      fit.extent = extent;
      fit.texel = extent / mapSize;
      fit.cx = snapToTexel(focus.dot(right), fit.texel);
      fit.cy = snapToTexel(focus.dot(up), fit.texel);
    }
    // Target: the focus moved within the light plane onto the snapped centre; the sun sits up-light.
    const target = this.sun.target.position;
    target.copy(focus).addScaledVector(right, fit.cx - focus.dot(right)).addScaledVector(up, fit.cy - focus.dot(up));
    this.sun.position.copy(target).addScaledVector(this.dir, SUN_DISTANCE);
    this.sun.target.updateMatrixWorld();

    const cam = this.sun.shadow.camera;
    const h = fit.extent / 2;
    if (cam.right !== h) {
      cam.left = -h;
      cam.right = h;
      cam.top = h;
      cam.bottom = -h;
      cam.updateProjectionMatrix();
    }
    // About one texel of normal offset removes acne without detaching shadows from their casters.
    this.sun.shadow.normalBias = Math.max(0.012, fit.texel * 1.1);
  }
}
