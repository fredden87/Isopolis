/** Builds a monthly newspaper issue from simulation state and the month's notices. Pure. SPEC 26. */
import { formatInt } from '@core/sim';
import type { NoticeKind } from '@core/sim';
import { hash3 } from '@core/tick';
import { COLUMNISTS, CONCERNS, FILLERS, MILESTONES, STREETS, type Concern, type CopyContext } from '../config';
import type { Article, Issue, PollRow } from '../contracts';

export interface NoticeItem {
  text: string;
  kind: NoticeKind;
  tile?: number;
}

export interface PollInputs {
  taxes: { r: number; c: number; i: number };
  /** Averages 0..255. */
  crime: number;
  pollution: number;
  traffic: number;
  /** 0..1 */
  unemployment: number;
  /** Residential demand -100..100. */
  demandR: number;
  lifeExpectancy: number;
  education: number;
}

export interface IssueInput extends PollInputs {
  paper: string;
  date: string;
  city: string;
  seed: number;
  monthIndex: number;
  /** Map size, to turn tiles into grid references. */
  size: number;
  population: number;
  /** Population at the previous issue. */
  lastPopulation: number;
  /** Population twelve issues ago. */
  populationYearAgo: number;
  funds: number;
  /** Change of funds since the previous issue. */
  fundsChange: number;
  power?: { capacity: number; demand: number };
  water?: { supply: number; demand: number };
  notices: NoticeItem[];
  /** Filler indices used in recent issues. */
  recentFillers: number[];
}

export interface BuiltIssue {
  issue: Issue;
  /** Index into FILLERS of the filler piece used. */
  filler: number;
}

const fin = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);
const int = (n: number): string => formatInt(Math.round(n));
const money = (n: number): string => (n < 0 ? '-¤' : '¤') + formatInt(Math.abs(Math.round(n)));
const pct = (r: number): string => `${Math.round(r * 100)}%`;
const avgTax = (t: PollInputs['taxes']): number => (fin(t.r, 7) + fin(t.c, 7) + fin(t.i, 7)) / 3;

export function ordinal(n: number): string {
  const v = Math.abs(Math.round(n));
  const mod100 = v % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : v % 10 === 1 ? 'st' : v % 10 === 2 ? 'nd' : v % 10 === 3 ? 'rd' : 'th';
  return `${v}${suffix}`;
}

// ------------------------------------------------------------------ poll and approval

/** Unnormalised weight of each concern. */
export function pollWeights(p: PollInputs): Record<Concern, number> {
  return {
    Taxes: 0.35 + Math.max(0, avgTax(p.taxes) - 5) * 0.3,
    Crime: 0.25 + (Math.max(0, fin(p.crime)) / 255) * 4,
    Pollution: 0.25 + (Math.max(0, fin(p.pollution)) / 255) * 4,
    Traffic: 0.25 + (Math.max(0, fin(p.traffic)) / 255) * 3.5,
    Jobs: 0.25 + Math.max(0, fin(p.unemployment)) * 10,
    Housing: 0.25 + (Math.max(0, fin(p.demandR)) / 100) * 3,
    Health: 0.25 + (Math.max(0, 78 - fin(p.lifeExpectancy, 75)) / 30) * 2.5,
    Education: 0.25 + (Math.max(0, 100 - fin(p.education, 100)) / 100) * 1.5,
  };
}

/** Shares of citizens naming each issue their top concern; sums to 1. */
export function pollOf(p: PollInputs): PollRow[] {
  const w = pollWeights(p);
  const total = CONCERNS.reduce((a, c) => a + w[c], 0);
  return CONCERNS.map((issue) => ({ issue, share: w[issue] / total }));
}

/** Mayor approval 0..1 from the same inputs, plus the state of the treasury. */
export function approvalOf(p: PollInputs, funds: number): number {
  const tax = avgTax(p.taxes);
  let a = 0.9;
  a -= 0.03 * Math.max(0, tax - 7);
  a += 0.01 * Math.max(0, 7 - tax);
  a -= (0.35 * Math.max(0, fin(p.crime))) / 255;
  a -= (0.3 * Math.max(0, fin(p.pollution))) / 255;
  a -= (0.2 * Math.max(0, fin(p.traffic))) / 255;
  a -= 1.2 * Math.max(0, fin(p.unemployment));
  a -= 0.002 * Math.max(0, fin(p.demandR) - 30);
  a -= 0.012 * Math.max(0, 70 - fin(p.lifeExpectancy, 75));
  a -= 0.002 * Math.max(0, 90 - fin(p.education, 100));
  if (funds < 0) a -= 0.1;
  return Math.max(0.02, Math.min(0.98, a));
}

