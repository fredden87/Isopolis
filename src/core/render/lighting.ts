/** Sun, sky and the day/night cycle. */
import { Color, DirectionalLight, HemisphereLight, Scene, Vector3 } from 'three';
import type { SharedUniforms } from './materials';

const DAY_SKY = new Color(0x9fd0ee);
const DUSK_SKY = new Color(0xe9a36b);
const NIGHT_SKY = new Color(0x0c1424);
const SUN_DAY = new Color(0xfff2dc);
const SUN_DUSK = new Color(0xffb070);
const MOON = new Color(0x8fa8ff);

export class Lighting {
  readonly sun = new DirectionalLight(0xffffff, 2.4);
  readonly hemi = new HemisphereLight(0xcfe6ff, 0x6a5f4b, 0.9);
  /** 0..1 through the day: 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  timeOfDay = 0.42;
  /** When false the scene stays at a fixed mid-morning light. */
  cycle = true;
  private sky = new Color();
  private readonly dir = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly uniforms: SharedUniforms,
  ) {
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.035;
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

  /**
   * Advances the cycle and positions the sun.
   * @param simRate months of simulated time per real second (0 when paused)
   */
  update(dt: number, simRate: number, focus: Vector3, viewRadius: number): void {
    if (this.cycle) {
      // A full day takes between 40 s (slow speeds) and 3 minutes; it pauses with the simulation.
      const rate = simRate <= 0 ? 0 : Math.min(1 / 40, Math.max(1 / 180, simRate / 12));
      this.timeOfDay = (this.timeOfDay + dt * rate) % 1;
    } else {
      this.timeOfDay = 0.42;
    }
    const t = this.timeOfDay;
    const elevation = Math.sin((t - 0.25) * Math.PI * 2); // -1 midnight .. 1 noon
    const day = Math.max(0, Math.min(1, (elevation + 0.12) / 0.3));
    const night = 1 - day;
    this.uniforms.uNight.value = night * night * (3 - 2 * night);
    const dusk = Math.max(0, 1 - Math.abs(elevation) / 0.28) * (elevation > -0.2 ? 1 : 0);

    // The sun travels across the side of the default view, so shadows fall where they can be seen.
    const azimuth = 2.55 + (t - 0.5) * 1.5;
    const el = Math.max(0.3, Math.abs(elevation)) * 0.82;
    this.dir.set(Math.cos(azimuth) * Math.cos(el), Math.sin(el), Math.sin(azimuth) * Math.cos(el)).normalize();
    this.sun.position.copy(focus).addScaledVector(this.dir, 260);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();

    if (day > 0.02) {
      this.sun.color.copy(SUN_DAY).lerp(SUN_DUSK, dusk * 0.8);
      this.sun.intensity = 0.5 + 1.75 * day;
    } else {
      this.sun.color.copy(MOON);
      this.sun.intensity = 0.55;
    }
    this.hemi.intensity = 0.36 + 0.86 * day;
    this.hemi.color.setHex(0xcfe6ff).lerp(MOON, night * 0.7);
    this.sky.copy(NIGHT_SKY).lerp(DAY_SKY, day).lerp(DUSK_SKY, dusk * 0.45 * (1 - night * 0.5));

    const cam = this.sun.shadow.camera;
    const r = Math.max(12, viewRadius * 1.15);
    if (cam.right !== r) {
      cam.left = -r;
      cam.right = r;
      cam.top = r;
      cam.bottom = -r;
      cam.near = 20;
      cam.far = 600;
      cam.updateProjectionMatrix();
    }
  }
}
