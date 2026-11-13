import { describe, expect, it } from 'vitest';
import { defineCommand, defineEvent, defineQuery, fail, ok } from '../bus';
import { SURFACE_RUBBLE, SURFACE_STRUCTURE, S_NO_POWER, type StructureDef } from '../grid';
import { Phase, TICKS_PER_MONTH } from '../tick';
import { CoreCommands, CoreEvents } from './contracts';
import { createTestSim, runMonths } from './testing';

const HUT: StructureDef = { key: 'test.hut', owner: 'test', name: 'Hut', category: 'test', w: 2, h: 2, cost: 100 };
const FUTURE: StructureDef = { key: 'test.future', owner: 'test', name: 'Future', category: 'test', w: 1, h: 1, cost: 10, unlockYear: 2010 };
const DOCK: StructureDef = { key: 'test.dock', owner: 'test', name: 'Dock', category: 'test', w: 1, h: 1, cost: 10, placement: 'coast' };

describe('grid', () => {
  it('indexes tiles and corners and detects slopes', () => {
    const sim = createTestSim({ size: 64 });
    const w = sim.world;
    expect(w.idx(3, 2)).toBe(2 * 64 + 3);
    expect(w.xOf(131)).toBe(3);
    expect(w.yOf(131)).toBe(2);
    expect(w.isFlat(0)).toBe(true);
    w.heights.set(w.cornerIdx(1, 1), 5);
    expect(w.isFlat(0)).toBe(false);
    expect(w.tileSlope(0)).toBe(1);
    expect(w.rectFlatHeight(0, 0, 2, 2)).toBe(-1);
    expect(w.rectFlatHeight(4, 4, 3, 3)).toBe(4);
    expect(w.rectTiles(-1, -1, 3, 3)).toEqual([0, 1, 64, 65]);
  });

  it('tracks dirty cells of synced layers only', () => {
    const sim = createTestSim();
    const synced = sim.world.addLayer({ id: 't.synced', type: 'u8', sync: true });
    const local = sim.world.addLayer({ id: 't.local', type: 'u8' });
    synced.takeDirty();
    synced.set(5, 9);
    synced.set(5, 9);
    local.set(5, 9);
    expect(synced.takeDirty()).toEqual([5]);
    expect(synced.takeDirty()).toBeNull();
    expect(local.takeDirty()).toBeNull();
    synced.touchAll();
    expect(synced.takeDirty()).toBe('all');
  });

  it('rejects two surface kinds with the same id', () => {
    const sim = createTestSim();
    sim.world.surfaces.define({ id: 77, key: 't.a', owner: 't', name: 'A', bulldozeCost: 1 });
    expect(() => sim.world.surfaces.define({ id: 77, key: 't.b', owner: 't', name: 'B', bulldozeCost: 1 })).toThrow();
  });
});

describe('clock and scheduler', () => {
  it('does not tick before the city is founded', () => {
    const sim = createTestSim({ unfounded: true });
    sim.run(50);
    expect(sim.clock.tick).toBe(0);
    sim.found();
    sim.run(50);
    expect(sim.clock.tick).toBe(50);
  });

  it('runs systems in phase order at their intervals and emits calendar events', () => {
    const order: string[] = [];
    let months = 0;
    let years = 0;
    const sim = createTestSim({
      register: (s) => {
        s.systems.add({ id: 'b.late', phase: Phase.Budget, every: 'month', run: () => order.push('budget') });
        s.systems.add({ id: 'a.early', phase: Phase.Power, every: 'month', run: () => order.push('power') });
        s.systems.add({ id: 'c.fast', phase: Phase.Terrain, every: 12, run: () => order.push('fast') });
        s.events.on(CoreEvents.MonthStarted, () => months++);
        s.events.on(CoreEvents.YearStarted, () => years++);
      },
    });
    sim.run(TICKS_PER_MONTH);
    expect(order).toEqual(['fast', 'fast', 'power', 'budget']);
    runMonths(sim, 11);
    expect(months).toBe(12);
    expect(years).toBe(1);
    expect(sim.clock.year).toBe(2001);
    expect(sim.clock.month).toBe(0);
  });
});

