/** Budget constants: taxes, ordinances, bonds, recall. SPEC 22. */
import type { Dept, ModifierKey } from './contracts';

// ------------------------------------------------------------------ taxes (SPEC 22.1)

export const TAX_MIN = 0;
export const TAX_MAX = 20;
export const TAX_DEFAULT = 7;
/** Yearly yield per resident / commercial job / industrial job per tax point. */
export const TAX_FACTOR = { r: 0.05, c: 0.09, i: 0.08 } as const;
/** Land value scaling: `0.7 + avgLandValue / 300`. */
export const LV_BASE = 0.7;
export const LV_DIVISOR = 300;
/** Average land value assumed when the land-value slice is missing (gives a factor of 1). */
export const NEUTRAL_LAND_VALUE = 90;

// ------------------------------------------------------------------ funding (SPEC 22.2)

export const FUNDING_MIN = 0;
export const FUNDING_MAX = 1.2;
export const FUNDED_DEPTS: readonly Dept[] = ['police', 'fire', 'health', 'education', 'transit'];

// ------------------------------------------------------------------ ordinances (SPEC 22.3)

export interface OrdinanceDef {
  key: string;
  name: string;
  group: 'Finance' | 'Safety' | 'Health' | 'Education' | 'Promotion' | 'Environment';
  blurb: string;
  /** Monthly amount per unit of `base`: income for Finance, cost otherwise. */
  rate: number;
  base: 'residents' | 'commercial' | 'none';
  income: boolean;
  /** Multipliers (crime, pollution, ...) or additive demand points (demandR/C/I). */
  mods: Partial<Record<ModifierKey, number>>;
  /** Shown in the checklist. */
  effect: string;
}

export const ORDINANCES: readonly OrdinanceDef[] = [
  { key: 'salesLevy', name: 'Sales Levy', group: 'Finance', rate: 0.004, base: 'commercial', income: true, mods: { demandC: -6 }, effect: 'Commercial demand −6', blurb: 'A small levy on every till receipt. Shopkeepers grumble audibly.' },
  { key: 'incomeLevy', name: 'Income Levy', group: 'Finance', rate: 0.002, base: 'residents', income: true, mods: { demandR: -6 }, effect: 'Residential demand −6', blurb: 'A modest city income tax. Popular with nobody, useful to everybody.' },
  { key: 'parkingFees', name: 'Parking Fees', group: 'Finance', rate: 0.001, base: 'residents', income: true, mods: { traffic: 0.95, demandC: -2 }, effect: 'Car trips −5%, commercial demand −2', blurb: 'Meters on every kerb. Some drivers discover the bus.' },
  { key: 'gamingLicence', name: 'Gaming Licence', group: 'Finance', rate: 0.003, base: 'residents', income: true, mods: { crime: 1.08 }, effect: 'Crime +8%', blurb: 'Licensed card rooms bring revenue, and a certain kind of visitor.' },
  { key: 'watchGroups', name: 'Neighbourhood Watch', group: 'Safety', rate: 0.001, base: 'residents', income: false, mods: { crime: 0.9 }, effect: 'Crime −10%', blurb: 'Armbands, torches and a phone tree.' },
  { key: 'volunteerFire', name: 'Volunteer Fire Crews', group: 'Safety', rate: 0.0005, base: 'residents', income: false, mods: { fire: 1.1 }, effect: 'Fire coverage +10%', blurb: 'Trained residents on call, with a very loud siren.' },
  { key: 'freeClinics', name: 'Free Clinics', group: 'Health', rate: 0.002, base: 'residents', income: false, mods: { health: 1.1 }, effect: 'Health coverage +10%', blurb: 'Walk-in clinics with no bill at the door.' },
  { key: 'healthCampaign', name: 'Public Health Campaign', group: 'Health', rate: 0.001, base: 'residents', income: false, mods: { health: 1.05 }, effect: 'Health coverage +5%', blurb: 'Posters about vegetables. Some of them work.' },
  { key: 'literacyDrive', name: 'Literacy Drive', group: 'Education', rate: 0.0015, base: 'residents', income: false, mods: { education: 1.1 }, effect: 'Education coverage +10%', blurb: 'Evening classes, mobile libraries and stern volunteers.' },
  { key: 'youthSports', name: 'Youth Sports', group: 'Education', rate: 0.001, base: 'residents', income: false, mods: { crime: 0.95 }, effect: 'Crime −5%', blurb: 'Leagues, kits and a referee shortage.' },
  { key: 'tourismAds', name: 'Tourism Campaign', group: 'Promotion', rate: 0.002, base: 'residents', income: false, mods: { demandC: 8 }, effect: 'Commercial demand +8', blurb: 'Glossy brochures that photograph the city on its best day.' },
  { key: 'businessGrants', name: 'Business Grants', group: 'Promotion', rate: 0.002, base: 'residents', income: false, mods: { demandI: 8 }, effect: 'Industrial demand +8', blurb: 'Start-up money for workshops and factories.' },
  { key: 'beautification', name: 'City Beautification', group: 'Promotion', rate: 0.0015, base: 'residents', income: false, mods: { landValue: 1.05 }, effect: 'Land value +5%', blurb: 'Hanging baskets, fresh paint and benches that face the view.' },
  { key: 'cleanAir', name: 'Clean Air Rules', group: 'Environment', rate: 0.001, base: 'residents', income: false, mods: { pollution: 0.85, demandI: -5 }, effect: 'Pollution −15%, industrial demand −5', blurb: 'Filters on every chimney, inspectors with clipboards.' },
  { key: 'energySaving', name: 'Energy Saving Programme', group: 'Environment', rate: 0.001, base: 'residents', income: false, mods: { powerUse: 0.9 }, effect: 'Power use −10%', blurb: 'Insulation grants and a campaign about light switches.' },
  { key: 'waterSaving', name: 'Water Saving Programme', group: 'Environment', rate: 0.0005, base: 'residents', income: false, mods: { waterUse: 0.9 }, effect: 'Water use −10%', blurb: 'Low-flow taps and a firm word about lawns.' },
  { key: 'transitSubsidy', name: 'Transit Subsidy', group: 'Environment', rate: 0.002, base: 'residents', income: false, mods: { traffic: 0.9 }, effect: 'Car trips −10%', blurb: 'Cheaper fares on every bus and train.' },
  { key: 'nuclearFree', name: 'Nuclear-Free Zone', group: 'Environment', rate: 0, base: 'none', income: false, mods: { demandR: 2 }, effect: 'No nuclear plants, residential demand +2', blurb: 'Bans new nuclear plants within city limits. Residents sleep easier.' },
];

