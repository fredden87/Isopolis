/** Advisor lines derived from city state (SPEC 22.5). Pure; missing inputs give neutral lines. */
import { formatInt } from '@core/sim';

export type Mood = 'good' | 'ok' | 'bad';
export interface AdvisorLine {
  dept: string;
  mood: Mood;
  text: string;
}

export interface AdvisorInputs {
  funds: number;
  monthlyNet: number;
  debt: number;
  rating: string;
  monthsInDebt: number;
  residents: number;
  /** Optional slice data (undefined when the slice is not present). */
  crime?: number;
  policeCoverage?: number;
  fireCoverage?: number;
  healthCoverage?: number;
  educationCoverage?: number;
  lifeExpectancy?: number;
  education?: number;
  traffic?: number;
  transitFunding: number;
  power?: { capacity: number; demand: number };
  water?: { supply: number; demand: number };
  pollution?: number;
}

const money = (n: number): string => (n < 0 ? '-¤' : '¤') + formatInt(Math.abs(Math.round(n)));
const pctOf = (v: number): string => `${Math.round(v * 100)}%`;

function finance(o: AdvisorInputs): AdvisorLine {
  const dept = 'finance';
  if (o.funds < 0) {
    const tail = o.monthsInDebt >= 9 ? ' The council has started drafting a recall motion.' : ' The bank now writes to us by courier.';
    return { dept, mood: 'bad', text: `We are ${money(-o.funds)} in the red, ${o.monthsInDebt} month${o.monthsInDebt === 1 ? '' : 's'} running.${tail}` };
  }
  if (o.monthlyNet < 0) {
    const months = Math.floor(o.funds / -o.monthlyNet);
    if (months < 6) return { dept, mood: 'bad', text: `We lose ${money(-o.monthlyNet)} a month and have roughly ${months} month${months === 1 ? '' : 's'} of cash left.` };
    return { dept, mood: 'ok', text: `We lose ${money(-o.monthlyNet)} a month. Reserves cover it for now; a tax tweak or a trimmed ordinance would help.` };
  }
  if (['BB', 'B', 'C'].includes(o.rating)) return { dept, mood: 'ok', text: `The books balance, but our ${o.rating} rating makes any new bond expensive.` };
  return { dept, mood: 'good', text: `The books balance with ${money(o.monthlyNet)} a month to spare. The auditors are almost cheerful.` };
}

function safety(o: AdvisorInputs): AdvisorLine {
  const dept = 'safety';
  if (o.residents < 300) return { dept, mood: 'good', text: 'Nothing to report: there is hardly anyone to protect yet.' };
  const crime = o.crime ?? 0;
  const police = o.policeCoverage ?? 1;
  const fire = o.fireCoverage ?? 1;
  if (crime > 120 || (police < 0.25 && o.residents > 2000)) return { dept, mood: 'bad', text: 'Crime is high and patrols are thin. Build police stations or raise police funding.' };
  if (fire < 0.2 && o.residents > 2000) return { dept, mood: 'bad', text: `Only ${pctOf(fire)} of residents are within reach of a fire crew. One spark could be expensive.` };
  if (crime > 70 || police < 0.5 || fire < 0.5) return { dept, mood: 'ok', text: 'Patrols and fire crews are stretched in some neighbourhoods.' };
  return { dept, mood: 'good', text: 'Streets are calm and the fire crews arrive before the smoke does.' };
}

function health(o: AdvisorInputs): AdvisorLine {
  const dept = 'health';
  const le = o.lifeExpectancy;
  if (le === undefined) return { dept, mood: 'ok', text: 'No health figures have reached this office yet.' };
  if (le < 62 || ((o.healthCoverage ?? 1) < 0.3 && o.residents > 3000)) return { dept, mood: 'bad', text: `Life expectancy is only ${le.toFixed(0)} years. A hospital within reach of the homes would help.` };
  if (le < 72) return { dept, mood: 'ok', text: `Life expectancy is ${le.toFixed(0)} years. Clinics and cleaner air would add a few more.` };
  return { dept, mood: 'good', text: `Residents live to ${le.toFixed(0)} on average and complain about the waiting-room magazines.` };
}

function education(o: AdvisorInputs): AdvisorLine {
  const dept = 'education';
  const eq = o.education;
  if (eq === undefined) return { dept, mood: 'ok', text: 'The education figures are still being marked.' };
  if (eq < 70 && o.residents > 3000) return { dept, mood: 'bad', text: `The education quotient is ${eq.toFixed(0)}. Schools and a library would lift it, slowly.` };
  if (eq < 95) return { dept, mood: 'ok', text: `The education quotient is ${eq.toFixed(0)}. A college would draw cleaner, high-tech industry.` };
  return { dept, mood: 'good', text: `An education quotient of ${eq.toFixed(0)}. High-tech firms have started asking about office space.` };
}

function transport(o: AdvisorInputs): AdvisorLine {
  const dept = 'transport';
  const t = o.traffic ?? 0;
  if (t > 140) return { dept, mood: 'bad', text: `Roads are jammed at ${pctOf(t / 255)} congestion. Rail, a subway or buses would ease it.` };
  if (o.transitFunding < 0.6) return { dept, mood: 'ok', text: `Transit is funded at ${pctOf(o.transitFunding)}; timetables have become a work of fiction.` };
  if (t > 80) return { dept, mood: 'ok', text: 'Rush hour is getting longer. Consider a second route into the busy districts.' };
  return { dept, mood: 'good', text: 'Traffic flows. Commuters are running out of things to complain about.' };
}

function utilities(o: AdvisorInputs): AdvisorLine {
  const dept = 'utilities';
  const p = o.power;
  const w = o.water;
  if (p && p.demand > p.capacity && p.demand > 0) return { dept, mood: 'bad', text: `Power demand of ${Math.round(p.demand)} MW outstrips ${Math.round(p.capacity)} MW of supply: brownouts. Build a plant.` };
  if (w && w.demand > w.supply && w.demand > 0) return { dept, mood: 'bad', text: 'Taps are running dry. More pumps or a water tower are needed.' };
  if ((p && p.capacity > 0 && p.demand > p.capacity * 0.9) || (w && w.supply > 0 && w.demand > w.supply * 0.9)) {
    return { dept, mood: 'ok', text: 'Power and water are close to their limits. Plan the next plant before the next boom.' };
  }
  return { dept, mood: 'good', text: 'Lights on, taps flowing, nobody has noticed us all year. Perfect.' };
}

function environment(o: AdvisorInputs): AdvisorLine {
  const dept = 'environment';
  const p = o.pollution ?? 0;
  if (p > 110) return { dept, mood: 'bad', text: 'The air is thick enough to lean on. Clean Air Rules, parks or cleaner plants would help.' };
  if (p > 55) return { dept, mood: 'ok', text: 'Smog hangs over the industrial districts on still days.' };
  return { dept, mood: 'good', text: 'The air is clean and the pigeons look healthier than usual.' };
}

/** One line per advisor: finance, safety, health, education, transport, utilities, environment. */
export function advise(o: AdvisorInputs): AdvisorLine[] {
  return [finance(o), safety(o), health(o), education(o), transport(o), utilities(o), environment(o)];
}
