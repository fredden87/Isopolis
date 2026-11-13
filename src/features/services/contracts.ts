/** services slice contract: police, fire, health, education. SPEC.md section 16. */
import { defineModel, defineQuery } from '@core/bus';

export type ServiceKind = 'police' | 'fire' | 'health' | 'education';

export const SERVICE_LAYERS: Record<ServiceKind, string> = {
  police: 'services.police',
  fire: 'services.fire',
  health: 'services.health',
  education: 'services.education',
};

export interface ServicesQueries {
  /** Coverage 0..255 of the tile (already scaled by funding, power and capacity). */
  coverage(kind: ServiceKind, i: number): number;
  /** Population-weighted city coverage, 0..1. */
  cityCoverage(kind: ServiceKind): number;
  /** Working stations of a kind (police stations, fire stations, hospitals, schools + colleges). */
  stationCount(kind: ServiceKind): number;
  /** Inmates / prison capacity; above 1 the prisons are full (0 capacity counts as 2 once there is crime). */
  prisonLoad(): number;
  /** 0..1 cultural bonus from libraries and museums per capita. */
  culture(): number;
}
export const ServicesQ = defineQuery<ServicesQueries>('services');

export interface ServicesModel {
  coverage: Record<ServiceKind, number>;
  stations: Record<ServiceKind, number>;
  prisonLoad: number;
}
export const ServicesModels = { State: defineModel<ServicesModel>('services.state') };

export const SERVICE_DEFS = {
  police: 'services.police',
  fire: 'services.fire',
  hospital: 'services.hospital',
  school: 'services.school',
  college: 'services.college',
  library: 'services.library',
  museum: 'services.museum',
  prison: 'services.prison',
} as const;
