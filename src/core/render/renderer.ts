/**
 * RenderCore: the Three.js scene and frame loop. Slices plug into it through chunk
 * layers, structure views, instance pools, overlays, particles and frame callbacks.
 */
import {
  ACESFilmicToneMapping,
  Group,
  PCFSoftShadowMap,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { ClientWorld } from '../client/clientWorld';
import type { Quality } from '../client/settings';
import { IsoCamera } from './camera';
import { ChunkManager } from './chunks';
import { HEIGHT_STEP } from './constants';
import { Highlight } from './highlight';
import { InstancePools } from './instances';
import { Lighting } from './lighting';
import { createCityMaterial, createSharedUniforms, type CityMaterialOptions, type SharedUniforms } from './materials';
import { OverlayManager } from './overlays';
import { Particles } from './particles';
import { pickTile, type PickResult } from './picking';
import { StructureViews } from './structureViews';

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

export class RenderCore {
  readonly scene = new Scene();
  readonly camera = new IsoCamera();
  readonly uniforms: SharedUniforms = createSharedUniforms();
  readonly chunks: ChunkManager;
  readonly pools: InstancePools;
  readonly structures: StructureViews;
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
  underground = false;
  /** Months of simulated time per real second; drives the day/night cycle. Set by the app shell. */
  simRate = 0;

  private renderer: WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private frameCallbacks: FrameCallback[] = [];
  private surfaceMaterials: Array<{ mat: Material; opacity: number; transparent: boolean; depthWrite: boolean }> = [];
  private undergroundListeners: Array<(on: boolean) => void> = [];
  private width = 1;
  private height = 1;
  private last = 0;
  private time = 0;
  private running = false;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private raf = 0;
  private readonly focus = new Vector3();

  constructor(readonly world: ClientWorld) {
    this.cityMaterial = this.makeMaterial();
    const shadows = (): boolean => this.quality !== 'low';
    this.chunks = new ChunkManager(world, this.cityMaterial, shadows);
    this.pools = new InstancePools(this.cityMaterial, shadows);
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
      if (reason !== 'init' || this.camera.target.x === 32) {
        const c = world.size / 2;
        this.camera.focus(c, c, this.heightAt(c, c), true);
      }
    });
  }

  // ------------------------------------------------------------------ setup

  /** Creates the WebGL renderer on a canvas and starts the frame loop. */
  attach(canvas: HTMLCanvasElement): void {
    const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer = renderer;
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(this.scene, this.camera.camera));
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.55, 0.5, 0.82);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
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
    this.renderer?.dispose();
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.setViewport(this.width, this.height);
    const pr = Math.min(pixelRatio, this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.5 : 1);
    this.renderer?.setPixelRatio(pr);
    this.renderer?.setSize(this.width, this.height, false);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(this.width, this.height);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.applyQuality();
  }
  setBloom(on: boolean): void {
    this.bloomEnabled = on;
    this.applyQuality();
  }
  setDayNight(on: boolean): void {
    this.lighting.cycle = on;
  }

  private applyQuality(): void {
    const q = this.quality;
    this.lighting.setShadows(q !== 'low', q === 'high' ? 4096 : 2048);
    if (this.renderer) this.renderer.shadowMap.enabled = q !== 'low';
    if (this.bloom) this.bloom.enabled = this.bloomEnabled && q !== 'low';
    this.chunks.refreshShadows();
    this.pools.refreshShadows();
    for (const fn of this.qualityListeners) fn(q);
  }
  private qualityListeners: Array<(q: Quality) => void> = [];
  /** Subscribes to quality changes (slices lower their instance detail on `low`). */
  onQuality(fn: (q: Quality) => void): void {
    this.qualityListeners.push(fn);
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
    this.focus.copy(cam.target);
    this.lighting.update(dt, this.simRate, this.focus, cam.viewRadius);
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
    if (this.composer && this.bloom?.enabled) this.composer.render(dt);
    else renderer.render(this.scene, cam.camera);
    this.stats.drawCalls = renderer.info.render.calls;
    this.stats.triangles = renderer.info.render.triangles;
    this.stats.instances = this.pools.instanceCount;
  }
}
