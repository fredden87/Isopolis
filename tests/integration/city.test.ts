/**
 * Integration tests over the fully composed simulation (every slice registered):
 * determinism from a command log, save / load mid-game, and the demo city.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LoggedCommand } from '@core/bus';
import { saveFromJson, saveToJson } from '@core/persistence';
import type { SimCore } from '@core/sim';
import { createSim } from '@core/worker';
import { Mayor, planFor } from '@features/demo-city/sim/mayor';
import { DisastersCommands } from '@features/disasters/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PowerQ } from '@features/power/contracts';
import { TransportModels } from '@features/transport/contracts';
import { SIM_SLICES } from '../../src/app/simSlices';

const NEW_GAME = { size: 64, seed: 31, terrain: { hills: 0.2, water: 0.3, trees: 0.4, coast: true, river: false }, difficulty: 0, startYear: 1990 };

/** Runs a mayor-built city for `months`, recording every player command with its tick. */
function recordedRun(months: number): { sim: SimCore; log: LoggedCommand[] } {
  const sim = createSim(SIM_SLICES);
  sim.newGame({ size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
  sim.found();
  const log: LoggedCommand[] = [];
  const original = sim.commands.executeByName.bind(sim.commands);
  sim.commands.executeByName = (name, payload, source) => {
    if (source === 'player') log.push({ tick: sim.clock.tick, name, payload: structuredClone(payload) });
    return original(name, payload, source);
  };
  const mayor = new Mayor(sim, planFor(64));
  mayor.start();
  for (let m = 0; m < months; m++) {
    sim.run(24);
    mayor.month();
  }
  return { sim, log };
}

/** Replays a command log on a fresh simulation. */
function replay(log: LoggedCommand[], months: number): SimCore {
  const sim = createSim(SIM_SLICES);
  sim.newGame({ size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
  sim.found();
  let k = 0;
  const flush = (): void => {
    while (k < log.length && log[k]!.tick === sim.clock.tick) {
      sim.commands.executeByName(log[k]!.name, log[k]!.payload, 'player');
      k++;
    }
  };
  flush();
  for (let t = 0; t < months * 24; t++) {
    sim.tick();
    flush();
  }
  expect(k).toBe(log.length);
  return sim;
}

describe('determinism', () => {
  it('same seed and same command log give an identical state hash after 120 months', () => {
    const a = recordedRun(120);
    expect(a.log.length).toBeGreaterThan(20);
    expect(a.sim.queries.get(PopulationQ).total()).toBeGreaterThan(1000);
    const b = replay(a.log, 120);
    expect(b.hash()).toBe(a.sim.hash());
    const c = recordedRun(120);
    expect(c.sim.hash()).toBe(a.sim.hash());
  }, 120000);

  it('a different seed gives a different city', () => {
    const run = (seed: number): string => {
      const sim = createSim(SIM_SLICES);
      sim.newGame({ ...NEW_GAME, seed });
      sim.found();
      sim.run(48);
      return sim.hash();
    };
    expect(run(1)).not.toBe(run(2));
    expect(run(1)).toBe(run(1));
  });
});

describe('save and load of a live city', () => {
  it('restores every slice: equal hash at once and after 24 more months, also through JSON', () => {
    const { sim: a } = recordedRun(72);
    // Random disasters stay on: their state must survive the round trip too.
    a.commands.execute(DisastersCommands.Trigger, { kind: 'fire' });
    a.run(30);
    const text = saveToJson(a.save());
    const hash = a.hash();
    const b = createSim(SIM_SLICES);
    b.newGame({ size: 128, seed: 99 });
    b.load(saveFromJson(text));
    expect(b.hash()).toBe(hash);
    expect(b.queries.get(PopulationQ).total()).toBe(a.queries.get(PopulationQ).total());
    expect(b.queries.get(PowerQ).capacity()).toBe(a.queries.get(PowerQ).capacity());
    a.run(24 * 24);
    b.run(24 * 24);
    expect(b.hash()).toBe(a.hash());
    expect(b.treasury.funds).toBe(a.treasury.funds);
  }, 120000);

  it('a new game after a loaded city starts clean', () => {
    const { sim } = recordedRun(24);
    sim.newGame({ size: 64, seed: 5, terrain: { flat: true } });
    expect(sim.structures.count).toBe(0);
    expect(sim.queries.get(PopulationQ).total()).toBe(0);
    expect(sim.city.founded).toBe(false);
    const fresh = createSim(SIM_SLICES);
    fresh.newGame({ size: 64, seed: 5, terrain: { flat: true } });
    expect(sim.hash()).toBe(fresh.hash());
  });
});

describe('demo city', () => {
  it('the pre-built save loads and is a working mid-size city using every major system', () => {
    const text = readFileSync(new URL('../../src/features/demo-city/demo.save.json', import.meta.url), 'utf8');
    const sim = createSim(SIM_SLICES);
    sim.newGame({});
    sim.load(saveFromJson(text));
    const residents = sim.queries.get(PopulationQ).total();
    expect(residents).toBeGreaterThanOrEqual(30000);
    expect(residents).toBeLessThanOrEqual(50000);
    const keys = new Set([...sim.structures.all()].map((s) => s.key));
    for (const key of [
      'zoning.res',
      'zoning.com',
      'zoning.ind',
      'water.pump',
      'services.police',
      'services.fire',
      'services.hospital',
      'services.school',
      'recreation.smallPark',
      'transport.railStation',
      'transport.subwayStation',
      'ports.airport',
    ]) {
      expect(keys.has(key), `demo city has ${key}`).toBe(true);
    }
    expect([...keys].some((k) => k.startsWith('power.'))).toBe(true);
    // The city keeps running: a year later it is still alive and solvent.
    sim.run(288);
    expect(sim.queries.get(PopulationQ).total()).toBeGreaterThan(25000);
    expect(sim.queries.get(PowerQ).capacity()).toBeGreaterThan(0);
    const stats = sim.models.get(TransportModels.Stats);
    expect(stats?.roadTiles ?? 0).toBeGreaterThan(500);
    expect(stats?.railTiles ?? 0).toBeGreaterThan(50);
    expect(stats?.subwayTiles ?? 0).toBeGreaterThan(10);
  }, 120000);
});

describe('slices working together', () => {
  const fresh = (): SimCore => {
    const sim = createSim(SIM_SLICES);
    sim.newGame({ size: 64, seed: 3, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
    sim.found();
    return sim;
  };
  const run = (sim: SimCore, name: string, payload: unknown): { ok: boolean; error?: string } =>
    sim.commands.executeByName(name, payload, 'player') as { ok: boolean; error?: string };
  const row = (sim: SimCore, x0: number, x1: number, y: number): number[] => {
    const out: number[] = [];
    for (let x = x0; x <= x1; x++) out.push(sim.world.idx(x, y));
    return out;
  };
  const col = (sim: SimCore, x: number, y0: number, y1: number): number[] => {
    const out: number[] = [];
    for (let y = y0; y <= y1; y++) out.push(sim.world.idx(x, y));
    return out;
  };

  it('a road built across a power line keeps the line, and bulldozing the road leaves the line', () => {
    const sim = fresh();
    const w = sim.world;
    expect(run(sim, 'power.line', { tiles: col(sim, 20, 10, 20) }).ok).toBe(true);
    expect(run(sim, 'transport.build', { kind: 'road', tiles: row(sim, 15, 25, 15) }).ok).toBe(true);
    const i = w.idx(20, 15);
    expect(w.layer('power.lines').get(i)).toBe(1);
    expect(w.surfaces.get(w.surface.get(i))?.key).toBe('transport.road');
    expect(run(sim, 'bulldozer.clear', { tiles: [i] }).ok).toBe(true);
    expect(w.layer('power.lines').get(i)).toBe(1);
    expect(w.surfaces.get(w.surface.get(i))?.key).toBe('power.line');
  });

  it('power reaches zones across a road through a line crossing, and houses grow', () => {
    const sim = fresh();
    const w = sim.world;
    expect(run(sim, 'core.placeStructure', { key: 'power.coal', x: 10, y: 10 }).ok).toBe(true);
    expect(run(sim, 'transport.build', { kind: 'road', tiles: row(sim, 8, 40, 15) }).ok).toBe(true);
    expect(run(sim, 'zoning.zone', { zone: 1, tiles: w.rectTiles(16, 16, 12, 3) }).ok).toBe(true);
    expect(run(sim, 'zoning.zone', { zone: 5, tiles: w.rectTiles(28, 16, 8, 3) }).ok).toBe(true);
    expect(run(sim, 'zoning.zone', { zone: 3, tiles: w.rectTiles(16, 12, 6, 3) }).ok).toBe(true);
    // From the plant (rows 10-13) down across the road into the residential zone.
    expect(run(sim, 'power.line', { tiles: [...row(sim, 14, 17, 13), ...col(sim, 17, 14, 16)] }).ok).toBe(true);
    sim.run(24);
    expect(sim.queries.get(PowerQ).isPowered(w.idx(18, 17))).toBe(true);
    expect(sim.queries.get(PowerQ).isPowered(w.idx(34, 17))).toBe(true);
    sim.run(24 * 18);
    expect(sim.queries.get(PopulationQ).total()).toBeGreaterThan(200);
    expect(sim.queries.get(PopulationQ).jobsIndustrial()).toBeGreaterThan(20);
  });

  it('the bulldozer removes buildings, de-zones empty land and clears a bridge', () => {
    const sim = fresh();
    const w = sim.world;
    run(sim, 'zoning.zone', { zone: 1, tiles: w.rectTiles(10, 10, 3, 3) });
    expect(w.layer('zoning.zone').get(w.idx(11, 11))).toBe(1);
    expect(run(sim, 'bulldozer.clear', { tiles: w.rectTiles(10, 10, 3, 3) }).ok).toBe(true);
    expect(w.layer('zoning.zone').get(w.idx(11, 11))).toBe(0);
    expect(run(sim, 'core.placeStructure', { key: 'services.police', x: 30, y: 30 }).ok).toBe(true);
    expect(run(sim, 'bulldozer.clear', { tiles: [w.idx(31, 31)] }).ok).toBe(true);
    expect(sim.structures.count).toBe(0);
  });

  it('structure locks follow the calendar and do not leak into a new game', () => {
    const sim = createSim(SIM_SLICES);
    sim.newGame({ size: 64, seed: 3, terrain: { flat: true }, startYear: 1900 });
    sim.found();
    expect(sim.lockReason('power.nuclear')).toBe('Available in 1955');
    expect(sim.lockReason('arcologies.beacon')).toContain('2000');
    expect(run(sim, 'budget.setOrdinance', { key: 'nuclearFree', on: true }).ok).toBe(true);
    sim.newGame({ size: 64, seed: 3, terrain: { flat: true }, startYear: 2000 });
    sim.found();
    expect(sim.lockReason('power.nuclear')).toBeNull();
    expect(sim.lockReason('arcologies.beacon')).toContain('residents');
    expect(sim.lockReason('ports.armyBase')).not.toBeNull();
  });

  it('an unfounded save stays in free terrain-edit mode after loading', () => {
    const sim = createSim(SIM_SLICES);
    sim.newGame({ size: 64, seed: 9 });
    const copy = createSim(SIM_SLICES);
    copy.newGame({ size: 64, seed: 1 });
    copy.load(structuredClone(sim.save()));
    expect(copy.city.founded).toBe(false);
    expect(copy.treasury.free).toBe(true);
    expect(copy.hash()).toBe(sim.hash());
  });
});
