/**
 * The shared "city" material: vertex-coloured Lambert shading (or Standard shading for the PBR
 * experiment) extended with
 *  - a per-vertex `glow` colour emitted at night (lit windows, street lights),
 *  - the baked per-vertex `occlusion` from GeoBuilder, scaled by `uBakedAo`,
 *  - a thin shoreline foam stripe on every surface that crosses the sea surface,
 *  - the data overlay texture (heatmaps) sampled by world position,
 *  - a faint height-based haze towards the map edges,
 *  - a global fade used by the underground view,
 *  - behind a switch (experiment 6.1 of docs/BLENDER_ASSETS_PLAN.md, off by default): a small
 *    greyscale detail texture multiplied onto the vertex colour of crafted models.
 */
import { Color, DoubleSide, FrontSide, MeshLambertMaterial, MeshStandardMaterial, type Material, type Texture } from 'three';
import { WATER } from './palette';

export interface SharedUniforms {
  /** 0 = day, 1 = deep night. */
  uNight: { value: number };
  /** RGBA data texture, one texel per tile; alpha = how strongly the tile is tinted. */
  uOverlay: { value: Texture | null };
  /** 0 = overlay off, 1 = overlay fully shown. */
  uOverlayMix: { value: number };
  uWorldSize: { value: number };
  /** Seconds since start, for animated materials. */
  uTime: { value: number };
  /**
   * Strength 0..1 of the baked vertex occlusion (GeoBuilder attribute `occlusion`). Set by the
   * renderer per quality preset: 1 without screen-space AO, lower when SSAO adds its own darkening.
   */
  uBakedAo: { value: number };
  /** World Y of the sea surface (shoreline foam stripe); far below the map when there is no sea. */
  uSeaY: { value: number };
  /**
   * Time-of-day colour grade, written by Lighting every frame and applied by the final
   * post-processing pass after tone mapping: `rgb * uGradeTint`, then saturation and contrast.
   */
  uGradeTint: { value: Color };
  /** 1 = unchanged, 0 = greyscale. */
  uGradeSaturation: { value: number };
  /** 1 = unchanged; contrast around mid grey. */
  uGradeContrast: { value: number };
  /** Linear HDR colour of the edge haze (GRAPHICS_PLAN 2.7), written by Lighting per time of day. */
  uHazeColor: { value: Color };
  /** 0..1: how far the haze pulls surfaces at the map edge towards `uHazeColor`. */
  uHazeStrength: { value: number };
  /** Detail texture of experiment 6.1: one tileable pattern per channel (courses, tiles, grain). */
  uDetail: { value: Texture | null };
  /** 0..1: how strongly the detail texture darkens and lightens the vertex colour. */
  uDetailMix: { value: number };
}

/** How the city material is shaded. `standard` is the PBR experiment (GRAPHICS_PLAN 3.4c). */
export type CityShading = 'lambert' | 'standard';
let cityShading: CityShading = 'lambert';
/** Chooses the shading model of city materials created from now on (call before RenderCore is built). */
export function setCityShading(mode: CityShading): void {
  cityShading = mode;
}
export function getCityShading(): CityShading {
  return cityShading;
}

/** Repeats of the detail texture per tile: its eight courses come to sixteen per tile of height. */
export const DETAIL_REPEAT = 2;
let cityDetail = false;
const cityMaterials = new Set<Material>();
/**
 * Switches the detail texture of experiment 6.1 in the city materials. While it is off the
 * shader has no detail code at all (the `CITY_DETAIL` define is absent), so the switch costs
 * nothing until it is used.
 */
export function setCityDetail(on: boolean): void {
  if (on === cityDetail) return;
  cityDetail = on;
  for (const mat of cityMaterials) {
    applyDetailDefine(mat);
    mat.needsUpdate = true;
  }
}
export function getCityDetail(): boolean {
  return cityDetail;
}
function applyDetailDefine(mat: Material): void {
  const defines = (mat.defines ??= {});
  if (cityDetail) defines['CITY_DETAIL'] = '';
  else delete defines['CITY_DETAIL'];
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uNight: { value: 0 },
    uOverlay: { value: null },
    uOverlayMix: { value: 0 },
    uWorldSize: { value: 128 },
    uTime: { value: 0 },
    uBakedAo: { value: 1 },
    uSeaY: { value: -1000 },
    uGradeTint: { value: new Color(1, 1, 1) },
    uGradeSaturation: { value: 1 },
    uGradeContrast: { value: 1 },
    uHazeColor: { value: new Color(0.6, 0.7, 0.8) },
    uHazeStrength: { value: 0 },
    uDetail: { value: null },
    uDetailMix: { value: 0.55 },
  };
}

