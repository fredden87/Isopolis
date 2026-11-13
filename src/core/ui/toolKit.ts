/**
 * Ready-made tools for the common interaction patterns: stamping a structure,
 * dragging a line or rectangle, brushing and single clicks. Slices compose these
 * instead of handling pointer events themselves.
 */
import type { CommandDef, CommandResult } from '../bus/commands';
import type { ClientWorld } from '../client/clientWorld';
import { checkFootprint, footprintOrigin } from '../grid/placement';
import type { HighlightCell } from '../render/highlight';
import { money } from './dom';
import type { PointerInfo, Tool } from './tools';

/** The parts of ClientCore the tool kit needs (avoids a circular import). */
export interface ToolHost {
  world: ClientWorld;
  funds(): number;
  lockOf(defKey: string): string | null;
  highlight: {
    setHover(i: number): void;
    setCells(cells: HighlightCell[]): void;
    setGhost(box: { x: number; y: number; w: number; h: number; height?: number; ok: boolean } | null): void;
    clear(): void;
  };
  setLabel(text: string | null, ok?: boolean, clientX?: number, clientY?: number): void;
  /** Executes a command and gives audio / toast feedback. */
  run<P, R>(def: CommandDef<P, R>, payload: P, opts?: { sound?: string; silent?: boolean }): Promise<CommandResult<R>>;
  placeStructure(key: string, x: number, y: number): void;
}

export type DragShape = 'line' | 'path' | 'rect';

export interface DragToolOptions {
  id: string;
  /**
   * line: straight along the dominant axis. path: an L (dominant axis first).
   * rect: filled rectangle.
   */
  shape: DragShape;
  /** Per-tile validity for the preview (the simulation stays authoritative). Default: every tile is fine. */
  valid?: (i: number, world: ClientWorld) => boolean;
  /** Total cost of the previewed tiles (only valid tiles are passed). */
  cost?: (tiles: number[], world: ClientWorld) => number;
  /** Called on release with every previewed tile in drag order, plus the drag's start and end tile. */
  commit(tiles: number[], drag: { x0: number; y0: number; x1: number; y1: number }): void;
  /** Largest allowed side of a rect / length of a line (default 64). */
  maxSpan?: number;
  cursor?: string;
}

function shapeTiles(world: ClientWorld, shape: DragShape, x0: number, y0: number, x1: number, y1: number, max: number): number[] {
  const size = world.size;
  const clampSpan = (a: number, b: number): number => (Math.abs(b - a) > max - 1 ? a + Math.sign(b - a) * (max - 1) : b);
  x1 = clampSpan(x0, x1);
  y1 = clampSpan(y0, y1);
  const out: number[] = [];
  if (shape === 'rect') {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push(y * size + x);
    }
    return out;
  }
  const horizontalFirst = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  if (shape === 'line') {
    if (horizontalFirst) y1 = y0;
    else x1 = x0;
  }
  const walk = (ax: number, ay: number, bx: number, by: number, skipFirst: boolean): void => {
    const dx = Math.sign(bx - ax);
    const dy = Math.sign(by - ay);
    let x = ax;
    let y = ay;
    let first = true;
    for (;;) {
      if (!(first && skipFirst)) out.push(y * size + x);
      first = false;
      if (x === bx && y === by) break;
      x += dx;
      y += dy;
    }
  };
  if (horizontalFirst) {
    walk(x0, y0, x1, y0, false);
    if (y1 !== y0) walk(x1, y0, x1, y1, true);
  } else {
    walk(x0, y0, x0, y1, false);
    if (x1 !== x0) walk(x0, y1, x1, y1, true);
  }
  return out;
}

/** Click-drag tool for zones, roads, rails, pipes, power lines and bulldozing. */
export function dragTool(host: ToolHost, opts: DragToolOptions): Tool {
  let start: { x: number; y: number } | null = null;
  let tiles: number[] = [];
  let end = { x: 0, y: 0 };
  const preview = (p: PointerInfo): void => {
    if (!start || !p.tile) return;
    end = { x: p.tile.x, y: p.tile.y };
    tiles = shapeTiles(host.world, opts.shape, start.x, start.y, end.x, end.y, opts.maxSpan ?? 64);
    const cells: HighlightCell[] = [];
    const good: number[] = [];
    for (const i of tiles) {
      const ok = opts.valid ? opts.valid(i, host.world) : true;
      cells.push({ i, ok });
      if (ok) good.push(i);
    }
    host.highlight.setCells(cells);
    if (opts.cost) {
      const cost = opts.cost(good, host.world);
      const affordable = cost <= host.funds();
      host.setLabel(`${money(cost)}${affordable ? '' : ' (not enough funds)'}`, affordable && good.length > 0, p.clientX, p.clientY);
    } else {
      host.setLabel(`${tiles.length} tile${tiles.length === 1 ? '' : 's'}`, true, p.clientX, p.clientY);
    }
  };
  const reset = (): void => {
    start = null;
    tiles = [];
    host.highlight.setCells([]);
    host.setLabel(null);
  };
  return {
    id: opts.id,
    cursor: opts.cursor,
    onHover: (p) => host.highlight.setHover(p.tile ? p.tile.i : -1),
    onDown: (p) => {
      if (!p.tile) return;
      start = { x: p.tile.x, y: p.tile.y };
      preview(p);
    },
    onDrag: preview,
    onUp: () => {
      if (start && tiles.length > 0) opts.commit(tiles, { x0: start.x, y0: start.y, x1: end.x, y1: end.y });
      reset();
    },
    onCancel: reset,
    onExit: () => {
      reset();
      host.highlight.clear();
    },
  };
}

