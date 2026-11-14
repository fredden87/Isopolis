/**
 * Moving disaster visuals: the spinning tornado funnel, the cyclone's spiral cloud bands,
 * Mossback (an original colossal moss-covered tortoise, built and animated procedurally) and
 * the markers of dispatched emergency units.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  type Material,
  type Object3D,
} from 'three';
import type { ClientCore } from '@core/client';
import { DISASTERS, GLOW, GeoBuilder, HEIGHT_STEP, MATERIAL, SERVICES, assetUrls, shade, type Emitter } from '@core/render';
import { hash01 } from '@core/tick';
import { DisastersModels, type DisasterActor, type DisasterKind, type DisastersModel } from '../contracts';

/** Built models of this slice (tools/blender/assets/disasters), by file. */
const MODEL_FILES = import.meta.glob('./models/*.glb', { query: '?gz', import: 'default', eager: true });

/**
 * Geometry of a disaster model, or of one of its moving parts (`node`): the crafted one when it
 * is loaded and the model set is `crafted`, otherwise the procedural shape.
 */
function crafted(render: ClientCore['render'], name: string, node: string | undefined, fallback: () => BufferGeometry): BufferGeometry {
  const asset = render.assets.get(`disasters/${name}`);
  if (!asset) return fallback();
  // Actors move over the terrain: no ground plane to bake against. `low` draws the far version.
  return new GeoBuilder({ ground: null, lod: render.quality === 'low' ? 1 : 0 }).asset(asset, node ? { node } : {}).build();
}

/** Swaps a mesh's geometry and frees the old one. */
function setGeometry(mesh: Mesh, geometry: BufferGeometry): void {
  if (mesh.geometry !== geometry) mesh.geometry.dispose();
  mesh.geometry = geometry;
}

interface ActorView {
  root: Object3D;
  /** Places and animates the view; `moving` is the distance covered this frame. */
  update(dt: number, time: number, x: number, y: number, z: number, heading: number, moving: number): void;
  show(on: boolean): void;
}

/** Shortest signed angle from a to b. */
function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ------------------------------------------------------------------ tornado

function makeTornado(client: ClientCore): ActorView {
  const render = client.render;
  const root = new Group();
  root.name = 'tornado';
  const mat = new MeshLambertMaterial({ color: DISASTERS.tornado, transparent: true, opacity: 0.5, side: DoubleSide, depthWrite: false });
  const dark = new MeshLambertMaterial({ color: DISASTERS.tornadoDark, transparent: true, opacity: 0.42, side: DoubleSide, depthWrite: false });
  render.trackSurfaceMaterial(mat);
  render.trackSurfaceMaterial(dark);
  const rings: Mesh[] = [];
  const n = 9;
  for (let k = 0; k < n; k++) {
    const t0 = k / n;
    const t1 = (k + 1) / n;
    const r0 = 0.16 + Math.pow(t0, 1.7) * 1.9;
    const r1 = 0.16 + Math.pow(t1, 1.7) * 1.9;
    const h = 5.6 / n;
    const geo = new CylinderGeometry(r1, r0, h * 1.05, 14, 1, true);
    const ring = new Mesh(geo, k % 2 === 0 ? mat : dark);
    ring.position.y = h * (k + 0.5);
    root.add(ring);
    rings.push(ring);
  }
  // Cloud base at the top of the funnel.
  const cloud = new Mesh(new CylinderGeometry(3.2, 2.2, 0.6, 18, 1, false), dark);
  cloud.position.y = 5.9;
  root.add(cloud);
  root.visible = false;
  render.surfaceGroup.add(root);
  let dust: Emitter | null = null;
  let debris: Emitter | null = null;
  return {
    root,
    show(on) {
      root.visible = on;
      if (on && !dust) {
        dust = render.particles.addEmitter({ x: 0, y: 0, z: 0, kind: 'dust', rate: 38, radius: 1.0 });
        debris = render.particles.addEmitter({ x: 0, y: 0, z: 0, kind: 'darkSmoke', rate: 7, radius: 0.6 });
      } else if (!on && dust) {
        render.particles.removeEmitter(dust);
        if (debris) render.particles.removeEmitter(debris);
        dust = null;
        debris = null;
      }
    },
    update(_dt, time, x, y, z) {
      root.position.set(x, y, z);
      rings.forEach((ring, k) => {
        ring.rotation.y = time * (6 - k * 0.35);
        ring.position.x = Math.sin(time * 2.1 + k * 0.7) * 0.06 * k;
        ring.position.z = Math.cos(time * 1.7 + k * 0.5) * 0.05 * k;
      });
      cloud.rotation.y = time * 0.8;
      if (dust) {
        dust.x = x;
        dust.y = y + 0.1;
        dust.z = z;
      }
      if (debris) {
        debris.x = x;
        debris.y = y + 0.6;
        debris.z = z;
      }
    },
  };
}

