/**
 * Transport simulation state: the derived caches (car graph, access map, station
 * networks, destinations) and the persisted traffic statistics (SPEC 8.4, 8.5).
 * Persistent truth lives in the transport layers and in `TrafficStats` (serialized).
 */
import { S_ABANDONED, S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_POWER, type Layer, type Structure } from '@core/grid';
import type { SimCore } from '@core/sim';
import { ZONE_DEFS } from '@features/zoning/contracts';
import { ACCESS_RADIUS, ACCESS_STATIONS, TRAFFIC, TRANSIT_STATIONS } from '../config';
import { TRANSPORT_DEFS, TRANSPORT_LAYERS, TRANSPORT_TUNNEL_LAYER } from '../contracts';
import { CAR_CROSSING, CAR_HIGHWAY, CAR_NONE, CAR_RAMP, CAR_ROAD, capacityOf, carClass, isRailTile } from '../rules';

/** Private, persisted (not synced) layer: accumulated car load per tile. */
export const LOAD_LAYER = 'transport.load';

const WORKING_MASK = S_NO_POWER | S_DISABLED | S_CONSTRUCTING | S_BURNING;

/** A structure "works" (SPEC 2.3). */
export function works(s: Structure): boolean {
  return (s.state & WORKING_MASK) === 0;
}

/** Serialized traffic statistics (canonical plain data). */
export interface TrafficStats {
  /** Round-robin position in the residential building list. */
  cursor: number;
  monthTrips: number;
  monthOk: number;
  monthTransit: number;
  lastTrips: number;
  lastOk: number;
  transitShare: number;
  avgTraffic: number;
  /** Commute blocks (TRAFFIC.block tiles square), row by row. */
  blockSide: number;
  score: number[];
  seen: number[];
  att: number[];
  ok: number[];
}

export function emptyStats(blockSide: number): TrafficStats {
  const n = blockSide * blockSide;
  return {
    cursor: 0,
    monthTrips: 0,
    monthOk: 0,
    monthTransit: 0,
    lastTrips: 0,
    lastOk: 0,
    transitShare: 0,
    avgTraffic: 0,
    blockSide,
    score: new Array<number>(n).fill(TRAFFIC.commuteDefault),
    seen: new Array<number>(n).fill(0),
    att: new Array<number>(n).fill(0),
    ok: new Array<number>(n).fill(0),
  };
}

export interface StationInfo {
  s: Structure;
  comp: number;
}

export class TransportState {
  readonly traffic: Layer<Uint8Array>;
  readonly subway: Layer<Uint8Array>;
  readonly deck: Layer<Uint8Array>;
  readonly tunnel: Layer<Uint8Array>;
  readonly load: Layer<Float32Array>;

  stats: TrafficStats = emptyStats(0);

  /** Car class per tile (cache of surface + tunnel). */
  cls = new Uint8Array(0);
  /** Number of access sources within ACCESS_RADIUS (SPEC 8.5). */
  accessCount = new Uint16Array(0);
  private source = new Uint8Array(0);
  /** 1 = a road tile next to a commercial / industrial building with jobs. */
  destRoad = new Uint8Array(0);
  destCount = 0;
  /** Transit component of a station within TRAFFIC.stationRadius, or -1. */
  nearStation = new Int32Array(0);
  /** 1 = within TRAFFIC.busRadius of a working bus depot. */
  busNear = new Uint8Array(0);
  compStations: number[] = [];
  compHasDest: boolean[] = [];
  stations: StationInfo[] = [];
  /** commuteScore per block, averaged over the 3 × 3 neighbourhood. */
  blockAvg = new Float64Array(0);

  destDirty = true;
  netDirty = true;

  // BFS scratch
  private stamp = new Uint32Array(0);
  private stampGen = 0;
  private prev = new Int32Array(0);
  private dist = new Uint8Array(0);
  private queue = new Int32Array(0);

