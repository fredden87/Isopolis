/** transport slice contract. SPEC.md section 8. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { object, oneOf, tileList } from '@core/bus/validate';

/** Surface kind ids (stored in the core `surface` layer). */
export const SURFACE_ROAD = 10;
export const SURFACE_HIGHWAY = 11;
export const SURFACE_RAIL = 12;
/** A road and a rail crossing on one tile. */
export const SURFACE_CROSSING = 13;
/** Highway on-ramp: connects highway and road. */
export const SURFACE_RAMP = 14;

export const TRANSPORT_LAYERS = {
  /** u8, synced: congestion 0..255 per tile. */
  traffic: 'transport.traffic',
  /** u8, synced: 1 = subway tube under this tile. */
  subway: 'transport.subway',
  /** u8, synced: 0 = at grade, 1 = bridge deck, 2 = tunnel. */
  deck: 'transport.deck',
} as const;

/**
 * u8, synced: tunnel interior tiles (where `transport.deck` = 2). Low two bits name the
 * network running through the bore (1 road, 2 highway, 3 rail); bit 2 is set when the bore
 * runs north-south. The surface above a tunnel stays free, so the network lives here.
 */
export const TRANSPORT_TUNNEL_LAYER = 'transport.tunnel';

export type BuildKind ='road' | 'highway' | 'ramp' | 'rail' | 'subway';

export interface EdgeLinks {
  road: number;
  highway: number;
  rail: number;
}

export interface TransportQueries {
  /** True when a road, ramp, rail station, subway station or bus depot lies within 3 tiles (SPEC 8.6). */
  hasAccess(i: number): boolean;
  /** Congestion 0..255 on the tile (0 off the network). */
  trafficAt(i: number): number;
  /** Road, highway, ramp or crossing. */
  isRoad(i: number): boolean;
  /** Share of recent commuter trips around tile i that reached a destination, 0..1. */
  commuteScore(i: number): number;
  /** Mean congestion over all road tiles, 0..255. */
  averageTraffic(): number;
  /** Network tiles touching each map edge, in the order north, east, south, west. */
  edgeLinks(): [EdgeLinks, EdgeLinks, EdgeLinks, EdgeLinks];
  /** Share of trips made by rail, subway or bus, 0..1. */
  transitShare(): number;
}
export const TransportQ = defineQuery<TransportQueries>('transport');

export const TransportCommands = {
  /** Builds a network along the dragged tiles. Bridges and tunnels are created automatically. */
  Build: defineCommand<{ kind: BuildKind; tiles: number[] }, { built: number }>('transport.build', {
    undoable: true,
    validate: object({ kind: oneOf('road', 'highway', 'ramp', 'rail', 'subway'), tiles: tileList() }),
  }),
  /** Removes subway tubes (bulldozer in underground view). */
  RemoveSubway: defineCommand<{ tiles: number[] }, { removed: number }>('transport.removeSubway', { validate: object({ tiles: tileList() }) }),
};

export interface TransportStats {
  roadTiles: number;
  railTiles: number;
  subwayTiles: number;
  averageTraffic: number;
  tripsPerMonth: number;
  /** 0..1 */
  tripSuccess: number;
  /** 0..1 */
  transitShare: number;
}
export const TransportModels = { Stats: defineModel<TransportStats>('transport.stats') };

/** Structure def keys owned by this slice. */
export const TRANSPORT_DEFS = {
  railStation: 'transport.railStation',
  subwayStation: 'transport.subwayStation',
  junction: 'transport.junction',
  busDepot: 'transport.busDepot',
} as const;
