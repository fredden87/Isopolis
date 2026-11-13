/** Services constants and structure definitions. SPEC 16. Imported by both the sim and the client. */
import type { StructureDef } from '@core/grid';
import { SERVICE_DEFS, type ServiceKind } from './contracts';

export const SERVICE_KINDS: readonly ServiceKind[] = ['police', 'fire', 'health', 'education'];

/** What a service building does, beyond its StructureDef. SPEC 16 table. */
export interface ServiceRole {
  /** Coverage layer the building paints, or null (prison, library, museum). */
  kind: ServiceKind | null;
  /** Coverage radius in tiles (0 = no coverage). */
  radius: number;
  /** Residents served (hospital, school, college, library, museum) or inmates held (prison). */
  capacity: number;
  /** Counts towards culture (library, museum). */
  culture: boolean;
}

export const SERVICE_ROLES: Record<string, ServiceRole> = {
  [SERVICE_DEFS.police]: { kind: 'police', radius: 14, capacity: 0, culture: false },
  [SERVICE_DEFS.fire]: { kind: 'fire', radius: 14, capacity: 0, culture: false },
  [SERVICE_DEFS.prison]: { kind: null, radius: 0, capacity: 800, culture: false },
  [SERVICE_DEFS.hospital]: { kind: 'health', radius: 20, capacity: 12000, culture: false },
  [SERVICE_DEFS.school]: { kind: 'education', radius: 14, capacity: 4000, culture: false },
  [SERVICE_DEFS.college]: { kind: 'education', radius: 30, capacity: 15000, culture: false },
  [SERVICE_DEFS.library]: { kind: null, radius: 0, capacity: 10000, culture: true },
  [SERVICE_DEFS.museum]: { kind: null, radius: 0, capacity: 25000, culture: true },
};

/** Coverage is halved when no road lies within this many tiles of the building (SPEC 16). */
export const ACCESS_RANGE = 3;
/** Funding is clamped to this before it scales coverage (SPEC 16). */
export const MAX_STRENGTH_FUNDING = 1.2;
/** Share of residents x average crime that ends up behind bars (SPEC 16). */
export const INMATE_RATE = 0.012;

/**
 * SPEC 16 table. Power draw and staff numbers are our own: every service needs power
 * (coverage is zero without it); staff jobs count as public jobs.
 */
export const SERVICE_STRUCTURES: readonly StructureDef[] = [
  {
    key: SERVICE_DEFS.police,
    owner: 'services',
    name: 'Police Station',
    category: 'service',
    w: 2,
    h: 2,
    cost: 500,
    maintenance: 20,
    budget: 'police',
    powerUse: 60,
    jobs: 30,
    flammability: 30,
    meta: { radius: 14 },
    blurb: 'Patrols cut crime within 14 tiles. Needs power and a nearby road.',
  },
  {
    key: SERVICE_DEFS.fire,
    owner: 'services',
    name: 'Fire Station',
    category: 'service',
    w: 2,
    h: 2,
    cost: 500,
    maintenance: 20,
    budget: 'fire',
    powerUse: 60,
    jobs: 26,
    flammability: 15,
    meta: { radius: 14 },
    blurb: 'Fire crews protect buildings within 14 tiles and can be dispatched to blazes.',
  },
  {
    key: SERVICE_DEFS.prison,
    owner: 'services',
    name: 'Prison',
    category: 'service',
    w: 4,
    h: 4,
    cost: 3000,
    maintenance: 50,
    budget: 'police',
    powerUse: 250,
    jobs: 90,
    landValue: -25,
    landValueRadius: 8,
    flammability: 15,
    meta: { capacity: 800 },
    blurb: 'Holds 800 inmates. Full prisons make police far less effective. Lowers nearby land value.',
  },
  {
    key: SERVICE_DEFS.hospital,
    owner: 'services',
    name: 'Hospital',
    category: 'service',
    w: 3,
    h: 3,
    cost: 1200,
    maintenance: 35,
    budget: 'health',
    powerUse: 200,
    jobs: 140,
    flammability: 25,
    meta: { radius: 20, capacity: 12000 },
    blurb: 'Health care within 20 tiles for up to 12,000 residents. Raises life expectancy.',
  },
  {
    key: SERVICE_DEFS.school,
    owner: 'services',
    name: 'School',
    category: 'service',
    w: 3,
    h: 2,
    cost: 600,
    maintenance: 18,
    budget: 'education',
    powerUse: 70,
    jobs: 45,
    flammability: 35,
    meta: { radius: 14, capacity: 4000 },
    blurb: 'Teaches the neighbourhood within 14 tiles, up to 4,000 residents.',
  },
  {
    key: SERVICE_DEFS.college,
    owner: 'services',
    name: 'College',
    category: 'service',
    w: 4,
    h: 4,
    cost: 3500,
    maintenance: 70,
    budget: 'education',
    unlockYear: 1920,
    powerUse: 260,
    jobs: 180,
    flammability: 30,
    meta: { radius: 30, capacity: 15000 },
    blurb: 'Higher education within 30 tiles for up to 15,000 residents. Pushes industry towards high tech.',
  },
  {
    key: SERVICE_DEFS.library,
    owner: 'services',
    name: 'Library',
    category: 'service',
    w: 2,
    h: 2,
    cost: 700,
    maintenance: 10,
    budget: 'education',
    powerUse: 40,
    jobs: 14,
    flammability: 45,
    meta: { capacity: 10000 },
    blurb: 'Culture for 10,000 residents: lifts education and life expectancy city-wide.',
  },
  {
    key: SERVICE_DEFS.museum,
    owner: 'services',
    name: 'Museum',
    category: 'service',
    w: 3,
    h: 3,
    cost: 2500,
    maintenance: 25,
    budget: 'education',
    powerUse: 90,
    jobs: 32,
    landValue: 15,
    landValueRadius: 8,
    flammability: 30,
    meta: { capacity: 25000 },
    blurb: 'Culture for 25,000 residents. Raises land value nearby.',
  },
];

/** Budget department that funds each coverage kind. */
export const KIND_DEPT: Record<ServiceKind, 'police' | 'fire' | 'health' | 'education'> = {
  police: 'police',
  fire: 'fire',
  health: 'health',
  education: 'education',
};

/** Display names for the inspector and the overlays. */
export const KIND_LABEL: Record<ServiceKind, string> = {
  police: 'Police',
  fire: 'Fire protection',
  health: 'Health care',
  education: 'Education',
};
