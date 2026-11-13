import { WATER_SALT } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { PortsQ } from '@features/ports/contracts';
import { TransportQ, type EdgeLinks } from '@features/transport/contracts';
import { EDGE_NAMES, GROWTH_MIN, GROWTH_SPREAD, OVERSEAS_SHARE, neighborNames, startPopulation, tradeBonus } from '../config';
import { NeighborsBonusModel, NeighborsModels, NeighborsQ, type NeighborInfo } from '../contracts';

/** Persisted neighbour state (SPEC 20). */
export interface NeighborState {
  names: string[];
  pops: number[];
  /** Links per edge at the last monthly update. */
  links: EdgeLinks[];
  overseas: boolean[];
  bonus: { r: number; c: number; i: number };
}

const KINDS = ['road', 'highway', 'rail'] as const;
const KIND_WORDS: Record<(typeof KINDS)[number], string> = { road: 'road', highway: 'highway', rail: 'rail' };

function emptyLinks(): EdgeLinks[] {
  return [0, 1, 2, 3].map(() => ({ road: 0, highway: 0, rail: 0 }));
}

function emptyState(): NeighborState {
  return { names: [], pops: [0, 0, 0, 0], links: emptyLinks(), overseas: [false, false, false, false], bonus: { r: 0, c: 0, i: 0 } };
}

/** Edges whose border is mostly salt water count as overseas. */
export function overseasEdges(sim: SimCore): boolean[] {
  const w = sim.world;
  const size = w.size;
  const out = [false, false, false, false];
  if (size === 0) return out;
  const water = w.water.data;
  const counts = [0, 0, 0, 0];
  for (let k = 0; k < size; k++) {
    if (water[k] === WATER_SALT) counts[0]!++;
    if (water[k * size + size - 1] === WATER_SALT) counts[1]!++;
    if (water[(size - 1) * size + k] === WATER_SALT) counts[2]!++;
    if (water[k * size] === WATER_SALT) counts[3]!++;
  }
  for (let e = 0; e < 4; e++) out[e] = counts[e]! >= size * OVERSEAS_SHARE;
  return out;
}

/** Registers the simulation part of the neighbors slice. */
export function registerSim(sim: SimCore): void {
  let state = emptyState();

  const generate = (): void => {
    const seed = sim.city.seed;
    state = emptyState();
    state.names = neighborNames(seed);
    state.pops = [0, 1, 2, 3].map((e) => startPopulation(seed, e));
    state.overseas = overseasEdges(sim);
  };

  const list = (): NeighborInfo[] =>
    [0, 1, 2, 3].map((edge) => ({
      edge,
      name: state.names[edge] ?? EDGE_NAMES[edge]!,
      population: state.pops[edge] ?? 0,
      road: state.links[edge]?.road ?? 0,
      highway: state.links[edge]?.highway ?? 0,
      rail: state.links[edge]?.rail ?? 0,
      overseas: state.overseas[edge] ?? false,
    }));

  const publish = (): void => {
    sim.models.set(NeighborsModels.List, list());
    sim.models.set(NeighborsBonusModel, { ...state.bonus });
  };

  sim.events.on(CoreEvents.Reset, () => {
    state = emptyState();
  });
  sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
    if (reason === 'new' || state.names.length !== 4) generate();
    publish();
  });

  /** Monthly: links, notices, growth, the trade bonus (Phase.Events). */
  const update = (): void => {
    const transport = sim.queries.tryGet(TransportQ);
    const links = transport ? transport.edgeLinks() : emptyLinks();
    state.overseas = overseasEdges(sim);
    for (let e = 0; e < 4; e++) {
      const before = state.links[e] ?? { road: 0, highway: 0, rail: 0 };
      const now = links[e] ?? { road: 0, highway: 0, rail: 0 };
      for (const kind of KINDS) {
        if (now[kind] > before[kind]) {
          const name = state.names[e] ?? EDGE_NAMES[e]!;
          sim.notify({
            text: `A new ${KIND_WORDS[kind]} link to ${name} is open: trade with our ${EDGE_NAMES[e]!.toLowerCase()}ern neighbour will lift demand.`,
            kind: 'good',
            tag: `neighbors.link.${e}.${kind}`,
            cooldown: 1,
          });
        }
      }
    }
    state.links = links.map((l) => ({ road: l.road, highway: l.highway, rail: l.rail }));
    if (sim.clock.month === 0 && sim.clock.monthIndex > 0) {
      state.pops = state.pops.map((p) => Math.round(p * (1 + GROWTH_MIN + sim.rng.next() * GROWTH_SPREAD)));
    }
    const totals = { road: 0, highway: 0, rail: 0 };
    for (const l of state.links) {
      totals.road += l.road;
      totals.highway += l.highway;
      totals.rail += l.rail;
    }
    const ports = sim.queries.tryGet(PortsQ);
    const overseasPort = state.overseas.some(Boolean) && (ports ? ports.hasSeaport() : false);
    state.bonus = tradeBonus(totals, overseasPort);
    publish();
  };

  sim.systems.add({ id: 'neighbors.update', phase: Phase.Events, order: 0, every: 'month', run: update });

  sim.queries.provide(NeighborsQ, {
    demandBonus: () => ({ ...state.bonus }),
    connectionCount: () => state.links.reduce((n, l) => n + l.road + l.highway + l.rail, 0),
    list,
  });

  sim.persistence.register<NeighborState>({
    key: 'neighbors',
    version: 1,
    save: () => ({
      names: [...state.names],
      pops: [...state.pops],
      links: state.links.map((l) => ({ road: l.road, highway: l.highway, rail: l.rail })),
      overseas: [...state.overseas],
      bonus: { ...state.bonus },
    }),
    load: (d) => {
      const s = emptyState();
      if (Array.isArray(d.names) && d.names.length === 4) s.names = d.names.map(String);
      if (Array.isArray(d.pops)) s.pops = [0, 1, 2, 3].map((e) => Math.max(0, Math.round(Number(d.pops[e]) || 0)));
      if (Array.isArray(d.links)) s.links = [0, 1, 2, 3].map((e) => ({ road: Number(d.links[e]?.road) || 0, highway: Number(d.links[e]?.highway) || 0, rail: Number(d.links[e]?.rail) || 0 }));
      if (Array.isArray(d.overseas)) s.overseas = [0, 1, 2, 3].map((e) => Boolean(d.overseas[e]));
      if (d.bonus) s.bonus = { r: Number(d.bonus.r) || 0, c: Number(d.bonus.c) || 0, i: Number(d.bonus.i) || 0 };
      state = s;
    },
  });
}
