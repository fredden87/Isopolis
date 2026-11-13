import { ok } from '@core/bus';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { CrimeQ } from '@features/crime/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PopulationQ } from '@features/population/contracts';
import { TransportQ } from '@features/transport/contracts';
import { GraphsCommands, type GraphSeries } from '../contracts';
import { History, type Sample } from './history';

/** Reads the eleven series from the other slices (0 when a slice is missing). */
export function sampleCity(sim: SimCore): Sample {
  const pop = sim.queries.tryGet(PopulationQ);
  const crime = sim.queries.tryGet(CrimeQ);
  const pollution = sim.queries.tryGet(PollutionQ);
  const landValue = sim.queries.tryGet(LandValueQ);
  const transport = sim.queries.tryGet(TransportQ);
  const residents = pop ? pop.total() : 0;
  return {
    population: residents,
    residential: residents,
    commercial: pop ? pop.jobsCommercial() : 0,
    industrial: pop ? pop.jobsIndustrial() : 0,
    crime: crime ? crime.average() : 0,
    pollution: pollution ? pollution.average() : 0,
    landValue: landValue ? landValue.average() : 0,
    traffic: transport ? transport.averageTraffic() : 0,
    funds: sim.treasury.funds,
    health: pop ? pop.lifeExpectancy() : 0,
    education: pop ? pop.education() : 0,
  };
}

/** Registers the simulation part of the graphs slice (SPEC 27). */
export function registerSim(sim: SimCore): void {
  const history = new History();

  sim.events.on(CoreEvents.Reset, () => history.clear());

  sim.systems.add({
    id: 'graphs.sample',
    phase: Phase.Events,
    every: 'month',
    run: () => history.push(sampleCity(sim)),
  });

  sim.commands.handle(GraphsCommands.History, ({ years }) => ok(history.view(Number(years))));

  sim.persistence.register<Record<GraphSeries, number[]>>({
    key: 'graphs',
    version: 1,
    save: () => history.save(),
    load: (d) => history.load(d ?? {}),
  });
}