// ------------------------------------------------------------------ cyclone

function spiralGeometry(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const arms = 4;
  const segs = 28;
  for (let a = 0; a < arms; a++) {
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const r0 = 0.8 + t0 * 7.5;
      const r1 = 0.8 + t1 * 7.5;
      const th0 = (a / arms) * Math.PI * 2 + t0 * 3.4;
      const th1 = (a / arms) * Math.PI * 2 + t1 * 3.4;
      const w0 = 0.5 + t0 * 1.6;
      const w1 = 0.5 + t1 * 1.6;
      const y0 = 3.2 - t0 * 0.8;
      const y1 = 3.2 - t1 * 0.8;
      const p = (r: number, th: number, y: number): [number, number, number] => [Math.cos(th) * r, y, Math.sin(th) * r];
      const a0 = p(r0 - w0 / 2, th0, y0);
      const b0 = p(r0 + w0 / 2, th0, y0);
      const a1 = p(r1 - w1 / 2, th1, y1);
      const b1 = p(r1 + w1 / 2, th1, y1);
      pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
      const c0 = 0.95 - t0 * 0.35;
      const c1 = 0.95 - t1 * 0.35;
      col.push(c0, c0, c0 + 0.02, c0, c0, c0 + 0.02, c1, c1, c1 + 0.02, c0, c0, c0 + 0.02, c1, c1, c1 + 0.02, c1, c1, c1 + 0.02);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeVertexNormals();
  return g;
}

function makeCyclone(client: ClientCore): ActorView {
  const render = client.render;
  const root = new Group();
  root.name = 'cyclone';
  const mat = new MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.62, side: DoubleSide, depthWrite: false });
  render.trackSurfaceMaterial(mat);
  const bands = new Mesh(spiralGeometry(), mat);
  const upper = new Mesh(spiralGeometry(), mat);
  upper.position.y = 0.5;
  upper.scale.set(0.8, 1, 0.8);
  const eyeWall = new Mesh(new CylinderGeometry(1.1, 0.7, 3.2, 16, 1, true), mat);
  eyeWall.position.y = 1.6;
  root.add(bands, upper, eyeWall);
  root.visible = false;
  render.surfaceGroup.add(root);
  let rain: Emitter | null = null;
  let mist: Emitter | null = null;
  return {
    root,
    show(on) {
      root.visible = on;
      if (on && !rain) {
        rain = render.particles.addEmitter({ x: 0, y: 3, z: 0, kind: 'spray', rate: 70, radius: 6 });
        mist = render.particles.addEmitter({ x: 0, y: 2.5, z: 0, kind: 'steam', rate: 10, radius: 5 });
      } else if (!on && rain) {
        render.particles.removeEmitter(rain);
        if (mist) render.particles.removeEmitter(mist);
        rain = null;
        mist = null;
      }
    },
    update(_dt, time, x, y, z) {
      root.position.set(x, y, z);
      bands.rotation.y = -time * 0.9;
      upper.rotation.y = -time * 1.3;
      eyeWall.rotation.y = -time * 2;
      if (rain) {
        rain.x = x;
        rain.y = y + 3;
        rain.z = z;
      }
      if (mist) {
        mist.x = x;
        mist.y = y + 2.4;
        mist.z = z;
      }
    },
  };
}

