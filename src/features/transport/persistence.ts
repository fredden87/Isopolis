/** Save-file serializer of the transport slice (traffic statistics; the networks live in layers). */
import type { SliceSerializer } from '@core/persistence';
import { emptyStats, type TrafficStats, type TransportState } from './sim/state';

function numbers(v: unknown, n: number, fallback: number): number[] {
  const out = new Array<number>(n).fill(fallback);
  if (!Array.isArray(v)) return out;
  for (let k = 0; k < n; k++) {
    const x = Number(v[k]);
    if (Number.isFinite(x)) out[k] = x;
  }
  return out;
}

function num(v: unknown, fallback = 0): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

export function transportSerializer(state: TransportState): SliceSerializer<TrafficStats> {
  return {
    key: 'transport',
    version: 1,
    save: () => {
      const s = state.stats;
      return {
        cursor: s.cursor,
        monthTrips: s.monthTrips,
        monthOk: s.monthOk,
        monthTransit: s.monthTransit,
        lastTrips: s.lastTrips,
        lastOk: s.lastOk,
        transitShare: s.transitShare,
        avgTraffic: s.avgTraffic,
        blockSide: s.blockSide,
        score: [...s.score],
        seen: [...s.seen],
        att: [...s.att],
        ok: [...s.ok],
      };
    },
    load: (d) => {
      const side = state.blockSideFor(state.size);
      const n = side * side;
      const fresh = emptyStats(side);
      const sameGrid = num(d.blockSide) === side;
      state.stats = {
        cursor: Math.max(0, Math.floor(num(d.cursor))),
        monthTrips: num(d.monthTrips),
        monthOk: num(d.monthOk),
        monthTransit: num(d.monthTransit),
        lastTrips: num(d.lastTrips),
        lastOk: num(d.lastOk),
        transitShare: num(d.transitShare),
        avgTraffic: num(d.avgTraffic),
        blockSide: side,
        score: sameGrid ? numbers(d.score, n, fresh.score[0] ?? 0.5) : fresh.score,
        seen: sameGrid ? numbers(d.seen, n, 0) : fresh.seen,
        att: sameGrid ? numbers(d.att, n, 0) : fresh.att,
        ok: sameGrid ? numbers(d.ok, n, 0) : fresh.ok,
      };
    },
  };
}
