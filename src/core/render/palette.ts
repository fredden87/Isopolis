/**
 * The game's colour palette: every art colour by role, in one place, as sRGB hex numbers.
 * Renderers refer to roles instead of hard-coding hex values, so a colour is tuned once here.
 *
 * Tuning order is "value first, then hue and saturation" (GRAPHICS_PLAN step 2.4):
 *  - The ground (`TERRAIN`) is the mid value. Asphalt sits clearly below it and paving and
 *    sidewalks above it, so the street grid reads at the far zoom.
 *  - The three zone classes are told apart by hue family: residential is warm (brick,
 *    cream, terracotta and brown roofs), commercial is cool (blue-grey stone, glass, teal),
 *    industrial is olive and khaki with ochre and rust accents. Wealth tiers differ by value
 *    and saturation (see `styleOf` in the zoning feature).
 *  - Service and landmark buildings carry one saturated identity accent on a calm body.
 *  - Only lights and signals are fully saturated. Night glow colours stay warm.
 *
 * Groups are plain `as const` objects so `shade()` and `mixColor()` keep working on them.
 * Shading (baked occlusion, roof rims) is done by `GeoBuilder`; never compensate for it here.
 */

/** Ground colours by height band and material. */
export const TERRAIN = {
  grassLush: 0x67a64c,
  grassMid: 0x8db35b,
  grassDry: 0xa9a66f,
  alpine: 0x948d7d,
  snow: 0xeef2f4,
  rock: 0x847a6b,
  cliff: 0x6f6558,
  sand: 0xdcc893,
  wetSand: 0xbfae7e,
  /** Lake and sea bed under deep water. */
  bedDeep: 0x3f5e5c,
  rubbleGround: 0x7b7266,
  forestFloor: 0x4f7a39,
  /** Earth skirt along the map edge: top band and deep band. */
  skirt: 0x5b4b3a,
  skirtDeep: 0x3e3328,
} as const;

/** Water surface colours. */
export const WATER = {
  seaDeep: 0x245c97,
  seaShallow: 0x3f92bd,
  freshDeep: 0x2f7fb0,
  freshShallow: 0x5aaec9,
  foam: 0xeaf6fa,
  /** Waterfall sheets. */
  fall: 0xd2ecf7,
} as const;

/** Wild trees: foliage is mixed between `dark` and `light` per tree. */
export const TREES = {
  pine: { trunk: 0x5e4330, dark: 0x24523a, light: 0x356b45 },
  fir: { trunk: 0x6b4a2f, dark: 0x2f6340, light: 0x44804a },
  oak: { trunk: 0x6e4c30, dark: 0x4f8a3c, light: 0x75a347 },
  birch: { trunk: 0xe6e1d4, dark: 0x86b85a, light: 0xa3c766 },
  poplar: { trunk: 0x6b4a2f, dark: 0x4a8a3e, light: 0x62a04a },
} as const;

/** Rubble left by demolished or destroyed buildings. */
export const RUBBLE = {
  debris: [0x8b8378, 0x9a8f80, 0x6e655b, 0xa3543c, 0x7a5a3a, 0xb7ada0],
  beam: 0x5d4a37,
} as const;

// ===================================================================== shared roles

/**
 * Building materials shared by every model. Near-duplicates of the old per-file values were
 * merged into one role each (for example three almost equal asphalt greys are `asphalt`).
 */
