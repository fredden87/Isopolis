/**
 * Pure transport rules shared by the simulation (authoritative) and the client (live
 * preview): network classification, the slope rule, crossings, automatic bridges and
 * tunnels (SPEC 8.1, 8.2) and the station site rules (SPEC 8.3).
 */
import { SURFACE_NONE, SURFACE_RUBBLE, SURFACE_STRUCTURE, type Grid } from '@core/grid';
import {
  SURFACE_CROSSING,
  SURFACE_HIGHWAY,
  SURFACE_RAIL,
  SURFACE_RAMP,
  SURFACE_ROAD,
  TRANSPORT_DEFS,
  TRANSPORT_LAYERS,
  TRANSPORT_TUNNEL_LAYER,
  type BuildKind,
} from './contracts';
import {
  BRIDGE_MAX_SPAN,
  NETWORKS,
  RAIL_BRIDGE_MAX_SPAN,
  TUNNEL_COST,
  TUNNEL_HIGHWAY,
  TUNNEL_MAX,
  TUNNEL_NS,
  TUNNEL_RAIL,
  TUNNEL_ROAD,
  bridgeTileCost,
  bridgeTypeForSpan,
  tunnelAlongY,
  tunnelNet,
} from './config';

/** Surface id of a lone power line (SPEC 2.1, power slice). */
export const SURFACE_POWER_LINE_ID = 20;

/** Car network classes. */
export const CAR_NONE = 0;
export const CAR_ROAD = 1;
export const CAR_HIGHWAY = 2;
export const CAR_RAMP = 3;
export const CAR_CROSSING = 4;

const EMPTY = new Uint8Array(0);

/** Raw data of an optional layer (empty when the layer does not exist yet, e.g. on the client). */
export function layerData(world: Grid, id: string): ArrayLike<number> {
  return world.hasLayer(id) ? world.layer(id).data : EMPTY;
}

export function isNetworkSurface(s: number): boolean {
  return s >= SURFACE_ROAD && s <= SURFACE_RAMP;
}

/** Car class of a tile, including tunnel interiors. */
export function carClass(surface: number, tunnel: number): number {
  if (tunnel) {
    const n = tunnelNet(tunnel);
    return n === TUNNEL_ROAD ? CAR_ROAD : n === TUNNEL_HIGHWAY ? CAR_HIGHWAY : CAR_NONE;
  }
  switch (surface) {
    case SURFACE_ROAD:
      return CAR_ROAD;
    case SURFACE_HIGHWAY:
      return CAR_HIGHWAY;
    case SURFACE_RAMP:
      return CAR_RAMP;
    case SURFACE_CROSSING:
      return CAR_CROSSING;
    default:
      return CAR_NONE;
  }
}

/** Car capacity of a car class (SPEC 8.1). */
export function capacityOf(cls: number): number {
  return cls === CAR_HIGHWAY ? NETWORKS.highway.capacity : cls === CAR_RAMP ? NETWORKS.ramp.capacity : cls ? NETWORKS.road.capacity : 0;
}

/** Cars may drive between two adjacent tiles of these classes (highways join roads only via ramps). */
export function carsConnect(a: number, b: number): boolean {
  if (!a || !b) return false;
  if (a === CAR_HIGHWAY) return b === CAR_HIGHWAY || b === CAR_RAMP;
  if (b === CAR_HIGHWAY) return a === CAR_RAMP;
  return true;
}

export function isRailSurface(s: number): boolean {
  return s === SURFACE_RAIL || s === SURFACE_CROSSING;
}

export function isRailTile(surface: number, tunnel: number): boolean {
  return tunnel ? tunnelNet(tunnel) === TUNNEL_RAIL : isRailSurface(surface);
}

/** Road-like surfaces for the crossing and ramp rules. */
function isRoadSurface(s: number): boolean {
  return s === SURFACE_ROAD || s === SURFACE_CROSSING || s === SURFACE_RAMP;
}

/**
 * The slope rule (SPEC 8.1): 'flat', 'x' (a straight ramp rising along x), 'y'
 * (rising along y), or null when the tile is too steep for a network.
 */
