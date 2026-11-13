/** population slice contract. SPEC.md section 18. */
import { defineModel, defineQuery } from '@core/bus';

export interface PopulationQueries {
  /** Residents: the sum of Structure.pop over every structure. */
  total(): number;
  /** Jobs in zoning.com buildings. */
  jobsCommercial(): number;
  /** Jobs in zoning.ind buildings. */
  jobsIndustrial(): number;
  /** Jobs in every other structure (services, plants, ports, ...). */
  jobsPublic(): number;
  /** Residents able and willing to work. */
  workforce(): number;
  /** 0..1 */
  unemployment(): number;
  /** Life expectancy in years (about 45..92). */
  lifeExpectancy(): number;
  /** Education quotient, about 0..150 (100 = well educated). */
  education(): number;
}
export const PopulationQ = defineQuery<PopulationQueries>('population');

export interface PopulationModel {
  total: number;
  workforce: number;
  jobs: number;
  unemployment: number;
  lifeExpectancy: number;
  education: number;
  /** Residents per 5-year age group: 0-4, 5-9, ..., 85+ (18 groups). */
  ages: number[];
  /** Net change of residents over the last 12 months. */
  yearlyChange: number;
}
export const PopulationModels = { State: defineModel<PopulationModel>('population.state') };

/** Extra detail for the Population window (addition to the SPEC 18 read model). */
export interface PopulationDetail {
  residents: number;
  jobsCommercial: number;
  jobsIndustrial: number;
  jobsPublic: number;
  /** Births and deaths in the last completed year. */
  births: number;
  deaths: number;
  /** Values life expectancy and education are moving toward. */
  lifeTarget: number;
  educationTarget: number;
  /** Residents at each of the last 13 month starts, oldest first. */
  history: number[];
}
export const PopulationDetailModels = { Detail: defineModel<PopulationDetail>('population.detail') };
