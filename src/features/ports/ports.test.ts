import { describe, expect, it } from 'vitest';
import { S_NO_ACCESS, S_NO_POWER, WATER_SALT, type StructureDef } from '@core/grid';
import { CoreCommands, CoreEvents, createTestSim, runMonths, type SimCore } from '@core/sim';
import { PopulationQ, type PopulationQueries } from '@features/population/contracts';
import { TransportQ, type TransportQueries } from '@features/transport/contracts';
import { BASE_LOCK } from './config';
import { PORT_DEFS, PortsCommands, PortsModels, PortsQ } from './contracts';
import { registerSim } from './sim/register';

interface World {
  access: boolean;
  residents: number;
}

function fakeTransport(env: World): TransportQueries {
  return {
    hasAccess: () => env.access,
    trafficAt: () => 0,
    isRoad: () => false,
    commuteScore: () => 1,
    averageTraffic: () => 0,
    edgeLinks: () => [
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
      { road: 0, highway: 0, rail: 0 },
    ],
    transitShare: () => 0,
  };
}

function fakePopulation(env: World): PopulationQueries {
  return {
    total: () => env.residents,
    jobsCommercial: () => 0,
    jobsIndustrial: () => 0,
    jobsPublic: () => 0,
    workforce: () => Math.round(env.residents * 0.5),
    unemployment: () => 0,
    lifeExpectancy: () => 70,
    education: () => 90,
  };
}

const WALL: StructureDef = { key: 'test.wall', owner: 'test', name: 'Wall', category: 'test', w: 1, h: 64, cost: 0 };

function makeSim(env: World, startYear = 2000): SimCore {
  return createTestSim({
    funds: 100000,
    startYear,
    register: (s) => {
      registerSim(s);
      s.structures.define(WALL);
      s.queries.provide(TransportQ, fakeTransport(env));
      s.queries.provide(PopulationQ, fakePopulation(env));
    },
  });
}

/** Salt water on the three westernmost columns. */
function coast(sim: SimCore): void {
  for (let y = 0; y < sim.world.size; y++) for (let x = 0; x < 3; x++) sim.world.water.data[sim.world.idx(x, y)] = WATER_SALT;
}

const place = (sim: SimCore, key: string, x: number, y: number) => sim.commands.execute(CoreCommands.PlaceStructure, { key, x, y });

describe('port placement', () => {
  it('builds seaports on the waterfront only', () => {
    const sim = makeSim({ access: true, residents: 0 });
    expect(place(sim, PORT_DEFS.seaport, 20, 20)).toMatchObject({ ok: false, error: 'Must be built on the waterfront' });
    coast(sim);
    expect(place(sim, PORT_DEFS.seaport, 3, 10)).toMatchObject({ ok: true, cost: 3500 });
  });

  it('unlocks the airport in 1930 and never lets the player build a base', () => {
    const early = makeSim({ access: true, residents: 0 }, 1900);
    expect(place(early, PORT_DEFS.airport, 20, 20)).toMatchObject({ ok: false, error: 'Available in 1930' });
    const sim = makeSim({ access: true, residents: 0 });
    expect(place(sim, PORT_DEFS.airport, 20, 20)).toMatchObject({ ok: true, cost: 8000 });
    expect(place(sim, PORT_DEFS.army, 40, 40)).toMatchObject({ ok: false, error: BASE_LOCK });
  });
});

describe('port capacities', () => {
  it('serve jobs only while powered and accessible', () => {
    const env: World = { access: true, residents: 0 };
    const sim = makeSim(env);
    coast(sim);
    expect(place(sim, PORT_DEFS.seaport, 3, 10).ok).toBe(true);
    expect(place(sim, PORT_DEFS.airport, 20, 20).ok).toBe(true);
    const q = sim.queries.get(PortsQ);
    expect(q.seaportCapacity()).toBe(6000);
    expect(q.airportCapacity()).toBe(8000);
    expect(q.hasSeaport()).toBe(true);
    expect(q.hasAirport()).toBe(true);
    expect(q.airportTile()).toBe(sim.world.idx(23, 23));

    const sea = sim.structures.ofKey(PORT_DEFS.seaport)[0]!;
    sim.structures.setFlag(sea, S_NO_POWER, true);
    expect(q.seaportCapacity()).toBe(0);
    expect(q.hasSeaport()).toBe(false);
    sim.structures.setFlag(sea, S_NO_POWER, false);
    expect(q.seaportCapacity()).toBe(6000);

    env.access = false;
    expect(q.seaportCapacity()).toBe(0);
    expect(q.airportCapacity()).toBe(0);
    expect(q.airportTile()).toBe(-1);
    runMonths(sim, 1);
    expect(sea.state & S_NO_ACCESS).toBe(S_NO_ACCESS);
    env.access = true;
    runMonths(sim, 1);
    expect(sea.state & S_NO_ACCESS).toBe(0);
    expect(q.airportCapacity()).toBe(8000);
    expect(sim.models.get(PortsModels.State)).toMatchObject({ seaports: 1, airports: 1, militaryBase: false, baseOfferPending: false });
  });
});

