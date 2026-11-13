import { CoreEvents, type SimCore } from '@core/sim';
import { MONTH_NAMES, Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { DemandQ } from '@features/demand/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PowerQ } from '@features/power/contracts';
import { TransportQ } from '@features/transport/contracts';
import { WaterQ } from '@features/water/contracts';
import { FILLER_MEMORY, MAX_PENDING, PAPERS } from '../config';
import { NewspaperModels, type Issue } from '../contracts';
import { buildIssue, type IssueInput, type NoticeItem } from './issue';

interface NewspaperState {
  /** Notices since the last issue, oldest first. */
  pending: NoticeItem[];
  latest: Issue | null;
  lastPopulation: number;
  lastFunds: number;
  /** Population at the last 12 issues, oldest first. */
  populationHistory: number[];
  recentFillers: number[];
}

function freshState(): NewspaperState {
  return { pending: [], latest: null, lastPopulation: 0, lastFunds: 0, populationHistory: [], recentFillers: [] };
}

/** Registers the simulation part of the newspaper slice (SPEC 26). */
export function registerSim(sim: SimCore): void {
  let state = freshState();

  sim.events.on(CoreEvents.Notice, (n) => {
    if (!sim.city.founded) return;
    const item: NoticeItem = { text: n.text, kind: n.kind };
    if (n.tile !== undefined) item.tile = n.tile;
    state.pending.push(item);
    if (state.pending.length > MAX_PENDING) state.pending.shift();
  });

  /** Gathers the inputs of an issue from the other slices (neutral values when one is missing). */
  const gather = (): IssueInput => {
    const pop = sim.queries.tryGet(PopulationQ);
    const budget = sim.queries.tryGet(BudgetQ);
    const crime = sim.queries.tryGet(CrimeQ);
    const pollution = sim.queries.tryGet(PollutionQ);
    const transport = sim.queries.tryGet(TransportQ);
    const demand = sim.queries.tryGet(DemandQ);
    const power = sim.queries.tryGet(PowerQ);
    const water = sim.queries.tryGet(WaterQ);
    const monthIndex = sim.clock.monthIndex;
    const population = pop ? pop.total() : 0;
    const funds = sim.treasury.funds;
    return {
      paper: PAPERS[monthIndex % PAPERS.length]!,
      date: `${MONTH_NAMES[sim.clock.month]} ${sim.clock.year}`,
      city: sim.city.name,
      seed: sim.city.seed,
      monthIndex,
      size: sim.world.size,
      population,
      lastPopulation: state.lastPopulation,
      populationYearAgo: state.populationHistory[0] ?? state.lastPopulation,
      funds,
      fundsChange: funds - state.lastFunds,
      taxes: budget ? { r: budget.taxRate('r'), c: budget.taxRate('c'), i: budget.taxRate('i') } : { r: 7, c: 7, i: 7 },
      crime: crime ? crime.average() : 0,
      pollution: pollution ? pollution.average() : 0,
      traffic: transport ? transport.averageTraffic() : 0,
      unemployment: pop ? pop.unemployment() : 0,
      demandR: demand ? demand.r() : 0,
      lifeExpectancy: pop ? pop.lifeExpectancy() : 75,
      education: pop ? pop.education() : 100,
      power: power ? { capacity: power.capacity(), demand: power.demand() } : undefined,
      water: water ? { supply: water.supply(), demand: water.demand() } : undefined,
      notices: state.pending.slice(),
      recentFillers: state.recentFillers.slice(),
    };
  };

  const publish = (): void => {
    if (state.latest) {
      sim.models.set(NewspaperModels.Latest, structuredCloneIssue(state.latest));
      return;
    }
    // Before the first issue: a founding edition built from the current state (not stored).
    const preview = buildIssue({ ...gather(), notices: [] }).issue;
    sim.models.set(NewspaperModels.Latest, preview);
  };

  sim.events.on(CoreEvents.Reset, () => {
    state = freshState();
  });
  sim.events.on(CoreEvents.Rebuild, () => publish());
  sim.events.on(CoreEvents.Founded, () => {
    state.lastFunds = sim.treasury.funds;
    publish();
  });

  sim.systems.add({
    id: 'newspaper.issue',
    phase: Phase.Events,
    every: 'month',
    run: () => {
      const input = gather();
      const built = buildIssue(input);
      state.latest = built.issue;
      state.pending = [];
      state.lastPopulation = input.population;
      state.lastFunds = input.funds;
      state.populationHistory.push(input.population);
      while (state.populationHistory.length > 12) state.populationHistory.shift();
      state.recentFillers.push(built.filler);
      while (state.recentFillers.length > FILLER_MEMORY) state.recentFillers.shift();
      publish();
    },
  });

  sim.persistence.register<NewspaperState>({
    key: 'newspaper',
    version: 1,
    save: () => ({
      pending: state.pending.map((n) => ({ ...n })),
      latest: state.latest ? structuredCloneIssue(state.latest) : null,
      lastPopulation: state.lastPopulation,
      lastFunds: state.lastFunds,
      populationHistory: state.populationHistory.slice(),
      recentFillers: state.recentFillers.slice(),
    }),
    load: (d) => {
      state = {
        pending: Array.isArray(d.pending) ? d.pending.map((n) => ({ ...n })) : [],
        latest: d.latest ? structuredCloneIssue(d.latest) : null,
        lastPopulation: Number(d.lastPopulation) || 0,
        lastFunds: Number(d.lastFunds) || 0,
        populationHistory: Array.isArray(d.populationHistory) ? d.populationHistory.map((v) => Number(v) || 0) : [],
        recentFillers: Array.isArray(d.recentFillers) ? d.recentFillers.map((v) => Number(v) || 0) : [],
      };
    },
  });
}

/** Deep copy of an issue (plain data only). */
function structuredCloneIssue(issue: Issue): Issue {
  return {
    paper: issue.paper,
    date: issue.date,
    approval: issue.approval,
    poll: issue.poll.map((p) => ({ ...p })),
    articles: issue.articles.map((a) => ({ ...a })),
  };
}