// ------------------------------------------------------------------ Mossback

const SHELL = DISASTERS.mossback.shell;
const SHELL_DARK = DISASTERS.mossback.shellDark;
const MOSS = DISASTERS.mossback.moss;
const SKIN = DISASTERS.mossback.skin;
const BELLY = DISASTERS.mossback.belly;

function shellGeometry(): BufferGeometry {
  const g = new GeoBuilder();
  // Plastron and rim.
  g.cylinder(0, 0.35, 0, 1.55, 0.16, BELLY, { segments: 12 });
  g.cylinder(0, 0.5, 0, 1.72, 0.12, SHELL_DARK, { segments: 12, rTop: 1.66 });
  // Domed carapace from stacked frustums.
  const tiers: Array<[number, number, number, number]> = [
    [0.62, 1.66, 1.52, 0.34],
    [0.96, 1.52, 1.22, 0.3],
    [1.26, 1.22, 0.74, 0.24],
    [1.5, 0.74, 0, 0.16],
  ];
  tiers.forEach(([y, r, rTop, h], k) => g.cylinder(0, y, 0, r, h, shade(SHELL, 1 + k * 0.05), { segments: 12, rTop, cap: shade(SHELL, 1.1) }));
  // Scute ridges along the spine.
  for (let k = -2; k <= 2; k++) g.pyramid(k * 0.42, 1.38 - Math.abs(k) * 0.12, 0, 0.36, 0.22, 0.3, SHELL_DARK);
  // Moss cushions, ferns and a small sapling growing on the shell.
  for (let k = 0; k < 26; k++) {
    const th = hash01(k, 1, 77) * Math.PI * 2;
    const ph = 0.25 + hash01(k, 2, 77) * 1.05;
    const rr = Math.sin(ph) * 1.55;
    const yy = 0.62 + Math.cos(ph) * 1.0;
    const s = 0.16 + hash01(k, 3, 77) * 0.2;
    const col = MOSS[k % MOSS.length]!;
    if (k % 3 === 0) g.pyramid(Math.cos(th) * rr, yy, Math.sin(th) * rr, s * 1.4, s * 1.6, s * 1.4, col);
    else g.cylinder(Math.cos(th) * rr, yy, Math.sin(th) * rr, s, s * 0.5, col, { segments: 5, rTop: s * 0.55 });
  }
  g.cylinder(0.2, 1.62, 0.15, 0.04, 0.45, DISASTERS.mossback.trunk, { segments: 4 });
  g.cylinder(0.2, 1.95, 0.15, 0.3, 0.42, DISASTERS.mossback.leaf, { segments: 6, rTop: 0 });
  // Tail.
  g.cylinder(-1.75, 0.45, 0, 0.16, 0.18, SKIN, { segments: 5, rTop: 0.05 });
  return g.build();
}

function headGeometry(): BufferGeometry {
  const g = new GeoBuilder();
  g.boxC(0.3, -0.2, 0, 0.6, 0.42, 0.5, SKIN);
  g.boxC(0.72, -0.22, 0, 0.5, 0.5, 0.56, shade(SKIN, 1.06), { top: shade(SKIN, 1.15) });
  g.boxC(1.02, -0.18, 0, 0.18, 0.3, 0.46, shade(SKIN, 0.9));
  // Glowing amber eyes (they light up at night) and a beak.
  g.box(0.84, 0.08, 0.27, 0.12, 0.1, 0.03, DISASTERS.mossback.eye, { glow: DISASTERS.mossback.eyeGlow });
  g.box(0.84, 0.08, -0.3, 0.12, 0.1, 0.03, DISASTERS.mossback.eye, { glow: DISASTERS.mossback.eyeGlow });
  g.pyramid(1.16, -0.18, 0, 0.14, 0.12, 0.3, DISASTERS.mossback.beak);
  // A tuft of moss on the head.
  g.cylinder(0.7, 0.27, 0, 0.14, 0.08, MOSS[1]!, { segments: 5, rTop: 0.06 });
  return g.build();
}