export const MATERIAL = {
  // Paving, from dark to light. All sit above the grass value except asphalt.
  /** Roads and parking: well below the ground value so the street grid reads. */
  asphalt: 0x4a4d54,
  /** Highways: a touch darker than streets. */
  asphaltDark: 0x404349,
  /** Faded asphalt: runways, yards and tennis courts. */
  asphaltWorn: 0x585b61,
  /** Taxiways and aprons. */
  tarmac: 0x6b6e74,
  /** Pits, trenches and unlit openings. */
  pit: 0x2a2d32,
  /** Building-site ground. */
  siteGround: 0x958a76,
  /** Compacted fill and foundations on a building site. */
  siteFill: 0xb4a990,
  /** Plain concrete lots and pads. */
  concrete: 0xa9a59c,
  /** Darker utility concrete and yards. */
  concreteDark: 0x8e8b84,
  /** Gravel and worn lot surfaces. */
  gravel: 0x9a968d,
  /** Light concrete, platforms and plazas. */
  concreteLight: 0xc9c4b9,
  /** Pale concrete: tanks, silos and modern halls. */
  concretePale: 0xd8d4cc,
  sidewalk: 0xb9b4a8,
  curb: 0x9a958a,

  // Stone and render.
  stone: 0xd9d2c3,
  stoneDark: 0xc6bfaf,
  /** Weathered stone: low walls, steps and basins. */
  stoneGrey: 0xbdb7a9,
  marble: 0xece7dc,
  sandstone: 0xcdbb8f,

  // Brick, terracotta and roof tiles (warm).
  brick: 0xa84a32,
  brickLight: 0xb8664a,
  brickDark: 0x8a4b38,
  terracotta: 0xc5653f,
  roofTile: 0x6b3b2e,

  // Roofing (neutral to cool).
  roofSlate: 0x4b4f57,
  roofGrey: 0x5c636d,
  roofFlat: 0x7c7f84,

  // Wood.
  wood: 0x8a5a33,
  woodLight: 0xa8805a,
  woodDark: 0x5b4534,
  deck: 0x9a7350,

  // Metal.
  steel: 0x8b9199,
  steelLight: 0xa8aeb6,
  steelPale: 0xbcc1c7,
  steelDark: 0x6c7077,
  /** Dark posts, frames and fittings. */
  iron: 0x3b3f46,
  /** Overhead wires and cables. */
  wire: 0x2b2f35,
  /** Light grey flag poles and masts. */
  pole: 0xd6d6d4,
  copper: 0xb87333,
  /** Weathered green copper on domes and spires. */
  patina: 0x5f8a7c,
  gold: 0xd9b04a,
  goldDark: 0xb8902e,

  // Glass.
  /** Dark window bodies and windscreens. */
  glassDark: 0x2a3340,
  glass: 0x3c5f80,
  /** Skylights and greenhouse panes. */
  glassLight: 0x9fb8c8,
  /** Bright cyan glass roofs and canopies. */
  glassSky: 0x9fd3e6,

  // Whites.
  white: 0xf2f2ee,
  whiteCool: 0xe3e7eb,
  whiteWarm: 0xf1ece0,
  offWhite: 0xe8e4da,
  /** Painted line markings. */
  marking: 0xeeeee8,
  lineYellow: 0xf1e5bd,
  safetyYellow: 0xf2cf3a,
  /** Machinery and site yellow (cranes, rails, pallets). */
  caution: 0xd9a43a,
  /** Awnings and painted canvas. */
  canvasRed: 0xd04a3a,

  // Darks.
  black: 0x2b2b2b,
  tyre: 0x1d1f24,
  soot: 0x4a4440,
} as const;

/** Planted things in parks and lots: kept close to `TERRAIN` and `TREES`. */
export const NATURE = {
  /** Groomed lawn: a little greener than wild grass so parks read as parks. */
  lawn: 0x6cae55,
  lawnLight: 0x7cbb62,
  /** Sports turf, two mowing stripes. */
  turf: 0x4f9a3f,
  turfLight: 0x5aa648,
  /** Rough, dry grass on airfields and utility sites. */
  field: 0x86a362,
  hedge: 0x3f7a3a,
  /** Small planted trees and shrubs. */
  leaf: TREES.fir.light,
  leafLight: 0x5c9e4f,
  trunk: TREES.fir.trunk,
  soil: 0x7a5a3a,
  /** Sand and gravel paths. */
  path: 0xd8c9a0,
  sandPit: 0xcfb77a,
  dirt: 0xa89470,
  flowers: [0xe8546a, 0xf2c94c, 0xb06ad9, 0xf28b3c],
  blossom: 0xf2a7c3,
  /** Pools, ponds and fountain basins. */
  pool: 0x4f9fd2,
  poolLight: 0x5cbde6,
  poolDeep: 0x3f8fc4,
} as const;

/** Night glow colours (the `glow` of a face). Warm by default, cool only for modern glass. */
export const GLOW = {
  /** Lit windows and cabins: the main warm interior light. */
  warm: 0xffe2a0,
  /** Street and park lamps. */
  lamp: 0xffd88a,
  /** Pale warm light: headlights, signs, tower tops. */
  pale: 0xfff0c0,
  /** Sodium-orange work lights in industry and tunnels. */
  sodium: 0xffc860,
  amber: 0xffa040,
  /** Furnace and flame light. */
  fire: 0xff7a2a,
  /** Cool office and lab light. */
  cool: 0xd8ecff,
  blue: 0x9cc4ff,
  cyan: 0x9ff3ff,
  red: 0xff3b2f,
  green: 0x40ff60,
  white: 0xffffff,
  /** Lamp housings and lenses that carry a glow. */
  lens: 0xf3ead2,
  /** Dim warm spill under street lamps (added to the ground at night). */
  pool: 0x3c2e1a,
} as const;

/** Beacons, signal lamps and navigation lights: the only saturated bodies. */
export const SIGNAL = {
  red: 0xd03b2f,
  /** Bright red lamp body on masts and cranes. */
  redBright: 0xff4a30,
  green: 0x2f9e4f,
  blue: 0x3b7bff,
  amber: 0xff7a30,
} as const;

