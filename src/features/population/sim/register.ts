import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { SERVICE_DEFS, ServicesQ } from '@features/services/contracts';
import { ZONE_DEFS } from '@features/zoning/contracts';
import { AGE_GROUPS, START_EQ, START_LE } from '../config';
import { PopulationDetailModels, PopulationModels, PopulationQ } from '../contracts';
import {
  ageOneYear,
  educationTarget,
  emptyAges,
  lifeTarget,
  migrate,
  stepEducation,
  stepLife,
  unemploymentOf,
  workforceOf,
} from './ages';

interface PopulationState {
  ages: number[];
  lifeExpectancy: number;
  education: number;
  lifeTarget: number;
  educationTarget: number;
  total: number;
  jobsCommercial: number;
  jobsIndustrial: number;
  jobsPublic: number;
  workforce: number;
  unemployment: number;
  births: number;
  deaths: number;
  /** Residents at the last 13 month starts, oldest first. */
  history: number[];
}

function freshState(): PopulationState {
  return {
    ages: emptyAges(),
    lifeExpectancy: START_LE,
    education: START_EQ,
    lifeTarget: START_LE,
    educationTarget: START_EQ,
    total: 0,
    jobsCommercial: 0,
    jobsIndustrial: 0,
    jobsPublic: 0,
    workforce: 0,
    unemployment: 0,
    births: 0,
    deaths: 0,
    history: [],
  };
}

export interface Tally {
  residents: number;
  jobsCommercial: number;
  jobsIndustrial: number;
  jobsPublic: number;
}

/** Residents and jobs by sector from the structures (SPEC 2.3 and 18). Prison inmates are not residents. */
export function tallyStructures(sim: SimCore): Tally {
  const t: Tally = { residents: 0, jobsCommercial: 0, jobsIndustrial: 0, jobsPublic: 0 };
  for (const s of sim.structures.all()) {
    if (s.key !== SERVICE_DEFS.prison) t.residents += s.pop;
    if (s.key === ZONE_DEFS.c) t.jobsCommercial += s.jobs;
    else if (s.key === ZONE_DEFS.i) t.jobsIndustrial += s.jobs;
    else t.jobsPublic += s.jobs;
  }
  return t;
}

/** Registers the simulation part of the population slice (SPEC 18). */
export function registerSim(sim: SimCore): void {
  let state = freshState();

  sim.populationProbe = () => tallyStructures(sim).residents;

  const publish = (): void => {
    const s = state;
    const n = s.history.length;
    sim.models.set(PopulationModels.State, {
      total: s.total,
      workforce: Math.round(s.workforce),
      jobs: s.jobsCommercial + s.jobsIndustrial + s.jobsPublic,
      unemployment: s.unemployment,
      lifeExpectancy: s.lifeExpectancy,
      education: s.education,
      ages: s.ages.map((v) => Math.round(v)),
      yearlyChange: n > 0 ? s.total - (s.history[0] ?? 0) : 0,
    });
    sim.models.set(PopulationDetailModels.Detail, {
      residents: s.total,
      jobsCommercial: s.jobsCommercial,
      jobsIndustrial: s.jobsIndustrial,
      jobsPublic: s.jobsPublic,
      births: Math.round(s.births),
      deaths: Math.round(s.deaths),
      lifeTarget: s.lifeTarget,
      educationTarget: s.educationTarget,
      history: s.history.slice(),
    });
  };

  sim.events.on(CoreEvents.Reset, () => {
    state = freshState();
  });
  sim.events.on(CoreEvents.Rebuild, () => publish());

  const monthly = (): void => {
    const t = tallyStructures(sim);
    const s = state;
    if (sim.clock.month === 0) {
      const year = ageOneYear(s.ages, s.lifeExpectancy);
      s.ages = year.ages;
      s.births = year.births;
      s.deaths = year.deaths;
    }
    s.ages = migrate(s.ages, t.residents);
    s.total = t.residents;
    s.jobsCommercial = t.jobsCommercial;
    s.jobsIndustrial = t.jobsIndustrial;
    s.jobsPublic = t.jobsPublic;
    s.workforce = workforceOf(s.ages);
    s.unemployment = unemploymentOf(t.jobsCommercial + t.jobsIndustrial + t.jobsPublic, s.workforce);

    const services = sim.queries.tryGet(ServicesQ);
    const pollution = sim.queries.tryGet(PollutionQ);
    const budget = sim.queries.tryGet(BudgetQ);
    const culture = services ? services.culture() : 0;
    s.lifeTarget = lifeTarget({
      health: services ? services.cityCoverage('health') : 0,
      pollution: pollution ? pollution.average() : 0,
      culture,
      healthModifier: budget ? budget.modifier('health') : 1,
    });
    s.lifeExpectancy = stepLife(s.lifeExpectancy, s.lifeTarget);
    s.educationTarget = educationTarget(services ? services.cityCoverage('education') : 0, culture);
    s.education = stepEducation(s.education, s.educationTarget);

    s.history.push(s.total);
    while (s.history.length > 13) s.history.shift();
    publish();
  };

  sim.systems.add({ id: 'population.update', phase: Phase.Population, order: 0, every: 'month', run: monthly });

  sim.queries.provide(PopulationQ, {
    total: () => state.total,
    jobsCommercial: () => state.jobsCommercial,
    jobsIndustrial: () => state.jobsIndustrial,
    jobsPublic: () => state.jobsPublic,
    workforce: () => state.workforce,
    unemployment: () => state.unemployment,
    lifeExpectancy: () => state.lifeExpectancy,
    education: () => state.education,
  });

  sim.persistence.register<PopulationState>({
    key: 'population',
    version: 1,
    save: () => ({ ...state, ages: state.ages.slice(), history: state.history.slice() }),
    load: (d) => {
      const fresh = freshState();
      const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
      const ages = Array.isArray(d.ages) ? d.ages.slice(0, AGE_GROUPS).map((v) => num(v, 0)) : fresh.ages;
      while (ages.length < AGE_GROUPS) ages.push(0);
      state = {
        ages,
        lifeExpectancy: num(d.lifeExpectancy, fresh.lifeExpectancy),
        education: num(d.education, fresh.education),
        lifeTarget: num(d.lifeTarget, fresh.lifeTarget),
        educationTarget: num(d.educationTarget, fresh.educationTarget),
        total: num(d.total, 0),
        jobsCommercial: num(d.jobsCommercial, 0),
        jobsIndustrial: num(d.jobsIndustrial, 0),
        jobsPublic: num(d.jobsPublic, 0),
        workforce: num(d.workforce, 0),
        unemployment: num(d.unemployment, 0),
        births: num(d.births, 0),
        deaths: num(d.deaths, 0),
        history: Array.isArray(d.history) ? d.history.map((v) => num(v, 0)) : [],
      };
    },
  });
}
