/** Port and military base defs (SPEC 21). */
import type { StructureDef } from '@core/grid';
import { PORT_DEFS } from './contracts';

/** SPEC 21: industrial job capacity served by each working seaport. */
export const SEAPORT_CAPACITY = 6000;
/** SPEC 21: commercial job capacity served by each working airport. */
export const AIRPORT_CAPACITY = 8000;
/** SPEC 21: residents needed for the military base offer. */
export const BASE_OFFER_POPULATION = 25000;

export const PORT_STRUCTURES: StructureDef[] = [
  {
    key: PORT_DEFS.seaport,
    owner: 'ports',
    name: 'Seaport',
    category: 'port',
    budget: 'transit',
    w: 4,
    h: 3,
    cost: 3500,
    maintenance: 40,
    unlockYear: 1900,
    pollution: 60,
    jobs: 120,
    powerUse: 400,
    placement: 'coast',
    flammability: 35,
    blurb: 'Ships serve up to 6,000 industrial jobs. Build on the waterfront; needs power and road access.',
    meta: { capacity: SEAPORT_CAPACITY },
  },
  {
    key: PORT_DEFS.airport,
    owner: 'ports',
    name: 'Airport',
    category: 'port',
    budget: 'transit',
    w: 6,
    h: 4,
    cost: 8000,
    maintenance: 80,
    unlockYear: 1930,
    pollution: 80,
    jobs: 200,
    powerUse: 800,
    flammability: 30,
    blurb: 'Flights serve up to 8,000 commercial jobs. Needs power and road access.',
    meta: { capacity: AIRPORT_CAPACITY },
  },
  {
    key: PORT_DEFS.navy,
    owner: 'ports',
    name: 'Naval Yard',
    category: 'military',
    w: 6,
    h: 6,
    cost: 0,
    jobs: 600,
    placement: 'coast',
    crime: 25,
    crimeRadius: 10,
    flammability: 20,
    protected: true,
    blurb: 'A naval base: 600 jobs and busier shops nearby. It cannot be bulldozed.',
  },
  {
    key: PORT_DEFS.army,
    owner: 'ports',
    name: 'Army Base',
    category: 'military',
    w: 6,
    h: 6,
    cost: 0,
    jobs: 600,
    crime: 25,
    crimeRadius: 10,
    flammability: 20,
    protected: true,
    blurb: 'An army base: 600 jobs and busier shops nearby. It cannot be bulldozed.',
  },
];

/** Reason shown when the player tries to build a base directly. */
export const BASE_LOCK = 'Only placed when the military offer is accepted';