/** Vehicle bodies and parts. */
export const VEHICLES = {
  /** Private car body colours, picked per instance. */
  cars: [0xc0392b, 0x2e6fb7, 0xe8e4da, 0x3d3f44, 0x2f8f5b, 0xd8a531],
  /** Parked cars on service lots. */
  parked: [0x5a7fb0, 0xc9b25a, 0x9a9fa6],
  bus: 0xe2a93b,
  trainCab: 0x2f5d8c,
  trainCar: 0x8a3b32,
  headlight: 0xfff3cf,
  tailLight: 0x9a1d12,
} as const;

// ===================================================================== zones

/**
 * Zone building styles. Residential is the warm family, commercial the cool one and
 * industrial olive and khaki. Wall tables are `[era][variant]` (era 0 brick before 1950,
 * 1 concrete, 2 glass after 2000).
 */
export const ZONES = {
  residential: {
    /** Era 0 red brick and sandstone; era 1 cream render; era 2 pale render. */
    walls: [
      [0xb4634a, 0xc98d62, 0xa4553f, 0xd2b48c],
      [0xe2d6bf, 0xd8c4a2, 0xcdb894, 0xead9c2],
      [0xf0e6d6, 0xe8d0b4, 0xe6dccb, 0xf4dcc4],
    ],
    /** Tiled and shingled roofs, brown to warm dark grey (never cool, so homes read warm). */
    roofs: [
      [0x7a3b2e, 0x6b4a3a, 0x8a4b33, 0x5d4636],
      [0x8b5e3c, 0x6f6a64, 0x9a6a46, 0x75624f],
      [0x5c554e, 0x504b46, 0x6b5d50, 0x6a5848],
    ],
    accents: [0x4f9d5a, 0x6abf69, 0x3f8a4f, 0x58a860],
    window: 0x2f3b4a,
    windowGlass: 0x3d5568,
    glow: 0xffd98a,
  },
  commercial: {
    /** Era 0 cool limestone and blue-grey render; era 1 grey concrete; era 2 blue glass. */
    walls: [
      [0xc2bdb2, 0xa8adb0, 0xd0cbc0, 0x9aa4ab],
      [0xc9ccd0, 0xb7bcc2, 0xd8d6cf, 0xa9b0b8],
      [0x4f86a8, 0x3e7a96, 0x5d9ab8, 0x2f6f8f],
    ],
    roof: 0x6f7378,
    roofGlass: 0x5b6670,
    accents: [0x2fa3b5, 0x3a7bd5, 0x46c2c8, 0x2b8a9e],
    /** Neon sign colours (they glow, so they may be saturated). */
    signs: [0xff5fa2, 0x5ff2e8, 0xffd23f, 0x7fb2ff],
    /** Window colour by era. */
    windows: [0x34485c, 0x4a6f8a, 0x9fd3e6],
    glowOld: 0xffd690,
    glow: 0xd8ecff,
    /** Shopfront and mall render. */
    render: 0xd8d4cc,
    /** Striped awning pair. */
    awning: MATERIAL.canvasRed,
    awningStripe: 0xf2e6d8,
    /** Interior glow of large shop floors. */
    floorGlow: 0xffe7b0,
  },
  industrial: {
    /** Olive and khaki walls, lower value than commercial stone. */
    walls: [0xb2ab96, 0xa19f8e, 0xbcb08a, 0x968f80],
    /** Olive-grey roofs, kept apart from the cool commercial roofs. */
    roofs: [0x7b7d70, 0x6a6e62, 0x857a64, 0x727866],
    /** Ochre and rust identity accents. */
    accents: [0xd9b43c, 0x9a5b3a, 0xc9a227, 0xb36b3a],
    window: 0x3a4048,
    glow: 0xffc56b,
    /** Sawtooth roof glazing and its night glow. */
    skylight: MATERIAL.glassLight,
    skylightGlow: 0xffe2a8,
    /** Rust-brick smokestacks, the industrial signature. */
    stack: 0x8a6a5a,
    stackGrey: 0x7a7a7a,
    stackRust: 0x9a5b3a,
    stackRed: 0x9a3a2a,
    stackDark: 0x6a5a50,
    tank: 0xd8d4cc,
    tankWarm: 0xc4bfb4,
    tankWhite: 0xe2ded6,
    silo: 0xcfcac0,
    siloAband: 0x8a867e,
    coolingTower: 0x5a504a,
    conveyor: 0x6a6a6a,
    crate: 0x8a6a45,
    crateBlue: 0x5a7a9a,
    rail: 0x8c8c8c,
    trailer: 0xe8e8e8,
  },
  /** Lot ground by class and wealth tier: green yards, grey forecourts, darker yards. */
  lots: {
    r: [0x7aa85a, 0x83b263, 0x8fbd6c],
    c: [0x9d9a93, 0xaaa69d, 0xb6b2a8],
    i: [0x8a877d, 0x918d82, 0x9a9588],
  },
  /** Grey that flat roofs are mixed towards. */
  flatMix: 0x8a8a86,
  /** Abandoned buildings: grime that walls are mixed towards, boarded windows, lot. */
  grime: 0x5f5a54,
  abandWindow: 0x4a3826,
  abandLot: 0x6e6658,
  abandWall: 0x7a756c,
  abandHedge: 0x6f6a5c,
  /** Site hut on a zone building site. */
  siteHut: 0x8a6a45,
  siteHutRoof: 0x9a7a55,
  /** Rooftop clutter. */
  acUnit: 0x9aa0a6,
  chimney: 0x5b4a3a,
  waterTank: 0x7a5a3c,
  waterTankRoof: 0x5a4636,
  roofGarden: NATURE.leafLight,
  shrub: 0x3f7f3a,
  solarPanel: 0x24364f,
  solarPanelTop: 0x2f4a70,
  poolEdge: 0xe6e2d6,
  pool: 0x4fb3d9,
  poolTop: 0x5cc4e8,
  tankBand: 0xc03a2a,
  debris: 0x5a4a3a,
  crane: 0xe0b030,
  craneWeight: 0x6a6a6a,
  craneCable: 0x333333,
} as const;

