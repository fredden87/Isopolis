import { describe, expect, it } from 'vitest';
import { SimClient } from '../client/simClient';
import type { StructureDef } from '../grid';
import { CoreCommands, CoreEvents, type SimCore } from '../sim';
import { localConnection } from './connection';

const HUT: StructureDef = { key: 'test.hut', owner: 'test', name: 'Hut', category: 'test', w: 2, h: 2, cost: 100 };

function setup(): { client: SimClient; sim: SimCore; advance(ticks: number): void } {
  const conn = localConnection([
    (sim) => {
      sim.structures.define(HUT);
      sim.world.addLayer({ id: 'test.marks', type: 'u8', sync: true });
      sim.world.addLayer({ id: 'test.private', type: 'u8' });
      sim.events.on(CoreEvents.NewGame, () => {
        sim.world.heights.fill(4);
        sim.world.seaLevel = 2;
      });
    },
  ]);
  const client = new SimClient(conn);
  return { client, sim: conn.sim, advance: (t) => conn.host.advance(t) };
}

describe('sim host and client mirror', () => {
  it('sends a snapshot on hello and mirrors synced layers only', async () => {
    const { client, sim } = setup();
    await client.ready;
    expect(client.world.size).toBe(sim.world.size);
    expect(client.world.heights.data[0]).toBe(4);
    expect(client.world.hasLayer('test.marks')).toBe(true);
    expect(client.world.hasLayer('test.private')).toBe(false);
    expect(client.state.founded).toBe(false);
  });

  it('applies incremental tile, structure, state and event diffs', async () => {
    const { client, sim, advance } = setup();
    await client.ready;
    const changed: string[] = [];
    client.world.onLayer((id, cells) => changed.push(`${id}:${cells === 'all' ? 'all' : cells.length}`));
    const months: number[] = [];
    client.events.on(CoreEvents.MonthStarted, (m) => months.push(m.month));
    await client.exec(CoreCommands.Found, undefined);
    expect(client.state.founded).toBe(true);
    const r = await client.exec(CoreCommands.PlaceStructure, { key: 'test.hut', x: 2, y: 2 });
    expect(r.ok).toBe(true);
    expect(client.world.structures.size).toBe(1);
    expect(client.world.structureAt(client.world.idx(3, 3))?.key).toBe('test.hut');
    expect(client.state.funds).toBe(sim.treasury.funds);
    expect(changed.some((c) => c.startsWith('surface:'))).toBe(true);
    sim.world.layer('test.marks').set(7, 3);
    advance(24);
    expect(client.world.layer('test.marks').data[7]).toBe(3);
    expect(client.state.tick).toBe(24);
    expect(months).toEqual([1]);
    const bad = await client.exec(CoreCommands.PlaceStructure, { key: 'test.hut', x: 2, y: 2 });
    expect(bad).toEqual({ ok: false, error: 'The site is occupied' });
  });

  it('sends a fresh snapshot after a new game and after a load', async () => {
    const { client } = setup();
    await client.ready;
    const reasons: string[] = [];
    client.onSnapshot((r) => reasons.push(r));
    await client.exec(CoreCommands.Found, undefined);
    await client.exec(CoreCommands.PlaceStructure, { key: 'test.hut', x: 2, y: 2 });
    const save = await client.exec(CoreCommands.Save, undefined);
    if (!save.ok) throw new Error(save.error);
    await client.exec(CoreCommands.NewGame, { size: 64, seed: 3 });
    expect(client.world.structures.size).toBe(0);
    expect(client.state.founded).toBe(false);
    const loaded = await client.exec(CoreCommands.Load, save.data);
    expect(loaded.ok).toBe(true);
    expect(client.world.structures.size).toBe(1);
    expect(client.state.founded).toBe(true);
    expect(reasons).toEqual(['new', 'load']);
  });
});