// ------------------------------------------------------------------ stories

interface Candidate {
  score: number;
  article: Article;
}

/** First sentence of a notice, trimmed for a headline. */
export function headlineOf(text: string, shout: boolean): string {
  const first = (text.split(/(?<=[.!?])\s+/)[0] ?? text).trim().replace(/[.!?:;,]+$/, '');
  let line = first.length > 72 ? `${first.slice(0, 70).replace(/\s+\S*$/, '')}…` : first;
  if (!line) line = 'City Hall Issues a Statement';
  return shout ? `${line.toUpperCase()}!` : line;
}

const FOLLOW_UPS: Record<NoticeKind, ReadonlyArray<(where: string) => string>> = {
  alert: [
    (w) => `Emergency crews were sent to the scene${w}. The mayor's office urged residents to stay calm, stay indoors and, where possible, stay out of the photographs.`,
    (w) => `Witnesses${w} described events as "very much not ideal". City hall says a full report will follow once everybody has stopped shouting.`,
    (w) => `The area${w} has been cordoned off. Insurance assessors are said to be on their way, slowly and with clipboards.`,
  ],
  warn: [
    () => 'City hall says it is "aware of the situation", a phrase residents have learned to treat with caution.',
    () => 'A spokesperson promised that the matter is under review, and that the review is itself under review.',
  ],
  good: [
    () => 'Residents celebrated in the restrained manner the city is known for: with a strongly worded letter of approval.',
    () => 'Councillors were quick to take credit, and only slightly slower to explain what they had done.',
  ],
  info: [
    () => 'The council noted the development and moved on to the biscuit budget.',
    () => 'Details are available at city hall for anyone with an afternoon to spare.',
  ],
};

const NOTICE_SCORE: Record<NoticeKind, number> = { alert: 100, warn: 60, good: 50, info: 25 };

function noticeStories(input: IssueInput): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  input.notices.forEach((n, k) => {
    const key = n.text.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    const where = n.tile !== undefined && n.tile >= 0 && input.size > 0 ? ` near grid ${n.tile % input.size}, ${Math.floor(n.tile / input.size)}` : '';
    const pool = FOLLOW_UPS[n.kind] ?? FOLLOW_UPS.info;
    const follow = pool[hash3(input.seed, input.monthIndex, 400 + k) % pool.length]!(where);
    const body = `${/[.!?]$/.test(key) ? key : `${key}.`} ${follow}`;
    const article: Article = { headline: headlineOf(key, n.kind === 'alert'), body, kind: 'news' };
    if (n.tile !== undefined && n.tile >= 0) article.tile = n.tile;
    // Earlier alerts of the month rank slightly above later ones of the same kind.
    out.push({ score: (NOTICE_SCORE[n.kind] ?? 20) - k * 0.01, article });
  });
  return out;
}

