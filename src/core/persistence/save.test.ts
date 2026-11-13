import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { StructureDef } from '../grid';
import { createTestSim, runMonths, type SimCore } from '../sim';
import { Phase } from '../tick';
import { saveFromJson, saveToJson } from './codec';
import { migrateSave, SAVE_VERSION, type SaveData } from './save';
import { SaveSlots } from './slots';

const HUT: StructureDef = { key: 'test.hut', owner: 'test', name: 'Hut', category: 'test', w: 2, h: 2, cost: 100 };

/** A tiny slice with state, a layer, a system and a versioned serializer. */
function registerCounter(sim: SimCore): { get(): { count: number; label: string } } {
  let state = { count: 0, label: 'v2' };
  const layer = sim.world.addLayer({ id: 'counter.marks', type: 'u16', sync: true });
  sim.structures.define(HUT);
  sim.systems.add({
    id: 'counter.tick',
    phase: Phase.Events,
    every: 6,
    run: () => {
      state.count += sim.rng.int(10);
      layer.set(sim.rng.int(sim.world.tileCount), state.count & 0xffff);
    },
  });
  sim.persistence.register<{ count: number; label: string }>({
    key: 'counter',
    version: 2,
    save: () => ({ ...state }),
    load: (d) => (state = { ...d }),
    migrate: (data, from) => {
      const old = data as { n: number };
      return from === 1 ? { count: old.n, label: 'migrated' } : (data as { count: number; label: string });
    },
  });
  return { get: () => state };
}

function build(): { sim: SimCore; counter: ReturnType<typeof registerCounter> } {
  let counter!: ReturnType<typeof registerCounter>;
  const sim = createTestSim({ seed: 99, register: (s) => (counter = registerCounter(s)) });
  return { sim, counter };
}