export function slopeAxis(world: Grid, i: number): 'flat' | 'x' | 'y' | null {
  const x = world.xOf(i);
  const y = world.yOf(i);
  const nw = world.cornerH(x, y);
  const ne = world.cornerH(x + 1, y);
  const sw = world.cornerH(x, y + 1);
  const se = world.cornerH(x + 1, y + 1);
  if (nw === ne && ne === sw && sw === se) return 'flat';
  if (nw === sw && ne === se && Math.abs(nw - ne) === 1) return 'x';
  if (nw === ne && sw === se && Math.abs(nw - sw) === 1) return 'y';
  return null;
}

export interface PlanStep {
  i: number;
  /** New surface kind, or 0 to leave the surface alone (tunnels, subway). */
  surface: number;
  /** New transport.deck value (0 grade, 1 bridge, 2 tunnel). */
  deck: number;
  /** New transport.tunnel code (0 = none). */
  tunnel: number;
  subway: boolean;
  cost: number;
}

export interface BuildPlan {
  steps: PlanStep[];
  cost: number;
  /** Tiles that already carry this network (no cost, not an error). */
  existing: number[];
  /** Refused tiles with the reason. */
  errors: Map<number, string>;
  /** First refusal reason, for the player. */
  error: string | null;
  bridges: number;
  tunnels: number;
}

type Axis = 'x' | 'y';

function moveAxis(world: Grid, a: number, b: number): Axis {
  return world.yOf(a) === world.yOf(b) ? 'x' : 'y';
}

/** The axes the drag uses at tile k (none for a single tile, two at a corner). */
function axesAt(world: Grid, tiles: readonly number[], k: number): Axis[] {
  const out: Axis[] = [];
  const prev = tiles[k - 1];
  const next = tiles[k + 1];
  const cur = tiles[k]!;
  if (prev !== undefined) out.push(moveAxis(world, prev, cur));
  if (next !== undefined) {
    const a = moveAxis(world, cur, next);
    if (!out.includes(a)) out.push(a);
  }
  return out;
}

function neighborSurface(world: Grid, i: number, dx: number, dy: number, planned: Map<number, number>): number {
  const x = world.xOf(i) + dx;
  const y = world.yOf(i) + dy;
  if (!world.inBounds(x, y)) return -1;
  const j = world.idx(x, y);
  return planned.get(j) ?? world.surface.data[j] ?? 0;
}

/** True when no tile along `axis` next to i carries a network of the given test. */
function noNeighborAlong(world: Grid, i: number, axis: Axis, test: (s: number) => boolean, planned: Map<number, number>): boolean {
  const [dx, dy] = axis === 'x' ? [1, 0] : [0, 1];
  return !test(neighborSurface(world, i, dx, dy, planned)) && !test(neighborSurface(world, i, -dx, -dy, planned));
}

function touches(world: Grid, i: number, test: (s: number) => boolean, planned: Map<number, number>): boolean {
  return (
    test(neighborSurface(world, i, 0, -1, planned)) ||
    test(neighborSurface(world, i, 1, 0, planned)) ||
    test(neighborSurface(world, i, 0, 1, planned)) ||
    test(neighborSurface(world, i, -1, 0, planned))
  );
}

interface GradeResult {
  /** 'new' builds, 'existing' already there, 'error' refused. */
  status: 'new' | 'existing' | 'error';
  surface: number;
  cost: number;
  reason: string;
  /** Refused because the ground is too steep (a tunnel may help). */
  steep: boolean;
}

function gradeError(reason: string, steep = false): GradeResult {
  return { status: 'error', surface: 0, cost: 0, reason, steep };
}