export interface CityMaterialOptions {
  transparent?: boolean;
  opacity?: number;
  doubleSide?: boolean;
  /** Tint with the active data overlay (default true). */
  overlay?: boolean;
  /** How much the surface is greyed out while an overlay is active (default 0.75). */
  overlayGrey?: number;
  depthWrite?: boolean;
  polygonOffset?: number;
  /**
   * Paint the shoreline foam stripe where the surface crosses the sea surface (default true).
   * The water surface itself turns it off, since it lies exactly at sea level.
   */
  shoreFoam?: boolean;
}

/** Peak height of the sea waves in world units (keep below the 0.05 the sea sits under the shore). */
export const WAVE_AMPLITUDE = 0.016;

/**
 * The one wave function of the game, in GLSL: world-Y offset of the water surface at a world XZ
 * position and time. The sea surface mesh is displaced by it and the shoreline foam stripe on
 * every city surface follows it, so the foam line laps with the waves. Low frequency on purpose:
 * the water mesh only samples it at tile corners.
 */
export const CITY_WAVE_GLSL = `
float cityWave(vec2 p, float t) {
  return (sin(p.x * 0.83 + t * 1.25) + sin(p.y * 1.07 - t * 0.95) + 0.5 * sin((p.x - p.y) * 1.6 + t * 1.8)) * ${(WAVE_AMPLITUDE / 2.5).toFixed(5)};
}
`;

/** GLSL vec3 literal of an sRGB hex colour in linear space. */
export function glslColor(hex: number): string {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
}

const VERTEX_HEAD = `
attribute vec3 glow;
attribute float occlusion;
uniform float uTime;
varying vec3 vGlow;
varying float vCityOcc;
varying vec3 vCityWorld;
#ifdef CITY_DETAIL
attribute float detail;
varying vec3 vCityDetail;
#endif
${CITY_WAVE_GLSL}`;

/**
 * Detail texture coordinates from the world position (the assets carry none): level faces are
 * mapped from above, every other face along its horizontal run and the height, so courses and
 * tile rows stay level and line up from building to building. z carries the pattern.
 */
const DETAIL_VERTEX_GLSL = `
        #ifdef CITY_DETAIL
          vec3 cityN = normal;
          #ifdef USE_INSTANCING
            cityN = mat3(instanceMatrix) * cityN;
          #endif
          cityN = normalize(mat3(modelMatrix) * cityN);
          vec2 cityUv = abs(cityN.y) > 0.9 ? vCityWorld.xz : vec2(abs(cityN.x) > abs(cityN.z) ? vCityWorld.z : vCityWorld.x, vCityWorld.y);
          vCityDetail = vec3(cityUv * ${DETAIL_REPEAT.toFixed(1)}, detail);
        #endif`;

/** The pattern of the face's channel, centred on mid grey, multiplied onto the colour. */
const DETAIL_FRAGMENT_GLSL = `
        #ifdef CITY_DETAIL
          if (vCityDetail.z > 0.5) {
            vec3 cityTex = texture2D(uDetail, vCityDetail.xy).rgb;
            float cityPat = vCityDetail.z < 1.5 ? cityTex.r : (vCityDetail.z < 2.5 ? cityTex.g : cityTex.b);
            diffuseColor.rgb *= mix(1.0, cityPat * 2.0, uDetailMix);
          }
        #endif`;

const FRAGMENT_HEAD = `
uniform float uNight;
uniform sampler2D uOverlay;
uniform float uOverlayMix;
uniform float uWorldSize;
uniform float uTime;
uniform float uBakedAo;
uniform float uSeaY;
uniform vec3 uHazeColor;
uniform float uHazeStrength;
varying vec3 vGlow;
varying float vCityOcc;
varying vec3 vCityWorld;
#ifdef CITY_DETAIL
uniform sampler2D uDetail;
uniform float uDetailMix;
varying vec3 vCityDetail;
#endif
${CITY_WAVE_GLSL}`;

/**
 * Foam stripe at the current wave height around the sea surface: mostly above the waterline (the
 * part below is seen through the water). Widened to at least about a pixel with the screen-space
 * derivative of the height, so steep faces (piers, hulls, cliffs) keep a visible line when zoomed
 * out, while flat ground at sea level (0.05 above the water) never gets one. The check runs in a
 * branch, so surfaces away from sea level pay only for the derivative and one comparison.
 */
function foamGlsl(foam: string): string {
  return `{
  float cityFw = fwidth(vCityWorld.y);
  float citySeaD = vCityWorld.y - uSeaY;
  // The earth skirt lies exactly on the map boundary and never touches the sea: no stripe there.
  float cityInside = min(min(vCityWorld.x, vCityWorld.z), min(uWorldSize - vCityWorld.x, uWorldSize - vCityWorld.z));
  if (abs(citySeaD) < 0.3 + cityFw * 2.0 && cityInside > 0.02) {
    float cityD = citySeaD - cityWave(vCityWorld.xz, uTime);
    float cityTop = 0.022 + 0.006 * sin(vCityWorld.x * 6.3 + vCityWorld.z * 4.7 + uTime * 2.1) + cityFw * 0.75;
    float cityFoam = smoothstep(-0.016 - cityFw, -0.012, cityD) * (1.0 - smoothstep(cityTop, cityTop + cityFw + 0.002, cityD));
    diffuseColor.rgb = mix(diffuseColor.rgb, ${foam}, cityFoam * 0.9);
  }
}`;
}

