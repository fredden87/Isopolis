/**
 * Transport constants and structure defs, shared by the simulation and the client.
 * SPEC 8 (networks, bridges, tunnels, stations, traffic, access).
 */
import type { StructureDef } from '@core/grid';
import { SURFACE_CROSSING, SURFACE_HIGHWAY, SURFACE_RAIL, SURFACE_RAMP, SURFACE_ROAD, TRANSPORT_DEFS, type BuildKind } from './contracts';

/** SPEC 2.1: surface kinds owned by transport. */
export const TRANSPORT_SURFACES = [
  { id: SURFACE_ROAD, key: 'transport.road', owner: 'transport', name: 'Road', bulldozeCost: 2, crossable: true, flammability: 0 },
  { id: SURFACE_HIGHWAY, key: 'transport.highway', owner: 'transport', name: 'Highway', bulldozeCost: 6, crossable: true, flammability: 0 },
  { id: SURFACE_RAIL, key: 'transport.rail', owner: 'transport', name: 'Railway', bulldozeCost: 4, crossable: true, flammability: 0 },
  { id: SURFACE_CROSSING, key: 'transport.crossing', owner: 'transport', name: 'Level crossing', bulldozeCost: 4, flammability: 0 },
  { id: SURFACE_RAMP, key: 'transport.ramp', owner: 'transport', name: 'On-ramp', bulldozeCost: 5, flammability: 0 },
] as const;

export interface NetworkSpec {
  kind: BuildKind;
  name: string;
  /** Surface kind id (0 for the subway, which lives in its own layer). */
  surface: number;
  /** ¤ per tile at grade. SPEC 8.1. */
  cost: number;
  /** ¤ per tile per month at 100% transit funding. SPEC 8.1. */
  upkeep: number;
  /** Car capacity per tile (0 = no cars). SPEC 8.1. */
  capacity: number;
  unlockYear?: number;
}

/** SPEC 8.1 network table; unlock years from SPEC 8.3. */
export const NETWORKS: Record<BuildKind, NetworkSpec> = {
  road: { kind: 'road', name: 'Road', surface: SURFACE_ROAD, cost: 10, upkeep: 0.1, capacity: 100 },
  highway: { kind: 'highway', name: 'Highway', surface: SURFACE_HIGHWAY, cost: 40, upkeep: 0.3, capacity: 300, unlockYear: 1930 },
  ramp: { kind: 'ramp', name: 'On-ramp', surface: SURFACE_RAMP, cost: 25, upkeep: 0.2, capacity: 150, unlockYear: 1930 },
  rail: { kind: 'rail', name: 'Rail', surface: SURFACE_RAIL, cost: 25, upkeep: 0.2, capacity: 0 },
  subway: { kind: 'subway', name: 'Subway', surface: 0, cost: 100, upkeep: 0.4, capacity: 0, unlockYear: 1910 },
};

/** Upkeep of a level crossing: it carries a road and a rail (SPEC 8.1 road + rail). */
export const CROSSING_UPKEEP = NETWORKS.road.upkeep + NETWORKS.rail.upkeep;

/** SPEC 8.2: bridge types by span (water tiles crossed). */
export const BRIDGE_TYPES = [
  { id: 1, name: 'Causeway', maxSpan: 5, cost: 50 },
  { id: 2, name: 'Truss bridge', maxSpan: 12, cost: 90 },
  { id: 3, name: 'Suspension bridge', maxSpan: 24, cost: 150 },
] as const;
export const BRIDGE_MAX_SPAN = 24;
export const HIGHWAY_BRIDGE_FACTOR = 2;
export const RAIL_BRIDGE_COST = 80;
export const RAIL_BRIDGE_MAX_SPAN = 24;

/** SPEC 8.2: tunnels. */
export const TUNNEL_COST = 150;
export const TUNNEL_MAX = 16;

/** Bridge type (1..3) for a span, or 0 when the span is too long. */
export function bridgeTypeForSpan(span: number): number {
  for (const t of BRIDGE_TYPES) if (span <= t.maxSpan) return t.id;
  return 0;
}

/** Cost of one bridge tile of a network kind over a span (SPEC 8.2). */
export function bridgeTileCost(kind: BuildKind, span: number): number {
  if (kind === 'rail') return RAIL_BRIDGE_COST;
  const type = BRIDGE_TYPES.find((t) => t.id === bridgeTypeForSpan(span));
  const base = type ? type.cost : BRIDGE_TYPES[BRIDGE_TYPES.length - 1]!.cost;
  return kind === 'highway' ? base * HIGHWAY_BRIDGE_FACTOR : base;
}

