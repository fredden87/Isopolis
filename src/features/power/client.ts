import type { ClientCore, ClientWorld } from '@core/client';
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, SURFACE_NONE, SURFACE_RUBBLE, SURFACE_STRUCTURE, WATER_FRESH } from '@core/grid';
import { assetUrls } from '@core/render';
import { LINE_COST, PLANT_DEFS, SURFACE_POWER_LINE_KIND } from './config';
import { PLANT_KEYS, POWER_LAYERS, PowerCommands } from './contracts';
import { plantAsset, registerPlantEffects } from './render/effects';
import { registerLineLayer } from './render/lines';
import { facingWater, PLANT_MODELS } from './render/models';
import { isStartupModel } from './render/packs';

/** Built models of this slice (tools/blender/assets/power), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

const ZONE_LAYER = 'zoning.zone';

const ICONS: Record<string, string> = {
  group: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  line: '<path d="M6 21l3-17h6l3 17"/><path d="M4 8h16M7 13h10"/>',
  [PLANT_KEYS.coal]: '<path d="M3 21V11l5 3V11l5 3V5h4v16z"/><path d="M15 5V2"/>',
  [PLANT_KEYS.hydro]: '<path d="M3 15c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/><path d="M3 19c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/><path d="M6 12V5h12v7"/>',
  [PLANT_KEYS.oil]: '<path d="M12 3c3 5 5 7 5 10a5 5 0 0 1-10 0c0-3 2-5 5-10z"/>',
  [PLANT_KEYS.gas]: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 3 1 4 3 4-1-4 0-7 0-10z"/>',
  [PLANT_KEYS.nuclear]: '<circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>',
  [PLANT_KEYS.wind]: '<path d="M12 11v11"/><path d="M12 11L7 3M12 11l9 2M12 11l-8 6"/>',
  [PLANT_KEYS.solar]: '<path d="M3 18l3-9h12l3 9z"/><path d="M5 13.5h14M9 9l-1 9M15 9l1 9"/><path d="M12 2v3M5 4l1.5 2M19 4l-1.5 2"/>',
  [PLANT_KEYS.orbital]: '<path d="M4 14a8 8 0 0 0 16 0z"/><path d="M12 14V3"/><path d="M9 21h6M12 18v3"/>',
  [PLANT_KEYS.fusion]: '<ellipse cx="12" cy="13" rx="9" ry="4"/><ellipse cx="12" cy="13" rx="4" ry="1.5"/><path d="M12 3v6"/>',
};

function zoneAt(world: ClientWorld, i: number): number {
  return world.layers.get(ZONE_LAYER)?.data[i] ?? 0;
}

/** Client mirror of the line command's per-tile rules (the simulation stays authoritative). */
function lineTileState(world: ClientWorld, i: number): 'build' | 'skip' | 'blocked' {
  if (world.layer<Uint8Array>(POWER_LAYERS.lines).data[i] === 1) return 'skip';
  const kind = world.surface.data[i] ?? 0;
  if (kind === SURFACE_STRUCTURE) return 'skip';
  if (kind === SURFACE_NONE || kind === SURFACE_RUBBLE) return zoneAt(world, i) > 0 ? 'skip' : 'build';
  return world.surfaces.get(kind)?.crossable ? 'build' : 'blocked';
}

function touchesFresh(world: ClientWorld, x: number, y: number, w: number, h: number): boolean {
  for (let yy = y - 1; yy <= y + h; yy++) {
    for (let xx = x - 1; xx <= x + w; xx++) {
      if (!world.inBounds(xx, yy) || (xx >= x && xx < x + w && yy >= y && yy < y + h)) continue;
      if ((world.water.data[world.idx(xx, yy)] ?? 0) === WATER_FRESH) return true;
    }
  }
  return false;
}

/** Registers the client part (rendering, tools, windows) of the power slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.surfaces.define(SURFACE_POWER_LINE_KIND);
  world.addLayer({ id: POWER_LAYERS.lines, type: 'u8', sync: true });
  world.addLayer({ id: POWER_LAYERS.powered, type: 'u8', sync: true });
  world.defs.define(PLANT_DEFS);

  // Models: crafted (`power/<name>`) with the procedural plant as the fallback.
  render.assets.register({ id: 'power.start', urls: assetUrls('power', MODEL_FILES, isStartupModel), startup: true, pools: ['power.'] });
  render.assets.register({ id: 'power.late', urls: assetUrls('power', MODEL_FILES, (f) => !isStartupModel(f)), pools: ['power.'] });
  render.structures.register('power.', (s, _def, w) => {
    const build = PLANT_MODELS[s.key];
    if (!build) return null;
    const on = (s.state & (S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0;
    return {
      key: `${s.key}:${on ? 'on' : 'off'}`,
      rotation: s.key === PLANT_KEYS.hydro ? facingWater(w, s) : 0,
      hero: true,
      build: (g) => g.assetOr(render.assets.get(plantAsset(s.key)), { on, lit: 0.65, seed: 11 }, () => build(g, on)),
    };
  });
  registerLineLayer(client);
  registerPlantEffects(client);

  // Overlay: energised / wants power but has none / lines.
  render.overlays.register({
    id: 'power',
    label: 'Power',
    order: 10,
    deps: [POWER_LAYERS.powered, POWER_LAYERS.lines, ZONE_LAYER],
    structures: true,
    color: (i, w) => {
      if (w.layer<Uint8Array>(POWER_LAYERS.powered).data[i] === 1) return 0x5fd38ad8;
      const s = w.structureAt(i);
      if ((s && s.powerUse > 0) || (!s && zoneAt(w, i) > 0)) return 0xe0524ad8;
      if (w.layer<Uint8Array>(POWER_LAYERS.lines).data[i] === 1) return 0xe8b04ad0;
      return 0;
    },
    legend: [
      { label: 'Energised', color: '#5fd38a' },
      { label: 'Needs power', color: '#e0524a' },
      { label: 'Dead line', color: '#e8b04a' },
    ],
  });

  // Toolbar.
  ui.toolbar.addGroup({ id: 'power', label: 'Power', icon: ICONS['group']!, order: 300 });
  const lineTool = client.dragTool({
    id: 'power.line',
    shape: 'path',
    valid: (i, w) => lineTileState(w, i) !== 'blocked',
    cost: (tiles, w) => tiles.filter((i) => lineTileState(w, i) === 'build').length * LINE_COST,
    commit: (tiles) => void client.run(PowerCommands.Line, { tiles }, { sound: 'place' }),
  });
  ui.toolbar.addTool({
    id: 'power.line',
    group: 'power',
    label: 'Power line',
    icon: ICONS['line'],
    cost: `¤${LINE_COST} / tile`,
    hotkey: 'KeyL',
    order: 0,
    blurb: 'Drag to string power lines. They may cross roads and rails at a right angle.',
    select: () => ui.tools.set(lineTool),
  });
  PLANT_DEFS.forEach((def, k) => {
    const tool =
      def.key === PLANT_KEYS.hydro
        ? client.structureTool(def.key, { check: (x, y, w) => (touchesFresh(w, x, y, def.w, def.h) ? null : 'Must touch fresh water') })
        : client.structureTool(def.key);
    ui.toolbar.addTool({
      id: def.key,
      group: 'power',
      label: def.name,
      icon: ICONS[def.key],
      order: 10 + k,
      structure: def.key,
      select: () => ui.tools.set(tool),
    });
  });
}
