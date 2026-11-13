/** Recreation slice constants and structure definitions. SPEC 17. */
import type { StructureDef } from '@core/grid';
import { RECREATION_DEFS } from './contracts';

/** SPEC 17: "Parks pollute −10" (the green spaces: parks, fountain and zoo). */
export const PARK_POLLUTION = -10;

function park(
  key: string,
  name: string,
  size: number,
  cost: number,
  upkeep: number,
  landValue: number,
  radius: number,
  amenity: number,
  blurb: string,
  extra: Partial<StructureDef> = {},
): StructureDef {
  return {
    key,
    owner: 'recreation',
    name,
    category: 'park',
    budget: 'parks',
    w: size,
    h: size,
    cost,
    maintenance: upkeep,
    landValue,
    landValueRadius: radius,
    flammability: 25,
    blurb,
    meta: { amenity },
    ...extra,
  };
}

/** SPEC 17. Jobs are our own numbers (SPEC is silent): staff of the bigger venues. */
export const RECREATION_STRUCTURES: readonly StructureDef[] = [
  park(RECREATION_DEFS.smallPark, 'Small Park', 1, 20, 0.5, 8, 3, 150, 'A patch of lawn with trees and a bench. Raises land value nearby.', {
    pollution: PARK_POLLUTION,
  }),
  park(RECREATION_DEFS.fountain, 'Fountain', 1, 60, 1, 12, 4, 200, 'A splashing fountain on a little square.', { pollution: PARK_POLLUTION, flammability: 5 }),
  park(RECREATION_DEFS.bigPark, 'Big Park', 3, 150, 3, 18, 6, 1800, 'Lawns, a pond, paths and a bandstand.', { pollution: PARK_POLLUTION, jobs: 3 }),
  park(RECREATION_DEFS.marina, 'Marina', 3, 1500, 12, 20, 8, 5000, 'Moorings and a yacht club. Must be built on the waterfront.', {
    placement: 'coast',
    jobs: 20,
  }),
  park(RECREATION_DEFS.zoo, 'Zoo', 4, 3000, 30, 15, 10, 12000, 'Animals from all over the world. Commercial demand +3.', {
    unlockYear: 1920,
    pollution: PARK_POLLUTION,
    jobs: 45,
  }),
  park(RECREATION_DEFS.stadium, 'Stadium', 4, 5000, 50, 5, 10, 20000, 'A floodlit bowl for big matches and concerts.', {
    unlockYear: 1930,
    jobs: 90,
    flammability: 30,
  }),
];

/** SPEC 17: amenity = min(1, Σ points / max(1, residents)). */
export function amenityScore(points: number, residents: number): number {
  return Math.min(1, Math.max(0, points) / Math.max(1, residents));
}

/** Amenity points of a def (`meta.amenity`; any slice may set it, e.g. the Otter Pavilion). */
export function amenityPoints(def: StructureDef | undefined): number {
  return def?.meta?.['amenity'] ?? 0;
}
