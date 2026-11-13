import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { IndustryQ } from '@features/industry/contracts';
import { NeighborsQ } from '@features/neighbors/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PortsQ } from '@features/ports/contracts';
import { RecreationQ } from '@features/recreation/contracts';
import { SERVICE_DEFS } from '@features/services/contracts';
import { TransportQ } from '@features/transport/contracts';
import { ZONE_DEFS } from '@features/zoning/contracts';
import { DemandModels, DemandQ } from '../contracts';
import { FALLBACK_WORKFORCE_SHARE, MILITARY_BONUS_C, ZOO_BONUS_C } from '../config';
import { computeTargets, smooth, type DemandInputs } from './model';

interface DemandSave {
  r: number;
  c: number;
  i: number;
  notes: string[];
}

/** Rounds to 1/1000 so saved values stay short and canonical. */
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Gathers the inputs of the monthly computation from the other slices (neutral values when missing). */
export function gatherInputs(sim: SimCore): DemandInputs {
  const q = sim.queries;
  const population = q.tryGet(PopulationQ);
  let P: number;
  let W: number;
  let Jc: number;
  let Ji: number;
  let Jp: number;
  if (population) {
    P = population.total();
    W = population.workforce();
    Jc = population.jobsCommercial();
    Ji = population.jobsIndustrial();
    Jp = population.jobsPublic();
  } else {
    P = 0;
    Jc = 0;
    Ji = 0;
    Jp = 0;
    for (const s of sim.structures.all()) {
      if (s.key !== SERVICE_DEFS.prison) P += s.pop;
      if (s.key === ZONE_DEFS.c) Jc += s.jobs;
      else if (s.key === ZONE_DEFS.i) Ji += s.jobs;
      else Jp += s.jobs;
    }
    W = P * FALLBACK_WORKFORCE_SHARE;
  }
  const budget = q.tryGet(BudgetQ);
  const recreation = q.tryGet(RecreationQ);
  const ports = q.tryGet(PortsQ);
  const transport = q.tryGet(TransportQ);
  const neighbors = q.tryGet(NeighborsQ);
  const industry = q.tryGet(IndustryQ);
  const pollution = q.tryGet(PollutionQ);
  const crime = q.tryGet(CrimeQ);
  let freightLink: boolean | null = null;
  if (transport) {
    freightLink = transport.edgeLinks().some((e) => e.highway + e.rail > 0);
  }
  const nb = neighbors ? neighbors.demandBonus() : { r: 0, c: 0, i: 0 };
  let extraC = 0;
  if (recreation?.hasZoo()) extraC += ZOO_BONUS_C;
  if (ports?.hasMilitaryBase()) extraC += MILITARY_BONUS_C;
  return {
    P,
    W,
    Jc,
    Ji,
    Jp,
    tax: {
      r: budget ? budget.taxRate('r') : 7,
      c: budget ? budget.taxRate('c') : 7,
      i: budget ? budget.taxRate('i') : 7,
    },
    avgPollution: pollution ? pollution.average() : 0,
    avgCrime: crime ? crime.average() : 0,
    amenity: recreation ? recreation.amenity() : null,
    hasStadium: recreation ? recreation.hasStadium() : null,
    airportCapacity: ports ? ports.airportCapacity() : null,
    seaportCapacity: ports ? ports.seaportCapacity() : null,
    freightLink,
    neighbour: { r: nb.r, c: nb.c, i: nb.i },
    budget: {
      r: budget ? budget.modifier('demandR') : 0,
      c: budget ? budget.modifier('demandC') : 0,
      i: budget ? budget.modifier('demandI') : 0,
    },
    industry: industry ? industry.demandModifier() : 0,
    extraC,
  };
}

/** Registers the simulation part of the demand slice. */
export function registerSim(sim: SimCore): void {
  const state: DemandSave = { r: 0, c: 0, i: 0, notes: [] };

  const publish = (): void => {
    sim.models.set(DemandModels.Demand, { r: state.r, c: state.c, i: state.i, notes: state.notes.slice() });
  };

  sim.events.on(CoreEvents.Reset, () => {
    state.r = 0;
    state.c = 0;
    state.i = 0;
    state.notes = [];
  });
  sim.events.on(CoreEvents.Rebuild, publish);

  sim.queries.provide(DemandQ, {
    r: () => state.r,
    c: () => state.c,
    i: () => state.i,
  });

  sim.systems.add({
    id: 'demand.rci',
    phase: Phase.Demand,
    every: 'month',
    run: () => {
      const target = computeTargets(gatherInputs(sim));
      state.r = r3(smooth(state.r, target.r));
      state.c = r3(smooth(state.c, target.c));
      state.i = r3(smooth(state.i, target.i));
      state.notes = target.notes;
      publish();
    },
  });

  sim.persistence.register<DemandSave>({
    key: 'demand',
    version: 1,
    save: () => ({ r: state.r, c: state.c, i: state.i, notes: state.notes.slice() }),
    load: (d) => {
      state.r = Number(d?.r) || 0;
      state.c = Number(d?.c) || 0;
      state.i = Number(d?.i) || 0;
      state.notes = Array.isArray(d?.notes) ? d.notes.map(String) : [];
    },
  });

  sim.inspect.add((i, rows) => {
    const key = sim.structures.at(i)?.key;
    if (!key) return;
    if (key === ZONE_DEFS.r) rows.push({ group: 'Zone', label: 'Residential demand', value: fmtDemand(state.r) });
    else if (key === ZONE_DEFS.c) rows.push({ group: 'Zone', label: 'Commercial demand', value: fmtDemand(state.c) });
    else if (key === ZONE_DEFS.i) rows.push({ group: 'Zone', label: 'Industrial demand', value: fmtDemand(state.i) });
  }, 25);
}

function fmtDemand(v: number): string {
  const n = Math.round(v);
  return n > 0 ? `+${n}` : String(n);
}
