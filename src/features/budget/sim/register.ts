import { fail, ok } from '@core/bus';
import { CoreCommands, CoreEvents, DIFFICULTIES, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { CrimeQ } from '@features/crime/contracts';
import { IndustryQ } from '@features/industry/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PowerQ } from '@features/power/contracts';
import { SERVICE_DEFS, ServicesQ } from '@features/services/contracts';
import { TransportQ } from '@features/transport/contracts';
import { WaterQ } from '@features/water/contracts';
import { ZONE_DEFS } from '@features/zoning/contracts';
import {
  BAILOUT,
  BOND_PRINCIPAL,
  CAT,
  categoryLabel,
  DEBT_WARNINGS,
  FUNDED_DEPTS,
  FUNDING_MAX,
  FUNDING_MIN,
  isBudgetCategory,
  isOneOff,
  MAX_BONDS,
  NEUTRAL_LAND_VALUE,
  NUCLEAR_KEY,
  NUCLEAR_LOCK,
  ORDINANCES,
  RECALL_MONTHS,
  START_LOAN_RATE,
  TAX_DEFAULT,
  TAX_MAX,
  TAX_MIN,
  UPKEEP_PREFIX,
} from '../config';
import {
  BudgetCommands,
  BudgetDetailModels,
  BudgetEvents,
  BudgetModels,
  BudgetQ,
  type BondRow,
  type Dept,
  type ModifierKey,
  type ProjectedLine,
} from '../contracts';
import { advise } from './advisors';
import { bookAmount, creditRatingOf, interestFor, modifiersOf, monthlyTaxes, ordinanceAmount } from './rules';

export interface BudgetState {
  taxes: { r: number; c: number; i: number };
  funding: Record<Dept, number>;
  /** Enacted ordinance keys, sorted. */
  ordinances: string[];
  bonds: BondRow[];
  nextBondId: number;
  monthsInDebt: number;
  recalled: boolean;
  bailoutUsed: boolean;
  /** Fractional credits carried to the next month, per category. */
  carry: Record<string, number>;
  /** Totals of other slices' recurring flows at the last monthly close (for the estimate). */
  otherBase: { income: number; expense: number };
  /** Net of other slices' recurring flows over the last month. */
  otherMonthly: number;
}

function freshState(): BudgetState {
  return {
    taxes: { r: TAX_DEFAULT, c: TAX_DEFAULT, i: TAX_DEFAULT },
    funding: { police: 1, fire: 1, health: 1, education: 1, transit: 1 },
    ordinances: [],
    bonds: [],
    nextBondId: 1,
    monthsInDebt: 0,
    recalled: false,
    bailoutUsed: false,
    carry: {},
    otherBase: { income: 0, expense: 0 },
    otherMonthly: 0,
  };
}

interface Flows {
  taxes: { r: number; c: number; i: number };
  ordinances: Array<{ key: string; amount: number }>;
  /** Upkeep per budget department (positive credits). */
  upkeep: Record<string, number>;
  interest: number;
}

const isDept = (d: unknown): d is Dept => typeof d === 'string' && (FUNDED_DEPTS as readonly string[]).includes(d);
const isZone = (z: unknown): z is 'r' | 'c' | 'i' => z === 'r' || z === 'c' || z === 'i';

/** Registers the simulation part of the budget slice (SPEC 22). */
export function registerSim(sim: SimCore): void {
  let state = freshState();
  let mods = modifiersOf([]);

  const enacted = (key: string): boolean => state.ordinances.includes(key);
  const applyLocks = (): void => {
    sim.structures.setLock(NUCLEAR_KEY, enacted('nuclearFree') ? NUCLEAR_LOCK : null);
  };
  const refreshModifiers = (): void => {
    mods = modifiersOf(state.ordinances);
    applyLocks();
  };

  // ---------------------------------------------------------------- inputs

  const city = (): { residents: number; commercial: number; industrial: number } => {
    const pop = sim.queries.tryGet(PopulationQ);
    if (pop) return { residents: pop.total(), commercial: pop.jobsCommercial(), industrial: pop.jobsIndustrial() };
    const t = { residents: 0, commercial: 0, industrial: 0 };
    for (const s of sim.structures.all()) {
      if (s.key !== SERVICE_DEFS.prison) t.residents += s.pop;
      if (s.key === ZONE_DEFS.c) t.commercial += s.jobs;
      else if (s.key === ZONE_DEFS.i) t.industrial += s.jobs;
    }
    return t;
  };

  const fundingOf = (dept: string): number => (isDept(dept) ? state.funding[dept] : 1);
  const debt = (): number => state.bonds.reduce((a, b) => a + b.principal, 0);

  const flows = (): Flows => {
    const c = city();
    const lv = sim.queries.tryGet(LandValueQ);
    const industry = sim.queries.tryGet(IndustryQ);
    const taxes = monthlyTaxes({
      residents: c.residents,
      jobsCommercial: c.commercial,
      jobsIndustrial: c.industrial,
      rates: state.taxes,
      avgLandValue: lv ? lv.average() : NEUTRAL_LAND_VALUE,
      industryMultiplier: industry ? industry.taxMultiplier() : 1,
    });
    const ordinances: Flows['ordinances'] = [];
    for (const def of ORDINANCES) {
      if (enacted(def.key)) ordinances.push({ key: def.key, amount: ordinanceAmount(def, { residents: c.residents, commercial: c.commercial }) });
    }
    const upkeep: Record<string, number> = {};
    for (const s of sim.structures.all()) {
      const def = sim.structures.defs.get(s.key);
      const m = def?.maintenance ?? 0;
      if (!def || m <= 0) continue;
      const dept = def.budget ?? 'other';
      upkeep[dept] = (upkeep[dept] ?? 0) + m * fundingOf(dept);
    }
    const interest = state.bonds.reduce((a, b) => a + (b.principal * b.rate) / 100 / 12, 0);
    return { taxes, ordinances, upkeep, interest };
  };

  const yearlyIncome = (f: Flows): number => {
    let total = 0;
    for (const [cat, v] of Object.entries(sim.treasury.lastIncome)) if (!isOneOff(cat)) total += v;
    if (total > 0) return total;
    const levies = f.ordinances.reduce((a, o) => a + Math.max(0, o.amount), 0);
    return 12 * (f.taxes.r + f.taxes.c + f.taxes.i + levies);
  };
  const ratingWith = (f: Flows): string => creditRatingOf(debt(), yearlyIncome(f), sim.clock.monthIndex);

  /** Sum of other slices' recurring income and expense in the running year. */
  const otherTotals = (): { income: number; expense: number } => {
    const t = sim.treasury;
    let income = 0;
    let expense = 0;
    for (const [cat, v] of Object.entries(t.income)) if (!isBudgetCategory(cat) && !isOneOff(cat)) income += v;
    for (const [cat, v] of Object.entries(t.expense)) if (!isBudgetCategory(cat) && !isOneOff(cat)) expense += v;
    return { income, expense };
  };

  const projectedLines = (f: Flows): ProjectedLine[] => {
    const lines: ProjectedLine[] = [
      { key: CAT.taxR, label: categoryLabel(CAT.taxR), amount: f.taxes.r },
      { key: CAT.taxC, label: categoryLabel(CAT.taxC), amount: f.taxes.c },
      { key: CAT.taxI, label: categoryLabel(CAT.taxI), amount: f.taxes.i },
    ];
    const ord = f.ordinances.reduce((a, o) => a + o.amount, 0);
    if (f.ordinances.length) lines.push({ key: CAT.ordinances, label: categoryLabel(CAT.ordinances), amount: ord });
    for (const dept of Object.keys(f.upkeep).sort()) {
      const key = UPKEEP_PREFIX + dept;
      lines.push({ key, label: categoryLabel(key), amount: -(f.upkeep[dept] ?? 0) });
    }
    if (f.interest > 0) lines.push({ key: CAT.bondInterest, label: categoryLabel(CAT.bondInterest), amount: -f.interest });
    if (state.otherMonthly !== 0) lines.push({ key: 'other', label: 'Networks and other', amount: state.otherMonthly });
    return lines.map((l) => ({ ...l, amount: Math.round(l.amount) }));
  };

  // ---------------------------------------------------------------- read models

  const publish = (): void => {
    const f = flows();
    const lines = projectedLines(f);
    const monthlyNet = lines.reduce((a, l) => a + l.amount, 0);
    const rating = ratingWith(f);
    const residents = city().residents;
    const crime = sim.queries.tryGet(CrimeQ);
    const services = sim.queries.tryGet(ServicesQ);
    const pop = sim.queries.tryGet(PopulationQ);
    const transport = sim.queries.tryGet(TransportQ);
    const power = sim.queries.tryGet(PowerQ);
    const water = sim.queries.tryGet(WaterQ);
    const pollution = sim.queries.tryGet(PollutionQ);
    const advisors = advise({
      funds: sim.treasury.funds,
      monthlyNet,
      debt: debt(),
      rating,
      monthsInDebt: state.monthsInDebt,
      residents,
      crime: crime?.average(),
      policeCoverage: services?.cityCoverage('police'),
      fireCoverage: services?.cityCoverage('fire'),
      healthCoverage: services?.cityCoverage('health'),
      educationCoverage: services?.cityCoverage('education'),
      lifeExpectancy: pop?.lifeExpectancy(),
      education: pop?.education(),
      traffic: transport?.averageTraffic(),
      transitFunding: state.funding.transit,
      power: power ? { capacity: power.capacity(), demand: power.demand() } : undefined,
      water: water ? { supply: water.supply(), demand: water.demand() } : undefined,
      pollution: pollution?.average(),
    });
    const c = city();
    sim.models.set(BudgetModels.State, {
      taxes: { ...state.taxes },
      funding: { ...state.funding },
      ordinances: ORDINANCES.map((d) => ({
        key: d.key,
        name: d.name,
        group: d.group,
        blurb: `${d.blurb} ${d.effect}.`,
        on: enacted(d.key),
        monthly: Math.round(ordinanceAmount(d, { residents: c.residents, commercial: c.commercial })),
      })),
      bonds: state.bonds.map((b) => ({ ...b })),
      creditRating: rating,
      income: { ...sim.treasury.income },
      expense: { ...sim.treasury.expense },
      lastIncome: { ...sim.treasury.lastIncome },
      lastExpense: { ...sim.treasury.lastExpense },
      monthlyNet,
      advisors,
      monthsInDebt: state.monthsInDebt,
      recalled: state.recalled,
    });
    sim.models.set(BudgetDetailModels.Detail, {
      funds: sim.treasury.funds,
      debt: debt(),
      canIssue: state.bonds.length < MAX_BONDS,
      nextBondRate: interestFor(rating),
      bailoutAvailable: !state.bailoutUsed,
      projected: lines,
    });
  };

  // ---------------------------------------------------------------- lifecycle

  sim.events.on(CoreEvents.Reset, () => {
    state = freshState();
    refreshModifiers();
  });
  sim.events.on(CoreEvents.Rebuild, () => {
    refreshModifiers();
    publish();
  });
  sim.events.on(CoreEvents.Founded, ({ year }) => {
    const loan = DIFFICULTIES[sim.city.difficulty]?.loan ?? 0;
    if (loan > 0) {
      state.bonds.push({ id: state.nextBondId++, principal: loan, rate: START_LOAN_RATE, issuedYear: year });
      sim.treasury.earn(loan, CAT.bond);
      sim.notify({ text: `A founding bond of ¤${loan.toLocaleString('en-US')} at ${START_LOAN_RATE}% got the city started. The bank sends its regards.`, kind: 'info' });
    }
    publish();
  });

  // ---------------------------------------------------------------- monthly books

  const book = (): void => {
    const t = sim.treasury;
    const f = flows();
    const carry = state.carry;
    t.earn(bookAmount(carry, CAT.taxR, f.taxes.r), CAT.taxR);
    t.earn(bookAmount(carry, CAT.taxC, f.taxes.c), CAT.taxC);
    t.earn(bookAmount(carry, CAT.taxI, f.taxes.i), CAT.taxI);
    for (const o of f.ordinances) {
      const cat = `${CAT.ordinances}:${o.key}`;
      if (o.amount > 0) t.earn(bookAmount(carry, cat, o.amount), CAT.ordinances);
      else if (o.amount < 0) t.spend(bookAmount(carry, cat, -o.amount), CAT.ordinances);
    }
    for (const dept of Object.keys(f.upkeep).sort()) {
      const cat = UPKEEP_PREFIX + dept;
      t.spend(bookAmount(carry, cat, f.upkeep[dept] ?? 0), cat);
    }
    t.spend(bookAmount(carry, CAT.bondInterest, f.interest), CAT.bondInterest);

    const other = otherTotals();
    state.otherMonthly = other.income - state.otherBase.income - (other.expense - state.otherBase.expense);
    state.otherBase = other;

    if (t.funds < 0) {
      state.monthsInDebt++;
      if (DEBT_WARNINGS.includes(state.monthsInDebt)) {
        const left = RECALL_MONTHS - state.monthsInDebt;
        sim.notify({
          text: `The treasury has been in the red for ${state.monthsInDebt} months. The council will recall the mayor in ${left} more.`,
          kind: state.monthsInDebt >= 9 ? 'alert' : 'warn',
        });
      }
      if (state.monthsInDebt >= RECALL_MONTHS && !state.recalled) {
        state.recalled = true;
        sim.events.emit(BudgetEvents.Recalled, { year: sim.clock.year });
        sim.notify({ text: 'The council has recalled the mayor after a year of empty coffers.', kind: 'alert' });
        if (sim.commands.has(CoreCommands.SetSpeed.name)) sim.commands.execute(CoreCommands.SetSpeed, { speed: 0 });
      }
    } else {
      state.monthsInDebt = 0;
    }
    publish();
  };

  const closeYear = (): void => {
    const t = sim.treasury;
    const income = Object.values(t.income).reduce((a, b) => a + b, 0);
    const expense = Object.values(t.expense).reduce((a, b) => a + b, 0);
    const year = sim.clock.year - 1;
    t.closeYear();
    state.otherBase = { income: 0, expense: 0 };
    sim.events.emit(BudgetEvents.YearClosed, { year, income, expense });
    publish();
  };

  sim.systems.add({ id: 'budget.month', phase: Phase.Budget, order: 0, every: 'month', run: book });
  sim.systems.add({ id: 'budget.year', phase: Phase.Budget, order: 1, every: 'year', run: closeYear });

  // ---------------------------------------------------------------- commands

  sim.commands.handle(BudgetCommands.SetTax, ({ zone, rate }) => {
    if (!isZone(zone)) return fail('Unknown tax class');
    if (!Number.isFinite(rate)) return fail('Choose a tax rate between 0% and 20%');
    state.taxes[zone] = Math.max(TAX_MIN, Math.min(TAX_MAX, Math.round(rate)));
    publish();
    return ok();
  });

  sim.commands.handle(BudgetCommands.SetFunding, ({ dept, level }) => {
    if (!isDept(dept)) return fail('That department has no funding slider');
    if (!Number.isFinite(level)) return fail('Choose a funding level between 0% and 120%');
    state.funding[dept] = Math.max(FUNDING_MIN, Math.min(FUNDING_MAX, Math.round(level * 100) / 100));
    publish();
    return ok();
  });

  sim.commands.handle(BudgetCommands.SetOrdinance, ({ key, on }) => {
    if (!ORDINANCES.some((d) => d.key === key)) return fail('Unknown ordinance');
    const set = new Set(state.ordinances);
    if (on) set.add(key);
    else set.delete(key);
    state.ordinances = [...set].sort();
    refreshModifiers();
    publish();
    return ok();
  });

  sim.commands.handle(BudgetCommands.IssueBond, () => {
    if (state.bonds.length >= MAX_BONDS) return fail(`No more than ${MAX_BONDS} bonds may be outstanding`);
    const rate = interestFor(ratingWith(flows()));
    state.bonds.push({ id: state.nextBondId++, principal: BOND_PRINCIPAL, rate, issuedYear: sim.clock.year });
    sim.treasury.earn(BOND_PRINCIPAL, CAT.bond);
    publish();
    return ok({ rate });
  });

  sim.commands.handle(BudgetCommands.RepayBond, ({ id }) => {
    const k = state.bonds.findIndex((b) => b.id === id);
    if (k < 0) return fail('No such bond');
    const bond = state.bonds[k]!;
    if (!sim.treasury.canAfford(bond.principal)) return fail(`Not enough funds to repay this bond (needs ¤${bond.principal.toLocaleString('en-US')})`);
    sim.treasury.spend(bond.principal, CAT.bondRepay);
    state.bonds.splice(k, 1);
    publish();
    return ok();
  });

  sim.commands.handle(BudgetCommands.AcceptBailout, () => {
    if (!state.recalled) return fail('There is no bailout on offer');
    if (state.bailoutUsed) return fail('The bailout has already been used once in this city');
    sim.treasury.earn(BAILOUT, CAT.bailout);
    state.bailoutUsed = true;
    state.recalled = false;
    state.monthsInDebt = 0;
    sim.notify({ text: `The state grants a one-off bailout of ¤${BAILOUT.toLocaleString('en-US')}. It will not do so twice.`, kind: 'warn' });
    publish();
    return ok();
  });

  // ---------------------------------------------------------------- queries, persistence

  sim.queries.provide(BudgetQ, {
    taxRate: (zone) => (isZone(zone) ? state.taxes[zone] : TAX_DEFAULT),
    funding: (dept) => fundingOf(dept),
    ordinance: (key) => enacted(key),
    modifier: (key: ModifierKey) => mods[key] ?? (key.startsWith('demand') ? 0 : 1),
    debt,
    creditRating: () => ratingWith(flows()),
  });

  sim.persistence.register<BudgetState>({
    key: 'budget',
    version: 1,
    save: () => ({
      taxes: { ...state.taxes },
      funding: { ...state.funding },
      ordinances: state.ordinances.slice(),
      bonds: state.bonds.map((b) => ({ ...b })),
      nextBondId: state.nextBondId,
      monthsInDebt: state.monthsInDebt,
      recalled: state.recalled,
      bailoutUsed: state.bailoutUsed,
      carry: { ...state.carry },
      otherBase: { ...state.otherBase },
      otherMonthly: state.otherMonthly,
    }),
    load: (d) => {
      const fresh = freshState();
      const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
      state = {
        taxes: { r: num(d.taxes?.r, TAX_DEFAULT), c: num(d.taxes?.c, TAX_DEFAULT), i: num(d.taxes?.i, TAX_DEFAULT) },
        funding: {
          police: num(d.funding?.police, 1),
          fire: num(d.funding?.fire, 1),
          health: num(d.funding?.health, 1),
          education: num(d.funding?.education, 1),
          transit: num(d.funding?.transit, 1),
        },
        ordinances: Array.isArray(d.ordinances) ? d.ordinances.filter((k) => ORDINANCES.some((o) => o.key === k)).sort() : [],
        bonds: Array.isArray(d.bonds) ? d.bonds.map((b) => ({ id: num(b.id, 0), principal: num(b.principal, 0), rate: num(b.rate, 0), issuedYear: num(b.issuedYear, 0) })) : [],
        nextBondId: num(d.nextBondId, fresh.nextBondId),
        monthsInDebt: num(d.monthsInDebt, 0),
        recalled: Boolean(d.recalled),
        bailoutUsed: Boolean(d.bailoutUsed),
        carry: { ...(d.carry ?? {}) },
        otherBase: { income: num(d.otherBase?.income, 0), expense: num(d.otherBase?.expense, 0) },
        otherMonthly: num(d.otherMonthly, 0),
      };
      refreshModifiers();
    },
  });
}
