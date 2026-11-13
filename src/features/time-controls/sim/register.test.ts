import { describe, expect, it } from 'vitest';
import { ok } from '@core/bus';
import { CoreCommands, createTestSim } from '@core/sim';
import { FOUNDING_SPEED, registerSim } from './register';

describe('time controls', () => {
  it('sets speed 2 (Jog) when the city is founded', () => {
    const speeds: number[] = [];
    const sim = createTestSim({
      unfounded: true,
      register: (s) => {
        registerSim(s);
        s.commands.handle(CoreCommands.SetSpeed, ({ speed }) => {
          speeds.push(speed);
          return ok();
        });
      },
    });
    expect(speeds).toEqual([]);
    sim.found();
    expect(speeds).toEqual([FOUNDING_SPEED]);
    expect(FOUNDING_SPEED).toBe(2);
    // Founding twice does nothing; loading a founded city keeps the player's speed.
    sim.found();
    sim.load(sim.save());
    expect(speeds).toEqual([2]);
  });

  it('works without a simulation host', () => {
    const sim = createTestSim({ register: registerSim });
    expect(sim.city.founded).toBe(true);
  });
});