function stateStories(input: IssueInput): Candidate[] {
  const out: Candidate[] = [];
  const add = (score: number, headline: string, body: string): void => {
    out.push({ score, article: { headline, body, kind: 'news' } });
  };
  const { city, population: pop, lastPopulation: last } = input;
  const n = 5 + (hash3(input.seed, input.monthIndex, 17) % 40);

  const milestone = [...MILESTONES].reverse().find((m) => last < m && pop >= m);
  if (milestone !== undefined) {
    add(90, `${city} Passes ${int(milestone)} Residents`, `The population reached ${int(pop)} this month, up from ${int(last)}. The welcome sign at the city limits has been sent back to the painters, who have started charging by the digit.`);
  }
  if (input.funds < 0) {
    add(80, 'City Coffers Run Dry', `The treasury closed the month ${money(-input.funds)} in the red. The finance office has begun switching off its own lights to save money. Councillors warn that a full year in debt would end with the mayor's recall.`);
  } else if (input.funds < 2000 && input.fundsChange < 0 && pop > 0) {
    add(45, 'Money Running Low at City Hall', `Only ${money(input.funds)} remains in the city's accounts after another month of spending. The petty cash tin is being watched closely.`);
  }
  const power = input.power;
  if (power && power.demand > power.capacity && power.demand > 0) {
    add(70, `Brownouts Sweep ${city}`, `Demand for electricity reached ${int(power.demand)} MW this month against ${int(power.capacity)} MW of supply. Candle sales are up ${n}% and the city's busiest electrician has stopped answering the door.`);
  }
  const water = input.water;
  if (water && water.demand > water.supply && water.demand > 0) {
    add(65, `Taps Run Dry in Parts of ${city}`, `The water network delivered ${int(water.supply)} of the ${int(water.demand)} kilolitres the city asked for. Residents are advised to boil water, assuming any arrives.`);
  }
  const t = avgTax(input.taxes);
  if (t > 12) add(45, 'Tax Revolt Brewing at the Bus Stops', `With property taxes averaging ${t.toFixed(1)}%, conversation at the bus stops has turned from the weather to the treasury. One resident has started paying in small coins, on principle.`);
  if (input.unemployment > 0.15 && pop > 500) add(55, `Jobless Rate Climbs to ${pct(input.unemployment)}`, `More residents are looking for work than there are jobs to be had. The job centre has added a second queue, for people queueing for the first one.`);
  if (input.crime > 110 && pop > 500) add(55, 'Crime Wave Worries Residents', `Reports of break-ins and bag snatches rose again this month. Residents of the worst-hit streets have begun locking their doors, then checking, then locking them again.`);
  if (input.pollution > 110 && pop > 500) add(50, 'Smog Alert: Residents Advised to Breathe Less', `A brown haze settled over the industrial districts this month. Health officials recommend staying indoors, and where possible, holding your breath until the weekend.`);
  if (input.traffic > 140 && pop > 500) add(50, 'Gridlock Grips the City', `Congestion averaged ${pct(input.traffic / 255)} on the city's roads this month. One commuter reports finishing a novel at a single set of lights.`);
  if (input.demandR > 60 && pop > 200) add(35, 'Housing Shortage Bites', `Newcomers are arriving faster than homes are being built. Estate agents report viewings attended by entire queues, and one by a goat.`);
  if (input.lifeExpectancy < 60 && pop > 1000) add(40, 'Health Report Makes Grim Reading', `Life expectancy in ${city} has fallen to ${input.lifeExpectancy.toFixed(0)} years. Doctors recommend more hospitals, cleaner air, and fewer second helpings.`);
  if (input.education >= 110 && pop > 1000) add(30, 'Brainiest City in the Region?', `An education quotient of ${input.education.toFixed(0)} puts ${city} at the head of the class. Crossword setters report a sharp rise in complaints that the puzzles are too easy.`);
  const yearAgo = input.populationYearAgo;
  if (yearAgo > 500 && pop > yearAgo * 1.15) add(30, 'Boomtown!', `${city} has grown by ${pct(pop / yearAgo - 1)} in a year. Removal vans now outnumber taxis on the main roads.`);
  if (yearAgo > 500 && pop < yearAgo * 0.95) add(45, 'Residents Head for the Exits', `The city has lost ${int(yearAgo - pop)} residents over the past year. Those leaving cite taxes, traffic and "a general feeling". Those staying are getting a lot of parking.`);
  if (pop === 0) {
    add(1, `Plans Unveiled for ${city}`, `Surveyors have staked out the land that will become ${city}. The first residents are expected as soon as there are homes, roads and, ideally, electricity.`);
  } else {
    add(1, `A Quiet Month in ${city}`, `Nothing exploded, flooded or fell over this month, which city hall describes as "the plan all along". ${int(pop)} residents went about their business, and the treasury holds ${money(input.funds)}.`);
  }
  return out;
}

// ------------------------------------------------------------------ opinion

interface OpinionContext {
  city: string;
  street: string;
  share: string;
  input: IssueInput;
}