export interface StructureToolOptions {
  /** Toolbar tool id (defaults to the def key). */
  id?: string;
  /** Extra client-side placement rule for the preview. Return an error message or null. */
  check?: (x: number, y: number, world: ClientWorld) => string | null;
  /** Overrides the default action (CoreCommands.PlaceStructure). */
  commit?: (x: number, y: number) => void;
  /** Ghost height in world units. */
  height?: number;
}

/** Stamps a structure: footprint ghost, live cost, red when the site is invalid. */
export function structureTool(host: ToolHost, defKey: string, opts: StructureToolOptions = {}): Tool {
  const place = (p: PointerInfo, commit: boolean): void => {
    const def = host.world.defs.get(defKey);
    if (!def || !p.tile) {
      host.highlight.setGhost(null);
      host.setLabel(null);
      return;
    }
    const { x, y } = footprintOrigin(p.tile.x, p.tile.y, def.w, def.h);
    let err = host.lockOf(defKey) ?? checkFootprint(host.world, def, x, y);
    if (!err && opts.check) err = opts.check(x, y, host.world);
    if (!err && def.cost > host.funds()) err = 'Not enough funds';
    host.highlight.setGhost({ x, y, w: def.w, h: def.h, height: opts.height ?? 0.5 + Math.min(def.w, def.h) * 0.3, ok: !err });
    host.setLabel(err ? `${money(def.cost)} · ${err}` : money(def.cost), !err, p.clientX, p.clientY);
    if (commit && !err) {
      if (opts.commit) opts.commit(x, y);
      else host.placeStructure(defKey, x, y);
    }
  };
  return {
    id: opts.id ?? defKey,
    onHover: (p) => place(p, false),
    onDown: (p) => place(p, true),
    onDrag: (p) => place(p, false),
    onExit: () => {
      host.highlight.clear();
      host.setLabel(null);
    },
  };
}

export interface BrushToolOptions {
  id: string;
  /** Applied on press and then every `repeatMs` while the button is held (default 140 ms). */
  apply(p: PointerInfo): void;
  repeatMs?: number;
  /** Tiles highlighted around the cursor (default: just the hovered tile). */
  footprint?: (tile: { x: number; y: number; i: number }, world: ClientWorld) => number[];
  label?: (p: PointerInfo) => string | null;
  cursor?: string;
}

/** Press-and-hold brush (terrain sculpting, tree planting). */
export function brushTool(host: ToolHost, opts: BrushToolOptions): Tool {
  let acc = 0;
  const show = (p: PointerInfo): void => {
    if (!p.tile) {
      host.highlight.setCells([]);
      host.setLabel(null);
      return;
    }
    if (opts.footprint) host.highlight.setCells(opts.footprint(p.tile, host.world).map((i) => ({ i, ok: true })));
    else host.highlight.setHover(p.tile.i);
    const text = opts.label?.(p) ?? null;
    host.setLabel(text, true, p.clientX, p.clientY);
  };
  return {
    id: opts.id,
    cursor: opts.cursor,
    onHover: show,
    onDown: (p) => {
      acc = 0;
      show(p);
      if (p.tile) opts.apply(p);
    },
    onDrag: show,
    onHold: (p, dt) => {
      acc += dt * 1000;
      if (acc >= (opts.repeatMs ?? 140)) {
        acc = 0;
        if (p.tile) opts.apply(p);
      }
    },
    onExit: () => {
      host.highlight.clear();
      host.setLabel(null);
    },
  };
}

/** Single-click tool (query, dispatch, disaster targeting). */
export function pointTool(host: ToolHost, opts: { id: string; commit(p: PointerInfo): void; cursor?: string; label?: string }): Tool {
  return {
    id: opts.id,
    cursor: opts.cursor,
    onHover: (p) => {
      host.highlight.setHover(p.tile ? p.tile.i : -1);
      if (opts.label) host.setLabel(p.tile ? opts.label : null, true, p.clientX, p.clientY);
    },
    onDown: (p) => {
      if (p.tile) opts.commit(p);
    },
    onExit: () => {
      host.highlight.clear();
      host.setLabel(null);
    },
  };
}