describe('save / load', () => {
  it('round-trips the whole state (hash identical) and continues identically', () => {
    const a = build();
    a.sim.structures.place('test.hut', 4, 4);
    runMonths(a.sim, 7);
    const save = structuredClone(a.sim.save());
    const hashAtSave = a.sim.hash();
    const b = build();
    b.sim.load(save);
    expect(b.sim.hash()).toBe(hashAtSave);
    expect(b.sim.structures.count).toBe(1);
    expect(b.sim.clock.tick).toBe(a.sim.clock.tick);
    runMonths(a.sim, 5);
    runMonths(b.sim, 5);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(b.counter.get().count).toBe(a.counter.get().count);
  });

  it('survives the JSON export format', () => {
    const a = build();
    a.sim.structures.place('test.hut', 4, 4);
    runMonths(a.sim, 3);
    const text = saveToJson(a.sim.save());
    expect(text.length).toBeLessThan(200000);
    const b = build();
    b.sim.load(saveFromJson(text));
    expect(b.sim.hash()).toBe(a.sim.hash());
  });

  it('migrates old core and slice versions', () => {
    const a = build();
    runMonths(a.sim, 2);
    const old = structuredClone(a.sim.save()) as unknown as Record<string, unknown>;
    // Rewrite the save as version 1 of both the core format and the counter slice.
    old['version'] = 1;
    const meta = old['meta'] as Record<string, unknown>;
    meta['cityName'] = 'Oldtown';
    delete meta['name'];
    const core = old['core'] as { city: Record<string, unknown> };
    delete core.city['seed'];
    delete core.city['name'];
    (old['slices'] as Record<string, unknown>)['counter'] = { v: 1, data: { n: 41 } };
    const b = build();
    b.sim.load(old);
    expect(b.sim.city.name).toBe('Oldtown');
    expect(b.sim.city.seed).toBe(1);
    expect(b.counter.get()).toEqual({ count: 41, label: 'migrated' });
    expect(b.sim.save().version).toBe(SAVE_VERSION);
  });

  it('rejects files that are not usable saves', () => {
    expect(() => migrateSave(null)).toThrow('Not a save file');
    expect(() => migrateSave({ format: 'other' })).toThrow('Not an Isopolis save file');
    expect(() => migrateSave({ format: 'isopolis-save', version: 99 })).toThrow('newer version');
    expect(() => migrateSave({ format: 'isopolis-save', version: SAVE_VERSION, meta: {}, core: { size: 5 } })).toThrow('damaged');
    expect(() => saveFromJson('{not json')).toThrow();
    const b = build();
    const before = b.sim.hash();
    expect(() => b.sim.load({ format: 'isopolis-save', version: 99 })).toThrow();
    expect(b.sim.hash()).toBe(before);
  });

  it('leaves the running city untouched when a save is damaged or fails while loading', () => {
    const a = build();
    a.sim.structures.place('test.hut', 4, 4);
    runMonths(a.sim, 4);
    const good = structuredClone(a.sim.save());
    const before = a.sim.hash();

    // A layer of the wrong length passes the format checks but must be caught before anything changes.
    const shortLayer = structuredClone(good);
    shortLayer.core.layers['water']!.data = new Uint8Array(10);
    expect(() => a.sim.load(shortLayer)).toThrow('layer water');
    expect(a.sim.hash()).toBe(before);
    expect(a.sim.structures.count).toBe(1);

    const badStructure = structuredClone(good);
    badStructure.core.structures.list[0]!.x = 9999;
    expect(() => a.sim.load(badStructure)).toThrow('structure');
    expect(a.sim.hash()).toBe(before);

    const badClock = structuredClone(good) as unknown as { core: { tick: unknown } };
    badClock.core.tick = 'soon';
    expect(() => a.sim.load(badClock)).toThrow('clock');
    expect(a.sim.hash()).toBe(before);

    // A slice that throws while restoring its own data: the city is rolled back.
    const sim = createTestSim({
      seed: 99,
      register: (s) => {
        registerCounter(s);
        s.persistence.register<{ fragile: boolean }>({
          key: 'fragile',
          version: 1,
          save: () => ({ fragile: true }),
          load: (d) => {
            if (!d.fragile) throw new Error('fragile slice cannot read this');
          },
        });
      },
    });
    sim.structures.place('test.hut', 8, 8);
    runMonths(sim, 3);
    const live = sim.hash();
    const poisoned = structuredClone(sim.save());
    (poisoned.slices['fragile']!.data as { fragile: boolean }).fragile = false;
    poisoned.core.tick = 7;
    expect(() => sim.load(poisoned)).toThrow('fragile slice cannot read this');
    expect(sim.hash()).toBe(live);
    expect(sim.structures.count).toBe(1);
    // The simulation still runs and still loads good saves afterwards.
    runMonths(sim, 1);
    sim.load(structuredClone(a.sim.save()));
    expect(sim.clock.tick).toBe(a.sim.clock.tick);
  });

  it('stores named slots in IndexedDB', async () => {
    const slots = new SaveSlots(new IDBFactory());
    const a = build();
    runMonths(a.sim, 1);
    const save: SaveData = a.sim.save();
    await slots.write('Alpha', save);
    await slots.write('Beta', structuredClone(save));
    expect((await slots.list()).map((s) => s.slot).sort()).toEqual(['Alpha', 'Beta']);
    const back = await slots.read('Alpha');
    expect(back?.meta.name).toBe('Testville');
    const b = build();
    b.sim.load(back);
    expect(b.sim.hash()).toBe(a.sim.hash());
    await slots.remove('Alpha');
    expect((await slots.list()).map((s) => s.slot)).toEqual(['Beta']);
    expect(await slots.read('Alpha')).toBeNull();
  });
});

describe('determinism', () => {
  it('same seed and same commands give the same hash; a different seed does not', () => {
    const run = (seed: number): string => {
      const sim = createTestSim({ seed, register: (s) => void registerCounter(s) });
      sim.structures.place('test.hut', 8, 8);
      runMonths(sim, 24);
      return sim.hash();
    };
    expect(run(5)).toBe(run(5));
    expect(run(5)).not.toBe(run(6));
  });
});