const OPINIONS: Record<Concern, (c: OpinionContext) => { headline: string; body: string }> = {
  Taxes: (c) => ({
    headline: 'A City That Taxes Like It Has Something to Prove',
    body: `Residential property tax stands at ${c.input.taxes.r}%, commercial at ${c.input.taxes.c}% and industrial at ${c.input.taxes.i}%. Every household I visited this month could recite those numbers, which is never a good sign. A city should be loved for its parks, not memorised for its rates.`,
  }),
  Crime: (c) => ({
    headline: 'Lock Your Doors, Then Lock Them Again',
    body: `${c.share} of residents now name crime as their main worry. I have started greeting my neighbours by name, mostly so I can describe them to the police later. More patrols, please, and sooner.`,
  }),
  Pollution: (c) => ({
    headline: 'You Can See the Air Now',
    body: `There was a time when the air in ${c.city} was something you breathed rather than something you discussed. Today the washing on ${c.street} comes in greyer than it went out. Plant a tree. Plant several. Plant them near the chimneys.`,
  }),
  Traffic: (c) => ({
    headline: 'I Wrote This Column in a Traffic Jam',
    body: `I began this column at the lights on ${c.street} and finished it at the same lights. Roads alone will not fix this; trains, buses and a subway might. Until then, I recommend audiobooks of considerable length.`,
  }),
  Jobs: (c) => ({
    headline: 'Help Wanted: Jobs',
    body: `Unemployment stands at ${pct(c.input.unemployment)}. That is a great many people with time to write letters to this newspaper, and I can confirm that they do. Zone some workplaces, and let us all get some rest.`,
  }),
  Housing: (c) => ({
    headline: 'Where Exactly Are We Supposed to Live?',
    body: `Demand for homes in ${c.city} is through the roof, which is more than can be said for the people waiting for one. Every spare room on ${c.street} is let twice. Zone more housing, and zone it somewhere pleasant.`,
  }),
  Health: (c) => ({
    headline: 'The Waiting Room Is Now a Neighbourhood',
    body: `Life expectancy in ${c.city} is ${c.input.lifeExpectancy.toFixed(0)} years. The hospital waiting room has developed its own social calendar. A city that wants to grow old gracefully needs clinics within walking distance, and air worth walking through.`,
  }),
  Education: (c) => ({
    headline: 'Our Children Deserve Better Than Guesswork',
    body: `The city's education quotient sits at ${c.input.education.toFixed(0)}. Schools, a library and one day a college would lift it; so would funding the ones we have. Clever cities attract clean industry. The other kind attracts chimneys.`,
  }),
};

function opinion(input: IssueInput, poll: PollRow[], approval: number, street: string): Article {
  const columnist = COLUMNISTS[hash3(input.seed, input.monthIndex, 55) % COLUMNISTS.length]!;
  if (approval > 0.78 && input.population > 0) {
    return {
      kind: 'opinion',
      headline: 'In Praise of a Boring Month',
      body: `Approval of the mayor stands at ${pct(approval)}. The buses mostly ran, the lights mostly stayed on, and the loudest argument on ${street} concerned a hedge. Long may ${input.city} stay this dull. — ${columnist}`,
    };
  }
  let top = poll[0]!;
  for (const row of poll) if (row.share > top.share) top = row;
  const concern = top.issue as Concern;
  const make = OPINIONS[concern] ?? OPINIONS.Taxes;
  const c = make({ city: input.city, street, share: pct(top.share), input });
  return { kind: 'opinion', headline: c.headline, body: `${c.body} — ${columnist}` };
}

// ------------------------------------------------------------------ assembly

/** Index of the next filler, skipping the recently used ones. */
export function pickFiller(seed: number, monthIndex: number, recent: readonly number[]): number {
  const fresh: number[] = [];
  for (let k = 0; k < FILLERS.length; k++) if (!recent.includes(k)) fresh.push(k);
  const pool = fresh.length ? fresh : FILLERS.map((_, k) => k);
  return pool[hash3(seed, monthIndex, 101) % pool.length]!;
}

/** Builds one issue: up to three news stories, an opinion column and a filler piece (3-5 articles). */
export function buildIssue(input: IssueInput): BuiltIssue {
  const pollInputs: PollInputs = input;
  const poll = pollOf(pollInputs);
  const approval = approvalOf(pollInputs, input.funds);
  const street = STREETS[hash3(input.seed, input.monthIndex, 303) % STREETS.length]!;

  const candidates = [...noticeStories(input), ...stateStories(input)];
  // Stable sort: higher score first, then the order the candidates were found.
  const ranked = candidates.map((c, k) => ({ c, k })).sort((a, b) => b.c.score - a.c.score || a.k - b.k);
  const news: Article[] = [];
  const headlines = new Set<string>();
  for (const { c } of ranked) {
    if (news.length >= 3) break;
    if (c.score <= 1 && news.length > 0) continue; // the quiet-month story only runs alone
    if (headlines.has(c.article.headline)) continue;
    headlines.add(c.article.headline);
    news.push(c.article);
  }

  const filler = pickFiller(input.seed, input.monthIndex, input.recentFillers);
  const n = 12 + (hash3(input.seed, input.monthIndex, 202) % 300);
  const ctx: CopyContext = { city: input.city, street, n, nth: ordinal(n) };
  const fill = FILLERS[filler]!(ctx);

  return {
    issue: {
      paper: input.paper,
      date: input.date,
      articles: [...news, opinion(input, poll, approval, street), { kind: 'filler', headline: fill.headline, body: fill.body }],
      poll,
      approval,
    },
    filler,
  };
}
