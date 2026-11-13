/**
 * Ground effects of disasters: glowing embers under fires, riot and radiation tints (a chunk
 * layer), translucent rising flood water (one mesh), and fire, smoke and riot particles.
 */
import { BufferGeometry, Mesh } from 'three';
import type { ClientCore } from '@core/client';
import { CHUNK_GEO, DISASTERS, GeoBuilder, HEIGHT_STEP, mixColor, shade, type ChunkContext, type Emitter } from '@core/render';
import { hash01 } from '@core/tick';
import { DISASTER_LAYERS } from '../contracts';

const MAX_FIRE_EMITTERS = 160;
const MAX_RIOT_EMITTERS = 40;

function buildHazards(ctx: ChunkContext): ReturnType<GeoBuilder['build']> | null {
  const g = ctx.geo();
  const w = ctx.world;
  if (!w.hasLayer(DISASTER_LAYERS.fire)) return null;
  const fire = w.layer(DISASTER_LAYERS.fire).data;
  const riot = w.layer(DISASTER_LAYERS.riot).data;
  const rad = w.layer(DISASTER_LAYERS.radiation).data;
  for (let y = ctx.y0; y < ctx.y1; y++) {
    for (let x = ctx.x0; x < ctx.x1; x++) {
      const i = w.idx(x, y);
      const f = fire[i] ?? 0;
      const r = riot[i] ?? 0;
      const q = rad[i] ?? 0;
      if (f > 0) {
        const t = f / 255;
        ctx.tileQuad(g, x, y, mixColor(DISASTERS.ember, DISASTERS.flame, t), 0.035, 0.02, mixColor(DISASTERS.emberGlow, DISASTERS.flameGlow, t));
        // Glowing embers scattered over the tile.
        for (let k = 0; k < 3; k++) {
          const u = 0.2 + hash01(x, y, 300 + k) * 0.6;
          const v = 0.2 + hash01(x, y, 320 + k) * 0.6;
          const s = 0.08 + t * 0.08;
          g.pyramid(x + u, ctx.tileY(x, y) + 0.03, y + v, s, s * 0.8, s, DISASTERS.flameTip);
        }
      } else if (r > 0) {
        ctx.tileQuad(g, x, y, mixColor(DISASTERS.riotLow, DISASTERS.riotHigh, r / 255), 0.03, 0.06, DISASTERS.riotGlow);
      }
      if (q > 0) ctx.tileQuad(g, x, y, mixColor(DISASTERS.toxicLow, DISASTERS.toxicHigh, q / 255), 0.025, 0, q > 120 ? DISASTERS.toxicGlow : 0);
    }
  }
  return g.isEmpty ? null : g.build();
}

