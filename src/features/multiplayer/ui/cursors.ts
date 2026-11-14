/**
 * Other players' cursors (docs/MULTIPLAYER_SERVER_PLAN.md step 2.7): a coloured ring on the tile each
 * player points at, with their name and the tool they hold. Plain DOM over the canvas, moved
 * every frame; nothing here touches the simulation.
 */
import type { ClientCore } from '@core/client';
import type { CityPlayer } from '@core/net/wire';

/** What a cursor needs of a player. */
type CursorPlayer = Pick<CityPlayer, 'id' | 'name' | 'color' | 'online'>;
import { h } from '@core/ui';

interface Mark {
  el: HTMLElement;
  label: HTMLElement;
  ring: HTMLElement;
  tile: number;
  tool: string | null;
  seen: number;
}

/** A cursor that has not moved for this long fades out. */
const STALE_MS = 15000;

export class CursorLayer {
  private readonly host = h('div', { class: 'mp-cursors' });
  private readonly marks = new Map<number, Mark>();
  private roster: CursorPlayer[] = [];

  constructor(private readonly client: ClientCore) {
    client.ui.main.append(this.host);
    client.render.onFrame(() => this.place());
  }

  setRoster(roster: readonly CursorPlayer[]): void {
    this.roster = [...roster];
    for (const [id, m] of this.marks) {
      const r = roster.find((e) => e.id === id);
      if (!r || !r.online) {
        m.el.remove();
        this.marks.delete(id);
      } else this.style(m, r);
    }
  }

  move(player: number, tile: number, tool: string | null): void {
    const r = this.roster.find((e) => e.id === player);
    if (!r) return;
    let m = this.marks.get(player);
    if (!m) {
      const ring = h('div', { class: 'mp-cursor-mark' });
      const label = h('div', { class: 'mp-cursor-label' });
      const el = h('div', { class: 'mp-cursor', dataset: { player: String(player) } }, ring, label);
      this.host.append(el);
      m = { el, label, ring, tile, tool, seen: 0 };
      this.marks.set(player, m);
    }
    m.tile = tile;
    m.tool = tool;
    m.seen = performance.now();
    this.style(m, r);
  }

  private style(m: Mark, r: CursorPlayer): void {
    m.ring.style.borderColor = r.color;
    m.label.style.background = r.color;
    const tool = m.tool ? this.client.ui.toolbar.labelOf(m.tool) ?? m.tool.split('.').pop() : null;
    m.label.textContent = tool ? `${r.name} · ${tool}` : r.name;
  }

  private place(): void {
    const world = this.client.world;
    const now = performance.now();
    for (const m of this.marks.values()) {
      const visible = m.tile >= 0 && m.tile < world.tileCount && now - m.seen < STALE_MS;
      m.el.style.display = visible ? '' : 'none';
      if (!visible) continue;
      const p = this.client.render.camera.project(this.client.render.tileCenter(m.tile));
      m.el.style.left = `${p.x}px`;
      m.el.style.top = `${p.y}px`;
    }
  }
}
