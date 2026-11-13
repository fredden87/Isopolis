/**
 * Types for the parts of n8ao 2.0 (which ships plain JavaScript) that RenderCore uses.
 * `N8AOPass` replaces RenderPass: it renders the scene itself into `beautyRenderTarget`.
 */
declare module 'n8ao' {
  import type { Camera, Color, DataTexture, Scene, ShaderMaterial, WebGLRenderTarget } from 'three';
  import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

  export type N8AOQualityMode = 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra' | 'Neural-Low' | 'Neural-Medium' | 'Neural-High';
  export type N8AODisplayMode = 'Combined' | 'AO' | 'No AO' | 'Split' | 'Split AO';

  /** A proxy: writing a sample count, `halfRes` or `depthAwareUpsampling` rebuilds shaders. */
  export interface N8AOConfiguration {
    aoSamples: number;
    aoRadius: number;
    aoTones: number;
    denoiseSamples: number;
    denoiseRadius: number;
    denoiseIterations: number;
    distanceFalloff: number;
    intensity: number;
    color: Color;
    gammaCorrection: boolean;
    screenSpaceRadius: boolean;
    halfRes: boolean;
    depthAwareUpsampling: boolean;
    autoRenderBeauty: boolean;
    colorMultiply: boolean;
    transparencyAware: boolean;
    stencil: boolean;
    accumulate: boolean;
    neuralDenoise: boolean;
    biasOffset: number;
    biasMultiplier: number;
  }

  /** Internal full-screen triangle helper; `dispose` frees its material. */
  export interface N8AOFullScreenQuad {
    material: ShaderMaterial;
    dispose(): void;
  }

  export class N8AOPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    readonly configuration: N8AOConfiguration;
    /** When true (the default) the scene is traversed every frame to look for transparent materials. */
    autoDetectTransparency: boolean;
    beautyRenderTarget: WebGLRenderTarget;
    // Internal resources; the pass has no dispose() of its own.
    writeTargetInternal?: WebGLRenderTarget;
    readTargetInternal?: WebGLRenderTarget;
    accumulationRenderTarget?: WebGLRenderTarget;
    depthDownsampleTarget?: WebGLRenderTarget | null;
    transparencyRenderTargetDWFalse?: WebGLRenderTarget | null;
    transparencyRenderTargetDWTrue?: WebGLRenderTarget | null;
    effectShaderQuad?: N8AOFullScreenQuad;
    poissonBlurQuad?: N8AOFullScreenQuad;
    effectCompositerQuad?: N8AOFullScreenQuad;
    accumulationQuad?: N8AOFullScreenQuad;
    depthDownsampleQuad?: N8AOFullScreenQuad | null;
    depthCopyPass?: N8AOFullScreenQuad | null;
    standardDenoiseMaterial?: ShaderMaterial;
    neuralDenoiseMaterial?: ShaderMaterial | null;
    bluenoise?: DataTexture;
    setQualityMode(mode: N8AOQualityMode): void;
    setDisplayMode(mode: N8AODisplayMode): void;
  }
}
