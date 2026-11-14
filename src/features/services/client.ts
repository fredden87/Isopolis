import type { ClientCore } from '@core/client';
import { S_ABANDONED, S_CONSTRUCTING, S_DISABLED, S_NO_POWER } from '@core/grid';
import { assetUrls, buildSite, ramp } from '@core/render';
import { KIND_LABEL, SERVICE_STRUCTURES } from './config';
import { SERVICE_DEFS, SERVICE_LAYERS, type ServiceKind } from './contracts';
import { construction, SERVICE_MODELS } from './render/models';
import { isStartupModel } from './render/packs';

/** Built models of this slice (tools/blender/assets/services), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

const ICONS = {
  safety: '<path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"/>',
  civic: '<path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6"/>',
  police: '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/>',
  fire: '<path d="M12 3c1 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-8z"/>',
  prison: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M8 4v16M12 4v16M16 4v16"/>',
  hospital: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>',
  school: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  college: '<path d="M4 20h16M6 20V10M10 20V10M14 20V10M18 20V10M3 10l9-6 9 6z"/>',
  library: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
  museum: '<path d="M3 9l9-5 9 5M4 20h16M6 10v8M10 10v8M14 10v8M18 10v8"/>',
};

/** Overlay colour ramps, weak to full coverage (SPEC 4.5). */
const OVERLAYS: Array<{ kind: ServiceKind; order: number; stops: number[] }> = [
  { kind: 'police', order: 60, stops: [0xa9c1ea, 0x4f86e0, 0x1f4fb8, 0x14307a] },
  { kind: 'fire', order: 61, stops: [0xf6cf98, 0xec8f3c, 0xcf4a20, 0x8f1f14] },
  { kind: 'health', order: 62, stops: [0xb4ead3, 0x52c49a, 0x1f8f6c, 0x0f5a44] },
  { kind: 'education', order: 63, stops: [0xe2d4f6, 0xab84e6, 0x7247c4, 0x46288a] },
];

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

/** Registers the client part (rendering, tools, overlays) of the services slice (SPEC 16). */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.defs.define(SERVICE_STRUCTURES);

  render.assets.register({ id: 'services.start', urls: assetUrls('services', MODEL_FILES, isStartupModel), startup: true, pools: ['services.'] });
  render.assets.register({ id: 'services.late', urls: assetUrls('services', MODEL_FILES, (f) => !isStartupModel(f)), pools: ['services.'] });
  render.structures.register('services.', (s, def) => {
    const build = SERVICE_MODELS[s.key];
    if (!build) return null;
    if (s.state & S_CONSTRUCTING) {
      return { key: `services.site:${def.w}x${def.h}`, build: (g) => void (buildSite(g, render.assets, def.w, def.h, { height: 1 }) || construction(g, def.w, def.h)) };
    }
    const on = (s.state & (S_NO_POWER | S_DISABLED | S_ABANDONED)) === 0;
    // Crafted model `services/<name>`; the procedural model is the fallback.
    const name = `services/${s.key.slice('services.'.length)}`;
    return { key: `${s.key}:${on ? 'on' : 'off'}`, hero: true, build: (g) => g.assetOr(render.assets.get(name), { on, lit: 0.6, seed: def.w * 7 + def.h }, () => build(g, on)) };
  });

  for (const o of OVERLAYS) {
    const layerId = SERVICE_LAYERS[o.kind];
    render.overlays.register({
      id: o.kind,
      label: KIND_LABEL[o.kind],
      order: o.order,
      deps: [layerId],
      color: (i, w) => {
        if (!w.hasLayer(layerId)) return 0;
        const v = w.layer(layerId).data[i] ?? 0;
        if (v === 0) return 0;
        return ramp(o.stops, v / 255, 0x50 + Math.round((v / 255) * 0x90));
      },
      legend: [
        { label: 'Weak', color: hex(o.stops[0]!) },
        { label: 'Fair', color: hex(o.stops[1]!) },
        { label: 'Good', color: hex(o.stops[2]!) },
        { label: 'Full', color: hex(o.stops[3]!) },
        { label: 'None', color: '#6b7280' },
      ],
    });
  }

  ui.toolbar.addGroup({ id: 'safety', label: 'Safety', icon: ICONS.safety, order: 500 });
  ui.toolbar.addGroup({ id: 'civic', label: 'Health & education', icon: ICONS.civic, order: 510 });
  client.addStructureTool('safety', SERVICE_DEFS.police, { order: 0, icon: ICONS.police });
  client.addStructureTool('safety', SERVICE_DEFS.fire, { order: 1, icon: ICONS.fire });
  client.addStructureTool('safety', SERVICE_DEFS.prison, { order: 2, icon: ICONS.prison });
  client.addStructureTool('civic', SERVICE_DEFS.hospital, { order: 0, icon: ICONS.hospital });
  client.addStructureTool('civic', SERVICE_DEFS.school, { order: 1, icon: ICONS.school });
  client.addStructureTool('civic', SERVICE_DEFS.college, { order: 2, icon: ICONS.college });
  client.addStructureTool('civic', SERVICE_DEFS.library, { order: 3, icon: ICONS.library });
  client.addStructureTool('civic', SERVICE_DEFS.museum, { order: 4, icon: ICONS.museum });
}
