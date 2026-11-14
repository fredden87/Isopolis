/** demo-city slice contract. SPEC.md section 29. */
import { defineCommand } from '@core/bus';
import { none } from '@core/bus/validate';

export const DemoCommands = {
  /** Replaces the current city with the pre-built demo city. */
  Load: defineCommand<void, { population: number }>('demo.load', { when: 'any', net: 'host', validate: none }),
};