/** Evaluates one dry tile for an at-grade network piece. */
function evalGrade(world: Grid, kind: BuildKind, i: number, axes: Axis[], planned: Map<number, number>, deck: ArrayLike<number>, tunnel: ArrayLike<number>): GradeResult {
  const spec = NETWORKS[kind];
  const s = planned.get(i) ?? world.surface.data[i] ?? 0;
  const tun = tunnel[i] ?? 0;
  if ((deck[i] ?? 0) === 2 || tun) {
    if (tun && kind !== 'ramp' && tunnelNet(tun) === (kind === 'road' ? TUNNEL_ROAD : kind === 'highway' ? TUNNEL_HIGHWAY : TUNNEL_RAIL)) {
      return { status: 'existing', surface: 0, cost: 0, reason: '', steep: false };
    }
    return gradeError('A tunnel runs below this tile');
  }
  if (world.isWater(i)) return gradeError(kind === 'ramp' ? 'On-ramps cannot be built on water' : 'Cannot build on water');
  // Already there?
  if (s === spec.surface) return { status: 'existing', surface: s, cost: 0, reason: '', steep: false };
  if (s === SURFACE_CROSSING && (kind === 'road' || kind === 'rail')) return { status: 'existing', surface: s, cost: 0, reason: '', steep: false };
  if (s === SURFACE_RAMP && (kind === 'road' || kind === 'highway')) return { status: 'existing', surface: s, cost: 0, reason: '', steep: false };
  const slope = slopeAxis(world, i);
  const along = axes.length === 1 ? axes[0]! : null;
  const slopeOk = slope === 'flat' || (slope !== null && axes.every((a) => a === slope));
  let surface = spec.surface;
  if (s === SURFACE_STRUCTURE) return gradeError('The site is occupied');
  if (s === SURFACE_RAIL || s === SURFACE_ROAD) {
    const crossingWanted = (kind === 'road' && s === SURFACE_RAIL) || (kind === 'rail' && s === SURFACE_ROAD);
    if (kind === 'ramp' && s === SURFACE_ROAD) {
      surface = SURFACE_RAMP;
    } else if (!crossingWanted) {
      if (kind === 'highway') return gradeError('Highways cannot cross at grade: join roads with an on-ramp');
      return gradeError(kind === 'ramp' ? 'On-ramps cannot be built on a railway' : 'The site is occupied');
    } else {
      if (slope !== 'flat') return gradeError('Crossings need level ground');
      if (!along) return gradeError('Cross in a straight line at a right angle');
      const other: Axis = along === 'x' ? 'y' : 'x';
      // The existing line must run along `other`, i.e. have no neighbour along the new line.
      const test = s === SURFACE_RAIL ? isRailSurface : isRoadSurface;
      if (!noNeighborAlong(world, i, along, test, planned)) return gradeError('Road and rail may only cross at a right angle');
      if (!noNeighborAlong(world, i, other, (v) => v === SURFACE_CROSSING, planned)) return gradeError('Crossings cannot be next to each other');
      surface = SURFACE_CROSSING;
    }
  } else if (s === SURFACE_HIGHWAY) {
    return gradeError(kind === 'ramp' ? 'Build the on-ramp next to the highway' : kind === 'rail' ? 'Rail cannot cross a highway' : 'Use an on-ramp to join a highway');
  } else if (s === SURFACE_CROSSING || s === SURFACE_RAMP) {
    return gradeError(kind === 'rail' ? 'Rail cannot cross an on-ramp' : 'The site is occupied');
  } else if (s !== SURFACE_NONE && s !== SURFACE_RUBBLE && s !== SURFACE_POWER_LINE_ID) {
    return gradeError('The site is occupied');
  }
  if (!slopeOk) return gradeError('Too steep: networks need level ground or a straight ramp', true);
  if (kind === 'ramp') {
    const hw = touches(world, i, (v) => v === SURFACE_HIGHWAY, planned);
    const rd = touches(world, i, (v) => v === SURFACE_ROAD || v === SURFACE_CROSSING, planned) || s === SURFACE_ROAD;
    if (!hw || !rd) return gradeError('An on-ramp must touch a highway and a road');
  }
  const cost = surface === SURFACE_RAMP && kind === 'ramp' ? NETWORKS.ramp.cost : spec.cost;
  return { status: 'new', surface, cost, reason: '', steep: false };
}

function tunnelCode(kind: BuildKind, axis: Axis): number {
  const net = kind === 'road' ? TUNNEL_ROAD : kind === 'highway' ? TUNNEL_HIGHWAY : TUNNEL_RAIL;
  return net | (axis === 'y' ? TUNNEL_NS : 0);
}

export interface PlanOptions {
  /** Current calendar year (unlock years). */
  year: number;
}