// ===================================================================== services

/** Service buildings: a calm body with one identity accent each. */
export const SERVICES = {
  police: {
    wall: 0xd6d9dd,
    /** Navy identity colour. */
    navy: 0x263b6c,
    door: 0x6c7a8c,
    porch: 0x1b2a4d,
    sign: 0xe8eefc,
    beacon: 0x2f6dff,
    beaconGlow: 0x4d8bff,
    beaconTop: 0x7aa6ff,
    car: 0xf2f4f7,
    carStripe: 0x2b4f9c,
    carCabin: 0x26364f,
  },
  fire: {
    brick: MATERIAL.brick,
    trim: 0xefe7d6,
    /** Fire-engine red identity colour. */
    red: 0xd42b22,
    redTop: 0xd9483f,
    doorGlow: 0x5a1a12,
    towerRoof: 0x5b2a22,
    apron: 0x70757c,
    hydrant: 0xe0b030,
    ladder: 0xd9dde2,
  },
  hospital: {
    wall: 0xeef1f4,
    roof: 0xc9ced4,
    wing: MATERIAL.whiteCool,
    wingRoof: 0xbfc5cc,
    lot: 0xb7bcc1,
    /** Red cross identity colour. */
    cross: 0xd7262e,
    helipad: 0x3d434b,
    padLight: 0xf6d55c,
    padGlow: 0xffd34d,
    canopy: 0xd9dde2,
  },
  school: {
    brick: MATERIAL.brickLight,
    roof: MATERIAL.roofTile,
    cream: 0xe8e1d0,
    blue: 0x3d6fb3,
    /** School-bus yellow identity colour. */
    yellow: 0xf2c94c,
    field: 0x8fae6a,
    sandPit: 0xe2cc8e,
    slide: 0xe8573c,
    board: 0x2f6b4f,
    fence: 0xd8dade,
  },
  college: {
    stone: 0xd9ccb0,
    slate: 0x4f5560,
    copper: 0x56806e,
    path: 0xd8cfb8,
    lawn: 0x6fa35a,
    lab: 0x9fb7c9,
    labRoof: 0x6c7a86,
    labGlass: 0x35607f,
    plant: 0x8a959f,
    fountainRim: 0xb9b2a2,
    fountain: 0x5aa0d0,
    jet: 0xcfe8f7,
  },
  library: {
    stone: 0xd6cbb4,
    cornice: 0xe6dcc6,
    column: 0xf0eadb,
    copper: MATERIAL.patina,
    lot: 0xb9b3a6,
    stepLow: 0xc8bea8,
    stepHigh: 0xd2c8b2,
    window: 0x2f3e52,
    pediment: 0xd2c6ad,
    drum: 0xd9cfba,
    lantern: 0xd8b65a,
  },
  museum: {
    marble: 0xece6d6,
    lot: 0xb4ada0,
    steps: [0xd8d1c1, 0xe0d9c9, 0xe8e1d1],
    hall: 0xe4dccb,
    door: 0x5a3b26,
    doorGlow: 0x6a4018,
    entablature: 0xe8e2d2,
    frieze: 0xc9b98f,
    pediment: 0xd8cfbb,
    /** Exhibition banners, the museum's accent pair. */
    bannerRed: 0xa3283a,
    bannerRedGlow: 0x5a1220,
    bannerBlue: 0x2a5aa3,
    bannerBlueGlow: 0x14305a,
    plinth: 0xcfc8b8,
    statue: 0x6f8a86,
  },
  prison: {
    wall: 0xa3a29b,
    wire: 0x2d3036,
    lot: 0x8c8577,
    gate: 0x4c5157,
    gateTop: 0x8a8981,
    tower: 0x8f8e86,
    cabin: 0x6a6f76,
    cabinRoof: 0x3f4349,
    searchlight: 0xf4f1d0,
    block: 0xbdb9b0,
    blockWindow: 0x2a2f36,
    blockGlow: 0xf3d08a,
    vent: 0x8a8d92,
    annex: 0xcfc7b6,
    yard: 0x55595f,
  },
} as const;

