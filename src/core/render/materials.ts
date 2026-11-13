/**
 * The shared "city" material: vertex-coloured Lambert shading extended with
 *  - a per-vertex `glow` colour emitted at night (lit windows, street lights),
 *  - the data overlay texture (heatmaps) sampled by world position,
 *  - a global fade used by the underground view.
 */
import { DoubleSide, FrontSide, MeshLambertMaterial, type Texture } from 'three';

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
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uNight: { value: 0 },
    uOverlay: { value: null },
    uOverlayMix: { value: 0 },
    uWorldSize: { value: 128 },
    uTime: { value: 0 },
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
}

/** Creates a material that understands the GeoBuilder attributes and the shared uniforms. */
export function createCityMaterial(shared: SharedUniforms, opts: CityMaterialOptions = {}): MeshLambertMaterial {
  const mat = new MeshLambertMaterial({
    vertexColors: true,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.doubleSide ? DoubleSide : FrontSide,
    depthWrite: opts.depthWrite ?? true,
  });
  // Models are open at the bottom, so the shadow pass must draw front faces to cast solid shadows.
  mat.shadowSide = FrontSide;
  if (opts.polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -opts.polygonOffset;
    mat.polygonOffsetUnits = -opts.polygonOffset;
  }
  const useOverlay = opts.overlay ?? true;
  const grey = (opts.overlayGrey ?? 0.75).toFixed(3);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = shared.uNight;
    shader.uniforms['uOverlay'] = shared.uOverlay;
    shader.uniforms['uOverlayMix'] = shared.uOverlayMix;
    shader.uniforms['uWorldSize'] = shared.uWorldSize;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 glow;\nvarying vec3 vGlow;\nvarying vec2 vWorldXZ;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGlow = glow;
        #ifdef USE_INSTANCING
          vec4 cityWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #else
          vec4 cityWorld = modelMatrix * vec4(transformed, 1.0);
        #endif
        vWorldXZ = cityWorld.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight;\nuniform sampler2D uOverlay;\nuniform float uOverlayMix;\nuniform float uWorldSize;\nvarying vec3 vGlow;\nvarying vec2 vWorldXZ;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${
          useOverlay
            ? `if (uOverlayMix > 0.001) {
          vec4 ov = texture2D(uOverlay, vWorldXZ / uWorldSize);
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
      );
  };
  // Distinct programs per option set.
  mat.customProgramCacheKey = () => `city:${useOverlay ? 1 : 0}:${grey}`;
  return mat;
}