/**
 * Plans building `kind` along the dragged tiles. The plan is the single source of
 * truth for what the Build command does and for the tool's live preview.
 */
export function planBuild(world: Grid, kind: BuildKind, tiles: readonly number[], opts: PlanOptions): BuildPlan {
  const plan: BuildPlan = { steps: [], cost: 0, existing: [], errors: new Map(), error: null, bridges: 0, tunnels: 0 };
  const spec = NETWORKS[kind];
  const refuse = (i: number, reason: string): void => {
    if (!plan.errors.has(i)) plan.errors.set(i, reason);
    if (!plan.error) plan.error = reason;
  };
  // Drop duplicates and out-of-range tiles while keeping the drag order.
  const seen = new Set<number>();
  const list: number[] = [];
  for (const i of tiles) {
    if (!Number.isInteger(i) || i < 0 || i >= world.tileCount || seen.has(i)) continue;
    seen.add(i);
    list.push(i);
  }
  if (spec.unlockYear !== undefined && opts.year < spec.unlockYear) {
    for (const i of list) refuse(i, `${spec.name} is available from ${spec.unlockYear}`);
    return plan;
  }
  const add = (step: PlanStep): void => {
    plan.steps.push(step);
    plan.cost += step.cost;
  };
  if (kind === 'subway') {
    const sub = layerData(world, TRANSPORT_LAYERS.subway);
    for (const i of list) {
      if ((sub[i] ?? 0) !== 0) plan.existing.push(i);
      else add({ i, surface: 0, deck: 0, tunnel: 0, subway: true, cost: spec.cost });
    }
    return plan;
  }
  const deck = layerData(world, TRANSPORT_LAYERS.deck);
  const tunnel = layerData(world, TRANSPORT_TUNNEL_LAYER);
  const planned = new Map<number, number>();
  /** Whether tile k ended up carrying the network (new or existing). */
  const carried: boolean[] = new Array<boolean>(list.length).fill(false);
  let k = 0;
  while (k < list.length) {
    const i = list[k]!;
    const axes = axesAt(world, list, k);
    const water = world.isWater(i);
    const s = world.surface.data[i] ?? 0;
    if (water && kind !== 'ramp' && !(s === spec.surface && (deck[i] ?? 0) === 1)) {
      // ---- automatic bridge: the run of new water tiles from k
      let m = k;
      while (m + 1 < list.length && world.isWater(list[m + 1]!)) m++;
      const prev = k > 0 ? list[k - 1]! : -1;
      const next = m + 1 < list.length ? list[m + 1]! : -1;
      let reason: string | null = null;
      if (prev < 0 || !carried[k - 1] || world.isWater(prev)) reason = 'A bridge needs land at both ends';
      else if (next < 0) reason = 'A bridge needs land at both ends';
      const axis: Axis | null = prev >= 0 ? moveAxis(world, prev, i) : null;
      if (!reason && axis) {
        for (let j = k; j <= m + 1 && !reason; j++) {
          if (moveAxis(world, list[j - 1]!, list[j]!) !== axis) reason = 'Bridges must be straight';
        }
      }
      const span = m - k + 1;
      const maxSpan = kind === 'rail' ? RAIL_BRIDGE_MAX_SPAN : BRIDGE_MAX_SPAN;
      if (!reason && (span > maxSpan || (kind !== 'rail' && bridgeTypeForSpan(span) === 0))) reason = `Too wide to bridge (at most ${maxSpan} tiles)`;
      if (!reason) {
        for (let j = k; j <= m && !reason; j++) {
          const t = list[j]!;
          if ((world.surface.data[t] ?? 0) !== SURFACE_NONE) reason = 'Bridges cannot cross other bridges';
        }
      }
      if (!reason && next >= 0) {
        const landing = evalGrade(world, kind, next, axesAt(world, list, m + 1), planned, deck, tunnel);
        if (landing.status === 'error') reason = 'A bridge needs land at both ends';
      }
      if (reason) {
        for (let j = k; j <= m; j++) refuse(list[j]!, reason);
        k = m + 1;
        continue;
      }
      const cost = bridgeTileCost(kind, span);
      for (let j = k; j <= m; j++) {
        const t = list[j]!;
        add({ i: t, surface: spec.surface, deck: 1, tunnel: 0, subway: false, cost });
        planned.set(t, spec.surface);
        carried[j] = true;
      }
      plan.bridges++;
      k = m + 1;
      continue;
    }
    if (water && s === spec.surface) {
      plan.existing.push(i);
      carried[k] = true;
      k++;
      continue;
    }
    const r = evalGrade(world, kind, i, axes, planned, deck, tunnel);
    if (r.status === 'existing') {
      plan.existing.push(i);
      carried[k] = true;
      k++;
      continue;
    }
    if (r.status === 'new') {
      add({ i, surface: r.surface, deck: 0, tunnel: 0, subway: false, cost: r.cost });
      planned.set(i, r.surface);
      carried[k] = true;
      k++;
      continue;
    }
    // ---- automatic tunnel through a hillside
    if (r.steep && kind !== 'ramp' && k > 0 && carried[k - 1]) {
      const tunnelEnd = tryTunnel(world, kind, list, k, planned, deck, tunnel);
      if (tunnelEnd.ok) {
        const axis = moveAxis(world, list[k - 1]!, i);
        for (let j = k; j < tunnelEnd.exit; j++) {
          add({ i: list[j]!, surface: 0, deck: 2, tunnel: tunnelCode(kind, axis), subway: false, cost: TUNNEL_COST });
          carried[j] = true;
        }
        plan.tunnels++;
        k = tunnelEnd.exit;
        continue;
      }
      if (tunnelEnd.reason) {
        refuse(i, tunnelEnd.reason);
        k++;
        continue;
      }
    }
    refuse(i, r.reason);
    k++;
  }
  return plan;
}

