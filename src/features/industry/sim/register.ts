import { fail, ok } from '@core/bus';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { PopulationQ } from '@features/population/contracts';
import { ADJUST_MAX, ADJUST_MIN, DRIFT, NEUTRAL_EQ, SECTORS } from '../config';
import { IndustryCommands, IndustryModels, IndustryQ } from '../contracts';
import { demandModifierOf, drift, pollutionFactorOf, targetShares, taxMultiplierOf, trendOf } from './mix';

interface IndustryState {
  /** Current share of industrial jobs per sector (SECTORS order). */
  shares: number[];
  /** Tax adjustment per sector in points. */
  adjust: number[];
  /** Shares at the last January, for the trend arrows. */
  yearAgo: number[];
}

const zeros = (): number[] => SECTORS.map(() => 0);

function freshState(): IndustryState {
  return { shares: zeros(), adjust: zeros(), yearAgo: zeros() };
}

/** Registers the simulation part of the industry slice (SPEC 19). */
export function registerSim(sim: SimCore): void {
  let state = freshState();

  const eq = (): number => {
    const pop = sim.queries.tryGet(PopulationQ);
    return pop ? pop.education() : NEUTRAL_EQ;
  };
  const target = (): number[] => targetShares(eq(), sim.clock.year, state.adjust);
  /** The live mix; before the first monthly update it is the target mix. */
  const current = (): number[] => (state.shares.some((v) => v > 0) ? state.shares : target());

  const publish = (): void => {
    const pop = sim.queries.tryGet(PopulationQ);
    const jobs = pop ? pop.jobsIndustrial() : 0;
    const shares = current();
    sim.models.set(
      IndustryModels.Rows,
      SECTORS.map((s, k) => ({
        key: s.key,
        name: s.name,
        share: shares[k] ?? 0,
        jobs: Math.round((shares[k] ?? 0) * jobs),
        adjust: state.adjust[k] ?? 0,
        trend: trendOf(shares[k] ?? 0, state.yearAgo[k] ?? 0),
      })),
    );
  };

  sim.events.on(CoreEvents.Reset, () => {
    state = freshState();
  });
  sim.events.on(CoreEvents.Rebuild, () => publish());

  sim.systems.add({
    id: 'industry.mix',
    phase: Phase.Population,
    order: 1,
    every: 'month',
    run: () => {
      const fresh = state.shares.every((v) => v <= 0);
      if (sim.clock.month === 0 && !fresh) state.yearAgo = state.shares.slice();
      state.shares = drift(state.shares, target(), DRIFT);
      if (fresh) state.yearAgo = state.shares.slice();
      publish();
    },
  });

  sim.commands.handle(IndustryCommands.SetTax, ({ industry, adjust }) => {
    const k = SECTORS.findIndex((s) => s.key === industry);
    if (k < 0) return fail('Unknown industry');
    if (!Number.isFinite(adjust)) return fail('Choose a tax adjustment between −5 and +5 points');
    state.adjust[k] = Math.max(ADJUST_MIN, Math.min(ADJUST_MAX, Math.round(adjust)));
    publish();
    return ok();
  });

  sim.queries.provide(IndustryQ, {
    pollutionFactor: () => pollutionFactorOf(current()),
    demandModifier: () => demandModifierOf(current(), state.adjust),
    taxMultiplier: () => taxMultiplierOf(current(), state.adjust),
  });

  sim.persistence.register<IndustryState>({
    key: 'industry',
    version: 1,
    save: () => ({ shares: state.shares.slice(), adjust: state.adjust.slice(), yearAgo: state.yearAgo.slice() }),
    load: (d) => {
      const read = (a: unknown): number[] => SECTORS.map((_, k) => (Array.isArray(a) && typeof a[k] === 'number' && Number.isFinite(a[k]) ? (a[k] as number) : 0));
      state = { shares: read(d.shares), adjust: read(d.adjust), yearAgo: read(d.yearAgo) };
    },
  });
}