function legGeometry(): BufferGeometry {
  const g = new GeoBuilder();
  g.cylinder(0, -0.62, 0, 0.3, 0.62, SKIN, { segments: 7, rTop: 0.34 });
  for (let k = -1; k <= 1; k++) g.pyramid(0.24, -0.62, k * 0.14, 0.12, 0.08, 0.1, DISASTERS.mossback.claw);
  return g.build();
}

function makeMossback(client: ClientCore): ActorView {
  const render = client.render;
  const material: Material = render.makeMaterial();
  const root = new Group();
  root.name = 'mossback';
  const body = new Group();
  root.add(body);
  const shell = new Mesh(crafted(render, 'mossback', undefined, shellGeometry), material);
  shell.castShadow = true;
  body.add(shell);
  const head = new Mesh(crafted(render, 'mossback', 'head', headGeometry), material);
  head.position.set(1.6, 0.72, 0);
  head.castShadow = true;
  body.add(head);
  let legGeo = crafted(render, 'mossback', 'leg', legGeometry);
  const legMeshes: Mesh[] = [];
  const legs: Array<{ pivot: Group; phase: number }> = [];
  for (const [lx, lz, phase] of [
    [0.95, 0.95, 0],
    [-0.95, -0.95, 0],
    [0.95, -0.95, Math.PI],
    [-0.95, 0.95, Math.PI],
  ] as const) {
    const pivot = new Group();
    pivot.position.set(lx, 0.62, lz);
    const leg = new Mesh(legGeo, material);
    leg.castShadow = true;
    legMeshes.push(leg);
    pivot.add(leg);
    body.add(pivot);
    legs.push({ pivot, phase });
  }
  root.scale.setScalar(1.35);
  root.visible = false;
  render.surfaceGroup.add(root);
  // The crafted parts arrive after start-up, and the model set and the preset can change.
  const rebuild = (): void => {
    setGeometry(shell, crafted(render, 'mossback', undefined, shellGeometry));
    setGeometry(head, crafted(render, 'mossback', 'head', headGeometry));
    legGeo.dispose();
    legGeo = crafted(render, 'mossback', 'leg', legGeometry);
    for (const leg of legMeshes) leg.geometry = legGeo;
  };
  render.assets.onChange(rebuild);
  render.onQuality(rebuild);
  let gait = 0;
  let stepAcc = 0;
  return {
    root,
    show(on) {
      root.visible = on;
    },
    update(dt, time, x, y, z, heading, moving) {
      root.position.set(x, y, z);
      root.rotation.y = -heading;
      gait += moving * 7;
      for (const l of legs) l.pivot.rotation.z = Math.sin(gait + l.phase) * 0.42;
      body.position.y = Math.abs(Math.sin(gait)) * 0.06;
      body.rotation.x = Math.sin(gait) * 0.03;
      head.rotation.y = Math.sin(time * 0.7) * 0.35;
      head.rotation.z = Math.sin(time * 1.3) * 0.08;
      // Heavy footfalls: dust and a faint tremor.
      stepAcc += moving;
      if (stepAcc > 0.45) {
        stepAcc = 0;
        const fx = x + Math.cos(heading) * 1.2;
        const fz = z + Math.sin(heading) * 1.2;
        render.particles.burst('dust', fx, y + 0.05, fz, 10, 1.2);
        render.camera.shake(0.04, 0.25);
        client.audio.play('stomp');
      }
      void dt;
    },
  };
}