/** Looks for a straight bore from list[k] that emerges at the entry level. */
function tryTunnel(
  world: Grid,
  kind: BuildKind,
  list: readonly number[],
  k: number,
  planned: Map<number, number>,
  deck: ArrayLike<number>,
  tunnel: ArrayLike<number>,
): { ok: boolean; exit: number; reason: string | null } {
  const entry = list[k - 1]!;
  if (world.isWater(entry) || !world.isFlat(entry)) return { ok: false, exit: k, reason: null };
  const level = world.tileMinH(entry);
  const first = list[k]!;
  if (world.tileMinH(first) < level || world.tileMaxH(first) <= level) return { ok: false, exit: k, reason: null };
  const axis = moveAxis(world, entry, first);
  /** A bore needs ground fully above it somewhere (no tunnels under small bumps). */
  let deep = false;
  for (let j = k; j < list.length && j - k <= TUNNEL_MAX; j++) {
    const t = list[j]!;
    if (moveAxis(world, list[j - 1]!, t) !== axis) return { ok: false, exit: k, reason: 'Tunnels must be straight' };
    if (world.isWater(t)) return { ok: false, exit: k, reason: 'A tunnel cannot surface in water' };
    if (j > k && world.isFlat(t) && world.tileMinH(t) === level) {
      // Candidate exit portal: it must take the network at grade.
      if (!deep) return { ok: false, exit: k, reason: null };
      const r = evalGrade(world, kind, t, axesAt(world, list, j), planned, deck, tunnel);
      if (r.status === 'error') return { ok: false, exit: k, reason: 'The tunnel exit is blocked' };
      return { ok: true, exit: j, reason: null };
    }
    if (world.tileMinH(t) > level) deep = true;
    if (j - k >= TUNNEL_MAX) break;
    if ((deck[t] ?? 0) !== 0 || (tunnel[t] ?? 0) !== 0) return { ok: false, exit: k, reason: 'Tunnels cannot cross' };
    if (isNetworkSurface(world.surface.data[t] ?? 0)) return { ok: false, exit: k, reason: 'A tunnel cannot pass under another network' };
    if (world.tileMinH(t) < level) return { ok: false, exit: k, reason: 'The tunnel would break out of the hillside' };
  }
  return { ok: false, exit: k, reason: `A tunnel needs an exit at the same level within ${TUNNEL_MAX} tiles` };
}

// ------------------------------------------------------------------ bridges and tunnels as built

export interface SpanInfo {
  axis: Axis;
  /** First and last tile index of the deck / bore along the axis. */
  start: number;
  end: number;
  length: number;
}

