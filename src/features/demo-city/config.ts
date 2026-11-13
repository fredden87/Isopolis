/** Demo city parameters (SPEC 29). */
export const DEMO = {
  name: 'Larkspur Bay',
  size: 128,
  seed: 4242,
  startYear: 1985,
  /** Block grid edge (blocks of 6×6 tiles). */
  blocks: 11,
  terrain: { hills: 0.4, water: 0.45, trees: 0.55, coast: true, river: true },
  /** The mayor stops once the city has this many residents and the showcase projects are built. */
  targetPopulation: 40000,
  projects: ['westRoad', 'rail', 'railStation2', 'subway', 'highway', 'airport', 'ordinances', 'taxes'],
  maxYears: 40,
} as const;

/** URL of the pre-built save, relative to the client module that loads it. */
export const DEMO_SAVE_FILE = 'demo.save.json';
