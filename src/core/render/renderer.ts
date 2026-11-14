/**
 * RenderCore: the Three.js scene and frame loop. Slices plug into it through chunk
 * layers, structure views, instance pools, overlays, particles and frame callbacks.
 */
import {
  ACESFilmicToneMapping,
  Group,
  NoColorSpace,
  PCFSoftShadowMap,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { N8AOPass } from 'n8ao';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { ClientWorld } from '../client/clientWorld';
import type { Quality } from '../client/settings';
import { IsoCamera } from './camera';
import { AssetStore, assetUrls } from './assets';
import { ChunkManager } from './chunks';
import { chunkLod, nextLods } from './lod';
import { HEIGHT_STEP } from './constants';
import { GradeOutputPass } from './gradePass';
import { Highlight } from './highlight';
import { InstancePools } from './instances';
import { Lighting } from './lighting';
import { setAssetExperiments } from './geo';
import { createCityMaterial, createSharedUniforms, setCityDetail, type CityMaterialOptions, type SharedUniforms } from './materials';
import detailUrl from './textures/detail.png?url';
import { OutlinePass } from './outlines';
import { OverlayManager } from './overlays';
import { Particles } from './particles';
import { pickTile, type PickResult } from './picking';
import {
  aoIntensityAt,
  BLOOM_MIN_STRENGTH,
  bloomStrengthAt,
  bloomThresholdAt,
  planPostFx,
  postFxSamples,
  samePostFxAo,
  type PostFxAo,
  type PostFxOptions,
  type PostFxPlan,
} from './postfx';
import { StructureViews } from './structureViews';
import { TiltShiftPass } from './tiltShift';

export interface FrameStats {
  fps: number;
  frameMs: number;
  /** Frames longer than 50 ms since the counter was last reset. */
  longFrames: number;
  drawCalls: number;
  triangles: number;
  instances: number;
}

export type FrameCallback = (dt: number, time: number) => void;

/** Built pieces of the shared construction-site kit (tools/blender/assets/core/site.py). */
const SITE_FILES = import.meta.glob('./models/site_*.glb', { query: '?gz', import: 'default', eager: true });

export class RenderCore {
  readonly scene = new Scene();
  readonly camera = new IsoCamera();
  readonly uniforms: SharedUniforms = createSharedUniforms();
  readonly chunks: ChunkManager;
  readonly pools: InstancePools;
  readonly structures: StructureViews;
  /** Crafted model assets (docs/BLENDER_ASSETS_PLAN.md); `assets.get(name)` is null in classic mode. */
  readonly assets = new AssetStore();
  readonly overlays: OverlayManager;
  readonly particles = new Particles();
  readonly highlight: Highlight;
  readonly lighting: Lighting;
  /** Slices may add their own objects here (vehicles, disaster effects, ...). Faded in underground view. */
  readonly surfaceGroup = new Group();
  /** Objects only visible in the underground view. */
  readonly undergroundGroup = new Group();
  /** Always-visible effects (particles, highlights, icons). */
  readonly effectsGroup = new Group();
  /** The default vertex-coloured material every chunk layer and model uses unless it brings its own. */
  readonly cityMaterial: Material;
  readonly stats: FrameStats = { fps: 0, frameMs: 0, longFrames: 0, drawCalls: 0, triangles: 0, instances: 0 };
  quality: Quality = 'medium';
  bloomEnabled = true;
  /** Screen-space ambient occlusion option (N8AO, `medium` and `high` only). */
  aoEnabled = true;
  /** Building outlines option (`high` only). */
  outlinesEnabled = true;
  /** Tilt-shift blur experiment (not on `low`). */
  tiltShiftEnabled = false;
  detailTextureEnabled = false;
  smoothBevelsEnabled = false;
  /** Colour-grading LUT experiment. */
  lutEnabled = false;
  underground = false;
  /** Months of simulated time per real second; drives the day/night cycle. Set by the app shell. */
  simRate = 0;

  private renderer: WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  // Composer passes, in chain order. Created when the plan first needs them, disposed when it drops them.
  private renderPass: RenderPass | null = null;
  private aoPass: N8AOPass | null = null;
  private outlinePass: OutlinePass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private tiltShiftPass: TiltShiftPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private outputPass: GradeOutputPass | null = null;
  private plan: PostFxPlan;
  /** AO settings last written to `aoPass` (compared by value, so the AO shaders only rebuild on a real change). */
  private appliedAo: PostFxAo | null = null;
  /** MSAA samples of the composer targets now. */
  private appliedSamples = 0;
  /** AO intensity last written; -1 forces the next write. */
  private aoIntensity = -1;
  private frameCallbacks: FrameCallback[] = [];
  private surfaceMaterials: Array<{ mat: Material; opacity: number; transparent: boolean; depthWrite: boolean }> = [];
  private undergroundListeners: Array<(on: boolean) => void> = [];
  private width = 1;
  private height = 1;
  /** Device pixel ratio from the last resize (before the quality cap). */
  private devicePixelRatio = 1;
  /** Pixel ratio the renderer and composer use now (after the quality cap). */
  private pixelRatio = 1;
  private sized = false;
  private last = 0;
  private time = 0;
  private running = false;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private raf = 0;
  private readonly focus = new Vector3();

  constructor(readonly world: ClientWorld) {
    this.plan = planPostFx(this.postFxOptions());
    this.cityMaterial = this.makeMaterial();
    const shadows = (): boolean => this.quality !== 'low';
    this.chunks = new ChunkManager(world, this.cityMaterial, shadows, () => chunkLod(this.quality));
    this.pools = new InstancePools(this.cityMaterial, shadows);
    this.pools.setLod(...nextLods(this.quality, this.camera.zoom, [1, 1]));
    // The construction-site kit belongs to every family, so core registers it; any pool may show a site.
    this.assets.register({ id: 'core.site', urls: assetUrls('core', SITE_FILES, (f) => f.startsWith('site_')), startup: true, pools: [''] });
    // A pack arrived or the model set was switched: the same keys now build other models.
    this.assets.onChange((change) => {
      for (const prefix of change.pools) this.pools.invalidate(prefix);
      for (const layer of change.layers) this.chunks.invalidate(layer);
    });
    this.structures = new StructureViews(world, this.pools);
    this.overlays = new OverlayManager(world, this.uniforms);
    this.highlight = new Highlight(world);
    this.lighting = new Lighting(this.scene, this.uniforms);
    this.surfaceGroup.add(this.chunks.surface, this.pools.group);
    this.undergroundGroup.add(this.chunks.underground);
    this.undergroundGroup.visible = false;
    this.effectsGroup.add(this.particles.group, this.highlight.group, this.structures.icons);
    this.scene.add(this.undergroundGroup, this.surfaceGroup, this.effectsGroup);
    world.onReset((reason) => {
      this.camera.setBounds(world.size);
      this.uniforms.uWorldSize.value = world.size;
      this.particles.clearEmitters();
      // A resync (multiplayer) keeps the camera where the player was looking.
      if (reason === 'sync') return;
      if (reason !== 'init' || this.camera.target.x === 32) {
        const c = world.size / 2;
        this.camera.focus(c, c, this.heightAt(c, c), true);
      }
    });
  }

  // ------------------------------------------------------------------ setup

  /** Creates the WebGL renderer on a canvas and starts the frame loop. */
  attach(canvas: HTMLCanvasElement): void {
    // No canvas MSAA: every frame goes through the composer, which antialiases itself (MSAA targets or SMAA).
    const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer = renderer;
    this.lighting.attachRenderer(renderer);
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(this.scene, this.camera.camera);
    this.outputPass = new GradeOutputPass(this.uniforms);
    this.appliedSamples = 0;
    // The shell sizes the view before the renderer exists: apply that size now.
    if (this.sized) this.resize(this.width, this.height, this.devicePixelRatio);
    this.applyQuality();
    this.running = true;
    this.last = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    for (const pass of this.chain()) this.disposePass(pass);
    this.renderPass = this.aoPass = this.outlinePass = this.bloom = null;
    this.tiltShiftPass = this.smaaPass = this.outputPass = null;
    this.appliedAo = null;
    this.composer?.dispose();
    this.composer = null;
    this.renderer?.dispose();
    this.renderer = null;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.devicePixelRatio = pixelRatio;
    this.sized = true;
    this.camera.setViewport(this.width, this.height);
    const pr = this.cappedPixelRatio();
    this.pixelRatio = pr;
    this.renderer?.setPixelRatio(pr);
    this.renderer?.setSize(this.width, this.height, false);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(this.width, this.height);
    if (this.outlinePass) this.outlinePass.thickness = Math.max(1, Math.round(pr));
  }

  private cappedPixelRatio(): number {
    return Math.min(this.devicePixelRatio, this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.5 : 1);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.applyQuality();
  }
  setBloom(on: boolean): void {
    this.bloomEnabled = on;
    this.applyQuality();
  }
  setAo(on: boolean): void {
    this.aoEnabled = on;
    this.applyPostFx();
  }
  setOutlines(on: boolean): void {
    this.outlinesEnabled = on;
    this.applyPostFx();
  }
  setTiltShift(on: boolean): void {
    this.tiltShiftEnabled = on;
    this.applyPostFx();
  }
  setLut(on: boolean): void {
    this.lutEnabled = on;
    this.applyPostFx();
  }
  setDayNight(on: boolean): void {
    this.lighting.cycle = on;
  }

  /**
   * Experiment 6.1 of docs/BLENDER_ASSETS_PLAN.md, off by default: a small greyscale detail
   * texture (masonry courses, roof tiles, ground grain) multiplied onto the vertex colour of
   * crafted models. The texture is fetched the first time the switch is turned on.
   */
  setDetailTexture(on: boolean): void {
    if (on === this.detailTextureEnabled) return;
    this.detailTextureEnabled = on;
    if (on && !this.uniforms.uDetail.value) {
      const texture = new TextureLoader().load(detailUrl);
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.colorSpace = NoColorSpace;
      texture.anisotropy = 4;
      this.uniforms.uDetail.value = texture;
    }
    setAssetExperiments({ detail: on });
    setCityDetail(on);
    // Every model is rebuilt: with the switch on its faces carry the pattern they show.
    this.pools.invalidate('');
    this.chunks.invalidate();
  }

  /**
   * Experiment 6.2, off by default: smooth normals across the bevelled edges of the near hero
   * models (arcologies, stadium, airport), so the edges catch the sun as thin highlights.
   */
  setSmoothBevels(on: boolean): void {
    if (on === this.smoothBevelsEnabled) return;
    this.smoothBevelsEnabled = on;
    setAssetExperiments({ smoothBevels: on });
    this.pools.invalidate('');
  }

  /** The post-processing plan in force (read-only; tests and screenshot scripts check the passes). */
  get postFx(): Readonly<PostFxPlan> {
    return this.plan;
  }

  private applyQuality(): void {
    const q = this.quality;
    this.lighting.setShadows(q !== 'low', q === 'high' ? 4096 : 2048);
    if (this.renderer) this.renderer.shadowMap.enabled = q !== 'low';
    // The pixel-ratio cap depends on the preset; resize only when it actually changes.
    if (this.renderer && this.sized && this.cappedPixelRatio() !== this.pixelRatio) this.resize(this.width, this.height, this.devicePixelRatio);
    this.applyPostFx();
    this.chunks.refreshShadows();
    this.pools.refreshShadows();
    this.pools.setLod(...nextLods(q, this.camera.zoom, this.pools.lod));
    // Chunk layers bake their level of detail into the geometry: rebuild them when it changes.
    const lod = chunkLod(q);
    if (lod !== this.chunkLodInForce) {
      this.chunkLodInForce = lod;
      for (const layer of this.assets.layers()) this.chunks.invalidate(layer);
    }
    for (const fn of this.qualityListeners) fn(q);
  }
  private chunkLodInForce = chunkLod(this.quality);
  private qualityListeners: Array<(q: Quality) => void> = [];
  /** Subscribes to quality changes (slices lower their instance detail on `low`). */
  onQuality(fn: (q: Quality) => void): void {
    this.qualityListeners.push(fn);
  }

  // ------------------------------------------------------------------ post-processing

  private postFxOptions(): PostFxOptions {
    return {
      quality: this.quality,
      bloom: this.bloomEnabled,
      ao: this.aoEnabled,
      outlines: this.outlinesEnabled,
      tiltShift: this.tiltShiftEnabled,
      lut: this.lutEnabled,
      underground: this.underground,
    };
  }

  /**
   * Recomputes the plan and applies what changed to the composer. Runs on option and view-mode
   * changes only: it may allocate passes and render targets, the frame loop never does.
   */
  private applyPostFx(): void {
    const plan = planPostFx(this.postFxOptions());
    this.plan = plan;
    this.uniforms.uBakedAo.value = plan.bakedAo;
    this.aoIntensity = -1;
    const composer = this.composer;
    if (!composer) return;

    // Antialiasing: multisampled composer targets only while no depth-based AO runs.
    const samples = postFxSamples(plan);
    if (samples !== this.appliedSamples) {
      for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
        rt.samples = samples;
        rt.dispose(); // reallocated with the new sample count on next use
      }
      this.appliedSamples = samples;
    }

    const keep = plan.keep;
    const scene = this.scene;
    const camera = this.camera.camera;
    const w = this.width * this.pixelRatio;
    const h = this.height * this.pixelRatio;
    if (keep.ao && !this.aoPass) {
      this.aoPass = new N8AOPass(scene, camera, w, h);
      this.appliedAo = null;
    } else if (!keep.ao && this.aoPass) {
      this.dropPass(this.aoPass);
      this.aoPass = null;
      this.appliedAo = null;
    }
    if (keep.outlines && !this.outlinePass) this.outlinePass = new OutlinePass(scene, camera, { hidden: [this.effectsGroup] });
    else if (!keep.outlines && this.outlinePass) {
      this.dropPass(this.outlinePass);
      this.outlinePass = null;
    }
    if (keep.bloom && !this.bloom) this.bloom = new UnrealBloomPass(new Vector2(w, h), bloomStrengthAt(1), 0.5, bloomThresholdAt(1));
    else if (!keep.bloom && this.bloom) {
      this.dropPass(this.bloom);
      this.bloom = null;
    }
    if (keep.tiltShift && !this.tiltShiftPass) this.tiltShiftPass = new TiltShiftPass();
    else if (!keep.tiltShift && this.tiltShiftPass) {
      this.dropPass(this.tiltShiftPass);
      this.tiltShiftPass = null;
    }
    if (keep.smaa && !this.smaaPass) this.smaaPass = new SMAAPass(w, h);
    else if (!keep.smaa && this.smaaPass) {
      this.dropPass(this.smaaPass);
      this.smaaPass = null;
    }

    // Put new passes into the composer in the fixed chain order (insertPass also sizes them).
    const chain = this.chain();
    chain.forEach((pass, k) => {
      if (composer.passes[k] !== pass) composer.insertPass(pass, k);
    });

    if (this.aoPass && plan.ao && !samePostFxAo(this.appliedAo, plan.ao)) {
      configureAo(this.aoPass, plan.ao);
      this.appliedAo = { ...plan.ao };
    }

    const passes = plan.passes;
    if (this.renderPass) this.renderPass.enabled = passes.render;
    if (this.aoPass) this.aoPass.enabled = passes.ao;
    if (this.outlinePass) this.outlinePass.enabled = passes.outlines;
    // Lines are measured in device pixels: keep them one CSS pixel wide on dense screens.
    if (this.outlinePass) this.outlinePass.thickness = Math.max(1, Math.round(this.pixelRatio));
    if (this.bloom) this.bloom.enabled = passes.bloom;
    if (this.tiltShiftPass) this.tiltShiftPass.enabled = passes.tiltShift;
    if (this.smaaPass) this.smaaPass.enabled = passes.smaa;
    if (this.outputPass) {
      this.outputPass.enabled = true;
      this.outputPass.grade = plan.grade;
      this.outputPass.lut = plan.lut;
    }
  }

  /** Existing passes in chain order: RenderPass / N8AO -> outlines -> bloom -> tilt-shift -> SMAA -> grade + output. */
  private chain(): Pass[] {
    const all = [this.renderPass, this.aoPass, this.outlinePass, this.bloom, this.tiltShiftPass, this.smaaPass, this.outputPass];
    return all.filter((p): p is NonNullable<(typeof all)[number]> => p !== null);
  }

  private dropPass(pass: Pass): void {
    this.composer?.removePass(pass);
    this.disposePass(pass);
  }

  private disposePass(pass: Pass): void {
    if (pass instanceof N8AOPass) disposeN8ao(pass);
    else pass.dispose();
  }

  /** Per-frame values: only plain property and uniform writes, no allocation, no recompiles. */
  private updatePostFx(): void {
    const plan = this.plan;
    const night = this.lighting.night;
    const ao = this.aoPass;
    if (ao && plan.passes.ao) {
      const intensity = aoIntensityAt(plan, night);
      if (Math.abs(intensity - this.aoIntensity) > 1e-3) {
        ao.configuration.intensity = intensity;
        this.aoIntensity = intensity;
      }
    }
    const bloom = this.bloom;
    if (bloom && plan.passes.bloom) {
      const strength = bloomStrengthAt(night);
      // No haze by day: the pass is skipped outright while it would add nothing.
      bloom.enabled = strength >= BLOOM_MIN_STRENGTH;
      bloom.strength = strength;
      bloom.threshold = bloomThresholdAt(night);
    }
  }

  // ------------------------------------------------------------------ materials

  /**
   * Creates a city material (vertex colours, night glow, overlay tint). Materials made
   * here fade automatically in the underground view unless `underground` is set.
   */
  makeMaterial(opts: CityMaterialOptions & { underground?: boolean } = {}): Material {
    const mat = createCityMaterial(this.uniforms, opts);
    if (!opts.underground) this.trackSurfaceMaterial(mat);
    return mat;
  }

  /** Registers a custom surface material so it fades in the underground view. */
  trackSurfaceMaterial(mat: Material): void {
    this.surfaceMaterials.push({ mat, opacity: mat.opacity, transparent: mat.transparent, depthWrite: mat.depthWrite });
  }

  // ------------------------------------------------------------------ view modes

  setUnderground(on: boolean): void {
    if (on === this.underground) return;
    this.underground = on;
    this.undergroundGroup.visible = on;
    this.applyPostFx();
    for (const e of this.surfaceMaterials) {
      e.mat.transparent = on ? true : e.transparent;
      e.mat.opacity = on ? e.opacity * 0.16 : e.opacity;
      e.mat.depthWrite = on ? false : e.depthWrite;
      e.mat.needsUpdate = true;
    }
    for (const fn of this.undergroundListeners) fn(on);
  }
  onUnderground(fn: (on: boolean) => void): void {
    this.undergroundListeners.push(fn);
  }

  // ------------------------------------------------------------------ helpers for slices

  /** Runs every frame before rendering. dt and time are in seconds. Returns an unsubscribe function. */
  onFrame(fn: FrameCallback): () => void {
    this.frameCallbacks.push(fn);
    return () => {
      const k = this.frameCallbacks.indexOf(fn);
      if (k >= 0) this.frameCallbacks.splice(k, 1);
    };
  }

  /** Tile under a viewport pixel, or null. */
  pick(px: number, py: number): PickResult | null {
    const { origin, dir } = this.camera.ray(px, py);
    return pickTile(this.world, origin, dir);
  }

  /** Interpolated terrain height (world Y) at a fractional tile position. */
  heightAt(x: number, z: number): number {
    const world = this.world;
    if (world.size === 0) return 0;
    const fx = Math.max(0, Math.min(world.size - 1e-4, x));
    const fz = Math.max(0, Math.min(world.size - 1e-4, z));
    const tx = Math.floor(fx);
    const tz = Math.floor(fz);
    const u = fx - tx;
    const v = fz - tz;
    const h =
      world.cornerH(tx, tz) * (1 - u) * (1 - v) +
      world.cornerH(tx + 1, tz) * u * (1 - v) +
      world.cornerH(tx, tz + 1) * (1 - u) * v +
      world.cornerH(tx + 1, tz + 1) * u * v;
    return h * HEIGHT_STEP;
  }

  /** World position of the centre of a tile (on the ground, or on the water surface). */
  tileCenter(i: number): Vector3 {
    const world = this.world;
    const x = world.xOf(i) + 0.5;
    const z = world.yOf(i) + 0.5;
    let y = this.heightAt(x, z);
    if (world.isWater(i)) y = Math.max(y, (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP);
    return new Vector3(x, y, z);
  }

  /** Centres the camera on a tile. */
  focusTile(i: number): void {
    const p = this.tileCenter(i);
    this.camera.focus(p.x, p.z, p.y);
  }

  /** Rebuilds all dirty geometry now and renders one frame (screenshots, tests). */
  renderNow(): void {
    this.chunks.flush();
    this.frame(performance.now());
  }

  resetStats(): void {
    this.stats.longFrames = 0;
  }

  // ------------------------------------------------------------------ frame

  private frame(now: number): void {
    const raw = now - this.last;
    this.last = now;
    const dt = Math.min(0.1, Math.max(0, raw / 1000));
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    if (raw > 50 && this.time > 3) this.stats.longFrames++;
    this.fpsAcc += raw;
    this.fpsFrames++;
    if (this.fpsAcc >= 500) {
      this.stats.fps = (this.fpsFrames * 1000) / this.fpsAcc;
      this.stats.frameMs = this.fpsAcc / this.fpsFrames;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }
    const cam = this.camera;
    cam.target.y += (this.heightAt(cam.target.x, cam.target.z) - cam.target.y) * Math.min(1, dt * 6);
    cam.update(dt);
    this.pools.setLod(...nextLods(this.quality, cam.zoom, this.pools.lod));
    this.focus.copy(cam.target);
    this.lighting.update(dt, this.simRate, this.focus, cam.viewRadius, cam);
    for (const fn of [...this.frameCallbacks]) fn(dt, this.time);
    this.chunks.update(this.chunks.pending > 200 ? 14 : 5, cam.target.x, cam.target.z);
    this.overlays.update(dt, now);
    this.structures.update(this.time, cam.zoom);
    this.particles.update(dt, cam.zoom);
    this.highlight.update();
    const renderer = this.renderer;
    if (!renderer) return;
    renderer.info.autoReset = false;
    renderer.info.reset();
    this.updatePostFx();
    this.composer?.render(dt);
    this.stats.drawCalls = renderer.info.render.calls;
    this.stats.triangles = renderer.info.render.triangles;
    this.stats.instances = this.pools.instanceCount;
  }
}

/** Writes the AO settings of a plan to an N8AO pass. Only called when they changed: new modes recompile. */
function configureAo(pass: N8AOPass, ao: PostFxAo): void {
  const c = pass.configuration;
  // GradeOutputPass converts to the output colour space; N8AO must leave the colour linear.
  c.gammaCorrection = false;
  c.screenSpaceRadius = false;
  // Transparent overlays and effects never write depth: skip the per-frame scene traversal that
  // looks for them and the second render of every transparent object.
  pass.autoDetectTransparency = false;
  c.transparencyAware = false;
  pass.setQualityMode(ao.mode);
  c.halfRes = ao.halfRes;
  c.depthAwareUpsampling = ao.depthAwareUpsampling;
  c.aoRadius = ao.radius;
  c.distanceFalloff = ao.distanceFalloff;
  c.intensity = ao.intensity;
}

/** N8AOPass has no dispose of its own: free its render targets, materials and noise texture. */
function disposeN8ao(pass: N8AOPass): void {
  const targets = [
    pass.beautyRenderTarget,
    pass.writeTargetInternal,
    pass.readTargetInternal,
    pass.accumulationRenderTarget,
    pass.depthDownsampleTarget,
    pass.transparencyRenderTargetDWFalse,
    pass.transparencyRenderTargetDWTrue,
  ];
  for (const rt of targets) {
    rt?.depthTexture?.dispose();
    rt?.dispose();
  }
  const quads = [pass.effectShaderQuad, pass.poissonBlurQuad, pass.effectCompositerQuad, pass.accumulationQuad, pass.depthDownsampleQuad, pass.depthCopyPass];
  for (const q of quads) q?.dispose();
  pass.standardDenoiseMaterial?.dispose();
  pass.neuralDenoiseMaterial?.dispose();
  pass.bluenoise?.dispose();
}