// ------------------------------------------------------------------ emergency units

function vehicle(unit: 'fire' | 'police'): BufferGeometry {
  const g = new GeoBuilder();
  if (unit === 'fire') {
    g.boxC(0, 0.04, 0, 0.56, 0.2, 0.26, SERVICES.fire.red, { top: SERVICES.fire.redTop });
    g.boxC(0.2, 0.24, 0, 0.16, 0.1, 0.24, SERVICES.fire.red, { glow: GLOW.warm });
    g.boxC(-0.08, 0.25, 0, 0.36, 0.03, 0.08, DISASTERS.ladder);
  } else {
    g.boxC(0, 0.04, 0, 0.46, 0.14, 0.24, SERVICES.police.car);
    g.boxC(0, 0.06, 0, 0.47, 0.05, 0.25, SERVICES.police.carStripe);
    g.boxC(-0.02, 0.18, 0, 0.24, 0.1, 0.22, SERVICES.police.carCabin, { glow: DISASTERS.windscreenGlow });
  }
  for (const [wx, wz] of [
    [0.16, 0.13],
    [-0.16, 0.13],
    [0.16, -0.13],
    [-0.16, -0.13],
  ] as const) {
    g.boxC(wx, 0, wz, 0.1, 0.08, 0.04, MATERIAL.tyre);
  }
  return g.build();
}

function makeUnits(client: ClientCore): (units: DisastersModel['units'], dt: number, time: number) => void {
  const render = client.render;
  const material = render.makeMaterial();
  const build = (): Record<'fire' | 'police', BufferGeometry> => ({
    fire: crafted(render, 'fireEngine', undefined, () => vehicle('fire')),
    police: crafted(render, 'policeCar', undefined, () => vehicle('police')),
  });
  let geos = build();
  const cars: Array<{ unit: 'fire' | 'police'; mesh: Mesh }> = [];
  const rebuild = (): void => {
    const old = geos;
    geos = build();
    for (const c of cars) c.mesh.geometry = geos[c.unit];
    old.fire.dispose();
    old.police.dispose();
  };
  render.assets.onChange(rebuild);
  render.onQuality(rebuild);
  const beaconMat = {
    fire: new MeshBasicMaterial({ color: DISASTERS.fireBeacon, transparent: true, blending: AdditiveBlending, depthWrite: false }),
    police: new MeshBasicMaterial({ color: DISASTERS.policeBeacon, transparent: true, blending: AdditiveBlending, depthWrite: false }),
  };
  const ringMat = {
    fire: new MeshBasicMaterial({ color: DISASTERS.fireHalo, transparent: true, opacity: 0.55, side: DoubleSide, depthWrite: false }),
    police: new MeshBasicMaterial({ color: DISASTERS.policeHalo, transparent: true, opacity: 0.55, side: DoubleSide, depthWrite: false }),
  };
  const ringGeo = new RingGeometry(0.9, 1.05, 32);
  const beaconGeo = new CylinderGeometry(0.06, 0.06, 0.06, 6);
  const group = new Group();
  group.name = 'emergency-units';
  render.effectsGroup.add(group);
  let views: Array<{ unit: 'fire' | 'police'; tile: number; root: Group; beacon: Mesh; ring: Mesh }> = [];
  return (units, _dt, time) => {
    const same = views.length === units.length && views.every((v, k) => v.unit === units[k]!.unit && v.tile === units[k]!.tile);
    if (!same) {
      for (const v of views) group.remove(v.root);
      cars.length = 0;
      views = units.map((u, k) => {
        const root = new Group();
        const c = render.tileCenter(u.tile);
        root.position.set(c.x + (k % 2) * 0.3 - 0.15, c.y, c.z + ((k >> 1) % 2) * 0.3 - 0.15);
        root.rotation.y = hash01(u.tile, k, 5) * Math.PI * 2;
        const car = new Mesh(geos[u.unit], material);
        cars.push({ unit: u.unit, mesh: car });
        const beacon = new Mesh(beaconGeo, beaconMat[u.unit]);
        beacon.position.set(u.unit === 'fire' ? 0.2 : -0.02, u.unit === 'fire' ? 0.37 : 0.31, 0);
        const ring = new Mesh(ringGeo, ringMat[u.unit]);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.04;
        root.add(car, beacon, ring);
        group.add(root);
        return { unit: u.unit, tile: u.tile, root, beacon, ring };
      });
    }
    for (const v of views) {
      v.beacon.visible = Math.floor(time * 4 + v.tile) % 2 === 0;
      const s = (v.unit === 'fire' ? 2 : 3) * (0.85 + 0.15 * Math.sin(time * 3));
      v.ring.scale.set(s, s, 1);
    }
  };
}

