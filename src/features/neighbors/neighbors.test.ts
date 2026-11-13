import { describe, expect, it } from 'vitest';
import { WATER_SALT } from '@core/grid';
import { CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { PortsQ, type PortsQueries } from '@features/ports/contracts';
import { TransportQ, type EdgeLinks, type TransportQueries } from '@features/transport/contracts';
import { POP_MAX, POP_MIN, neighborNames, tradeBonus } from './config';
import { NeighborsModels, NeighborsQ } from './contracts';
import { registerSim } from './sim/register';

type Links = [EdgeLinks, EdgeLinks, EdgeLinks, EdgeLinks];

function zero(): Links {
  return [
    { road: 0, highway: 0, rail: 0 },
    { road: 0, highway: 0, rail: 0 },
    { road: 0, highway: 0, rail: 0 },
    { road: 0, highway: 0, rail: 0 },
  ];
}

function fakeTransport(links: { value: Links }): TransportQueries {
  return {
    hasAccess: () => true,
    trafficAt: () => 0,
    isRoad: () => false,
    commuteScore: () => 1,
    averageTraffic: () => 0,
    edgeLinks: () => links.value.map((l) => ({ ...l })) as Links,
    transitShare: () => 0,
  };
}

function fakePorts(seaport: boolean): PortsQueries {
  return {
    seaportCapacity: () => (seaport ? 6000 : 0),
    airportCapacity: () => 0,
    hasSeaport: () => seaport,
    hasAirport: () => false,
    hasMilitaryBase: () => false,
    airportTile: () => -1,
  };
}

function makeSim(seed: number, links: { value: Links }, seaport = false): SimCore {
  return createTestSim({
    seed,
    register: (s) => {
      registerSim(s);
      s.queries.provide(TransportQ, fakeTransport(links));
      s.queries.provide(PortsQ, fakePorts(seaport));
    },
  });
}

describe('neighbours', () => {
  it('generates four distinct names, deterministic per seed', () => {
    const a = makeSim(42, { value: zero() });
    const b = makeSim(42, { value: zero() });
    const c = makeSim(4242, { value: zero() });
    const names = a.queries.get(NeighborsQ).list().map((n) => n.name);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
    expect(b.queries.get(NeighborsQ).list().map((n) => n.name)).toEqual(names);
    expect(names).toEqual(neighborNames(42));
    const other = c.queries.get(NeighborsQ).list().map((n) => n.name);
    expect(other).not.toEqual(names);
    for (const n of a.queries.get(NeighborsQ).list()) {
      expect(n.population).toBeGreaterThanOrEqual(POP_MIN);
      expect(n.population).toBeLessThanOrEqual(POP_MAX);
      expect(n.name).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)?$|^(Upper|Lower|Great|Little|New|Old) [A-Z][a-z]+$/);
    }
  });

  it('grows populations by 1–3% each year', () => {
    const sim = makeSim(7, { value: zero() });
    const before = sim.queries.get(NeighborsQ).list().map((n) => n.population);
    runMonths(sim, 11);
    expect(sim.queries.get(NeighborsQ).list().map((n) => n.population)).toEqual(before);
    runMonths(sim, 1);
    const after = sim.queries.get(NeighborsQ).list().map((n) => n.population);
    after.forEach((p, e) => {
      const ratio = p / before[e]!;
      expect(ratio).toBeGreaterThanOrEqual(1.0097);
      expect(ratio).toBeLessThanOrEqual(1.0303);
    });
  });

  it('applies the SPEC 20 trade bonus formula', () => {
    expect(tradeBonus({ road: 0, highway: 0, rail: 0 }, false)).toEqual({ r: 0, c: 0, i: 0 });
    expect(tradeBonus({ road: 2, highway: 1, rail: 1 }, false)).toEqual({ r: 4, c: 12, i: 14 });
    expect(tradeBonus({ road: 2, highway: 1, rail: 1 }, true)).toEqual({ r: 4, c: 12, i: 22 });
    expect(tradeBonus({ road: 10, highway: 4, rail: 3 }, true)).toEqual({ r: 10, c: 25, i: 25 });
  });

  it('detects new links, announces them and updates the bonus', () => {
    const links = { value: zero() };
    const sim = makeSim(3, links);
    const notices: string[] = [];
    sim.events.on(CoreEvents.Notice, (n) => notices.push(n.text));
    runMonths(sim, 1);
    expect(sim.queries.get(NeighborsQ).connectionCount()).toBe(0);
    expect(notices).toHaveLength(0);
    links.value = zero();
    links.value[1] = { road: 1, highway: 0, rail: 1 };
    links.value[2] = { road: 0, highway: 1, rail: 0 };
    runMonths(sim, 1);
    const q = sim.queries.get(NeighborsQ);
    expect(q.connectionCount()).toBe(3);
    expect(q.demandBonus()).toEqual({ r: 3, c: 10, i: 12 });
    const east = q.list()[1]!;
    expect(east).toMatchObject({ edge: 1, road: 1, rail: 1, highway: 0 });
    expect(notices.some((t) => t.includes(east.name) && t.includes('road'))).toBe(true);
    expect(notices.some((t) => t.includes(east.name) && t.includes('rail'))).toBe(true);
    expect(notices.some((t) => t.includes(q.list()[2]!.name) && t.includes('highway'))).toBe(true);
    expect(sim.models.get(NeighborsModels.List)![1]!.road).toBe(1);
    // No repeat notice while the links stay the same.
    const count = notices.length;
    runMonths(sim, 2);
    expect(notices.length).toBe(count);
  });

  it('gives the overseas bonus only with a seaport and an open-sea edge', () => {
    const links = { value: zero() };
    const sea = (sim: SimCore): void => {
      const size = sim.world.size;
      for (let x = 0; x < size; x++) sim.world.water.data[(size - 1) * size + x] = WATER_SALT;
    };
    const withPort = makeSim(5, links, true);
    sea(withPort);
    runMonths(withPort, 1);
    expect(withPort.queries.get(NeighborsQ).list()[2]!.overseas).toBe(true);
    expect(withPort.queries.get(NeighborsQ).demandBonus().i).toBe(8);
    const noSea = makeSim(5, links, true);
    runMonths(noSea, 1);
    expect(noSea.queries.get(NeighborsQ).demandBonus().i).toBe(0);
  });

  it('round-trips through save and load', () => {
    const links = { value: zero() };
    links.value[0] = { road: 2, highway: 0, rail: 0 };
    const sim = makeSim(9, links);
    runMonths(sim, 14);
    const hash = sim.hash();
    const copy = makeSim(9, links);
    copy.load(sim.save());
    expect(copy.hash()).toBe(hash);
    expect(copy.queries.get(NeighborsQ).list()).toEqual(sim.queries.get(NeighborsQ).list());
    expect(copy.queries.get(NeighborsQ).demandBonus()).toEqual(sim.queries.get(NeighborsQ).demandBonus());
  });
});