/**
 * Height-based haze towards the map edges, mixed in after lighting (linear HDR, before tone mapping).
 * Zero inside the map apart from a band along the edge, lighter on high ground.
 */
const HAZE_GLSL = `{
  float hazeBand = min(16.0, uWorldSize * 0.15);
  float hazeEdge = min(min(vCityWorld.x, vCityWorld.z), min(uWorldSize - vCityWorld.x, uWorldSize - vCityWorld.z));
  float hazeAmt = (1.0 - smoothstep(-4.0, hazeBand, hazeEdge)) * (1.0 - 0.6 * smoothstep(0.0, 8.0, vCityWorld.y));
  outgoingLight = mix(outgoingLight, uHazeColor, uHazeStrength * hazeAmt);
}
#include <opaque_fragment>`;

/**
 * Creates a material that understands the GeoBuilder attributes and the shared uniforms. Lambert by
 * default; a rough, non-metallic Standard material when `getCityShading()` is `standard`.
 */
export function createCityMaterial(shared: SharedUniforms, opts: CityMaterialOptions = {}): MeshLambertMaterial | MeshStandardMaterial {
  const params = {
    vertexColors: true,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.doubleSide ? DoubleSide : FrontSide,
    depthWrite: opts.depthWrite ?? true,
  };
  const shading = cityShading;
  const mat = shading === 'standard' ? new MeshStandardMaterial({ ...params, roughness: 0.82, metalness: 0 }) : new MeshLambertMaterial(params);
  // Models are open at the bottom, so the shadow pass must draw front faces to cast solid shadows.
  mat.shadowSide = FrontSide;
  // A geometry that was not made by GeoBuilder has no `glow` or `occlusion` attribute. Give both an
  // explicit default: otherwise the shader reads whatever value an earlier program left in that slot.
  (mat as { defaultAttributeValues?: Record<string, number[]> }).defaultAttributeValues = { glow: [0, 0, 0], occlusion: [0], detail: [0] };
  applyDetailDefine(mat);
  cityMaterials.add(mat);
  mat.addEventListener('dispose', () => cityMaterials.delete(mat));
  if (opts.polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -opts.polygonOffset;
    mat.polygonOffsetUnits = -opts.polygonOffset;
  }
  const useOverlay = opts.overlay ?? true;
  const useFoam = opts.shoreFoam ?? true;
  const grey = (opts.overlayGrey ?? 0.75).toFixed(3);
  const foam = glslColor(WATER.foam);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = shared.uNight;
    shader.uniforms['uOverlay'] = shared.uOverlay;
    shader.uniforms['uOverlayMix'] = shared.uOverlayMix;
    shader.uniforms['uWorldSize'] = shared.uWorldSize;
    shader.uniforms['uTime'] = shared.uTime;
    shader.uniforms['uBakedAo'] = shared.uBakedAo;
    shader.uniforms['uSeaY'] = shared.uSeaY;
    shader.uniforms['uHazeColor'] = shared.uHazeColor;
    shader.uniforms['uHazeStrength'] = shared.uHazeStrength;
    shader.uniforms['uDetail'] = shared.uDetail;
    shader.uniforms['uDetailMix'] = shared.uDetailMix;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
        vGlow = glow;
        vCityOcc = occlusion;
        #ifdef USE_INSTANCING
          vCityWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vCityWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif${DETAIL_VERTEX_GLSL}`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= 1.0 - clamp(vCityOcc, 0.0, 1.0) * uBakedAo;${DETAIL_FRAGMENT_GLSL}
        ${useFoam ? foamGlsl(foam) : ''}
        ${
          useOverlay
            ? `if (uOverlayMix > 0.001) {
          vec4 ov = texture2D(uOverlay, vCityWorld.xz / uWorldSize);
          float g = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 base = mix(diffuseColor.rgb, vec3(g * 0.55 + 0.12), ${grey});
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, ov.rgb, ov.a), uOverlayMix);
        }`
            : ''
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * uNight * (1.0 - uOverlayMix * 0.8);',
      )
      .replace('#include <opaque_fragment>', HAZE_GLSL);
  };
  // Distinct programs per option set.
  mat.customProgramCacheKey = () => `city:${shading}:${useOverlay ? 1 : 0}:${useFoam ? 1 : 0}:${grey}:${cityDetail ? 1 : 0}`;
  return mat;
}
