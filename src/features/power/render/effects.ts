/**
 * Living details of power plants: smoke and steam particles, turning wind rotors and
 * the pulsing orbital beam. Kept in sync with the structure mirror.
 */
import type { ClientCore } from '@core/client';
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, type Structure } from '@core/grid';
import { GeoBuilder, POWER, anchorPoints, anchoredEffects, type Emitter, type MeshAsset } from '@core/render';
import { AdditiveBlending, CylinderGeometry, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { PLANT_KEYS } from '../contracts';
import { buildRotor, facingWater, PLANT_EFFECTS, type EffectSpec } from './models';
import { rotateOffset } from './shapes';

interface Live {
  emitters: Emitter[];
  rotor: number;
  beam: Mesh | null;
  hub: Vector3 | null;
  phase: number;
}

/** Name of the crafted model of a plant: `power/<name>`. */
export function plantAsset(key: string): string {
  return `power/${key.slice('power.'.length)}`;
}

/**
 * Where a plant's effects sit, in model space. A crafted model carries anchors named after the
 * effect kinds (its chimney tops and nozzles); each replaces the hand-typed position of the
 * procedural model, keeping that effect's rate and radius.
 */
export function plantEffects(key: string, asset: MeshAsset | null): EffectSpec[] {
  return anchoredEffects(PLANT_EFFECTS[key] ?? [], asset);
}

export function plantWorks(s: Structure): boolean {
  return (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;
}

export function registerPlantEffects(client: ClientCore): void {
  const { render, world } = client;
  const live = new Map<number, Live>();
  const rotorPool = render.pools.get(
    'power.rotor',
    (lod) => {
      // The rotor is placed on top of its tower: no ground plane to darken it.
      const g = new GeoBuilder({ ground: null, lod });
      const asset = render.assets.get(plantAsset(PLANT_KEYS.wind));
      if (asset?.nodes['rotor']) g.asset(asset, { node: 'rotor' });
      else buildRotor(g);
      return g.build();
    },
    { castShadow: false, hero: true },
  );
  const beamGeometry = new CylinderGeometry(0.1, 0.22, 26, 12, 1, true);
  beamGeometry.translate(0, 13, 0);
  const beamMaterial = new MeshBasicMaterial({ color: POWER.beam, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false });
  const m = new Matrix4();
  const q = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const axisX = new Vector3(1, 0, 0);

  const drop = (id: number): void => {
    const l = live.get(id);
    if (!l) return;
    for (const e of l.emitters) render.particles.removeEmitter(e);
    if (l.rotor) rotorPool.remove(l.rotor);
    if (l.beam) {
      l.beam.parent?.remove(l.beam);
    }
    live.delete(id);
  };

  const attach = (s: Structure): void => {
    drop(s.id);
    if (!s.key.startsWith('power.')) return;
    const on = plantWorks(s);
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    const l: Live = { emitters: [], rotor: 0, beam: null, hub: null, phase: (s.id * 1.618) % (Math.PI * 2) };
    const asset = render.assets.get(plantAsset(s.key));
    if (on) {
      const rot = s.key === PLANT_KEYS.hydro ? facingWater(world, s) : 0;
      for (const fx of plantEffects(s.key, asset)) {
        const [ox, oz] = rotateOffset(fx.x, fx.z, rot);
        l.emitters.push(render.particles.addEmitter({ x: cx + ox, y: base + fx.y, z: cz + oz, kind: fx.kind, rate: fx.rate, radius: fx.radius }));
      }
    }
    if (s.key === PLANT_KEYS.wind) {
      const [hx, hy, hz] = anchorPoints(asset, 'hub')[0] ?? [-0.12, 1.63, 0];
      l.hub = new Vector3(cx + hx, base + hy, cz + hz);
      m.compose(l.hub, q.setFromAxisAngle(axisX, l.phase), one);
      l.rotor = rotorPool.add(m);
    }
    if (s.key === PLANT_KEYS.orbital && on) {
      const beam = new Mesh(beamGeometry, beamMaterial);
      const [bx, by, bz] = anchorPoints(asset, 'beam')[0] ?? [0, 1.8, 0];
      beam.position.set(cx + bx, base + by, cz + bz);
      beam.renderOrder = 45;
      beam.visible = !render.underground;
      render.effectsGroup.add(beam);
      l.beam = beam;
    }
    live.set(s.id, l);
  };

  const rebuild = (): void => {
    for (const id of [...live.keys()]) drop(id);
    for (const s of world.structures.values()) attach(s);
  };

  world.onReset(rebuild);
  // Crafted models bring their own anchors: place the effects again when the models change.
  render.assets.onChange((change) => {
    if (change.pools.some((p) => 'power.'.startsWith(p))) rebuild();
  });
  world.onStructures((patch) => {
    for (const id of patch.del) drop(id);
    for (const s of patch.add) attach(s);
    for (const s of patch.chg) attach(s);
  });
  render.onUnderground((on) => {
    for (const l of live.values()) if (l.beam) l.beam.visible = !on;
  });

  render.onFrame((dt, time) => {
    const spin = client.sim.state.speed > 0 ? 2.6 : 0.9;
    for (const [id, l] of live) {
      if (l.rotor && l.hub) {
        const s = world.structures.get(id);
        if (s && plantWorks(s)) l.phase = (l.phase + dt * spin) % (Math.PI * 2);
        m.compose(l.hub, q.setFromAxisAngle(axisX, l.phase), one);
        rotorPool.setMatrix(l.rotor, m);
      }
    }
    beamMaterial.opacity = 0.26 + 0.12 * Math.sin(time * 3.1) + 0.06 * Math.sin(time * 11.7);
  });
}
