/** Zoning toolbar groups and rectangle-drag zone tools with a zone-coloured preview (SPEC 4.1, 11). */
import { DoubleSide, Mesh, MeshBasicMaterial, BufferGeometry } from 'three';
import type { ClientCore, ClientWorld } from '@core/client';
import { CHUNK_GEO, GeoBuilder, HEIGHT_STEP, type RenderCore, type V3 } from '@core/render';
import type { PointerInfo, Tool } from '@core/ui';
import {
  ZONE_COM_DENSE,
  ZONE_COM_LIGHT,
  ZONE_IND_DENSE,
  ZONE_IND_LIGHT,
  ZONE_RES_DENSE,
  ZONE_RES_LIGHT,
  ZoningCommands,
  zoneIsDense,
} from '../contracts';
import { ZONE_COLORS, ZONE_COST_DENSE, ZONE_COST_LIGHT, ZONE_LABELS } from '../config';
import { zoneOf } from '../render/zones';

const ICONS = {
  res: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  com: '<path d="M3 9l2-5h14l2 5"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v7h14v-7"/><path d="M10 20v-4h4v4"/>',
  ind: '<path d="M3 20V10l6 4v-4l6 4V5h4v15z"/><path d="M7 17h2M12 17h2M17 17h1"/>',
};

/** Largest rectangle side, same as the core drag tool. */
const MAX_SPAN = 64;

/** Translucent zone-coloured quads over the dragged rectangle. */
class ZonePreview {
  private readonly mesh: Mesh;
  private last = '';

  constructor(
    private readonly render: RenderCore,
    private readonly world: ClientWorld,
  ) {
    const material = new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    this.mesh = new Mesh(new BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 31;
    this.mesh.visible = false;
    this.render.effectsGroup.add(this.mesh);
  }

  show(x0: number, y0: number, x1: number, y1: number, color: number, valid: (i: number) => boolean): void {
    const clamp = (a: number, b: number): number => (Math.abs(b - a) > MAX_SPAN - 1 ? a + Math.sign(b - a) * (MAX_SPAN - 1) : b);
    x1 = clamp(x0, x1);
    y1 = clamp(y0, y1);
    const key = `${x0},${y0},${x1},${y1},${color}`;
    if (key === this.last && this.mesh.visible) return;
    this.last = key;
    const w = this.world;
    // World coordinates: no ground plane at Y = 0 and no outline surfaces.
    const g = new GeoBuilder(CHUNK_GEO);
    const h = (cx: number, cy: number): number => w.cornerH(cx, cy) * HEIGHT_STEP + 0.03;
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        if (!w.inBounds(x, y) || !valid(w.idx(x, y))) continue;
        const a: V3 = [x + 0.04, h(x, y), y + 0.04];
        const b: V3 = [x + 0.04, h(x, y + 1), y + 0.96];
        const c: V3 = [x + 0.96, h(x + 1, y + 1), y + 0.96];
        const d: V3 = [x + 0.96, h(x + 1, y), y + 0.04];
        g.quad(a, b, c, d, color);
      }
    }
    this.mesh.geometry.dispose();
    this.mesh.geometry = g.isEmpty ? new BufferGeometry() : g.build();
    this.mesh.visible = !g.isEmpty;
  }

  hide(): void {
    this.mesh.visible = false;
    this.last = '';
  }
}

function zoneTool(client: ClientCore, preview: ZonePreview, id: string, zone: number): Tool {
  const per = zoneIsDense(zone) ? ZONE_COST_DENSE : ZONE_COST_LIGHT;
  const valid = (i: number, w: ClientWorld): boolean => zoneOf(w, i) === 0 && w.isBuildable(i);
  const base = client.dragTool({
    id,
    shape: 'rect',
    maxSpan: MAX_SPAN,
    valid,
    cost: (tiles) => tiles.length * per,
    commit: (tiles) => void client.run(ZoningCommands.Zone, { zone, tiles }, { sound: 'zone' }),
  });
  let start: { x: number; y: number } | null = null;
  const color = ZONE_COLORS[zone] ?? 0xffffff;
  const show = (p: PointerInfo): void => {
    if (!start || !p.tile) return;
    preview.show(start.x, start.y, p.tile.x, p.tile.y, color, (i) => valid(i, client.world));
  };
  const stop = (): void => {
    start = null;
    preview.hide();
  };
  return {
    ...base,
    onDown: (p) => {
      base.onDown?.(p);
      start = p.tile ? { x: p.tile.x, y: p.tile.y } : null;
      show(p);
    },
    onDrag: (p) => {
      base.onDrag?.(p);
      show(p);
    },
    onUp: (p) => {
      base.onUp?.(p);
      stop();
    },
    onCancel: () => {
      base.onCancel?.();
      stop();
    },
    onExit: () => {
      base.onExit?.();
      stop();
    },
  };
}

export function registerZoneTools(client: ClientCore): void {
  const { ui } = client;
  const preview = new ZonePreview(client.render, client.world);
  ui.toolbar.addGroup({ id: 'res', label: 'Residential', icon: ICONS.res, order: 400 });
  ui.toolbar.addGroup({ id: 'com', label: 'Commercial', icon: ICONS.com, order: 410 });
  ui.toolbar.addGroup({ id: 'ind', label: 'Industrial', icon: ICONS.ind, order: 420 });
  const tools: Array<{ group: 'res' | 'com' | 'ind'; zone: number; hotkey?: string; blurb: string }> = [
    { group: 'res', zone: ZONE_RES_LIGHT, hotkey: 'KeyZ', blurb: 'Houses and townhouses. Needs power and a road within 3 tiles.' },
    { group: 'res', zone: ZONE_RES_DENSE, blurb: 'Grows into apartments and towers with water, high desirability and land value.' },
    { group: 'com', zone: ZONE_COM_LIGHT, hotkey: 'KeyX', blurb: 'Corner shops and shopping rows. Needs power and a road within 3 tiles.' },
    { group: 'com', zone: ZONE_COM_DENSE, blurb: 'Grows into offices and glass towers with water, traffic and land value.' },
    { group: 'ind', zone: ZONE_IND_LIGHT, hotkey: 'KeyC', blurb: 'Sheds and workshops. Pollutes. Needs power and a road within 3 tiles.' },
    { group: 'ind', zone: ZONE_IND_DENSE, blurb: 'Grows into factories and heavy industry; rail, highways and seaports help.' },
  ];
  for (const t of tools) {
    const dense = zoneIsDense(t.zone);
    const id = `zoning.${t.group}.${dense ? 'dense' : 'light'}`;
    const tool = zoneTool(client, preview, id, t.zone);
    ui.toolbar.addTool({
      id,
      group: t.group,
      label: ZONE_LABELS[t.zone] ?? 'Zone',
      icon: ICONS[t.group],
      order: dense ? 10 : 0,
      cost: `¤${dense ? ZONE_COST_DENSE : ZONE_COST_LIGHT} / tile`,
      hotkey: t.hotkey,
      blurb: t.blurb,
      select: () => ui.tools.set(tool),
    });
  }
}
