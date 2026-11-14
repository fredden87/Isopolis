/**
 * Lockstep building blocks (docs/MULTIPLAYER_PLAN.md): a player joining a running game loads
 * the host's snapshot and then applies the same commands; their state must stay identical.
 */
import { describe, expect, it } from 'vitest';
import type { LoggedCommand } from '@core/bus';
import { saveFromJson, saveToJson } from '@core/persistence';
import { createSim } from '@core/worker';
import { Mayor, planFor } from '@features/demo-city/sim/mayor';
import { SIM_SLICES } from '../../src/app/simSlices';

describe('load continuity under play (step 0.7)', () => {
  it('a client that loads the save at tick 300 and applies the later commands matches every month to tick 600', () => {
    const a = createSim(SIM_SLICES);
    a.newGame({ size: 64, seed: 31, terrain: { flat: true }, difficulty: 0, startYear: 1990 });
    a.found();
    const log: LoggedCommand[] = [];
    let mayorActing = false;
    const original = a.commands.executeByName.bind(a.commands);
    a.commands.executeByName = (name, payload, source) => {
      if (mayorActing && source === 'player') log.push({ tick: a.clock.tick, name, payload: structuredClone(payload) });
      return original(name, payload, source);
    };
    const mayor = new Mayor(a, planFor(64));
    mayorActing = true;
    mayor.start();
    mayorActing = false;
    let save = '';
    const monthly = new Map<number, string>();
    for (let t = 1; t <= 600; t++) {
      a.tick();
      if (t === 300) save = saveToJson(a.save());
      if (t % 24 === 0) {
        mayorActing = true;
        mayor.month();
        mayorActing = false;
        if (t > 300) monthly.set(t, a.hash());
      }
    }
    const later = log.filter((c) => c.tick > 300);
    expect(later.length).toBeGreaterThan(5);

    const b = createSim(SIM_SLICES);
    b.newGame({ size: 128, seed: 99 });
    b.load(saveFromJson(save));
    expect(b.clock.tick).toBe(300);
    let k = 0;
    for (let t = 301; t <= 600; t++) {
      b.tick();
      while (k < later.length && later[k]!.tick === t) {
        b.commands.executeByName(later[k]!.name, later[k]!.payload, 'player');
        k++;
      }
      if (t % 24 === 0) expect(b.hash(), `tick ${t}`).toBe(monthly.get(t));
    }
    expect(k).toBe(later.length);
    expect(b.hash()).toBe(a.hash());
  }, 60000);
});