/** The straight run of tiles with `deck` = value through tile i (the longer axis wins). */
export function spanThrough(world: Grid, i: number, value: number): SpanInfo | null {
  const deck = layerData(world, TRANSPORT_LAYERS.deck);
  if ((deck[i] ?? 0) !== value) return null;
  const tunnel = layerData(world, TRANSPORT_TUNNEL_LAYER);
  const run = (dx: number, dy: number): [number, number] => {
    let a = 0;
    let b = 0;
    const x = world.xOf(i);
    const y = world.yOf(i);
    while (world.inBounds(x - (a + 1) * dx, y - (a + 1) * dy) && (deck[world.idx(x - (a + 1) * dx, y - (a + 1) * dy)] ?? 0) === value) a++;
    while (world.inBounds(x + (b + 1) * dx, y + (b + 1) * dy) && (deck[world.idx(x + (b + 1) * dx, y + (b + 1) * dy)] ?? 0) === value) b++;
    return [a, b];
  };
  let axis: Axis;
  if (value === 2 && (tunnel[i] ?? 0)) axis = tunnelAlongY(tunnel[i] ?? 0) ? 'y' : 'x';
  else {
    const [ax, bx] = run(1, 0);
    const [ay, by] = run(0, 1);
    axis = ax + bx >= ay + by ? 'x' : 'y';
  }
  const [dx, dy] = axis === 'x' ? [1, 0] : [0, 1];
  const [a, b] = run(dx, dy);
  const x = world.xOf(i);
  const y = world.yOf(i);
  return { axis, start: world.idx(x - a * dx, y - a * dy), end: world.idx(x + b * dx, y + b * dy), length: a + b + 1 };
}

/** Bridge type name of the bridge through tile i. */
export function bridgeName(world: Grid, i: number): string | null {
  const span = spanThrough(world, i, 1);
  if (!span) return null;
  const s = world.surface.data[i] ?? 0;
  if (s === SURFACE_RAIL) return 'Rail bridge';
  const t = bridgeTypeForSpan(span.length);
  return t === 1 ? 'Causeway' : t === 2 ? 'Truss bridge' : 'Suspension bridge';
}

// ------------------------------------------------------------------ stations

function perimeterTouches(world: Grid, x: number, y: number, w: number, h: number, test: (i: number) => boolean): boolean {
  for (let xx = x; xx < x + w; xx++) {
    if (world.inBounds(xx, y - 1) && test(world.idx(xx, y - 1))) return true;
    if (world.inBounds(xx, y + h) && test(world.idx(xx, y + h))) return true;
  }
  for (let yy = y; yy < y + h; yy++) {
    if (world.inBounds(x - 1, yy) && test(world.idx(x - 1, yy))) return true;
    if (world.inBounds(x + w, yy) && test(world.idx(x + w, yy))) return true;
  }
  return false;
}

/** SPEC 8.3 station site rules (after the generic footprint checks). */
export function stationSiteError(world: Grid, key: string, x: number, y: number, w: number, h: number): string | null {
  const surface = world.surface.data;
  const sub = layerData(world, TRANSPORT_LAYERS.subway);
  const rail = (i: number): boolean => isRailSurface(surface[i] ?? 0);
  const road = (i: number): boolean => isRoadSurface(surface[i] ?? 0);
  switch (key) {
    case TRANSPORT_DEFS.railStation:
      return perimeterTouches(world, x, y, w, h, rail) ? null : 'A rail station must touch a rail line';
    case TRANSPORT_DEFS.busDepot:
      return perimeterTouches(world, x, y, w, h, road) ? null : 'A bus depot must touch a road';
    case TRANSPORT_DEFS.subwayStation:
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if ((sub[world.idx(xx, yy)] ?? 0) === 0) return 'A subway station must sit on a subway tube';
      return null;
    case TRANSPORT_DEFS.junction: {
      const i = world.idx(x, y);
      if ((sub[i] ?? 0) === 0) return 'A junction must sit on a subway tube';
      return perimeterTouches(world, x, y, w, h, rail) ? null : 'A junction must touch the end of a rail line';
    }
    default:
      return null;
  }
}