// ===================================================================== utilities

/** Power plants, power lines and their effects. */
export const POWER = {
  /** Hazard stripes on chimneys. */
  stripe: 0xc0392b,
  stripeGlow: 0x661010,
  coal: {
    pad: 0x8b877f,
    brick: MATERIAL.brickDark,
    brickOff: 0x6f4a3e,
    brickTop: 0x5a4a42,
    roof: 0x4a3b34,
    shed: 0x9a9890,
    shedTop: 0x7c7b76,
    stack: 0x7d756b,
    stackSmall: 0x857c71,
    heap: 0x2b2927,
    heapSmall: 0x353230,
    conveyor: 0x6d6a64,
    hopper: 0x6f7781,
    hopperGlow: 0x203040,
    vent: 0xd8d0c0,
  },
  hydro: {
    pad: 0x9a958c,
    dam: 0xbdb7a9,
    damTop: 0xcfc9bb,
    gate: 0x5a6670,
    spill: 0x9fd4ec,
    hall: 0x9a8f80,
    hallOff: 0x7d746a,
    hallTop: 0x6a6158,
    roof: 0x4f6170,
  },
  oil: {
    pad: 0x8e8a82,
    tank: 0xe4e1d8,
    tankTop: 0xcfcabd,
    ladder: 0x9b958a,
    hall: 0x9b8f7a,
    hallOff: 0x7f7565,
    hallTop: 0x6f665a,
    stack: 0x6e665d,
    flare: 0x7a736a,
    flareTip: 0x3a3532,
    pipe: 0x8a7f72,
  },
  gas: {
    pad: 0x93918b,
    hall: 0x8fa3b0,
    hallOff: 0x75838c,
    hallTop: 0x708391,
    roof: 0x5f7380,
    stack: 0xd3d6d9,
    stackBand: 0x7d8a95,
    holder: 0x6d8f6a,
    holderTop: 0x5d7d5a,
    unit: 0x66707a,
    unitVent: 0xe6ddd0,
    unitGlow: 0x6fb8ff,
  },
  nuclear: {
    pad: 0x9c9a94,
    tower: 0xd5d2ca,
    towerOff: 0xb3b0a9,
    dome: 0xe9e6de,
    ventGlow: 0x6fffd0,
    hall: 0xc9c6bd,
    hallOff: 0xa9a69e,
    hallTop: 0x9a978f,
    control: 0x8a9aa8,
    controlGlow: 0x2a4050,
  },
  wind: {
    tower: 0xeef0f2,
    nacelle: 0xe3e6e9,
    hub: 0xe9ecef,
    blade: 0xf4f6f8,
  },
  solar: {
    ground: 0x8f9a7a,
    panel: 0x22406e,
    panelOff: 0x2c3a50,
    frame: 0x9fb3c8,
    inverter: 0xd8d4c8,
    inverterTop: 0x8a8378,
    display: 0x2a3440,
    displayGlow: 0x7cf0a0,
  },
  orbital: {
    base: 0x8f969d,
    baseTop: 0x9aa1a8,
    dish: 0xe3e7eb,
    dishBack: 0xa6adb4,
    receiver: 0x9ff3ff,
    strut: 0x7a828a,
    hut: 0xc7c2b6,
  },
  fusion: {
    pad: 0x8e949b,
    pillar: 0x5b636c,
    torus: 0x7c8794,
    torusOff: 0x666e78,
    core: 0xb9f4ff,
    coreOff: 0x5a6a74,
    coreGlow: 0x8fe8ff,
    magnet: MATERIAL.copper,
    column: 0xb7c0ca,
    columnTop: 0xdff9ff,
    columnGlow: 0xa8f0ff,
    hut: 0xc2c7cc,
  },
  /** Microwave beam of the orbital plant. */
  beam: 0x8ff0ff,
  line: {
    pylon: 0x9aa0a8,
    arm: 0x6d737b,
    wire: MATERIAL.wire,
    pier: 0xa59f92,
    insulator: 0xd8d2c4,
  },
} as const;

