/**
 * The Map window (SPEC 27): a top-down mini map of terrain, water, zones, networks and
 * structures, an overlay drop-down fed by the registered overlays, the camera viewport
 * outline, and click / drag to move the camera.
 */
import type { ClientCore, ClientWorld } from '@core/client';
import { SURFACE_RUBBLE, SURFACE_STRUCTURE, WATER_FRESH, WATER_SALT } from '@core/grid';
import { HEIGHT_STEP, mixColor, shade, type OverlayDef } from '@core/render';
import { h, prepareCanvas, select } from '@core/ui';
import { SURFACE_POWER_LINE } from '@features/power/contracts';
import { SURFACE_CROSSING, SURFACE_HIGHWAY, SURFACE_RAIL, SURFACE_RAMP, SURFACE_ROAD } from '@features/transport/contracts';
import { ZONING_LAYERS } from '@features/zoning/contracts';
import { MAP_PIXELS } from '../config';

export const MAP_CSS = `
.mm-wrap { position: relative; width: ${MAP_PIXELS}px; height: ${MAP_PIXELS}px; margin: 0 auto; border: 1px solid var(--iso-line); background: #0c1018; cursor: crosshair; }
.mm-wrap canvas { display: block; image-rendering: pixelated; }
.mm-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.mm-bar .iso-select { flex: 1; }
.mm-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 8px; font-size: 11px; color: var(--iso-dim); min-height: 14px; }
.mm-legend i { display: inline-block; width: 10px; height: 8px; border-radius: 2px; margin-right: 4px; vertical-align: 0; border: 1px solid rgba(255,255,255,.2); }
`;

const ZONE_COLORS: Record<number, number> = {
  1: 0x4f9d5f,
  2: 0x3d7f4b,
  3: 0x4a85bf,
  4: 0x3a6a9a,
  5: 0xb89a3e,
  6: 0x93792f,
};
const CATEGORY_COLORS: Record<string, number> = {
  service: 0xe3e6ea,
  plant: 0xa0704f,
  utility: 0x88b7cc,
  park: 0x58b85c,
  transit: 0xb3b8c0,
  port: 0x8fa3b8,
  arcology: 0xc3a6ff,
  reward: 0xf2d16b,
  military: 0x7b8a62,
};
const ZONE_BUILDING: Record<string, number> = { 'zoning.res': 0x6fdc84, 'zoning.com': 0x68b4ff, 'zoning.ind': 0xf0cb55 };

/** Base colour of one tile, 0xRRGGBB. */
export function tileColor(world: ClientWorld, i: number, zone: ArrayLike<number> | null): number {
  const water = world.water.data[i] ?? 0;
  if (water === WATER_SALT) return 0x2b5f8c;
  if (water === WATER_FRESH) return 0x3b80b0;
  const surface = world.surface.data[i] ?? 0;
  if (surface === SURFACE_STRUCTURE) {
    const s = world.structureAt(i);
    if (s) {
      const zoneColor = ZONE_BUILDING[s.key];
      if (zoneColor !== undefined) return shade(zoneColor, 0.75 + Math.min(5, s.level) * 0.06);
      const def = world.defs.get(s.key);
      return CATEGORY_COLORS[def?.category ?? ''] ?? 0xd0d4da;
    }
    return 0xd0d4da;
  }
  if (surface === SURFACE_ROAD) return 0x5a5e66;
  if (surface === SURFACE_HIGHWAY) return 0x3b3f46;
  if (surface === SURFACE_RAIL) return 0x7d6a58;
  if (surface === SURFACE_CROSSING || surface === SURFACE_RAMP) return 0x4a4e55;
  if (surface === SURFACE_POWER_LINE) return 0xc9b24f;
  if (surface === SURFACE_RUBBLE) return 0x857a68;
  const z = zone ? (zone[i] ?? 0) : 0;
  if (z > 0) return ZONE_COLORS[z] ?? 0x777777;
  const rel = Math.max(0, world.tileMinH(i) - world.seaLevel);
  const t = Math.min(1, rel / 14);
  let c = mixColor(0x6f9d4f, 0x9c8a63, t);
  if (world.tileSlope(i) > 0) c = shade(c, 0.9);
  const trees = world.trees.data[i] ?? 0;
  if (trees > 0) c = mixColor(c, 0x2f5f2c, 0.25 + trees * 0.15);
  return c;
}

