/** One-off disaster effects: explosions with shockwaves, beam strikes, the crash fireball and earthquake shaking. */
import { AdditiveBlending, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, RingGeometry, type Material } from 'three';
import type { ClientCore } from '@core/client';
import { DISASTERS, type Emitter } from '@core/render';
import { DisastersEvents } from '../contracts';

interface Transient {
  age: number;
  life: number;
  delay: number;
  tick(t: number): void;
  done(): void;
}

/** Registers the effect handlers. */
export function registerEffects(client: ClientCore): void {
  const { render, sim, world } = client;
  const live: Transient[] = [];
  const ringGeo = new RingGeometry(0.85, 1, 40);
  const beamGeo = new CylinderGeometry(0.28, 0.4, 26, 10, 1, true);
  beamGeo.translate(0, 13, 0);

  const fade = (mat: Material & { opacity: number }, from: number, t: number): void => {
    mat.opacity = from * Math.max(0, 1 - t);
  };

  const shockwave = (x: number, y: number, z: number, radius: number, color: number): void => {
    const mat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: DoubleSide, depthWrite: false, blending: AdditiveBlending });
    const ring = new Mesh(ringGeo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.06, z);
    render.effectsGroup.add(ring);
    live.push({
      age: 0,
      life: 0.8,
      delay: 0,
      tick: (t) => {
        const s = 0.3 + t * radius;
        ring.scale.set(s, s, 1);
        fade(mat, 0.8, t);
      },
      done: () => {
        render.effectsGroup.remove(ring);
        mat.dispose();
      },
    });
  };

  /** A column of smoke that keeps rising for a while after the blast. */
  const plume = (x: number, y: number, z: number, seconds: number): void => {
    const e: Emitter = render.particles.addEmitter({ x, y, z, kind: 'darkSmoke', rate: 9, radius: 0.5 });
    live.push({
      age: 0,
      life: seconds,
      delay: 0,
      tick: (t) => {
        e.rate = 9 * (1 - t);
      },
      done: () => render.particles.removeEmitter(e),
    });
  };

  const explosion = (tile: number, power: number): void => {
    if (!(tile >= 0 && tile < world.tileCount)) return;
    const c = render.tileCenter(tile);
    const p = render.particles;
    const k = Math.max(1, power);
    p.burst('fire', c.x, c.y + 0.25, c.z, Math.round(18 * k), 0.4 + k * 0.12);
    p.burst('spark', c.x, c.y + 0.3, c.z, Math.round(14 * k), 0.3);
    p.burst('darkSmoke', c.x, c.y + 0.5, c.z, Math.round(10 * k), 0.6 + k * 0.15);
    p.burst('dust', c.x, c.y + 0.1, c.z, Math.round(8 * k), 0.8 + k * 0.2);
    shockwave(c.x, c.y, c.z, 1.2 + k * 0.7, DISASTERS.shockwave);
    render.camera.shake(Math.min(0.5, 0.04 * k), 0.5 + k * 0.08);
    client.audio.play('explosion');
  };

  const scorch = (tile: number, index: number): void => {
    if (!(tile >= 0 && tile < world.tileCount)) return;
    const c = render.tileCenter(tile);
    const mat = new MeshBasicMaterial({ color: DISASTERS.flash, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending });
    const beam = new Mesh(beamGeo, mat);
    beam.position.set(c.x, c.y, c.z);
    render.effectsGroup.add(beam);
    live.push({
      age: 0,
      life: 1.1,
      delay: index * 0.06,
      tick: (t) => {
        mat.opacity = t < 0.15 ? t / 0.15 : 0.9 * (1 - (t - 0.15) / 0.85);
        beam.scale.set(1 + t * 0.6, 1, 1 + t * 0.6);
        if (t > 0 && t < 0.08) {
          render.particles.burst('spark', c.x, c.y + 0.2, c.z, 14, 0.3);
          render.particles.burst('fire', c.x, c.y + 0.1, c.z, 8, 0.3);
        }
      },
      done: () => {
        render.effectsGroup.remove(beam);
        mat.dispose();
      },
    });
    if (index === 0) {
      client.audio.play('beam');
      render.camera.shake(0.08, 0.6);
    }
  };

  sim.events.on(DisastersEvents.Effect, ({ effect, tile, power }) => {
    if (effect === 'explosion') explosion(tile, power);
    else if (effect === 'crash') {
      explosion(tile, power + 2);
      const c = render.tileCenter(tile);
      plume(c.x, c.y + 0.4, c.z, 12);
    } else if (effect === 'scorch') scorch(tile, power);
    else if (effect === 'quake') {
      render.camera.shake(0.12 + Math.max(0, power - 5) * 0.12, 2.2 + power * 0.35);
      client.audio.play('rumble');
      const x = world.xOf(tile);
      const y = world.yOf(tile);
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const r = 2 + (k % 6) * 2.5;
        const tx = Math.round(x + Math.cos(a) * r);
        const ty = Math.round(y + Math.sin(a) * r);
        if (!world.inBounds(tx, ty)) continue;
        const c = render.tileCenter(world.idx(tx, ty));
        render.particles.burst('dust', c.x, c.y + 0.05, c.z, 8, 0.8);
      }
    }
  });

  world.onReset(() => {
    for (const t of live) t.done();
    live.length = 0;
  });

  render.onFrame((dt) => {
    for (let k = live.length - 1; k >= 0; k--) {
      const t = live[k]!;
      if (t.delay > 0) {
        t.delay -= dt;
        continue;
      }
      t.age += dt;
      if (t.age >= t.life) {
        t.done();
        live.splice(k, 1);
        continue;
      }
      t.tick(t.age / t.life);
    }
  });
}
