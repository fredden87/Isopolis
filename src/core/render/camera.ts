/** Isometric orthographic camera rig: four animated rotations, zoom levels, panning, shake. */
import { OrthographicCamera, Vector3 } from 'three';
import { CAMERA_ELEVATION, ZOOM_LEVELS, ZOOM_MAX, ZOOM_MIN } from './constants';

const DIST = 600;

export class IsoCamera {
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 2000);
  /** Point on the ground the camera looks at. */
  readonly target = new Vector3(32, 0, 32);
  /** 0..3: number of 90 degree steps the view is rotated. */
  rotation = 0;
  /** Pixels per world unit (animated towards zoomTarget). */
  zoom: number = ZOOM_LEVELS[1];
  private zoomTarget: number = ZOOM_LEVELS[1];
  private yaw = Math.PI / 4;
  private yawTarget = Math.PI / 4;
  private width = 1;
  private height = 1;
  private shakeTime = 0;
  private shakeTotal = 0;
  private shakeAmp = 0;
  private bounds = 64;
  private listeners: Array<() => void> = [];
  private focusTo: Vector3 | null = null;

  /** Subscribes to any view change (pan, zoom, rotation). */
  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }
  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.changed();
  }
  setBounds(size: number): void {
    this.bounds = size;
  }

  /** Rotates the view by 90 degree steps (animated). */
  rotate(steps: number): void {
    this.rotation = (((this.rotation + steps) % 4) + 4) % 4;
    this.yawTarget += (steps * Math.PI) / 2;
    this.changed();
  }

  /** Steps to the next fixed zoom level (dir = +1 in, -1 out). */
  zoomStep(dir: number): void {
    let k = 0;
    let best = Infinity;
    ZOOM_LEVELS.forEach((z, idx) => {
      const d = Math.abs(Math.log(z / this.zoomTarget));
      if (d < best) {
        best = d;
        k = idx;
      }
    });
    k = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, k + (dir > 0 ? 1 : -1)));
    this.zoomTarget = ZOOM_LEVELS[k] ?? ZOOM_LEVELS[1];
    this.changed();
  }
  /** Index of the nearest fixed zoom level (0 = far, 2 = close). */
  get zoomLevel(): number {
    let k = 0;
    let best = Infinity;
    ZOOM_LEVELS.forEach((z, idx) => {
      const d = Math.abs(Math.log(z / this.zoomTarget));
      if (d < best) {
        best = d;
        k = idx;
      }
    });
    return k;
  }
  /** Smooth zoom by a factor. */
  zoomBy(factor: number): void {
    this.zoomTarget = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoomTarget * factor));
    this.changed();
  }
  setZoom(pixelsPerUnit: number, instant = false): void {
    this.zoomTarget = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pixelsPerUnit));
    if (instant) this.zoom = this.zoomTarget;
    this.changed();
  }

  /** Pans by screen pixels (drag or keys). */
  pan(dxPixels: number, dyPixels: number): void {
    const s = 1 / this.zoom;
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    // Screen-up on the ground plane, stretched by the camera elevation.
    const k = 1 / Math.sin(CAMERA_ELEVATION);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.target.x += (-dxPixels * rx + dyPixels * fx * k) * s;
    this.target.z += (-dxPixels * rz + dyPixels * fz * k) * s;
    this.focusTo = null;
    this.clampTarget();
    this.changed();
  }

  /** Moves the view to a world position (animated unless instant). */
  focus(x: number, z: number, y = 0, instant = false): void {
    const to = new Vector3(x, y, z);
    if (instant) {
      this.target.copy(to);
      this.focusTo = null;
    } else {
      this.focusTo = to;
    }
    this.clampTarget();
    this.changed();
  }

  /** Earthquake-style shake. amplitude in world units, duration in seconds. */
  shake(amplitude: number, duration: number): void {
    this.shakeAmp = amplitude;
    this.shakeTime = duration;
    this.shakeTotal = duration;
  }

  private clampTarget(): void {
    const b = this.bounds;
    this.target.x = Math.max(-4, Math.min(b + 4, this.target.x));
    this.target.z = Math.max(-4, Math.min(b + 4, this.target.z));
  }

  /** True while a rotation or zoom animation is running. */
  get animating(): boolean {
    return Math.abs(this.yaw - this.yawTarget) > 1e-4 || Math.abs(this.zoom - this.zoomTarget) > 1e-3 || this.focusTo !== null;
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 12);
    if (Math.abs(this.yawTarget - this.yaw) > 1e-4) {
      this.yaw += (this.yawTarget - this.yaw) * k;
      this.changed();
    } else this.yaw = this.yawTarget;
    if (Math.abs(this.zoomTarget - this.zoom) > 1e-3) {
      this.zoom += (this.zoomTarget - this.zoom) * k;
      this.changed();
    } else this.zoom = this.zoomTarget;
    if (this.focusTo) {
      this.target.lerp(this.focusTo, 1 - Math.exp(-dt * 8));
      if (this.target.distanceToSquared(this.focusTo) < 0.01) {
        this.target.copy(this.focusTo);
        this.focusTo = null;
      }
      this.changed();
    }
    const cam = this.camera;
    const hw = this.width / (2 * this.zoom);
    const hh = this.height / (2 * this.zoom);
    cam.left = -hw;
    cam.right = hw;
    cam.top = hh;
    cam.bottom = -hh;
    const ce = Math.cos(CAMERA_ELEVATION);
    const se = Math.sin(CAMERA_ELEVATION);
    let tx = this.target.x;
    let ty = this.target.y;
    let tz = this.target.z;
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const a = this.shakeAmp * Math.max(0, this.shakeTime / this.shakeTotal);
      tx += (Math.random() - 0.5) * a;
      ty += (Math.random() - 0.5) * a;
      tz += (Math.random() - 0.5) * a;
    }
    cam.position.set(tx + Math.sin(this.yaw) * ce * DIST, ty + se * DIST, tz + Math.cos(this.yaw) * ce * DIST);
    cam.up.set(0, 1, 0);
    cam.lookAt(tx, ty, tz);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /** Half extents of the visible ground area in world units (for shadow fitting and culling). */
  get viewRadius(): number {
    return Math.hypot(this.width, this.height / Math.sin(CAMERA_ELEVATION)) / (2 * this.zoom);
  }

  /** Current view yaw in radians (animated). */
  get yawAngle(): number {
    return this.yaw;
  }

  /** World-space ray through a viewport pixel (origin far above the scene). */
  ray(px: number, py: number): { origin: Vector3; dir: Vector3 } {
    const cam = this.camera;
    const ndcX = (px / this.width) * 2 - 1;
    const ndcY = -(py / this.height) * 2 + 1;
    const origin = new Vector3(ndcX, ndcY, -1).unproject(cam);
    const dir = new Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
    return { origin, dir };
  }

  /** Projects a world position to viewport pixels. */
  project(v: Vector3): { x: number; y: number } {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height };
  }
}