export function registerMapWindow(client: ClientCore): void {
  const { ui, render, world } = client;
  let overlayId: string | null = null;
  // World and camera listeners are registered once and forward to the open window.
  const listeners: { base: (() => void) | null; view: (() => void) | null } = { base: null, view: null };
  world.onLayer(() => listeners.base?.());
  world.onStructures(() => listeners.base?.());
  world.onReset(() => listeners.base?.());
  render.camera.onChange(() => listeners.view?.());
  render.overlays.onChange(() => listeners.base?.());

  ui.windows.register({
    id: 'map',
    title: 'Map',
    width: MAP_PIXELS + 26,
    order: 25,
    render: (body) => {
      const view = h('canvas') as HTMLCanvasElement;
      const wrap = h('div', { class: 'mm-wrap' }, view);
      const legend = h('div', { class: 'mm-legend' });
      const options: Array<{ value: string; label: string }> = [{ value: '', label: 'No overlay' }, ...render.overlays.list().map((o) => ({ value: o.id, label: o.label }))];
      const picker = select(options, overlayId ?? '', (v) => {
        overlayId = v || null;
        baseDirty = true;
        drawLegend();
      });
      body.append(h('div', { class: 'mm-bar' }, h('span', { class: 'iso-muted' }, 'Show'), picker), wrap, legend);

      const ctx = prepareCanvas(view, MAP_PIXELS, MAP_PIXELS);
      const base = document.createElement('canvas');
      let baseDirty = true;
      let viewDirty = true;
      let lastPaint = 0;

      const overlay = (): OverlayDef | null => render.overlays.list().find((o) => o.id === overlayId) ?? null;

      const drawLegend = (): void => {
        legend.replaceChildren();
        const def = overlay();
        if (!def) {
          legend.append(
            ...[
              ['Residential', '#4f9d5f'],
              ['Commercial', '#4a85bf'],
              ['Industrial', '#b89a3e'],
              ['Roads', '#5a5e66'],
              ['Rail', '#7d6a58'],
              ['Buildings', '#e3e6ea'],
              ['Water', '#2b5f8c'],
            ].map(([label, color]) => h('span', null, h('i', { style: `background:${color}` }), label)),
          );
          return;
        }
        for (const e of def.legend) legend.append(h('span', null, h('i', { style: `background:${e.color}` }), e.label));
      };

      const paintBase = (): void => {
        const n = world.size;
        if (n <= 0) return;
        if (base.width !== n) {
          base.width = n;
          base.height = n;
        }
        const c = base.getContext('2d');
        if (!c) return;
        const img = c.createImageData(n, n);
        const px = img.data;
        const zone = world.hasLayer(ZONING_LAYERS.zone) ? world.layer(ZONING_LAYERS.zone).data : null;
        const def = overlay();
        for (let i = 0; i < n * n; i++) {
          let col = tileColor(world, i, zone);
          if (def) {
            const o = def.color(i, world);
            const a = (o & 255) / 255;
            col = a > 0 ? mixColor(shade(col, 0.55), o >>> 8, Math.min(1, a * 1.1)) : shade(mixColor(col, 0x808080, 0.6), 0.6);
          }
          const k = i * 4;
          px[k] = (col >> 16) & 255;
          px[k + 1] = (col >> 8) & 255;
          px[k + 2] = col & 255;
          px[k + 3] = 255;
        }
        c.putImageData(img, 0, 0);
      };

      /** Ground points under the four corners of the 3D view, in tile units. */
      const viewport = (): Array<{ x: number; z: number }> | null => {
        const cw = ui.canvas.clientWidth;
        const ch = ui.canvas.clientHeight;
        if (cw <= 0 || ch <= 0) return null;
        const groundY = world.seaLevel * HEIGHT_STEP;
        const pts: Array<{ x: number; z: number }> = [];
        for (const [px, py] of [
          [0, 0],
          [cw, 0],
          [cw, ch],
          [0, ch],
        ] as const) {
          const { origin, dir } = render.camera.ray(px, py);
          if (Math.abs(dir.y) < 1e-6) return null;
          const t = (groundY - origin.y) / dir.y;
          pts.push({ x: origin.x + dir.x * t, z: origin.z + dir.z * t });
        }
        return pts;
      };

      const compose = (): void => {
        if (!ctx) return;
        const n = world.size;
        ctx.fillStyle = '#0c1018';
        ctx.fillRect(0, 0, MAP_PIXELS, MAP_PIXELS);
        if (n <= 0 || base.width === 0) return;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(base, 0, 0, MAP_PIXELS, MAP_PIXELS);
        const pts = viewport();
        if (!pts) return;
        const s = MAP_PIXELS / n;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, MAP_PIXELS, MAP_PIXELS);
        ctx.clip();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x * s, p.z * s) : ctx.lineTo(p.x * s, p.z * s)));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      };

      const offFrame = render.onFrame(() => {
        const now = performance.now();
        if (baseDirty && now - lastPaint > 400) {
          lastPaint = now;
          baseDirty = false;
          paintBase();
          viewDirty = true;
        }
        if (viewDirty) {
          viewDirty = false;
          compose();
        }
      });
      const markBase = (): void => {
        baseDirty = true;
      };
      const markView = (): void => {
        viewDirty = true;
      };
      listeners.base = markBase;
      listeners.view = markView;

      // Click or drag to move the camera.
      let dragging = false;
      const moveTo = (ev: PointerEvent): void => {
        const r = view.getBoundingClientRect();
        const n = world.size;
        if (n <= 0 || r.width <= 0) return;
        const x = Math.max(0, Math.min(n, ((ev.clientX - r.left) / r.width) * n));
        const z = Math.max(0, Math.min(n, ((ev.clientY - r.top) / r.height) * n));
        render.camera.focus(x, z, render.heightAt(x, z), dragging);
        viewDirty = true;
      };
      view.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        dragging = false;
        view.setPointerCapture(ev.pointerId);
        moveTo(ev);
        dragging = true;
      });
      view.addEventListener('pointermove', (ev) => {
        if (dragging) moveTo(ev);
      });
      const stop = (): void => {
        dragging = false;
      };
      view.addEventListener('pointerup', stop);
      view.addEventListener('pointercancel', stop);

      drawLegend();
      return () => {
        offFrame();
        listeners.base = null;
        listeners.view = null;
      };
    },
  });

}