/** Water works: pumps, towers, treatment, desalination and pipes. */
export const WATERWORKS = {
  /** Water in tanks and basins. */
  water: NATURE.poolDeep,
  pump: { wall: 0xb5654a, wallTop: 0x7c3f2e, roof: 0x5b4a44, pipe: 0x4b6e8a, head: 0x5d7f9a },
  tower: {
    leg: 0x7a8590,
    brace: 0x6a737c,
    riser: 0x5f7b92,
    tank: 0x7fb1d6,
    band: 0xf0f4f7,
  },
  clarifier: 0xc4c0b6,
  clarifierTop: 0xb0aca2,
  treatment: { ground: 0x8f9a86, basin: 0xbcb8ad, sludge: 0x5b8f6a, hall: 0xd9d3c4, hallTop: 0x6f8a9c },
  desal: {
    hall: 0xe2e4e6,
    hallOff: 0xbfc1c3,
    hallTop: 0xcfd3d6,
    membrane: 0x9fb7c8,
    membraneBack: 0x4a6a80,
    membraneGlow: 0x9fd8ff,
    pipe: 0x2f6fa8,
    tank: 0xd8d4c8,
    tankTop: 0xc2bdb0,
    outfall: 0x6a7e8f,
    spill: 0x9fd4ec,
  },
  pipes: { wet: 0x3fa9f5, dry: 0x7c8a96, jointWet: 0x2a7fc0, jointDry: 0x5d6873, jointGlow: 0x0b3a66 },
} as const;

// ===================================================================== transport

/** Roads, rail, bridges, tunnels, stations. */
export const TRANSPORT = {
  asphalt: MATERIAL.asphalt,
  highway: MATERIAL.asphaltDark,
  sidewalk: MATERIAL.sidewalk,
  curb: MATERIAL.curb,
  line: MATERIAL.lineYellow,
  marking: MATERIAL.marking,
  median: 0xcbc6ba,
  /** Highway shoulder strip. */
  shoulder: 0x8b8b86,
  ballast: 0x8b7f6f,
  sleeper: MATERIAL.woodDark,
  rail: MATERIAL.steelLight,
  pole: MATERIAL.steelDark,
  crossingBar: 0x6f747b,
  /** Level-crossing gate: red bands on a white post, and its red lamp. */
  gateBand: 0xc8372d,
  gateLamp: 0xd9442f,
  /** Bridge decks: stone and steel. */
  deckStone: 0xb0aba1,
  deckSteel: 0x8f959c,
  girderGreen: 0x3e6f6b,
  girderBrown: 0x6a5a52,
  /** Suspension bridge towers and cables. */
  towerRed: 0xb5473a,
  cable: 0xd8d2c6,
  portal: 0xb3ab9c,
  tunnel: 0x17191c,
  subway: {
    tube: 0x5f7b9e,
    light: 0x9fd6ff,
    lightGlow: 0x7fc8ff,
    entrance: 0xd2b768,
    junction: 0x8c6d4f,
    roofLight: 0xfff1b8,
    roofGlow: 0xffd77a,
    shaft: 0x9c8d70,
    wall: 0x857a6c,
  },
  busDepot: {
    wall: 0xc27a4c,
    roof: 0x6b6f75,
    parapet: 0x5d6168,
    door: 0x2a2d31,
    sign: 0xf1e5bd,
    signBoard: 0x2f7d4a,
    signGlow: 0x5fe08f,
  },
  railStation: {
    canopy: 0x3c4a5c,
    canopyTop: 0x55657a,
    hall: 0xa8553d,
    roof: 0x4a5563,
    tower: 0x9a4b36,
    clock: 0xf4efe2,
    spire: 0x3d4652,
  },
  subwayStation: { roof: 0x7fb6cf, roofTop: 0x9fd0e4, sign: 0x2a6fb5 },
  junction: { wall: 0xa49c8e, lintel: 0x8a8275 },
} as const;

/** Sea and air ports, naval and army bases. */
export const PORTS = {
  quay: 0x8a857b,
  bollard: 0x2d2f33,
  warehouse: 0x9c6b4c,
  warehouseRoof: 0x5d6670,
  warehouseDoor: 0x2a2c30,
  /** Shipping container colours (muted, so the stacks read as cargo, not signage). */
  containers: [0xb5482f, 0x2f6ea8, 0x3b8a5a, 0xd2a43a, 0x8b8f96, 0x7a3e8a],
  /** Gantry crane colours. */
  craneOrange: 0xd9532b,
  craneTeal: 0x2f8f8a,
  craneGrey: 0x5e6a76,
  cabin: 0xe8e2d4,
  terminal: 0x8fb3c8,
  terminalRoof: 0xd8dde2,
  terminalWindow: 0x2b4a5e,
  canopy: 0xe6e8ea,
  jetBridge: 0xc7cbd0,
  towerCab: 0x3a5f78,
  towerCabGlow: 0x9fe0ff,
  towerCap: 0xe8e6e0,
  hangar: 0xb7bcc2,
  hangarRoof: 0x8a9198,
  hangarDoor: 0x30343a,
  plane: { body: 0xf2f3f5, nose: 0xd8dbe0, wing: 0xdfe3e8, tail: 0x2f6ea8, cockpit: 0x27384d },
  ship: { hull: 0x3a4652, deck: 0x7b4a3a, bridge: 0xe8e6e0, window: 0x2b3440 },
  naval: {
    dock: 0x2c5f86,
    dockWall: 0x77736b,
    hull: 0x6f7781,
    superstructure: 0x8a929c,
    mast: 0x4b5058,
    gun: 0x5b626b,
    shed: 0xc8c1ae,
    shedRoof: 0x6f6252,
    hall: 0xd6d2c8,
    flag: 0x24508f,
  },
  army: {
    ground: 0x8c8a6a,
    parade: 0xa59f86,
    barracks: 0x6b7356,
    barracksRoof: 0x4a5040,
    hq: 0x7b7f72,
    hqTop: 0x55594d,
    tank: 0x4f5a3a,
    turret: 0x5c6844,
    gun: 0x3e4630,
    radarMast: 0x7a7d80,
    radar: 0x9aa0a6,
    towerLeg: 0x5a5a52,
    towerHut: 0x6b6b60,
    flag: 0x3b6e3a,
    fence: 0x9a9a92,
  },
} as const;

