/** Simulation calendar. One month is TICKS_PER_MONTH fixed ticks; twelve months a year. */
export const TICKS_PER_MONTH = 24;
export const TICKS_PER_YEAR = TICKS_PER_MONTH * 12;
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Speed 0 is paused. Names are shown in the Speed menu and the status bar. */
export const SPEEDS = [
  { id: 0, name: 'Paused', ticksPerSecond: 0 },
  { id: 1, name: 'Stroll', ticksPerSecond: 3 },
  { id: 2, name: 'Jog', ticksPerSecond: 8 },
  { id: 3, name: 'Sprint', ticksPerSecond: 24 },
  { id: 4, name: 'Warp', ticksPerSecond: Infinity },
] as const;

export class Clock {
  tick = 0;
  startYear = 2000;

  /** Months elapsed since the city was founded. */
  get monthIndex(): number {
    return Math.floor(this.tick / TICKS_PER_MONTH);
  }
  get year(): number {
    return this.startYear + Math.floor(this.monthIndex / 12);
  }
  /** 0..11 */
  get month(): number {
    return this.monthIndex % 12;
  }
  get isMonthStart(): boolean {
    return this.tick % TICKS_PER_MONTH === 0;
  }
  get isYearStart(): boolean {
    return this.tick % TICKS_PER_YEAR === 0;
  }
  get label(): string {
    return `${MONTH_NAMES[this.month]} ${this.year}`;
  }
}