/** Additive modifier keys; every other key is a multiplier. */
export const ADDITIVE_KEYS: readonly ModifierKey[] = ['demandR', 'demandC', 'demandI'];
export const MODIFIER_KEYS: readonly ModifierKey[] = ['crime', 'pollution', 'powerUse', 'waterUse', 'traffic', 'landValue', 'fire', 'health', 'education', 'demandR', 'demandC', 'demandI'];
/** Minimum monthly cost of an ordinance that has a cost (SPEC 22.3). */
export const MIN_ORDINANCE_COST = 1;
/** Def key locked by the Nuclear-Free Zone. */
export const NUCLEAR_KEY = 'power.nuclear';
export const NUCLEAR_LOCK = 'Banned by the Nuclear-Free Zone ordinance';

// ------------------------------------------------------------------ bonds (SPEC 22.4)

export const BOND_PRINCIPAL = 10000;
export const MAX_BONDS = 8;
/** Credit ratings by debt / yearly income, best first, with their interest in % per year. */
export const RATINGS: ReadonlyArray<{ rating: string; maxRatio: number; rate: number }> = [
  { rating: 'AAA', maxRatio: 0.3, rate: 4 },
  { rating: 'AA', maxRatio: 0.6, rate: 5 },
  { rating: 'A', maxRatio: 1, rate: 6 },
  { rating: 'BBB', maxRatio: 1.6, rate: 8 },
  { rating: 'BB', maxRatio: 2.4, rate: 10 },
  { rating: 'B', maxRatio: 3.5, rate: 12 },
  { rating: 'C', maxRatio: Infinity, rate: 15 },
];
/** A city in its first two years is rated A. */
export const GRACE_MONTHS = 24;
export const GRACE_RATING = 'A';
/** The Gritty difficulty's founding loan is a bond at 8% (SPEC 3). */
export const START_LOAN_RATE = 8;

// ------------------------------------------------------------------ recall (SPEC 22.5)

export const RECALL_MONTHS = 12;
export const DEBT_WARNINGS: readonly number[] = [3, 9];
export const BAILOUT = 15000;

// ------------------------------------------------------------------ bookkeeping categories

export const CAT = {
  taxR: 'tax.r',
  taxC: 'tax.c',
  taxI: 'tax.i',
  ordinances: 'ordinances',
  bond: 'bond',
  bondInterest: 'bond.interest',
  bondRepay: 'bond.repay',
  bailout: 'bailout',
} as const;
export const UPKEEP_PREFIX = 'upkeep.';

/** Categories the budget slice books itself. Others (transport upkeep, trade, ...) are "other". */
export function isBudgetCategory(cat: string): boolean {
  return cat.startsWith(UPKEEP_PREFIX) || (Object.values(CAT) as string[]).includes(cat);
}
/** One-off flows that do not belong in the monthly estimate. */
export function isOneOff(cat: string): boolean {
  return cat === 'build' || cat === CAT.bond || cat === CAT.bondRepay || cat === CAT.bailout;
}

const LABELS: Record<string, string> = {
  'tax.r': 'Residential tax',
  'tax.c': 'Commercial tax',
  'tax.i': 'Industrial tax',
  ordinances: 'Ordinances',
  bond: 'Bond proceeds',
  'bond.interest': 'Bond interest',
  'bond.repay': 'Bond repayment',
  bailout: 'Bailout grant',
  build: 'Construction',
  'upkeep.police': 'Police upkeep',
  'upkeep.fire': 'Fire upkeep',
  'upkeep.health': 'Health upkeep',
  'upkeep.education': 'Education upkeep',
  'upkeep.transit': 'Transit upkeep',
  'upkeep.power': 'Power upkeep',
  'upkeep.water': 'Water upkeep',
  'upkeep.parks': 'Parks upkeep',
  'upkeep.build': 'Landmark upkeep',
  'upkeep.other': 'Other upkeep',
};

/** Human label of a treasury category; unknown keys are prettified (`transport.network` -> `Transport network`). */
export function categoryLabel(cat: string): string {
  const known = LABELS[cat];
  if (known) return known;
  const words = cat.replace(/[._-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : cat;
}