  constructor(private readonly sim: SimCore) {
    const w = sim.world;
    this.traffic = w.addLayer<Uint8Array>({ id: TRANSPORT_LAYERS.traffic, type: 'u8', sync: 'slow' });
    this.subway = w.addLayer<Uint8Array>({ id: TRANSPORT_LAYERS.subway, type: 'u8', sync: true });
    this.deck = w.addLayer<Uint8Array>({ id: TRANSPORT_LAYERS.deck, type: 'u8', sync: true });
    this.tunnel = w.addLayer<Uint8Array>({ id: TRANSPORT_TUNNEL_LAYER, type: 'u8', sync: true });
    this.load = w.addLayer<Float32Array>({ id: LOAD_LAYER, type: 'f32', sync: false });
  }

  get size(): number {
    return this.sim.world.size;
  }

  blockSideFor(size: number): number {
    return Math.max(1, Math.ceil(size / TRAFFIC.block));
  }

  /** Clears everything (CoreEvents.Reset). */
  reset(): void {
    this.stats = emptyStats(this.blockSideFor(this.size));
    this.allocate();
  }

  private allocate(): void {
    const n = this.sim.world.tileCount;
    if (this.cls.length !== n) {
      this.cls = new Uint8Array(n);
      this.accessCount = new Uint16Array(n);
      this.source = new Uint8Array(n);
      this.destRoad = new Uint8Array(n);
      this.nearStation = new Int32Array(n).fill(-1);
      this.busNear = new Uint8Array(n);
      this.stamp = new Uint32Array(n);
      this.prev = new Int32Array(n);
      this.dist = new Uint8Array(n);
      this.queue = new Int32Array(n);
      this.stampGen = 0;
    }
    const side = this.blockSideFor(this.size);
    if (this.stats.blockSide !== side || this.stats.score.length !== side * side) this.stats = emptyStats(side);
    if (this.blockAvg.length !== side * side) this.blockAvg = new Float64Array(side * side);
  }

  /** Rebuilds every derived cache from the layers and structures (CoreEvents.Rebuild). */
  rebuild(): void {
    this.allocate();
    const w = this.sim.world;
    const n = w.tileCount;
    const surface = w.surface.data;
    const tunnel = this.tunnel.data;
    for (let i = 0; i < n; i++) this.cls[i] = carClass(surface[i] ?? 0, tunnel[i] ?? 0);
    this.source.fill(0);
    this.accessCount.fill(0);
    for (let i = 0; i < n; i++) if (this.isSourceNow(i)) this.setSource(i, true);
    this.destDirty = true;
    this.netDirty = true;
    this.refreshBlockAverages();
  }

  // ------------------------------------------------------------------ access (SPEC 8.5)

  private isSourceNow(i: number): boolean {
    const c = this.cls[i] ?? 0;
    if ((c === CAR_ROAD || c === CAR_RAMP || c === CAR_CROSSING) && (this.tunnel.data[i] ?? 0) === 0) return true;
    const s = this.sim.structures.at(i);
    return s !== undefined && ACCESS_STATIONS.includes(s.key);
  }

  private setSource(i: number, on: boolean): void {
    if ((this.source[i] === 1) === on) return;
    this.source[i] = on ? 1 : 0;
    const w = this.sim.world;
    const size = w.size;
    const x = i % size;
    const y = (i / size) | 0;
    const d = on ? 1 : -1;
    const r = ACCESS_RADIUS;
    for (let yy = Math.max(0, y - r); yy <= Math.min(size - 1, y + r); yy++) {
      for (let xx = Math.max(0, x - r); xx <= Math.min(size - 1, x + r); xx++) {
        const j = yy * size + xx;
        this.accessCount[j] = (this.accessCount[j] ?? 0) + d;
      }
    }
  }

  /** Re-reads one tile after it changed (network built / removed, structure placed / removed). */
  refreshTile(i: number): void {
    if (i < 0 || i >= this.cls.length) return;
    const w = this.sim.world;
    this.cls[i] = carClass(w.surface.data[i] ?? 0, this.tunnel.data[i] ?? 0);
    this.setSource(i, this.isSourceNow(i));
  }

