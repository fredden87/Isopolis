/**
 * City funds and bookkeeping. core/ only keeps the ledger; taxes, bonds, ordinances
 * and bankruptcy rules live in the budget slice.
 * Every amount is an integer number of credits (¤).
 */
export class Treasury {
  funds = 0;
  /** While true (before the city is founded) nothing costs money. */
  free = false;
  /** Income / expense per category for the running year and the previous year. */
  income: Record<string, number> = {};
  expense: Record<string, number> = {};
  lastIncome: Record<string, number> = {};
  lastExpense: Record<string, number> = {};
  /** Sum of every earn() minus every spend() since the last reset (bookkeeping invariant). */
  net = 0;
  /** Funds right after the last reset. funds === opening + net always holds. */
  opening = 0;

  reset(funds: number): void {
    this.funds = Math.round(funds);
    this.opening = this.funds;
    this.net = 0;
    this.free = false;
    this.income = {};
    this.expense = {};
    this.lastIncome = {};
    this.lastExpense = {};
  }

  canAfford(amount: number): boolean {
    return this.free || amount <= 0 || this.funds >= amount;
  }

  /** Deducts money (may push funds below zero: upkeep is always paid). */
  spend(amount: number, category: string): void {
    if (this.free || amount === 0) return;
    const a = Math.round(amount);
    this.funds -= a;
    this.net -= a;
    this.expense[category] = (this.expense[category] ?? 0) + a;
  }

  earn(amount: number, category: string): void {
    if (amount === 0) return;
    const a = Math.round(amount);
    this.funds += a;
    this.net += a;
    this.income[category] = (this.income[category] ?? 0) + a;
  }

  /** Returns money spent by an undone command; books it as a negative expense. */
  refund(amount: number, category: string): void {
    if (amount === 0) return;
    const a = Math.round(amount);
    this.funds += a;
    this.net += a;
    this.expense[category] = (this.expense[category] ?? 0) - a;
  }

  /** Moves the running totals to "last year" and starts a new year. Called by the budget slice. */
  closeYear(): void {
    this.lastIncome = this.income;
    this.lastExpense = this.expense;
    this.income = {};
    this.expense = {};
  }

  save(): unknown {
    return {
      funds: this.funds,
      opening: this.opening,
      net: this.net,
      income: this.income,
      expense: this.expense,
      lastIncome: this.lastIncome,
      lastExpense: this.lastExpense,
    };
  }

  load(data: unknown): void {
    const d = data as Partial<Treasury>;
    this.funds = d.funds ?? 0;
    this.opening = d.opening ?? this.funds;
    this.net = d.net ?? 0;
    this.income = { ...(d.income ?? {}) };
    this.expense = { ...(d.expense ?? {}) };
    this.lastIncome = { ...(d.lastIncome ?? {}) };
    this.lastExpense = { ...(d.lastExpense ?? {}) };
    this.free = false;
  }
}
