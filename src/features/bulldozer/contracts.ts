/** bulldozer slice contract. SPEC.md section 7. */
import { defineCommand } from '@core/bus';

export const BulldozerCommands = {
  /**
   * Clears the given tiles: structures (whole footprint), networks, power lines, rubble
   * and trees; empty zoned tiles are de-zoned. Charges the bulldoze costs.
   */
  Clear: defineCommand<{ tiles: number[] }, { cleared: number }>('bulldozer.clear'),
  /** "Demolition charge": levels everything within 1 tile of `i` to rubble and may start a fire. */
  Blast: defineCommand<{ i: number }, { destroyed: number }>('bulldozer.blast'),
};