// ------------------------------------------------------------------ wiring

/** Draws the moving disasters and the dispatched units from the disasters read model. */
export function registerActors(client: ClientCore): void {
  const { render, world, sim } = client;
  const views: Partial<Record<DisasterKind, ActorView>> = {
    tornado: makeTornado(client),
    cyclone: makeCyclone(client),
    mossback: makeMossback(client),
  };
  const shown = new Map<DisasterKind, { x: number; y: number; heading: number; target: DisasterActor }>();
  let units: DisastersModel['units'] = [];
  const syncUnits = makeUnits(client);
  // Mossback and the emergency vehicles are rare: their models load in the background.
  render.assets.register({ id: 'disasters.actors', urls: assetUrls('disasters', MODEL_FILES) });

  sim.models.on(DisastersModels.State, (m) => {
    units = m.units;
    const present = new Set<DisasterKind>();
    for (const a of m.actors) {
      const view = views[a.kind];
      if (!view) continue;
      present.add(a.kind);
      const cur = shown.get(a.kind);
      if (!cur || Math.hypot(cur.x - a.x, cur.y - a.y) > 8) {
        shown.set(a.kind, { x: a.x, y: a.y, heading: a.heading, target: a });
        view.show(true);
      } else {
        cur.target = a;
      }
    }
    for (const kind of [...shown.keys()]) {
      if (present.has(kind)) continue;
      shown.delete(kind);
      views[kind]?.show(false);
    }
  });
  world.onReset(() => {
    // Emitters were dropped by the renderer; views re-create theirs when shown again.
    for (const kind of [...shown.keys()]) views[kind]?.show(false);
    shown.clear();
  });

  const surfaceY = (x: number, z: number): number => {
    let y = render.heightAt(x, z);
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (world.inBounds(tx, tz)) {
      const i = world.idx(tx, tz);
      if (world.isWater(i)) y = Math.max(y, (world.waterLevel.data[i] ?? 0) * HEIGHT_STEP);
    }
    return y;
  };

  render.onFrame((dt, time) => {
    for (const [kind, s] of shown) {
      const view = views[kind];
      if (!view) continue;
      const k = Math.min(1, dt * 3.2);
      const nx = s.x + (s.target.x - s.x) * k;
      const ny = s.y + (s.target.y - s.y) * k;
      const moved = Math.hypot(nx - s.x, ny - s.y);
      s.x = nx;
      s.y = ny;
      s.heading += angleDelta(s.heading, s.target.heading) * k;
      let y = surfaceY(s.x, s.y);
      if (kind === 'mossback') {
        const tx = Math.floor(s.x);
        const tz = Math.floor(s.y);
        const wet = world.inBounds(tx, tz) && world.isWater(world.idx(tx, tz));
        y = wet ? y - 0.55 : y;
      }
      view.update(dt, time, s.x, y, s.y, s.heading, moved);
    }
    syncUnits(units, dt, time);
  });
}
