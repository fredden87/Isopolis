/** ports slice contract: seaport, airport, military base. SPEC.md section 21. */
import { defineCommand, defineModel, defineQuery } from '@core/bus';
import { bool, object } from '@core/bus/validate';

export interface PortsQueries {
  /** Industrial jobs the seaports can serve (0 without a working seaport). */
  seaportCapacity(): number;
  /** Commercial jobs the airports can serve (0 without a working airport). */
  airportCapacity(): number;
  hasSeaport(): boolean;
  hasAirport(): boolean;
  hasMilitaryBase(): boolean;
  /** Tile of a working airport runway, or -1 (used by the air-crash disaster). */
  airportTile(): number;
}
export const PortsQ = defineQuery<PortsQueries>('ports');

export const PortsCommands = {
  /** Answers the military base offer. */
  AnswerBaseOffer: defineCommand<{ accept: boolean }, { placed: boolean }>('ports.answerBaseOffer', { validate: object({ accept: bool }) }),
};

export interface PortsModel {
  seaports: number;
  airports: number;
  militaryBase: boolean;
  /** True while the military offer is waiting for an answer. */
  baseOfferPending: boolean;
}
export const PortsModels = { State: defineModel<PortsModel>('ports.state') };

export const PORT_DEFS = { seaport: 'ports.seaport', airport: 'ports.airport', army: 'ports.armyBase', navy: 'ports.navalYard' } as const;