  refreshRect(x: number, y: number, wd: number, ht: number): void {
    const size = this.size;
    for (let yy = Math.max(0, y); yy < Math.min(size, y + ht); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(size, x + wd); xx++) this.refreshTile(yy * size + xx);
    }
  }

  hasAccess(i: number): boolean {
    return (this.accessCount[i] ?? 0) > 0;
  }

  // ------------------------------------------------------------------ destinations and stations

  /** Commercial / industrial buildings that offer jobs (SPEC 8.4 "with free jobs"). */
  private isDestination(s: Structure): boolean {
    return (s.key === ZONE_DEFS.c || s.key === ZONE_DEFS.i) && s.jobs > 0 && (s.state & S_ABANDONED) === 0;
  }

  /** Recomputes the destination road tiles. */
  refreshDestinations(): void {
    this.destDirty = false;
    const w = this.sim.world;
    const size = w.size;
    this.destRoad.fill(0);
    let count = 0;
    const mark = (x: number, y: number): void => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      const j = y * size + x;
      const c = this.cls[j] ?? 0;
      if (c !== CAR_NONE && c !== CAR_HIGHWAY && (this.tunnel.data[j] ?? 0) === 0 && this.destRoad[j] === 0) {
        this.destRoad[j] = 1;
        count++;
      }
    };
    for (const s of this.sim.structures.ofOwner('zoning')) {
      if (!this.isDestination(s)) continue;
      for (let xx = s.x; xx < s.x + s.w; xx++) {
        mark(xx, s.y - 1);
        mark(xx, s.y + s.h);
      }
      for (let yy = s.y; yy < s.y + s.h; yy++) {
        mark(s.x - 1, yy);
        mark(s.x + s.w, yy);
      }
    }
    this.destCount = count;
    this.refreshTransitDestinations();
  }

  /** Recomputes station networks (rail + subway components joined by junctions) and depot coverage. */
  refreshNetworks(): void {
    this.netDirty = false;
    const w = this.sim.world;
    const size = w.size;
    const n = w.tileCount;
    const surface = w.surface.data;
    const tunnel = this.tunnel.data;
    const sub = this.subway.data;
    // Union-find: nodes 0..n-1 rail tiles, n..2n-1 subway tiles.
    const parent = new Int32Array(2 * n).fill(-1);
    const find = (a: number): number => {
      let r = a;
      while ((parent[r] ?? -1) >= 0 && parent[r] !== r) r = parent[r]!;
      let c = a;
      while (c !== r) {
        const nx = parent[c]!;
        parent[c] = r;
        c = nx;
      }
      return r;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    };
    const rail = (i: number): boolean => isRailTile(surface[i] ?? 0, tunnel[i] ?? 0);
    for (let i = 0; i < n; i++) {
      if (rail(i)) parent[i] = i;
      if ((sub[i] ?? 0) !== 0) parent[n + i] = n + i;
    }
    for (let i = 0; i < n; i++) {
      const x = i % size;
      if (parent[i]! >= 0) {
        if (x + 1 < size && parent[i + 1]! >= 0) union(i, i + 1);
        if (i + size < n && parent[i + size]! >= 0) union(i, i + size);
      }
      if (parent[n + i]! >= 0) {
        if (x + 1 < size && parent[n + i + 1]! >= 0) union(n + i, n + i + 1);
        if (i + size < n && parent[n + i + size]! >= 0) union(n + i, n + i + size);
      }
    }
    const perimeter = (s: Structure, fn: (j: number) => void): void => {
      for (let xx = s.x; xx < s.x + s.w; xx++) {
        if (s.y - 1 >= 0) fn((s.y - 1) * size + xx);
        if (s.y + s.h < size) fn((s.y + s.h) * size + xx);
      }
      for (let yy = s.y; yy < s.y + s.h; yy++) {
        if (s.x - 1 >= 0) fn(yy * size + s.x - 1);
        if (s.x + s.w < size) fn(yy * size + s.x + s.w);
      }
    };
    const mine = [...this.sim.structures.ofOwner('transport')];
    // Junctions and rail stations join the networks they touch.
    for (const s of mine) {
      if (!works(s)) continue;
      if (s.key === TRANSPORT_DEFS.junction) {
        const at = s.y * size + s.x;
        if (parent[n + at]! < 0) continue;
        perimeter(s, (j) => {
          if (parent[j]! >= 0) union(n + at, j);
        });
      } else if (s.key === TRANSPORT_DEFS.railStation) {
        let first = -1;
        perimeter(s, (j) => {
          if (parent[j]! < 0) return;
          if (first < 0) first = j;
          else union(first, j);
        });
      }
    }
    // Stations and their components.
    this.stations = [];
    const compIndex = new Map<number, number>();
    const compOf = (root: number): number => {
      let c = compIndex.get(root);
      if (c === undefined) {
        c = compIndex.size;
        compIndex.set(root, c);
      }
      return c;
    };
    for (const s of mine) {
      if (!works(s) || !TRANSIT_STATIONS.includes(s.key)) continue;
      let node = -1;
      if (s.key === TRANSPORT_DEFS.subwayStation) {
        const at = s.y * size + s.x;
        if (parent[n + at]! >= 0) node = n + at;
      } else {
        perimeter(s, (j) => {
          if (node < 0 && parent[j]! >= 0) node = j;
        });
      }
      if (node < 0) continue;
      this.stations.push({ s, comp: compOf(find(node)) });
    }
    const comps = compIndex.size;
    this.compStations = new Array<number>(comps).fill(0);
    this.nearStation.fill(-1);
    const r = TRAFFIC.stationRadius;
    for (const st of this.stations) {
      this.compStations[st.comp] = (this.compStations[st.comp] ?? 0) + 1;
      const s = st.s;
      for (let yy = Math.max(0, s.y - r); yy < Math.min(size, s.y + s.h + r); yy++) {
        for (let xx = Math.max(0, s.x - r); xx < Math.min(size, s.x + s.w + r); xx++) {
          const j = yy * size + xx;
          if (this.nearStation[j]! < 0) this.nearStation[j] = st.comp;
        }
      }
    }
    this.refreshTransitDestinations();
    // Bus depots.
    this.busNear.fill(0);
    const br = TRAFFIC.busRadius;
    for (const s of mine) {
      if (s.key !== TRANSPORT_DEFS.busDepot || !works(s)) continue;
      for (let yy = Math.max(0, s.y - br); yy < Math.min(size, s.y + s.h + br); yy++) {
        for (let xx = Math.max(0, s.x - br); xx < Math.min(size, s.x + s.w + br); xx++) this.busNear[yy * size + xx] = 1;
      }
    }
  }

  /** Which transit networks have a station within reach of a workplace. */
  private refreshTransitDestinations(): void {
    const size = this.size;
    const r = TRAFFIC.stationRadius;
    this.compHasDest = new Array<boolean>(this.compStations.length).fill(false);
    for (const st of this.stations) {
      if (this.compHasDest[st.comp]) continue;
      const s = st.s;
      for (let yy = Math.max(0, s.y - r); yy < Math.min(size, s.y + s.h + r) && !this.compHasDest[st.comp]; yy++) {
        for (let xx = Math.max(0, s.x - r); xx < Math.min(size, s.x + s.w + r); xx++) {
          const b = this.sim.structures.at(yy * size + xx);
          if (b && this.isDestination(b)) {
            this.compHasDest[st.comp] = true;
            break;
          }
        }
      }
    }
  }

  /** Fingerprint of which transit structures were working when the network caches were built. */
  private workingSignature = -1;

  /**
   * Stations and depots only count while they work (power, not disabled, not burning).
   * Their state flags change without any network edit, so the caches are rebuilt whenever
   * the set of working transit structures differs from the one they were built for.
   */
  private currentWorkingSignature(): number {
    let sig = 17;
    for (const s of this.sim.structures.ofOwner('transport')) sig = (Math.imul(sig, 31) + s.id * 2 + (works(s) ? 1 : 0)) | 0;
    return sig;
  }

  ensureCaches(): void {
    if (this.destDirty) this.refreshDestinations();
    const signature = this.currentWorkingSignature();
    if (signature !== this.workingSignature) {
      this.workingSignature = signature;
      this.netDirty = true;
    }
    if (this.netDirty) this.refreshNetworks();
  }

  // ------------------------------------------------------------------ trips (SPEC 8.4)

  /** Nearest road / ramp / crossing tile within TRAFFIC.originRadius of a footprint, or -1. */
  originRoad(s: Structure): number {
    const size = this.size;
    for (let r = 1; r <= TRAFFIC.originRadius; r++) {
      const x0 = s.x - r;
      const y0 = s.y - r;
      const x1 = s.x + s.w - 1 + r;
      const y1 = s.y + s.h - 1 + r;
      for (let yy = y0; yy <= y1; yy++) {
        if (yy < 0 || yy >= size) continue;
        const edgeRow = yy === y0 || yy === y1;
        for (let xx = x0; xx <= x1; xx += edgeRow ? 1 : x1 - x0) {
          if (xx >= 0 && xx < size) {
            const j = yy * size + xx;
            const c = this.cls[j] ?? 0;
            if ((c === CAR_ROAD || c === CAR_RAMP || c === CAR_CROSSING) && (this.tunnel.data[j] ?? 0) === 0) return j;
          }
        }
      }
    }
    return -1;
  }

  /**
   * Breadth-first search over the car network from `start` to the nearest destination
   * road tile, at most TRAFFIC.maxSteps steps. Returns the path (start first) or null.
   */
  findPath(start: number): number[] | null {
    const size = this.size;
    if (++this.stampGen >= 0xffffffff) {
      this.stamp.fill(0);
      this.stampGen = 1;
    }
    const gen = this.stampGen;
    const cls = this.cls;
    const tun = this.tunnel.data;
    const q = this.queue;
    let head = 0;
    let tail = 0;
    q[tail++] = start;
    this.stamp[start] = gen;
    this.prev[start] = -1;
    this.dist[start] = 0;
    let visits = 0;
    while (head < tail) {
      const cur = q[head++]!;
      if (this.destRoad[cur] === 1) {
        const path: number[] = [];
        for (let p = cur; p >= 0; p = this.prev[p]!) path.push(p);
        path.reverse();
        return path;
      }
      if (++visits > TRAFFIC.maxVisits) return null;
      const d = this.dist[cur]!;
      if (d >= TRAFFIC.maxSteps) continue;
      const cc = cls[cur]!;
      const ct = tun[cur] ?? 0;
      const x = cur % size;
      for (let dir = 0; dir < 4; dir++) {
        let nb: number;
        if (dir === 0) nb = cur >= size ? cur - size : -1;
        else if (dir === 1) nb = x < size - 1 ? cur + 1 : -1;
        else if (dir === 2) nb = cur + size < cls.length ? cur + size : -1;
        else nb = x > 0 ? cur - 1 : -1;
        if (nb < 0 || this.stamp[nb] === gen) continue;
        const nc = cls[nb]!;
        if (!carsConnectFast(cc, nc)) continue;
        // Bores are entered and left only along their axis.
        const alongY = dir === 0 || dir === 2;
        const nt = tun[nb] ?? 0;
        if (ct && ((ct & 4) !== 0) !== alongY) continue;
        if (nt && ((nt & 4) !== 0) !== alongY) continue;
        this.stamp[nb] = gen;
        this.prev[nb] = cur;
        this.dist[nb] = d + 1;
        q[tail++] = nb;
      }
    }
    return null;
  }

  /** Block index of a tile for the commute score. */
  blockOf(i: number): number {
    const size = this.size;
    const side = this.stats.blockSide;
    const bx = Math.min(side - 1, ((i % size) / TRAFFIC.block) | 0);
    const by = Math.min(side - 1, ((i / size) | 0) / TRAFFIC.block) | 0;
    return by * side + bx;
  }

  /** Adds load along a path and refreshes the congestion of those tiles. */
  addLoad(path: readonly number[], amount: number): void {
    const load = this.load.data;
    for (const j of path) {
      load[j] = (load[j] ?? 0) + amount;
      this.traffic.set(j, this.congestion(j));
    }
  }

  /** SPEC 8.4: trafficAt = min(255, load × 255 / (capacity × k)). */
  congestion(i: number): number {
    const cap = capacityOf(this.cls[i] ?? 0);
    if (!cap) return 0;
    const v = Math.round(((this.load.data[i] ?? 0) * 255) / (cap * TRAFFIC.k));
    return v > 255 ? 255 : v;
  }

  /** Monthly: load decays, congestion is recomputed for the whole map. */
  decayLoad(): void {
    const load = this.load.data;
    const traffic = this.traffic.data;
    const keep = 1 - TRAFFIC.decay;
    let sum = 0;
    let roads = 0;
    for (let i = 0; i < load.length; i++) {
      const l = load[i]!;
      if (l !== 0) load[i] = l < 0.01 ? 0 : l * keep;
      const c = this.cls[i]!;
      if (c === CAR_NONE) {
        traffic[i] = 0;
        if (l !== 0) load[i] = 0;
        continue;
      }
      const v = this.congestion(i);
      traffic[i] = v;
      sum += v;
      roads++;
    }
    this.traffic.touchAll();
    this.stats.avgTraffic = roads ? Math.round((sum / roads) * 100) / 100 : 0;
  }

  /** Monthly: folds the month's trips into the commute blocks and the city-wide ratios. */
  closeMonth(): void {
    const st = this.stats;
    for (let b = 0; b < st.score.length; b++) {
      const att = st.att[b] ?? 0;
      if (att > 0) {
        const ratio = (st.ok[b] ?? 0) / att;
        const cur = st.seen[b] ? (st.score[b] ?? 0) : ratio;
        st.score[b] = Math.round((cur + (ratio - cur) * TRAFFIC.commuteSmoothing) * 10000) / 10000;
        st.seen[b] = 1;
      }
      st.att[b] = 0;
      st.ok[b] = 0;
    }
    if (st.monthTrips > 0) {
      st.transitShare = Math.round((st.monthTransit / st.monthTrips) * 10000) / 10000;
    }
    st.lastTrips = st.monthTrips;
    st.lastOk = st.monthOk;
    st.monthTrips = 0;
    st.monthOk = 0;
    st.monthTransit = 0;
    this.refreshBlockAverages();
  }

  refreshBlockAverages(): void {
    const st = this.stats;
    const side = st.blockSide;
    if (this.blockAvg.length !== side * side) this.blockAvg = new Float64Array(side * side);
    for (let by = 0; by < side; by++) {
      for (let bx = 0; bx < side; bx++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const x = bx + dx;
            const y = by + dy;
            if (x < 0 || y < 0 || x >= side || y >= side) continue;
            const b = y * side + x;
            if (!st.seen[b]) continue;
            // The block itself counts double.
            const wgt = dx === 0 && dy === 0 ? 2 : 1;
            sum += (st.score[b] ?? 0) * wgt;
            n += wgt;
          }
        }
        this.blockAvg[by * side + bx] = n ? sum / n : TRAFFIC.commuteDefault;
      }
    }
  }

  commuteScore(i: number): number {
    if (i < 0 || i >= this.sim.world.tileCount) return TRAFFIC.commuteDefault;
    return this.blockAvg[this.blockOf(i)] ?? TRAFFIC.commuteDefault;
  }
}

function carsConnectFast(a: number, b: number): boolean {
  if (a === CAR_NONE || b === CAR_NONE) return false;
  if (a === CAR_HIGHWAY) return b === CAR_HIGHWAY || b === CAR_RAMP;
  if (b === CAR_HIGHWAY) return a === CAR_RAMP;
  return true;
}
