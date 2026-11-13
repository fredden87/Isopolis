import { fail, ok } from '@core/bus';
import { S_NO_ACCESS, SURFACE_STRUCTURE, type Structure } from '@core/grid';
import { CoreEvents, charge, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { ZONE_DEFS, ZoningCommands, ZoningQ } from '@features/zoning/contracts';
import {
  CROSSING_UPKEEP,
  DECAY_FUNDING,
  DECAY_SHARE,
  NETWORKS,
  STATION_DEFS,
  SUBWAY_REMOVE_COST,
  TRAFFIC,
  TRANSPORT_SURFACES,
  tunnelAlongY,
  tunnelNet,
  TUNNEL_HIGHWAY,
  TUNNEL_RAIL,
  TUNNEL_ROAD,
} from '../config';
import {
  SURFACE_CROSSING,
  SURFACE_HIGHWAY,
  SURFACE_RAIL,
  SURFACE_RAMP,
  SURFACE_ROAD,
  TRANSPORT_DEFS,
  TransportCommands,
  TransportModels,
  TransportQ,
  type EdgeLinks,
  type TransportStats,
} from '../contracts';
import { transportSerializer } from '../persistence';
import { bridgeName, isNetworkSurface, planBuild, slopeAxis, spanThrough, stationSiteError } from '../rules';
import { TransportState } from './state';

function clearReason(r: string): 'bulldoze' | 'fire' | 'disaster' | 'decay' {
  return r === 'bulldoze' || r === 'fire' || r === 'decay' ? r : 'disaster';
}

const NET_NAMES: Record<number, string> = {
  [SURFACE_ROAD]: 'Road',
  [SURFACE_HIGHWAY]: 'Highway',
  [SURFACE_RAIL]: 'Railway',
  [SURFACE_CROSSING]: 'Level crossing',
  [SURFACE_RAMP]: 'On-ramp',
};

/** Registers the simulation part of the transport slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  for (const kind of TRANSPORT_SURFACES) world.surfaces.define({ ...kind });
  sim.structures.define(STATION_DEFS);
  const st = new TransportState(sim);
  st.reset();

  for (const def of STATION_DEFS) {
    sim.structures.setValidator(def.key, (d, x, y) => stationSiteError(world, d.key, x, y, d.w, d.h));
  }

  // ---------------------------------------------------------------- lifecycle

  sim.events.on(CoreEvents.Reset, () => st.reset());
  sim.events.on(CoreEvents.Rebuild, () => {
    st.rebuild();
    publishStats();
  });

  const isMine = (s: Structure): boolean => s.key.startsWith('transport.');
  const isJobSite = (s: Structure): boolean => s.key === ZONE_DEFS.c || s.key === ZONE_DEFS.i;
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    const s = sim.structures.get(id);
    if (!s) return;
    st.refreshRect(s.x, s.y, s.w, s.h);
    if (isMine(s)) st.netDirty = true;
    if (isJobSite(s) || isMine(s)) st.destDirty = true;
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure: s }) => {
    st.refreshRect(s.x, s.y, s.w, s.h);
    if (isMine(s)) st.netDirty = true;
    if (isJobSite(s) || isMine(s)) st.destDirty = true;
  });

  let clearing = false;
  /** Removes the rest of a bridge or bore when one of its tiles is destroyed. */
  sim.events.on(CoreEvents.TileCleared, ({ i, kind, reason }) => {
    if (kind < SURFACE_ROAD || kind > SURFACE_RAMP) return;
    const touched: number[] = [i];
    if (!clearing) {
      clearing = true;
      try {
        if ((st.deck.data[i] ?? 0) === 1) {
          const span = spanThrough(world, i, 1);
          if (span) {
            const step = span.axis === 'x' ? 1 : world.size;
            for (let t = span.start; t <= span.end; t += step) {
              st.deck.set(t, 0);
              if (t !== i && isNetworkSurface(world.surface.data[t] ?? 0)) sim.clearSurface(t, clearReason(reason), false);
              touched.push(t);
            }
          }
        }
        // A destroyed portal collapses the bore behind it.
        world.forNeighbors4(i, (n, dir) => {
          const code = st.tunnel.data[n] ?? 0;
          if (!code) return;
          const alongY = dir === 0 || dir === 2;
          if (tunnelAlongY(code) !== alongY) return;
          touched.push(...collapseBore(n));
        });
      } finally {
        clearing = false;
      }
    }
    st.deck.set(i, 0);
    for (const t of touched) {
      st.traffic.set(t, 0);
      st.load.data[t] = 0;
      st.refreshTile(t);
    }
    st.destDirty = true;
    st.netDirty = true;
  });

  /** Clears a whole tunnel bore through tile n. Returns the cleared tiles. */
  function collapseBore(n: number): number[] {
    const span = spanThrough(world, n, 2);
    const out: number[] = [];
    if (!span) return out;
    const step = span.axis === 'x' ? 1 : world.size;
    for (let t = span.start; t <= span.end; t += step) {
      if (!(st.tunnel.data[t] ?? 0)) continue;
      st.tunnel.set(t, 0);
      st.deck.set(t, 0);
      out.push(t);
    }
    for (const t of out) {
      st.traffic.set(t, 0);
      st.load.data[t] = 0;
      st.refreshTile(t);
    }
    st.netDirty = true;
    st.destDirty = true;
    return out;
  }

  /** Portal level of the bore through tile n: the height of the at-grade tile before its start. */
  function boreLevel(n: number): number {
    const span = spanThrough(world, n, 2);
    if (!span) return -1;
    const dx = span.axis === 'x' ? 1 : 0;
    const dy = span.axis === 'x' ? 0 : 1;
    const x = world.xOf(span.start) - dx;
    const y = world.yOf(span.start) - dy;
    if (!world.inBounds(x, y)) return -1;
    return world.tileMinH(world.idx(x, y));
  }

  sim.events.on(CoreEvents.TerrainChanged, ({ x0, y0, x1, y1 }) => {
    const size = world.size;
    for (let y = Math.max(0, y0 - 1); y <= Math.min(size - 1, y1 + 1); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(size - 1, x1 + 1); x++) {
        const i = y * size + x;
        if (st.tunnel.data[i]) {
          const level = boreLevel(i);
          const span = spanThrough(world, i, 2);
          let broken = level < 0 || !span;
          if (span && !broken) {
            const step = span.axis === 'x' ? 1 : size;
            for (let t = span.start; t <= span.end; t += step) if (world.tileMinH(t) < level || world.isWater(t)) broken = true;
          }
          if (broken) {
            collapseBore(i);
            sim.notify({ text: 'A tunnel collapsed after the hillside was dug away', kind: 'warn', tile: i, tag: 'transport.tunnelCollapse', cooldown: 1 });
          }
          continue;
        }
        const s = world.surface.data[i] ?? 0;
        if (isNetworkSurface(s) && (st.deck.data[i] ?? 0) === 0 && slopeAxis(world, i) === null) sim.clearSurface(i, 'disaster');
      }
    }
  });

  // ---------------------------------------------------------------- commands

  sim.commands.handle(TransportCommands.Build, ({ kind, tiles }) => {
    if (!NETWORKS[kind]) return fail('Unknown network type');
    if (!Array.isArray(tiles) || tiles.length === 0) return fail('Drag across the map to build');
    const plan = planBuild(world, kind, tiles.slice(0, 1024), { year: sim.clock.year });
    if (plan.steps.length === 0) {
      if (plan.error) return fail(plan.error);
      return fail(plan.existing.length ? `There is already a ${NETWORKS[kind].name.toLowerCase()} here` : 'Nothing to build here');
    }
    return charge(sim, plan.cost, 'build', () => {
      const zoning = sim.queries.tryGet(ZoningQ);
      const dezone: number[] = [];
      for (const step of plan.steps) {
        const i = step.i;
        if (step.surface) {
          world.surface.set(i, step.surface);
          world.trees.set(i, 0);
          st.deck.set(i, step.deck);
          if (zoning && zoning.zoneAt(i) !== 0) dezone.push(i);
        }
        if (step.tunnel) {
          st.tunnel.set(i, step.tunnel);
          st.deck.set(i, 2);
        }
        if (step.subway) st.subway.set(i, 1);
        st.refreshTile(i);
      }
      if (dezone.length && sim.commands.has(ZoningCommands.Dezone.name)) sim.commands.execute(ZoningCommands.Dezone, { tiles: dezone });
      st.destDirty = true;
      st.netDirty = true;
      return ok({ built: plan.steps.length }, plan.cost);
    });
  });

  sim.commands.handle(TransportCommands.RemoveSubway, ({ tiles }) => {
    if (!Array.isArray(tiles)) return fail('Nothing to remove');
    const remove: number[] = [];
    let blocked = false;
    const seen = new Set<number>();
    for (const i of tiles) {
      if (!Number.isInteger(i) || i < 0 || i >= world.tileCount || seen.has(i)) continue;
      seen.add(i);
      if ((st.subway.data[i] ?? 0) === 0) continue;
      const s = sim.structures.at(i);
      if (s && (s.key === TRANSPORT_DEFS.subwayStation || s.key === TRANSPORT_DEFS.junction)) {
        blocked = true;
        continue;
      }
      remove.push(i);
    }
    if (remove.length === 0) return fail(blocked ? 'Bulldoze the station above the tube first' : 'There is no subway tube here');
    const cost = remove.length * SUBWAY_REMOVE_COST;
    return charge(sim, cost, 'build', () => {
      for (const i of remove) st.subway.set(i, 0);
      st.netDirty = true;
      return ok({ removed: remove.length }, cost);
    });
  });

  // ---------------------------------------------------------------- queries

  const edgeLinks = (): [EdgeLinks, EdgeLinks, EdgeLinks, EdgeLinks] => {
    const size = world.size;
    const out: [EdgeLinks, EdgeLinks, EdgeLinks, EdgeLinks] = [
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
    ];
    if (size === 0) return out;
    const surface = world.surface.data;
    const tunnel = st.tunnel.data;
    const count = (e: EdgeLinks, i: number): void => {
      const s = surface[i] ?? 0;
      const t = tunnel[i] ?? 0;
      const net = t ? tunnelNet(t) : 0;
      if (s === SURFACE_ROAD || s === SURFACE_RAMP || s === SURFACE_CROSSING || net === TUNNEL_ROAD) e.road++;
      if (s === SURFACE_HIGHWAY || net === TUNNEL_HIGHWAY) e.highway++;
      if (s === SURFACE_RAIL || s === SURFACE_CROSSING || net === TUNNEL_RAIL) e.rail++;
    };
    for (let k = 0; k < size; k++) {
      count(out[0], k);
      count(out[1], k * size + size - 1);
      count(out[2], (size - 1) * size + k);
      count(out[3], k * size);
    }
    return out;
  };

  sim.queries.provide(TransportQ, {
    hasAccess: (i) => st.hasAccess(i),
    trafficAt: (i) => st.traffic.data[i] ?? 0,
    isRoad: (i) => {
      const s = world.surface.data[i] ?? 0;
      return s === SURFACE_ROAD || s === SURFACE_HIGHWAY || s === SURFACE_RAMP || s === SURFACE_CROSSING;
    },
    commuteScore: (i) => st.commuteScore(i),
    averageTraffic: () => st.stats.avgTraffic,
    edgeLinks,
    transitShare: () => st.stats.transitShare,
  });

  // ---------------------------------------------------------------- systems

  /** SPEC 8.4: one batch of commuter trips. */
  function runTrips(): void {
    const homes = sim.structures.ofKey(ZONE_DEFS.r);
    const n = homes.length;
    if (n === 0) return;
    st.ensureCaches();
    const stats = st.stats;
    const batch = Math.min(TRAFFIC.maxTripsPerRun, Math.max(1, Math.ceil(n * TRAFFIC.batchShare)));
    const start = stats.cursor % n;
    const budget = sim.queries.tryGet(BudgetQ);
    const carMod = budget ? budget.modifier('traffic') : 1;
    for (let t = 0; t < Math.min(batch, n); t++) {
      const home = homes[(start + t) % n]!;
      if (home.pop <= 0) continue;
      trip(home, carMod);
    }
    stats.cursor = (start + Math.min(batch, n)) % n;
  }

  function trip(home: Structure, carMod: number): void {
    const stats = st.stats;
    const size = world.size;
    const cx = Math.min(size - 1, home.x + (home.w >> 1));
    const cy = Math.min(size - 1, home.y + (home.h >> 1));
    const centre = cy * size + cx;
    const block = st.blockOf(centre);
    stats.monthTrips++;
    stats.att[block] = (stats.att[block] ?? 0) + 1;
    const succeed = (transit: number): void => {
      stats.monthOk++;
      stats.monthTransit += transit;
      stats.ok[block] = (stats.ok[block] ?? 0) + 1;
    };
    // Transit: both ends near stations of one connected network.
    const comp = st.nearStation[centre] ?? -1;
    if (comp >= 0 && (st.compStations[comp] ?? 0) >= 2 && st.compHasDest[comp]) {
      succeed(1);
      return;
    }
    const origin = st.originRoad(home);
    if (origin < 0 || st.destCount === 0) return;
    const path = st.findPath(origin);
    if (!path) return;
    const bus = st.busNear[centre] === 1;
    const weight = Math.max(1, home.pop / TRAFFIC.residentsPerLoad) * (bus ? TRAFFIC.busCarFactor : 1) * carMod;
    st.addLoad(path, Math.round(weight * 100) / 100);
    succeed(bus ? 1 - TRAFFIC.busCarFactor : 0);
  }

  sim.systems.add({ id: 'transport.trips', phase: Phase.Transport, every: TRAFFIC.every, offset: 3, run: runTrips });

  /** Monthly: load decay, statistics, network upkeep and road decay. */
  sim.systems.add({
    id: 'transport.upkeep',
    phase: Phase.Transport,
    order: 1,
    every: 'month',
    run: () => {
      st.decayLoad();
      st.closeMonth();
      st.destDirty = true;
      const counts = countNetwork();
      const total =
        counts.road * NETWORKS.road.upkeep +
        counts.highway * NETWORKS.highway.upkeep +
        counts.ramp * NETWORKS.ramp.upkeep +
        counts.rail * NETWORKS.rail.upkeep +
        counts.crossing * CROSSING_UPKEEP +
        counts.subway * NETWORKS.subway.upkeep;
      const budget = sim.queries.tryGet(BudgetQ);
      const funding = budget ? budget.funding('transit') : 1;
      const bill = Math.round(total * funding);
      if (bill > 0) sim.treasury.spend(bill, 'transit');
      if (funding < DECAY_FUNDING) decayRoads();
      updateStationFlags();
      publishStats(counts);
    },
  });

  interface Counts {
    road: number;
    highway: number;
    ramp: number;
    rail: number;
    crossing: number;
    subway: number;
  }

  function countNetwork(): Counts {
    const c: Counts = { road: 0, highway: 0, ramp: 0, rail: 0, crossing: 0, subway: 0 };
    const surface = world.surface.data;
    const tunnel = st.tunnel.data;
    const sub = st.subway.data;
    for (let i = 0; i < surface.length; i++) {
      const s = surface[i]!;
      if (s === SURFACE_ROAD) c.road++;
      else if (s === SURFACE_HIGHWAY) c.highway++;
      else if (s === SURFACE_RAMP) c.ramp++;
      else if (s === SURFACE_RAIL) c.rail++;
      else if (s === SURFACE_CROSSING) c.crossing++;
      const t = tunnel[i] ?? 0;
      if (t) {
        const net = tunnelNet(t);
        if (net === TUNNEL_ROAD) c.road++;
        else if (net === TUNNEL_HIGHWAY) c.highway++;
        else if (net === TUNNEL_RAIL) c.rail++;
      }
      if (sub[i]) c.subway++;
    }
    return c;
  }

  /** SPEC 8.1: underfunded roads crumble (0.5% of road tiles per month). */
  function decayRoads(): void {
    const surface = world.surface.data;
    const list: number[] = [];
    for (let i = 0; i < surface.length; i++) {
      const s = surface[i]!;
      if ((s === SURFACE_ROAD || s === SURFACE_HIGHWAY || s === SURFACE_RAMP || s === SURFACE_CROSSING) && (st.deck.data[i] ?? 0) === 0) list.push(i);
    }
    if (list.length === 0) return;
    const expected = list.length * DECAY_SHARE;
    let count = Math.floor(expected);
    if (sim.rng.chance(expected - count)) count++;
    let first = -1;
    for (let k = 0; k < count && list.length > 0; k++) {
      const pick = sim.rng.int(list.length);
      const i = list[pick]!;
      list[pick] = list[list.length - 1]!;
      list.pop();
      if (first < 0) first = i;
      sim.clearSurface(i, 'decay');
    }
    if (first >= 0) {
      sim.notify({
        text: `Potholes are winning: ${count === 1 ? 'a road has' : `${count} road tiles have`} crumbled. Raise transit funding to 80% or more.`,
        kind: 'warn',
        tile: first,
        tag: 'transport.decay',
        cooldown: 3,
      });
    }
  }

  /** Stations without access to their line are flagged (the icon shows it). */
  function updateStationFlags(): void {
    for (const s of sim.structures.ofOwner('transport')) {
      const err = stationSiteError(world, s.key, s.x, s.y, s.w, s.h);
      sim.structures.setFlag(s, S_NO_ACCESS, err !== null);
    }
  }

  function publishStats(counts: Counts = countNetwork()): void {
    const stats = st.stats;
    const model: TransportStats = {
      roadTiles: counts.road + counts.highway + counts.ramp + counts.crossing,
      railTiles: counts.rail + counts.crossing,
      subwayTiles: counts.subway,
      averageTraffic: stats.avgTraffic,
      tripsPerMonth: stats.lastTrips,
      tripSuccess: stats.lastTrips > 0 ? stats.lastOk / stats.lastTrips : 0,
      transitShare: stats.transitShare,
    };
    sim.models.set(TransportModels.Stats, model);
  }

  // ---------------------------------------------------------------- persistence and inspection

  sim.persistence.register(transportSerializer(st));

  sim.inspect.add((i, rows) => {
    if (i < 0 || i >= world.tileCount) return;
    const s = world.surface.data[i] ?? 0;
    const g = 'Transport';
    if (isNetworkSurface(s)) {
      rows.push({ group: g, label: 'Network', value: NET_NAMES[s] ?? 'Network' });
      if (s !== SURFACE_RAIL) {
        const t = st.traffic.data[i] ?? 0;
        const word = t < 40 ? 'light' : t < 110 ? 'moderate' : t < 190 ? 'heavy' : 'gridlock';
        rows.push({ group: g, label: 'Traffic', value: `${word} (${Math.round((t / 255) * 100)}%)` });
      }
      if ((st.deck.data[i] ?? 0) === 1) {
        const span = spanThrough(world, i, 1);
        rows.push({ group: g, label: 'Structure', value: `${bridgeName(world, i) ?? 'Bridge'}${span ? `, span ${span.length} tiles` : ''}` });
      }
    }
    const tun = st.tunnel.data[i] ?? 0;
    if (tun) {
      const net = tunnelNet(tun);
      const span = spanThrough(world, i, 2);
      rows.push({ group: g, label: 'Tunnel', value: `${net === TUNNEL_RAIL ? 'Rail' : net === TUNNEL_HIGHWAY ? 'Highway' : 'Road'} tunnel${span ? `, ${span.length} tiles` : ''}` });
    }
    if (st.subway.data[i]) rows.push({ group: g, label: 'Subway', value: 'Tube below' });
    if (!world.isWater(i) && s !== SURFACE_STRUCTURE && !isNetworkSurface(s)) {
      rows.push({ group: g, label: 'Access', value: st.hasAccess(i) ? 'Road within 3 tiles' : 'No road nearby' });
    }
    const b = sim.structures.at(i);
    if (b && b.key === ZONE_DEFS.r) rows.push({ group: g, label: 'Commute', value: `${Math.round(st.commuteScore(i) * 100)}% of trips arrive` });
    if (b && b.key === TRANSPORT_DEFS.busDepot) rows.push({ group: g, label: 'Buses', value: 'Serve car trips within 10 tiles' });
  }, 40);
}
