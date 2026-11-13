/**
 * Newspaper copy: papers, streets, opinion columns and filler pieces. SPEC 26.
 * Every name and line here is original.
 */

export const PAPERS: readonly string[] = ['The Isopolis Ledger', 'Morning Parapet', 'The Daily Culvert'];

export const MOTTOS: Record<string, string> = {
  'The Isopolis Ledger': 'All the news that balances',
  'Morning Parapet': 'Looking over the edge since breakfast',
  'The Daily Culvert': 'Everything flows through us eventually',
};

/** Invented street names used by filler and opinion pieces. */
export const STREETS: readonly string[] = [
  'Lantern Row',
  'Quarry Lane',
  'Old Mill Road',
  'Kestrel Avenue',
  'Mulberry Street',
  "Tinker's Way",
  'Copperfield Road',
  'Harbour Walk',
  'Bellwether Street',
  'Gasworks Lane',
  'Juniper Crescent',
  "Weaver's Row",
];

/** Context handed to every template. Numbers are already formatted where it matters. */
export interface CopyContext {
  city: string;
  street: string;
  /** A small stable number for the piece (12..311). */
  n: number;
  /** `n` as an ordinal: 12th, 21st, ... */
  nth: string;
}

export interface Copy {
  headline: string;
  body: string;
}

