/**
 * The gallery scene (`?gallery`): every model on a flat test map, grouped by family. It is the
 * main review tool of the crafted assets (docs/BLENDER_ASSETS_PLAN.md step 1.9): open it with
 * `&models=classic` and `&models=crafted` and compare the same view.
 *
 * The structures are client-only (`ClientWorld.showStructures`): they go through the real views,
 * so smoke, beacons and the other effects sit where they do in a city.
 *
 *   ?gallery                 all families
 *   &tier=0|1|2              wealth tier of the zone buildings (default 1)
 *   &state=aband|build|off   abandoned zone buildings, construction sites, switched-off landmarks
 *
 * `window.__iso.gallery.groups` lists the families with their tile rectangles and
 * `window.__iso.gallery.focus(name)` moves the camera to one.
 */
import type { ClientCore } from '@core/client';
import { S_ABANDONED, S_CONSTRUCTING, S_DISABLED, S_NO_POWER, type Structure } from '@core/grid';
import { GeoBuilder } from '@core/render';
import { CoreCommands } from '@core/sim';
import { Mesh } from 'three';
import { STAGE_FOOTPRINT, packVariant } from '@features/zoning/config';
import { ZONE_DEFS } from '@features/zoning/contracts';

export interface GalleryGroup {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Gallery {
  groups: Record<string, GalleryGroup>;
  /** Centres the camera on a family; `zoom` in pixels per tile. */
  focus(name: string, zoom?: number): void;
}

const SIZE = 128;
const MARGIN = 5;
/** Neutral slot colours for assets shown on the shelf (trees, vehicles, props). */
const SHELF_SLOTS = { body: 0xc0392b, leaf: 0x4f8a3c, trunk: 0x6e4c30, ground: 0x8db35b, light: 0xffd88a, lot: 0x83b263, accent: 0x2fa3b5, trim: 0x8a8a86, wall: 0xc9c4b9, roof: 0x6b3b2e };

export async function openGallery(client: ClientCore, params: URLSearchParams): Promise<Gallery> {
  await client.sim.exec(CoreCommands.NewGame, { size: SIZE, seed: 7, startYear: 2000, name: 'Gallery', difficulty: 0, terrain: { flat: true } });
  await client.sim.exec(CoreCommands.Found, undefined);
  await client.sim.exec(CoreCommands.SetSpeed, { speed: 0 });
  const tier = Math.max(0, Math.min(2, Number(params.get('tier') ?? 1)));
  const state = params.get('state');
  const zoneState = state === 'aband' ? S_ABANDONED : state === 'build' ? S_CONSTRUCTING : 0;
  const landmarkState = state === 'off' ? S_DISABLED | S_NO_POWER : state === 'build' ? S_CONSTRUCTING : 0;

  const list: Structure[] = [];
  const groups: Record<string, GalleryGroup> = {};
  let id = 9_000_000;
  const add = (key: string, x: number, y: number, w: number, h: number, level: number, variant: number, st: number): void => {
    list.push({ id: id++, key, x, y, w, h, built: 0, level, variant, state: st, pop: 0, jobs: 0, powerUse: 0, waterUse: 0, hp: 100, value: 0 });
  };

  // Zone buildings: one row per class and era, stages 1 to 5 from left to right, four shapes each.
  let y = MARGIN;
  for (const cls of ['r', 'c', 'i'] as const) {
    for (let era = 0; era < 3; era++) {
      let x = MARGIN;
      for (let stage = 1; stage <= 5; stage++) {
        const fp = STAGE_FOOTPRINT[stage] ?? 1;
        for (let shape = 0; shape < 4; shape++) {
          add(ZONE_DEFS[cls], x, y, fp, fp, stage, packVariant(shape, tier, era), zoneState);
          x += fp + 1;
        }
        x += 1;
      }
      groups[`zoning.${cls}.${era}`] = { x: MARGIN, y, w: x - MARGIN, h: 3 };
      y += 5;
    }
  }

  // Landmarks: one row per slice, wrapped at the map edge.
  const owners = new Map<string, Array<{ key: string; w: number; h: number }>>();
  for (const def of client.world.defs.all()) {
    if (def.owner === 'zoning') continue;
    if (!owners.has(def.owner)) owners.set(def.owner, []);
    owners.get(def.owner)!.push({ key: def.key, w: def.w, h: def.h });
  }
  y += 2;
  let x = MARGIN;
  let rowH = 0;
  for (const [owner, defs] of owners) {
    const width = defs.reduce((sum, d) => sum + d.w + 2, 0);
    if (x > MARGIN && x + width > SIZE - MARGIN) {
      x = MARGIN;
      y += rowH + 3;
      rowH = 0;
    }
    const x0 = x;
    let h = 0;
    for (const d of defs) {
      add(d.key, x, y, d.w, d.h, 0, 0, landmarkState);
      x += d.w + 2;
      h = Math.max(h, d.h);
    }
    groups[owner] = { x: x0, y, w: x - x0, h };
    rowH = Math.max(rowH, h);
    x += 3;
  }
  y += rowH + 4;
  client.world.showStructures(list);

  // The shelf: assets that are not structures (trees, vehicles, craft, street furniture, lot sets).
  const render = client.render;
  await render.assets.whenIdle();
  const shelfY = y;
  const meshes: Mesh[] = [];
  // The shelf holds crafted models only: it is rebuilt when the model set changes or a pack
  // lands, and stands empty in the classic set.
  const buildShelf = (): void => {
    for (const mesh of meshes) {
      render.surfaceGroup.remove(mesh);
      mesh.geometry.dispose();
    }
    meshes.length = 0;
    delete groups['shelf'];
    let sx = MARGIN;
    let sy = shelfY;
    let rowH = 0;
    const names = render.assets
      .names()
      .filter((n) => !/^zoning\/[rci]\d_/.test(n))
      .sort();
    for (const name of names) {
      const asset = render.assets.get(name);
      if (!asset || asset.kind === 'landmark' || asset.kind === 'hero') continue;
      const w = Math.max(1, Math.ceil(asset.footprint[0]));
      const d = Math.max(1, Math.ceil(asset.footprint[1]));
      if (sx + w > SIZE - MARGIN) {
        sx = MARGIN;
        sy += rowH + 1;
        rowH = 0;
      }
      const g = new GeoBuilder();
      g.asset(asset, { slots: SHELF_SLOTS });
      for (const node of Object.keys(asset.nodes)) g.asset(asset, { node, slots: SHELF_SLOTS });
      const mesh = new Mesh(g.build(), render.cityMaterial);
      mesh.position.set(sx + w / 2, render.heightAt(sx + w / 2, sy + d / 2), sy + d / 2);
      mesh.castShadow = render.quality !== 'low';
      mesh.receiveShadow = true;
      render.surfaceGroup.add(mesh);
      meshes.push(mesh);
      sx += w + 1;
      rowH = Math.max(rowH, d);
    }
    if (meshes.length > 0) groups['shelf'] = { x: MARGIN, y: shelfY, w: SIZE - 2 * MARGIN, h: sy + rowH - shelfY };
  };
  buildShelf();
  render.assets.onChange(buildShelf);

  const gallery: Gallery = {
    groups,
    focus: (name, zoom = 28) => {
      const g = groups[name];
      if (!g) return;
      const cx = g.x + g.w / 2;
      const cz = g.y + g.h / 2;
      render.camera.focus(cx, cz, render.heightAt(cx, cz), true);
      render.camera.setZoom(zoom, true);
    },
  };
  gallery.focus('zoning.r.0');
  return gallery;
}
