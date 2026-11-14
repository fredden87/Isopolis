/**
 * Produces and checks the golden file of the cross-browser determinism test
 * (tests/e2e/determinism.spec.ts): the scenario's command log and yearly hashes, computed in
 * Node. Run with UPDATE_GOLDEN=1 to rewrite the file after a deliberate simulation change.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PopulationQ } from '@features/population/contracts';
import { recordScenario, type ScenarioGolden } from '../determinism/scenario';

const GOLDEN = new URL('../e2e/determinism.golden.json', import.meta.url);

describe('determinism golden file', () => {
  it('the Node run of the 50-year scenario matches tests/e2e/determinism.golden.json', () => {
    const run = recordScenario();
    const golden: ScenarioGolden = { newGame: run.newGame, years: run.years, log: run.log, hashes: run.hashes };
    console.log(`scenario: ${run.log.length} commands, ${run.sim.queries.get(PopulationQ).total()} residents, final hash ${run.hashes.at(-1)}`);
    expect(run.forced).toEqual(['tornado', 'cyclone', 'mossback', 'earthquake', 'flood', 'fire', 'tornado', 'mossback']);
    if (process.env['UPDATE_GOLDEN'] === '1' || !existsSync(GOLDEN)) {
      writeFileSync(GOLDEN, JSON.stringify(golden) + '\n');
      console.log('wrote', GOLDEN.pathname);
    }
    const stored = JSON.parse(readFileSync(GOLDEN, 'utf8')) as ScenarioGolden;
    expect(run.hashes).toEqual(stored.hashes);
    expect(JSON.parse(JSON.stringify(run.log))).toEqual(stored.log);
  });
});