describe('military base offer', () => {
  it('is made once residents reach 25,000, and only once', () => {
    const env: World = { access: true, residents: 24999 };
    const sim = makeSim(env);
    let offers = 0;
    sim.events.on(CoreEvents.Notice, (n) => {
      if (n.tag === 'ports.baseOffer') offers++;
    });
    runMonths(sim, 2);
    expect(sim.models.get(PortsModels.State)!.baseOfferPending).toBe(false);
    env.residents = 25000;
    runMonths(sim, 1);
    expect(sim.models.get(PortsModels.State)!.baseOfferPending).toBe(true);
    expect(offers).toBe(1);
    expect(sim.commands.execute(PortsCommands.AnswerBaseOffer, { accept: false })).toMatchObject({ ok: true, data: { placed: false } });
    expect(sim.models.get(PortsModels.State)!.baseOfferPending).toBe(false);
    env.residents = 90000;
    runMonths(sim, 30);
    expect(sim.models.get(PortsModels.State)!.baseOfferPending).toBe(false);
    expect(offers).toBe(1);
    expect(sim.queries.get(PortsQ).hasMilitaryBase()).toBe(false);
    expect(sim.commands.execute(PortsCommands.AnswerBaseOffer, { accept: true }).ok).toBe(false);
  });

  it('accepting places a naval yard on the coast when there is a site', () => {
    const env: World = { access: true, residents: 30000 };
    const sim = makeSim(env);
    coast(sim);
    runMonths(sim, 1);
    expect(sim.commands.execute(PortsCommands.AnswerBaseOffer, { accept: true })).toMatchObject({ ok: true, data: { placed: true } });
    const yards = sim.structures.ofKey(PORT_DEFS.navy);
    expect(yards).toHaveLength(1);
    expect(yards[0]).toMatchObject({ x: 3, y: 0, w: 6, h: 6, jobs: 600 });
    expect(sim.structures.defs.need(PORT_DEFS.navy).protected).toBe(true);
    expect(sim.queries.get(PortsQ).hasMilitaryBase()).toBe(true);
    expect(sim.models.get(PortsModels.State)).toMatchObject({ militaryBase: true, baseOfferPending: false });
  });

  it('accepting inland places an army base in the largest free flat area', () => {
    const env: World = { access: true, residents: 30000 };
    const sim = makeSim(env);
    // A wall splits the map into a narrow west part and a wide east part.
    expect(typeof sim.structures.place(WALL.key, 20, 0)).toBe('object');
    runMonths(sim, 1);
    expect(sim.commands.execute(PortsCommands.AnswerBaseOffer, { accept: true })).toMatchObject({ ok: true, data: { placed: true } });
    const bases = sim.structures.ofKey(PORT_DEFS.army);
    expect(bases).toHaveLength(1);
    expect(bases[0]!.x).toBeGreaterThan(20);
    expect(sim.structures.ofKey(PORT_DEFS.navy)).toHaveLength(0);
    expect(sim.structures.defs.need(PORT_DEFS.army).protected).toBe(true);
  });

  it('keeps the offer state through save and load', () => {
    const env: World = { access: true, residents: 26000 };
    const sim = makeSim(env);
    runMonths(sim, 1);
    expect(sim.models.get(PortsModels.State)!.baseOfferPending).toBe(true);
    const hash = sim.hash();
    const copy = makeSim(env);
    copy.load(sim.save());
    expect(copy.hash()).toBe(hash);
    expect(copy.models.get(PortsModels.State)!.baseOfferPending).toBe(true);
    runMonths(copy, 3);
    expect(copy.commands.execute(PortsCommands.AnswerBaseOffer, { accept: false }).ok).toBe(true);
  });
});