/**
 * Codes of the `transport.tunnel` layer (tunnel interior tiles). Low two bits: the
 * network (1 road, 2 highway, 3 rail); bit 2 set when the bore runs north-south.
 */
export const TUNNEL_ROAD = 1;
export const TUNNEL_HIGHWAY = 2;
export const TUNNEL_RAIL = 3;
export const TUNNEL_NS = 4;

export function tunnelNet(code: number): number {
  return code & 3;
}
export function tunnelAlongY(code: number): boolean {
  return (code & TUNNEL_NS) !== 0;
}

/** SPEC 8.4 traffic constants. */
export const TRAFFIC = {
  /** Trip generation runs every N ticks. */
  every: 6,
  /** Share of residential buildings sending a trip each run. */
  batchShare: 1 / 20,
  /** Hard cap of trips per run (performance budget). */
  maxTripsPerRun: 160,
  /** Origin road search radius around the home footprint. */
  originRadius: 3,
  /** Maximum road steps of a trip. */
  maxSteps: 48,
  /** Hard cap of tiles visited by one search (performance budget). */
  maxVisits: 3000,
  /** Transit: both ends within this many tiles of a station. */
  stationRadius: 4,
  /** Monthly load decay. */
  decay: 0.12,
  /** Congestion scale: trafficAt = load × 255 / (capacity × K). */
  k: 4,
  /** Residents represented by one unit of load. */
  residentsPerLoad: 10,
  /** Bus depots: car trips starting within this radius are reduced. */
  busRadius: 10,
  busCarFactor: 0.75,
  /** commuteScore is averaged over blocks of this size (≈ "within 8 tiles"). */
  block: 8,
  /** Smoothing of the commute score per month. */
  commuteSmoothing: 0.4,
  /** Score of a block without any trips yet. */
  commuteDefault: 0.5,
} as const;

/** SPEC 8.1: decay below this transit funding. */
export const DECAY_FUNDING = 0.8;
export const DECAY_SHARE = 0.005;

/** SPEC 8.5: access radius (Chebyshev). */
export const ACCESS_RADIUS = 3;

/** Cost per tile of removing a subway tube (Isopolis design: SPEC 7 leaves it open). */
export const SUBWAY_REMOVE_COST = 5;

/** SPEC 8.3 stations (category `transit`, budget `transit`). */
export const STATION_DEFS: StructureDef[] = [
  {
    key: TRANSPORT_DEFS.busDepot,
    owner: 'transport',
    name: 'Bus Depot',
    category: 'transit',
    budget: 'transit',
    w: 2,
    h: 2,
    cost: 250,
    maintenance: 12,
    unlockYear: 1920,
    jobs: 30,
    powerUse: 60,
    flammability: 30,
    blurb: 'Buses take a quarter of the car trips that start within 10 tiles. Must touch a road.',
    meta: { radius: TRAFFIC.busRadius },
  },
  {
    key: TRANSPORT_DEFS.railStation,
    owner: 'transport',
    name: 'Rail Station',
    category: 'transit',
    budget: 'transit',
    w: 2,
    h: 2,
    cost: 500,
    maintenance: 15,
    jobs: 40,
    powerUse: 80,
    flammability: 30,
    blurb: 'Commuters within 4 tiles ride the train. Must touch a rail line.',
  },
  {
    key: TRANSPORT_DEFS.subwayStation,
    owner: 'transport',
    name: 'Subway Station',
    category: 'transit',
    budget: 'transit',
    w: 1,
    h: 1,
    cost: 250,
    maintenance: 10,
    unlockYear: 1910,
    jobs: 15,
    powerUse: 40,
    flammability: 20,
    blurb: 'Commuters within 4 tiles ride the subway. Must sit on a subway tube.',
  },
  {
    key: TRANSPORT_DEFS.junction,
    owner: 'transport',
    name: 'Rail–Subway Junction',
    category: 'transit',
    budget: 'transit',
    w: 1,
    h: 1,
    cost: 250,
    maintenance: 8,
    unlockYear: 1910,
    jobs: 5,
    flammability: 10,
    blurb: 'Joins a rail line to a subway tube so both form one network. Sits on a tube next to a rail.',
  },
];

/** Station def keys whose footprint gives transport access (SPEC 8.5). */
export const ACCESS_STATIONS: readonly string[] = [TRANSPORT_DEFS.railStation, TRANSPORT_DEFS.subwayStation, TRANSPORT_DEFS.busDepot];
/** Stations that serve transit trips. */
export const TRANSIT_STATIONS: readonly string[] = [TRANSPORT_DEFS.railStation, TRANSPORT_DEFS.subwayStation];
