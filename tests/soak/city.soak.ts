/**
 * Soak test: a scripted city, built only through commands, simulated headless for 55 years
 * at maximum speed. Asserts healthy growth, sane numbers, exact bookkeeping, bounded
 * memory and the tick-time budget (brief sections 9 and 10).
 */
import { describe, expect, it } from 'vitest';
import { CoreEvents, type SimCore } from '@core/sim';
import { createSim } from '@core/worker';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { DemandQ } from '@features/demand/contracts';
import { Mayor, planFor } from '@features/demo-city/sim/mayor';
import { DisastersCommands } from '@features/disasters/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PopulationModels, PopulationQ } from '@features/population/contracts';
import { PowerQ } from '@features/power/contracts';
import { TransportQ } from '@features/transport/contracts';
import { SIM_SLICES } from '../../src/app/simSlices';

const YEARS = 55;
const TICK_BUDGET_MS = 16;

function finite(label: string, v: number): void {
  if (!Number.isFinite(v)) throw new Error(`${label} is not finite: ${v}`);
}

function checkSanity(sim: SimCore, year: number): void {
  const pop = sim.queries.get(PopulationQ);
  const values: Array<[string, number]> = [
    ['residents', pop.total()],
    ['commercial jobs', pop.jobsCommercial()],
    ['industrial jobs', pop.jobsIndustrial()],
    ['public jobs', pop.jobsPublic()],
    ['workforce', pop.workforce()],
    ['unemployment', pop.unemployment()],
    ['life expectancy', pop.lifeExpectancy()],
    ['education', pop.education()],
    ['demand r', sim.queries.get(DemandQ).r()],
    ['demand c', sim.queries.get(DemandQ).c()],
    ['demand i', sim.queries.get(DemandQ).i()],
    ['land value', sim.queries.get(LandValueQ).average()],
    ['pollution', sim.queries.get(PollutionQ).average()],
    ['crime', sim.queries.get(CrimeQ).average()],
    ['traffic', sim.queries.get(TransportQ).averageTraffic()],
    ['power capacity', sim.queries.get(PowerQ).capacity()],
    ['debt', sim.queries.get(BudgetQ).debt()],
    ['funds', sim.treasury.funds],
  ];
  for (const [label, v] of values) finite(`year ${year}: ${label}`, v);
  for (const [label, v] of values.slice(0, 8)) if (v < 0) throw new Error(`year ${year}: ${label} is negative: ${v}`);
  const ages = sim.models.get(PopulationModels.State)?.ages ?? [];
  for (const a of ages) if (!Number.isFinite(a) || a < 0) throw new Error(`year ${year}: bad age group ${a}`);
  for (const s of sim.structures.all()) {
    if (!(s.pop >= 0) || !(s.jobs >= 0) || !Number.isFinite(s.powerUse) || !Number.isFinite(s.waterUse)) {
      throw new Error(`year ${year}: bad structure numbers on ${s.key} #${s.id}`);
    }
  }
  // Bookkeeping: every credit that entered or left the treasury is accounted for.
  expect(sim.treasury.funds).toBe(sim.treasury.opening + sim.treasury.net);
}

describe('soak', () => {
  it(`grows a 128×128 city past 50,000 residents over ${YEARS} years within the tick budget`, () => {
    const sim = createSim(SIM_SLICES);
    sim.newGame({ size: 128, seed: 7, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
    sim.found();
    // Disasters have their own tests; the soak measures steady growth.
    sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: false });
    let notices = 0;
    sim.events.on(CoreEvents.Notice, () => notices++);
    const mayor = new Mayor(sim, planFor(128));
    mayor.start();

    const gc = (globalThis as { gc?: () => void }).gc;
    let simMs = 0;
    let worstYearMs = 0;
    let heapAt20 = 0;
    let structuresAt20 = 0;
    const history: number[] = [];
    for (let year = 1; year <= YEARS; year++) {
      const t0 = performance.now();
      for (let m = 0; m < 12; m++) {
        sim.run(24);
        mayor.month();
      }
      const ms = performance.now() - t0;
      simMs += ms;
      worstYearMs = Math.max(worstYearMs, ms / 288);
      checkSanity(sim, year);
      history.push(sim.queries.get(PopulationQ).total());
      if (year === 20) {
        gc?.();
        heapAt20 = process.memoryUsage().heapUsed;
        structuresAt20 = sim.structures.count;
      }
    }
    gc?.();
    const heapEnd = process.memoryUsage().heapUsed;
    const residents = sim.queries.get(PopulationQ).total();
    const avgTick = simMs / (YEARS * 288);
    const refused = mayor.log.filter((l) => l.includes('failed'));
    console.log(
      [
        `residents ${residents.toLocaleString('en-US')} (year 10: ${history[9]}, 25: ${history[24]}, 40: ${history[39]})`,
        `structures ${sim.structures.count}, funds ${sim.treasury.funds}, notices ${notices}`,
        `average tick ${avgTick.toFixed(3)} ms, slowest year average ${worstYearMs.toFixed(3)} ms`,
        `heap ${Math.round(heapAt20 / 1e6)} MB at year 20 (${structuresAt20} structures) -> ${Math.round(heapEnd / 1e6)} MB at year ${YEARS}`,
        `refused commands: ${refused.length}`,
      ].join('\n'),
    );

    expect(residents).toBeGreaterThan(50000);
    expect(avgTick).toBeLessThan(TICK_BUDGET_MS);
    expect(worstYearMs).toBeLessThan(TICK_BUDGET_MS);
    // No unbounded memory growth: the heap may grow with the city, not without limit.
    expect(heapEnd).toBeLessThan(heapAt20 * 3 + 80e6);
    expect(heapEnd).toBeLessThan(700e6);
    // The mayor's commands were valid (a handful of refusals are tolerated, not a pattern).
    expect(refused.length).toBeLessThan(10);
  });

  it('keeps the tick budget on a 256×256 map', () => {
    const sim = createSim(SIM_SLICES);
    sim.newGame({ size: 256, seed: 11, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
    sim.found();
    sim.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: false });
    const mayor = new Mayor(sim, planFor(256));
    mayor.start();
    const t0 = performance.now();
    const years = 25;
    for (let month = 0; month < years * 12; month++) {
      sim.run(24);
      mayor.month();
    }
    const avgTick = (performance.now() - t0) / (years * 288);
    const residents = sim.queries.get(PopulationQ).total();
    console.log(`256×256: residents ${residents.toLocaleString('en-US')}, average tick ${avgTick.toFixed(3)} ms`);
    checkSanity(sim, years);
    expect(residents).toBeGreaterThan(20000);
    expect(avgTick).toBeLessThan(TICK_BUDGET_MS);
  });
});