/** Humorous filler pieces (at least 24, SPEC 26). */
export const FILLERS: ReadonlyArray<(c: CopyContext) => Copy> = [
  (c) => ({
    headline: 'Weather Vane Missing From Town Hall Roof',
    body: `The copper cockerel that has pointed resolutely north-east above ${c.city} town hall since anyone can remember was reported missing on Tuesday. Officials stress that the wind is still blowing as usual and ask residents not to guess its direction in the meantime.`,
  }),
  (c) => ({
    headline: 'Pigeons at Bus Shelter Form a Union',
    body: `Pigeons at the ${c.street} bus shelter have begun gathering in what observers describe as an organised fashion. A spokesbird was unavailable for comment, but the crumbs left on the council steps are being read as a list of demands.`,
  }),
  (c) => ({
    headline: 'Pothole Now Has Its Own Fan Club',
    body: `A pothole on ${c.street} has acquired a fan club, a quarterly newsletter and ${c.n} paid-up members. "It has character," said the club treasurer. Road crews have been asked to fill it gently, and only after the anniversary picnic.`,
  }),
  (c) => ({
    headline: 'Committee to Review Committees Reports Back',
    body: `After eleven months of deliberation, the Committee for the Review of Committees has recommended forming a sub-committee. The report runs to ${c.n} pages and may be inspected at the library, in person, between two and a quarter past.`,
  }),
  (c) => ({
    headline: 'Surveyors Unable to Find Roundabout',
    body: `A roundabout that appears on every map of ${c.city} printed since the founding cannot be located by the survey office. Motorists report no difference whatsoever and have been asked to keep going round regardless.`,
  }),
  () => ({
    headline: 'Library Book Returned Forty Years Late',
    body: 'A copy of "Punctuality for Beginners" was dropped through the library letterbox this week, forty years after its due date. The fine has been waived in recognition of the irony.',
  }),
  (c) => ({
    headline: 'Station Clock Four Minutes Fast; Council Delighted',
    body: `The clock above ${c.street} station has run four minutes fast since spring. Commuters who rely on it report that they are, for once, early. The council has voted unanimously to leave it alone.`,
  }),
  (c) => ({
    headline: 'Gourd Show Ends in Recount',
    body: `The ${c.city} Gourd Show ended in controversy when the prize-winning entry turned out to be two smaller gourds in a trench coat. A recount is under way and the trench coat has been impounded.`,
  }),
  (c) => ({
    headline: 'Council Debates an Official City Font',
    body: `Councillors spent ${c.n} minutes on Thursday debating whether road signs should use a typeface "with more optimism". The motion was tabled, in a sans-serif.`,
  }),
  (c) => ({
    headline: 'Jigsaw of the Skyline Already Out of Date',
    body: `A ${c.street} resident has finished a ${c.n * 10}-piece jigsaw of the ${c.city} skyline, only to find that the skyline has changed since he bought it. He has written to the manufacturer requesting an update.`,
  }),
  () => ({
    headline: 'Duck Elected to Parks Board by Mistake',
    body: 'A write-in campaign has accidentally elected a mallard to the parks board. Officials say the duck attends meetings more regularly than some members and holds strong views on bread.',
  }),
  (c) => ({
    headline: 'Traffic Cone Listed as Heritage Object',
    body: `An orange traffic cone that has stood on ${c.street} for so long that nobody remembers why has been listed as a heritage object. A small brass plaque is planned. The cone will not be moved.`,
  }),
  (c) => ({
    headline: 'Mayoral Portrait Repainted, Again',
    body: `The official portrait in the council chamber has been repainted for the ${c.nth} time this year to keep up with the mayor's changing hairstyles. The artist has asked to be put on a retainer.`,
  }),
  (c) => ({
    headline: 'Bench Dedication Draws Record Crowd',
    body: `More than ${c.n} residents turned out to watch the dedication of a new bench beside the duck pond. The bench was then sat on, to warm applause.`,
  }),
  (c) => ({
    headline: 'First Garden Gnome Census Completed',
    body: `The city's first garden gnome census counts ${c.n * 7} gnomes, which works out at roughly one for every household that told the census taker it did not own one.`,
  }),
  (c) => ({
    headline: 'Free Parking, Briefly',
    body: `For eleven glorious minutes on Saturday a fault left every parking meter on ${c.street} free of charge. Witnesses describe scenes of quiet joy and very careful reversing.`,
  }),
  (c) => ({
    headline: 'Drains Found Suspiciously Tidy',
    body: `Crews inspecting the culverts under ${c.street} found them "suspiciously clean". An investigation has been opened, and the crews have been asked whether they tidied up before calling it in.`,
  }),
  (c) => ({
    headline: 'Municipal Choir Holds Longest Note',
    body: `The ${c.city} Municipal Choir held a single note for ${c.n} seconds on Sunday, beating its own record and the patience of the neighbouring ward.`,
  }),
  () => ({
    headline: 'New Sculpture Unveiled; Nobody Sure Which Way Up',
    body: 'The council’s new abstract sculpture was unveiled in the plaza on Monday and quietly turned over on Tuesday. The artist says both orientations are correct and that so is a third, still under discussion.',
  }),
  (c) => ({
    headline: 'Ice Cream Van Chime Revealed to Be a Doorbell',
    body: `Residents of ${c.street} have learned that the ice cream van's familiar chime is not a popular melody but a recording of the driver's own doorbell. Sales are unaffected.`,
  }),
  (c) => ({
    headline: 'Lost Kite Returned by Post',
    body: `A kite that escaped a family picnic in ${c.city} has been returned by post from a farm beyond the city line, with a polite note and a small invoice for fence repairs.`,
  }),
  () => ({
    headline: 'Snail Derby Postponed Due to Sunshine',
    body: 'Organisers of the annual snail derby have postponed the event after unexpectedly sunny weather. The favourite, a veteran named Ironclad, is said to be resting in the shade and taking no questions.',
  }),
  (c) => ({
    headline: 'Council Minutes Found to Be Hours',
    body: `A clerical review has found that the "minutes" of last week's council meeting run to ${c.n} pages. The clerk responsible has asked to be reassigned to something shorter.`,
  }),
  (c) => ({
    headline: 'Potato-Shaped Boulder Becomes a Landmark',
    body: `Visitors to ${c.city} increasingly ask for directions "to the potato", a boulder on ${c.street} shaped exactly like one. The tourist board has printed a leaflet and is considering a gift shop.`,
  }),
  (c) => ({
    headline: 'Fire Crew Rescues Cat; Cat Unimpressed',
    body: `Firefighters spent forty minutes retrieving a ginger cat from a lamppost on ${c.street}. The cat climbed back up shortly afterwards, apparently to make a point.`,
  }),
  () => ({
    headline: 'Town Crier Loses Voice, Hires Assistant',
    body: 'Laryngitis has forced the ceremonial town crier to communicate by placard this week. His assistant reads the placards aloud, which, observers note, rather defeats the purpose.',
  }),
  (c) => ({
    headline: 'Bus Stop Moved One Metre to the Left',
    body: `After ${c.n} written complaints, the bus stop on ${c.street} has been moved one metre to the left. A petition to move it back has already reached the council.`,
  }),
];

/** Columnists for the opinion page. */
export const COLUMNISTS: readonly string[] = [
  'Hester Pibb',
  'Dorian Vell',
  'Marguerite Oakhollow',
  'Rufus Tamsworth',
  'Ingrid Fallowmere',
  'Oswin Crake',
  'Perpetua Lusk',
  'Barnaby Quill',
];

/** Concerns of the opinion poll (SPEC 26). */
export const CONCERNS = ['Taxes', 'Crime', 'Pollution', 'Traffic', 'Jobs', 'Housing', 'Health', 'Education'] as const;
export type Concern = (typeof CONCERNS)[number];

/** Population milestones that make the front page. */
export const MILESTONES: readonly number[] = [500, 1000, 2500, 5000, 10000, 25000, 50000, 75000, 100000, 150000, 250000, 500000];

/** Notices kept between issues. */
export const MAX_PENDING = 40;
/** Fillers not repeated within this many issues. */
export const FILLER_MEMORY = 12;