/** Registers the hazard layer, the flood water and the hazard particles. */
export function registerHazards(client: ClientCore): void {
  const { render, world } = client;
  render.chunks.register({
    id: 'disasters.hazards',
    pass: 'surface',
    deps: [DISASTER_LAYERS.fire, DISASTER_LAYERS.riot, DISASTER_LAYERS.radiation, 'heights'],
    build: buildHazards,
    material: render.makeMaterial({ transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: 2 }),
    renderOrder: 4,
  });

  // ---------------------------------------------------------------- flood water
  const floodMaterial = render.makeMaterial({ transparent: true, opacity: 0.7, depthWrite: false, doubleSide: true });
  const flood = new Mesh(new BufferGeometry(), floodMaterial);
  flood.frustumCulled = false;
  flood.renderOrder = 3;
  flood.visible = false;
  render.surfaceGroup.add(flood);
  let floodDirty = true;
  let floodTiles = 0;
  let rise = 0;
  let sinceFlood = 0;
  const rebuildFlood = (): void => {
    if (!world.hasLayer(DISASTER_LAYERS.flood) || world.size === 0) {
      flood.visible = false;
      return;
    }
    const data = world.layer(DISASTER_LAYERS.flood).data;
    const size = world.size;
    const g = new GeoBuilder(CHUNK_GEO);
    let n = 0;
    for (let i = 0; i < data.length; i++) {
      const d = data[i] ?? 0;
      if (d === 0) continue;
      n++;
      const x = i % size;
      const y = (i / size) | 0;
      const top = (world.tileMinH(i) + d) * HEIGHT_STEP - 0.02;
      const color = shade(mixColor(DISASTERS.floodShallow, DISASTERS.floodDeep, Math.min(1, d / 3)), 0.95 + hash01(x, y, 17) * 0.1);
      g.quad([x, top, y], [x, top, y + 1], [x + 1, top, y + 1], [x + 1, top, y], color);
      // Muddy foam where the flood meets dry land.
      const edge = (n2: number): boolean => (data[n2] ?? 0) === 0 && !world.isWater(n2);
      const f = top + 0.005;
      if (y > 0 && edge(i - size)) g.quad([x, f, y], [x, f, y + 0.14], [x + 1, f, y + 0.14], [x + 1, f, y], DISASTERS.floodFoam);
      if (y < size - 1 && edge(i + size)) g.quad([x, f, y + 0.86], [x, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y + 0.86], DISASTERS.floodFoam);
      if (x > 0 && edge(i - 1)) g.quad([x, f, y], [x, f, y + 1], [x + 0.14, f, y + 1], [x + 0.14, f, y], DISASTERS.floodFoam);
      if (x < size - 1 && edge(i + 1)) g.quad([x + 0.86, f, y], [x + 0.86, f, y + 1], [x + 1, f, y + 1], [x + 1, f, y], DISASTERS.floodFoam);
    }
    flood.geometry.dispose();
    flood.geometry = n > 0 ? g.build() : new BufferGeometry();
    flood.visible = n > 0;
    // New tiles rise up out of the ground; receding water simply sinks away.
    if (n > floodTiles) rise = -0.3;
    floodTiles = n;
  };

  // ---------------------------------------------------------------- particles
  const fires = new Map<number, { flame: Emitter; smoke: Emitter }>();
  const riots = new Map<number, Emitter>();
  let particlesDirty = true;
  let sinceParticles = 0;
  const groundY = (i: number): number => {
    const s = world.structureAt(i);
    const base = render.heightAt(world.xOf(i) + 0.5, world.yOf(i) + 0.5);
    return s ? base + render.structures.heightOf(s.id) * 0.75 + 0.05 : base + 0.12;
  };
  const syncParticles = (): void => {
    if (!world.hasLayer(DISASTER_LAYERS.fire) || world.size === 0) return;
    const fire = world.layer(DISASTER_LAYERS.fire).data;
    const riot = world.layer(DISASTER_LAYERS.riot).data;
    for (const [i, e] of fires) {
      if ((fire[i] ?? 0) > 0) continue;
      render.particles.removeEmitter(e.flame);
      render.particles.removeEmitter(e.smoke);
      fires.delete(i);
    }
    for (const [i, e] of riots) {
      if ((riot[i] ?? 0) > 0) continue;
      render.particles.removeEmitter(e);
      riots.delete(i);
    }
    for (let i = 0; i < fire.length; i++) {
      const v = fire[i] ?? 0;
      const r = riot[i] ?? 0;
      if (v > 0) {
        let e = fires.get(i);
        if (!e && fires.size < MAX_FIRE_EMITTERS) {
          const c = render.tileCenter(i);
          const y = groundY(i);
          e = {
            flame: render.particles.addEmitter({ x: c.x, y, z: c.z, kind: 'fire', rate: 0, radius: 0.32 }),
            smoke: render.particles.addEmitter({ x: c.x, y: y + 0.3, z: c.z, kind: 'darkSmoke', rate: 0, radius: 0.25 }),
          };
          fires.set(i, e);
        }
        if (e) {
          e.flame.rate = 4 + v / 14;
          e.smoke.rate = 0.8 + v / 70;
          e.flame.y = groundY(i);
          e.smoke.y = e.flame.y + 0.3;
        }
      }
      if (r > 0 && !riots.has(i) && riots.size < MAX_RIOT_EMITTERS) {
        const c = render.tileCenter(i);
        riots.set(i, render.particles.addEmitter({ x: c.x, y: c.y + 0.25, z: c.z, kind: 'smoke', rate: 1 + r / 120, radius: 0.3 }));
      }
    }
  };

  world.onLayer((id) => {
    if (id === DISASTER_LAYERS.flood || id === 'heights') floodDirty = true;
    if (id === DISASTER_LAYERS.fire || id === DISASTER_LAYERS.riot || id === 'structure') particlesDirty = true;
  });
  world.onReset(() => {
    // The renderer has already dropped every emitter.
    fires.clear();
    riots.clear();
    floodTiles = 0;
    floodDirty = true;
    particlesDirty = true;
  });
  render.onFrame((dt, time) => {
    sinceFlood += dt;
    sinceParticles += dt;
    if (floodDirty && sinceFlood > 0.25) {
      sinceFlood = 0;
      floodDirty = false;
      rebuildFlood();
    }
    if (particlesDirty && sinceParticles > 0.2) {
      sinceParticles = 0;
      particlesDirty = false;
      syncParticles();
    }
    if (flood.visible) {
      rise += (0 - rise) * Math.min(1, dt * 1.2);
      flood.position.y = rise + Math.sin(time * 1.6) * 0.018;
    }
    // Flames flicker: modulate emitter rates a little every frame.
    for (const e of fires.values()) e.flame.radius = 0.28 + Math.sin(time * 9 + e.flame.x * 3.1) * 0.06;
  });
}