describe('buses', () => {
  it('dispatches commands, guards unfounded cities and resolves queries lazily', () => {
    const Ping = defineCommand<{ n: number }, number>('test.ping');
    const Free = defineCommand<void, string>('test.free', { when: 'any' });
    const Q = defineQuery<{ twice(n: number): number }>('test.q');
    const sim = createTestSim({
      unfounded: true,
      register: (s) => {
        s.commands.handle(Ping, ({ n }) => (n < 0 ? fail('negative') : ok(s.queries.get(Q).twice(n))));
        s.commands.handle(Free, () => ok('fine'));
        s.queries.provide(Q, { twice: (n) => n * 2 });
      },
    });
    expect(sim.commands.execute(Ping, { n: 2 })).toEqual({ ok: false, error: 'Found the city first' });
    expect(sim.commands.execute(Free, undefined)).toMatchObject({ ok: true, data: 'fine' });
    sim.found();
    expect(sim.commands.execute(Ping, { n: 2 })).toMatchObject({ ok: true, data: 4 });
    expect(sim.commands.execute(Ping, { n: -1 })).toEqual({ ok: false, error: 'negative' });
    expect(sim.commands.executeByName('nope', {}, 'player').ok).toBe(false);
  });

  it('delivers events in subscription order and supports unsubscribe', () => {
    const E = defineEvent<number>('test.e');
    const sim = createTestSim();
    const seen: string[] = [];
    const off = sim.events.on(E, (n) => seen.push(`a${n}`));
    sim.events.on(E, (n) => seen.push(`b${n}`));
    sim.events.emit(E, 1);
    off();
    sim.events.emit(E, 2);
    expect(seen).toEqual(['a1', 'b1', 'b2']);
  });

  it('rate limits tagged notices', () => {
    const sim = createTestSim();
    let n = 0;
    sim.events.on(CoreEvents.Notice, () => n++);
    expect(sim.notify({ text: 'x', kind: 'warn', tag: 't', cooldown: 6 })).toBe(true);
    expect(sim.notify({ text: 'x', kind: 'warn', tag: 't', cooldown: 6 })).toBe(false);
    runMonths(sim, 6);
    expect(sim.notify({ text: 'x', kind: 'warn', tag: 't', cooldown: 6 })).toBe(true);
    expect(n).toBe(2);
  });
});

