/** budget slice contract: taxes, ordinances, bonds, funding, advisors, bankruptcy. SPEC.md section 22. */
import { defineCommand, defineEvent, defineModel, defineQuery } from '@core/bus';
import { bool, int, none, num, object, oneOf, str } from '@core/bus/validate';

/** Funded departments. StructureDef.budget names one of these (or `build`, `parks`, `power`, `water`, which are always fully funded). */
export type Dept = 'police' | 'fire' | 'health' | 'education' | 'transit';
export const DEPTS: readonly Dept[] = ['police', 'fire', 'health', 'education', 'transit'];

/**
 * City-wide modifiers produced by ordinances. Multipliers default to 1, the additive
 * demand modifiers default to 0. Slices read them through BudgetQ.modifier().
 */
export type ModifierKey =
  | 'crime' // multiplier on crime
  | 'pollution' // multiplier on pollution
  | 'powerUse' // multiplier on zone power draw
  | 'waterUse' // multiplier on zone water draw
  | 'traffic' // multiplier on trip generation by car
  | 'landValue' // multiplier on land value
  | 'fire' // multiplier on fire station coverage
  | 'health' // multiplier on health coverage
  | 'education' // multiplier on education coverage
  | 'demandR' // additive, residential demand
  | 'demandC' // additive, commercial demand
  | 'demandI'; // additive, industrial demand

export interface BudgetQueries {
  /** Property tax rate in percent (0..20). */
  taxRate(zone: 'r' | 'c' | 'i'): number;
  /** Funding level of a department, 0..1.2 (1 = 100%). */
  funding(dept: Dept): number;
  /** True while the ordinance is enacted. */
  ordinance(key: string): boolean;
  modifier(key: ModifierKey): number;
  /** Outstanding bond principal. */
  debt(): number;
  /** `AAA` .. `C`. */
  creditRating(): string;
}
export const BudgetQ = defineQuery<BudgetQueries>('budget');

export const BudgetCommands = {
  SetTax: defineCommand<{ zone: 'r' | 'c' | 'i'; rate: number }, void>('budget.setTax', { validate: object({ zone: oneOf('r', 'c', 'i'), rate: num(0, 20) }) }),
  /** level in 0..1.2 */
  SetFunding: defineCommand<{ dept: Dept; level: number }, void>('budget.setFunding', { validate: object({ dept: oneOf(...DEPTS), level: num(0, 1.2) }) }),
  SetOrdinance: defineCommand<{ key: string; on: boolean }, void>('budget.setOrdinance', { validate: object({ key: str(48), on: bool }) }),
  IssueBond: defineCommand<void, { rate: number }>('budget.issueBond', { validate: none }),
  /** Repays the bond with this id in full. */
  RepayBond: defineCommand<{ id: number }, void>('budget.repayBond', { validate: object({ id: int(0, 0x7fffffff) }) }),
  /** After a recall from office: keep playing with a one-off bailout. */
  AcceptBailout: defineCommand<void, void>('budget.acceptBailout', { validate: none }),
};

export const BudgetEvents = {
  /** The books for `year` were closed (first tick of the next January). The client shows the budget review. */
  YearClosed: defineEvent<{ year: number; income: number; expense: number }>('budget.yearClosed', { client: true }),
  /** The mayor was recalled: the city has been insolvent for too long. */
  Recalled: defineEvent<{ year: number }>('budget.recalled', { client: true }),
};

export interface OrdinanceRow {
  key: string;
  name: string;
  group: string;
  blurb: string;
  on: boolean;
  /** Net monthly effect on the treasury right now (negative = cost). */
  monthly: number;
}
export interface BondRow {
  id: number;
  principal: number;
  /** Yearly interest rate in percent. */
  rate: number;
  issuedYear: number;
}
export interface BudgetModel {
  taxes: { r: number; c: number; i: number };
  funding: Record<Dept, number>;
  ordinances: OrdinanceRow[];
  bonds: BondRow[];
  creditRating: string;
  /** Running-year and last-year totals by category. */
  income: Record<string, number>;
  expense: Record<string, number>;
  lastIncome: Record<string, number>;
  lastExpense: Record<string, number>;
  /** Estimated net cash flow per month at current settings. */
  monthlyNet: number;
  /** One line per advisor: `{ dept, mood: 'good' | 'ok' | 'bad', text }`. */
  advisors: Array<{ dept: string; mood: 'good' | 'ok' | 'bad'; text: string }>;
  /** Months the treasury has been below zero. */
  monthsInDebt: number;
  recalled: boolean;
}
export const BudgetModels = { State: defineModel<BudgetModel>('budget.state') };

/** One line of the projected monthly cash flow at the current settings. */
export interface ProjectedLine {
  /** Treasury category, e.g. `tax.r`, `upkeep.police`, `ordinances`, `bond.interest`, `other`. */
  key: string;
  label: string;
  /** Signed credits per month (negative = cost). */
  amount: number;
}
/** Extra budget state for the Budget window and the recall dialog (addition to SPEC 22). */
export interface BudgetDetail {
  funds: number;
  /** Outstanding bond principal. */
  debt: number;
  /** Bonds may still be issued (fewer than 8 outstanding). */
  canIssue: boolean;
  /** Interest a new bond would carry, % per year. */
  nextBondRate: number;
  /** The one-off bailout has not been used yet. */
  bailoutAvailable: boolean;
  projected: ProjectedLine[];
}
export const BudgetDetailModels = { Detail: defineModel<BudgetDetail>('budget.detail') };