// ===================================================================== landmarks

/** Parks, plazas, zoo, stadium and marina. */
export const PARKS = {
  stone: 0xc9c1b0,
  plaza: 0xd8d0c0,
  tile: 0xcfc6b4,
  tileLight: 0xe0d8c8,
  gazeboFloor: 0xe5ddcc,
  gazeboPost: 0xf2efe6,
  gazeboRoof: 0xa83a32,
  fence: 0x7a5c3c,
  zoo: {
    lawn: 0x77a957,
    fence: 0x5f5a50,
    ice: 0xe9eef2,
    iceTop: 0xf4f8fb,
    penguin: 0x22262b,
    penguinBelly: 0xf4f4f0,
    aviary: 0xb9dfe9,
    gatePost: 0xb87a46,
    gate: 0x3f7a4a,
    gateGlow: 0x2a5a30,
    gateSign: 0xf2d06b,
    giraffe: 0xd9a441,
    giraffeSpot: 0x8a5a2b,
    elephant: 0x8e8d8a,
  },
  stadium: {
    lot: 0xb4aea2,
    /** Home and away team colours. */
    home: 0xc0392b,
    away: 0x2f5f9e,
    seat: MATERIAL.offWhite,
    stand: 0x8d8a84,
    concourse: 0x5d6168,
    facade: 0xd2cdc2,
    facadeGlow: 0x6a5a3a,
    roof: 0xe9ecef,
    roofUnder: 0x8f949a,
    mast: 0x9aa0a6,
    lampBox: 0x2f3338,
    floodlight: 0xfffbe8,
    floodlightGlow: 0xfff6d8,
    floodlightDim: 0x6a6650,
  },
  marina: {
    ground: 0xbcb3a0,
    club: 0xf1ece0,
    clubTop: 0xdcd6c8,
    clubRoof: 0x2f6fa8,
    pennant: 0xe74c3c,
    shed: 0x9aa3ab,
    shedTop: 0x7d868f,
    shedRoof: 0x6f7881,
    shedDoor: 0x4a525a,
    deckTop: 0xa98262,
    plank: 0x7d5b3e,
    pile: 0x5d4632,
  },
  boat: {
    hulls: [0xf4f4f0, 0x2f5f9e, 0xc0392b],
    deck: 0xd8c9a0,
    cabin: 0xe9e4d8,
    cabinGlow: 0x5a4a2a,
    mast: 0xd9d9d9,
    sail: 0xf7f5ee,
    jib: 0xe8e2d0,
  },
} as const;

/** Reward buildings (lodge, hall, monument, pavilion, medal plaza). */
export const REWARDS = {
  stone: MATERIAL.stone,
  marble: MATERIAL.marble,
  gold: MATERIAL.gold,
  goldDark: MATERIAL.goldDark,
  lantern: 0xf3e3c0,
  flagRed: 0xc0392b,
  flagBlue: 0x2f5f9e,
  lodge: {
    log: 0x8a5a36,
    logTop: 0x6b4428,
    window: 0x3a2a1c,
    roof: 0x2f5a3a,
    chimneyTop: 0x5b5752,
    flag: 0x2f7fb5,
  },
  hall: {
    roof: 0xd6cfc0,
    window: 0x4a4438,
    column: 0xf3efe6,
    pediment: 0xe4ddce,
    drum: 0xf6f2ea,
    dome: 0x6f9a8a,
    finialGlow: 0x7a5a20,
    clock: 0xfdf6e0,
  },
  monument: { ground: 0xcfc7b7, obelisk: 0xe8e2d4, tip: 0xffe9a0, plaque: 0x8a6a3a, light: 0x3a3e44 },
  pavilion: {
    lily: 0x4f9a3f,
    lilyTop: 0x5fae4a,
    bridge: 0xb5402f,
    bridgeRail: 0x8a2f22,
    roof: 0x2f6b5a,
    eave: 0x24584a,
    roofTop: 0x3a7d68,
    lantern: 0xf7d9a0,
    rock: 0x7d7a72,
    otter: 0x7a4f2e,
    otterFace: 0xc8a27a,
  },
  medal: {
    plaza: 0xd6cfc0,
    tile: 0xc7bfae,
    tileLight: 0xe2dbcc,
    goldGlow: 0xa07a20,
    rimGlow: 0x6a4a10,
    star: 0xfff1b0,
    starGlow: 0xffe080,
  },
} as const;