describe('structures', () => {
  it('places, validates and removes structures and keeps the tile layers in sync', () => {
    const sim = createTestSim({ register: (s) => s.structures.define([HUT, FUTURE, DOCK]) });
    const w = sim.world;
    w.trees.set(w.idx(5, 5), 3);
    const s = sim.structures.place('test.hut', 5, 5);
    expect(typeof s).toBe('object');
    if (typeof s === 'string') return;
    expect(w.surface.get(w.idx(6, 6))).toBe(SURFACE_STRUCTURE);
    expect(w.structure.get(w.idx(6, 6))).toBe(s.id);
    expect(w.trees.get(w.idx(5, 5))).toBe(0);
    expect(sim.structures.at(w.idx(6, 5))).toBe(s);
    expect(sim.structures.place('test.hut', 6, 6)).toBe('The site is occupied');
    expect(sim.structures.place('test.hut', 63, 63)).toBe('Outside the city limits');
    w.heights.set(w.cornerIdx(21, 21), 6);
    expect(sim.structures.place('test.hut', 20, 20)).toBe('Needs level ground');
    expect(sim.structures.place('test.dock', 30, 30)).toBe('Must be built on the waterfront');
    w.water.set(w.idx(31, 30), 1);
    expect(typeof sim.structures.place('test.dock', 30, 30)).toBe('object');
    expect(sim.structures.place('test.dock', 31, 30)).toBe('Cannot build on water');
    expect([...sim.structures.ofOwner('test')].length).toBe(2);
    let removed = '';
    sim.events.on(CoreEvents.StructureRemoved, (e) => (removed = `${e.structure.key}:${e.reason}`));
    sim.structures.remove(s.id, 'fire');
    expect(removed).toBe('test.hut:fire');
    expect(w.surface.get(w.idx(5, 5))).toBe(SURFACE_RUBBLE);
    expect(w.structure.get(w.idx(5, 5))).toBe(0);
    expect(typeof sim.structures.place('test.hut', 5, 5)).toBe('object');
  });

  it('charges for PlaceStructure, honours unlock years, locks and validators', () => {
    const sim = createTestSim({ funds: 250, register: (s) => s.structures.define([HUT, FUTURE]) });
    expect(sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.future', x: 1, y: 1 })).toEqual({
      ok: false,
      error: 'Available in 2010',
    });
    expect(sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.hut', x: 1, y: 1 }).ok).toBe(true);
    expect(sim.treasury.funds).toBe(150);
    sim.structures.setLock('test.hut', 'Needs a permit');
    expect(sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.hut', x: 10, y: 1 })).toEqual({ ok: false, error: 'Needs a permit' });
    sim.structures.setLock('test.hut', null);
    sim.structures.setValidator('test.hut', (_d, x) => (x > 40 ? 'Too far east' : null));
    expect(sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.hut', x: 50, y: 1 })).toEqual({ ok: false, error: 'Too far east' });
    expect(sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.hut', x: 10, y: 1 }).ok).toBe(true);
    const r = sim.commands.execute(CoreCommands.PlaceStructure, { key: 'test.hut', x: 20, y: 1 });
    expect(r.ok).toBe(false);
    expect(sim.treasury.funds).toBe(50);
    expect(sim.treasury.funds).toBe(sim.treasury.opening + sim.treasury.net);
  });

  it('reports added, changed and removed structures once', () => {
    const sim = createTestSim({ register: (s) => s.structures.define(HUT) });
    sim.structures.takeDirty();
    const a = sim.structures.place('test.hut', 1, 1);
    if (typeof a === 'string') throw new Error(a);
    expect(sim.structures.takeDirty()?.add.map((s) => s.id)).toEqual([a.id]);
    sim.structures.setFlag(a, S_NO_POWER, true);
    sim.structures.setFlag(a, S_NO_POWER, true);
    expect(sim.structures.takeDirty()?.chg.map((s) => s.state)).toEqual([S_NO_POWER]);
    sim.structures.remove(a.id, 'bulldoze');
    expect(sim.structures.takeDirty()?.del).toEqual([a.id]);
    expect(sim.structures.takeDirty()).toBeNull();
  });
});

describe('undo', () => {
  it('reverts the last undoable player command within the same month and refunds it', () => {
    const sim = createTestSim({ funds: 1000, register: (s) => s.structures.define(HUT) });
    const w = sim.world;
    w.trees.set(w.idx(3, 3), 2);
    const r = sim.commands.executeByName(CoreCommands.PlaceStructure.name, { key: 'test.hut', x: 3, y: 3 }, 'player');
    expect(r.ok).toBe(true);
    expect(sim.treasury.funds).toBe(900);
    const u = sim.commands.executeByName(CoreCommands.Undo.name, undefined, 'player');
    expect(u).toMatchObject({ ok: true, data: { refund: 100 } });
    expect(sim.treasury.funds).toBe(1000);
    expect(sim.structures.count).toBe(0);
    expect(w.surface.get(w.idx(3, 3))).toBe(0);
    expect(w.trees.get(w.idx(3, 3))).toBe(2);
    expect(sim.commands.executeByName(CoreCommands.Undo.name, undefined, 'player').ok).toBe(false);
  });

  it('refuses to undo after the month has ended', () => {
    const sim = createTestSim({ funds: 1000, register: (s) => s.structures.define(HUT) });
    sim.commands.executeByName(CoreCommands.PlaceStructure.name, { key: 'test.hut', x: 3, y: 3 }, 'player');
    runMonths(sim, 1);
    const u = sim.commands.executeByName(CoreCommands.Undo.name, undefined, 'player');
    expect(u.ok).toBe(false);
    expect(sim.structures.count).toBe(1);
  });
});

describe('inspect', () => {
  it('collects rows from core and from registered inspectors', () => {
    const sim = createTestSim({ register: (s) => s.structures.define(HUT) });
    sim.inspect.add((_i, rows) => rows.push({ group: 'Test', label: 'Flavour', value: 'mint' }));
    sim.structures.place('test.hut', 2, 2);
    const r = sim.commands.execute(CoreCommands.Inspect, { i: sim.world.idx(2, 2) });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.title).toBe('Hut');
    expect(r.data.rows.some((x) => x.label === 'Flavour' && x.value === 'mint')).toBe(true);
    expect(r.data.rows.some((x) => x.label === 'Footprint' && x.value === '2 × 2')).toBe(true);
  });
});