/** Arcologies: each kind has its own material family and light colour. */
export const ARCOLOGIES = {
  /** Sky gardens on terraces and roofs. */
  garden: 0x5f9a48,
  beacon: {
    base: 0xa3a7aa,
    baseTop: 0xbfc3c4,
    glassLow: 0x4f7f99,
    glassHigh: 0x7fb3c6,
    glassTop: 0xdfe6e4,
    window: 0x2c4a5c,
    mullion: 0xe9f1f4,
    mullionGlow: 0x8fd0ff,
    crown: 0xd6dee2,
    crownGlow: 0x4a6a80,
    mast: 0xc9ced3,
    ring: 0xe0e5ea,
    tip: 0xfff1b8,
    tipGlow: 0xffe9a0,
  },
  verdant: {
    base: 0x9c9a8c,
    lawn: 0x88b06a,
    glassLow: 0x6f9f8a,
    glassHigh: 0xa9cdbf,
    band: 0x2c4a40,
    /** Pale green light of the terrace bands. */
    light: 0xd8ffd0,
    terrace: 0xd9d4c4,
    leaf: 0x6fb35a,
    leafGlow: 0x2f6a2a,
    spire: 0xe6efe6,
    tipGlow: 0xb8ffb0,
  },
  ironreach: {
    stone: 0x4d4944,
    iron: 0x5c5650,
    base: 0x625d56,
    top: 0x3c3935,
    topUpper: 0x3a3733,
    window: 0x2a2522,
    glow: 0xff9a4a,
    glowUpper: 0xffb060,
    hood: 0x3a3532,
    furnace: 0x2a2522,
    flue: 0x3d3a37,
    flueTip: 0x1f1d1b,
    flueGlow: 0xff6a20,
  },
  aurora: {
    base: 0xb8bfc8,
    baseTop: 0xd0d6dc,
    core: 0xc9d1da,
    band: 0x2c3a4c,
    bandGlow: 0xd8c8ff,
    strut: 0xaeb6c0,
    foot: 0x9aa2ac,
    ring: 0xdfe4ea,
    ringBand: 0x34405a,
    ringGlow: 0xfff0d0,
    halo: 0xe9e0ff,
    haloGlow: 0xb89cff,
    spoke: 0xc4ccd6,
    spire: 0xf6eeff,
    spireGlow: 0xd2b4ff,
    mast: 0xe0e4ea,
    /** Floating halo segments. */
    segment: 0xd9c8ff,
  },
} as const;

// ===================================================================== effects

/** Disasters: monsters, storms, emergency units and hazard overlays. */
export const DISASTERS = {
  tornado: 0x8b8f96,
  tornadoDark: 0x5c5f66,
  mossback: {
    shell: 0x5e5836,
    shellDark: 0x46412a,
    moss: [0x5a8a3a, 0x6f9e42, 0x4c7a33, 0x86ad4c],
    skin: 0x6c7650,
    belly: 0xa49668,
    trunk: 0x5b4630,
    leaf: 0x4d8a3c,
    eye: 0x1a1a10,
    eyeGlow: 0xffb340,
    beak: 0x3d3a2a,
    claw: 0xd9d0b0,
  },
  /** Emergency unit beacons (additive) and their ground halos. */
  fireBeacon: 0xff3b2f,
  policeBeacon: 0x3f7bff,
  fireHalo: 0xff6a3d,
  policeHalo: 0x5c8dff,
  ladder: 0xc9ccd2,
  windscreenGlow: 0xbfd6ff,
  /** Explosion shockwave and lightning flash. */
  shockwave: 0xffa040,
  flash: 0xbff4ff,
  /** Burning ground: mixed from ember to flame by heat. */
  ember: 0x3a1d10,
  flame: 0xff7a1c,
  emberGlow: 0x802a08,
  flameGlow: 0xffa040,
  flameTip: 0xffb347,
  /** Riot overlay. */
  riotLow: 0x8a3030,
  riotHigh: 0xff4a4a,
  riotGlow: 0x7a1010,
  /** Toxic spill overlay (a warning colour, so it may be saturated). */
  toxicLow: 0x7a9a28,
  toxicHigh: 0xd6ff4a,
  toxicGlow: 0x9cff2a,
  /** Flood water: shallow to deep, with a foam rim. */
  floodShallow: 0x7a8f7a,
  floodDeep: 0x3f6f8f,
  floodFoam: 0xd9d2bc,
} as const;

/** Map markers and selection helpers. */
export const MARKERS = {
  query: 0xffe066,
} as const;
