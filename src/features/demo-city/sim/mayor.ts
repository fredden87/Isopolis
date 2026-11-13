/**
 * The scripted mayor: builds a city purely through player commands, month by month,
 * reacting to demand, funds, power and water. It is used to produce the demo city
 * (SPEC 29) and by the soak test. It keeps no simulation state of its own: everything
 * it does goes through commands, so a city built by it is an ordinary save file.
 *
 * Layout: a grid of 6×6 blocks separated by one-tile roads (pitch 7). The east column
 * holds utilities (one plant plus pumps per block), the two columns next to it are
 * industrial, every third block in both directions is a civic block (services, parks),
 * and the rest is zoned residential or commercial as demand asks. Blocks are only built
 * next to existing ones, so power (zoned tiles, line crossings over the roads) and
 * water (pipes under every road) always stay connected.
 */
import type { CommandDef } from '@core/bus';
import type { StructureDef } from '@core/grid';
import { CoreCommands, type SimCore } from '@core/sim';
import { BudgetCommands, BudgetModels, BudgetQ } from '@features/budget/contracts';
import { DemandQ } from '@features/demand/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PORT_DEFS, PortsCommands, PortsModels } from '@features/ports/contracts';
import { PLANT_KEYS, PowerCommands, PowerQ } from '@features/power/contracts';
import { RECREATION_DEFS } from '@features/recreation/contracts';
import { SERVICE_DEFS } from '@features/services/contracts';
import { TerrainCommands } from '@features/terrain/contracts';
import { TransportCommands, TransportQ, TRANSPORT_DEFS } from '@features/transport/contracts';
import { WATER_DEFS, WaterCommands, WaterQ } from '@features/water/contracts';
import { ZONE_COM_DENSE, ZONE_IND_DENSE, ZONE_RES_DENSE, ZoningCommands, ZoningQ } from '@features/zoning/contracts';

export const BLOCK = 6;
export const PITCH = BLOCK + 1;

export interface MayorPlan {
  /** Tile of the north-west road corner of the block grid. */
  x0: number;
  y0: number;
  cols: number;
  rows: number;
}

type BlockKind = 'r' | 'c' | 'i' | 'civic' | 'utility' | 'airport';
type BlockRole = 'rc' | 'i' | 'civic' | 'utility' | 'airport';

interface Block {
  col: number;
  row: number;
  /** Interior origin (north-west interior tile). */
  x: number;
  y: number;
  role: BlockRole;
  built: BlockKind | null;
  blocked: boolean;
  /** Civic blocks: buildings still to place, as [def key, interior x, interior y, residents needed]. */
  pending: Array<[string, number, number, number]>;
  /** Utility blocks. */
  hasPlant: boolean;
  pumps: number;
}

/** Interior positions (x, y) of the pump slots of a utility block. */
const PUMP_SLOTS: ReadonlyArray<readonly [number, number]> = [
  [4, 0],
  [4, 1],
  [4, 2],
  [4, 3],
  [0, 4],
  [1, 4],
];

const S = SERVICE_DEFS;
const R = RECREATION_DEFS;
/** Civic block templates, cycled in build order: [def key, x, y, residents needed]. */
const CIVIC_TEMPLATES: ReadonlyArray<ReadonlyArray<readonly [string, number, number, number]>> = [
  [
    [S.fire, 2, 0, 400],
    [S.police, 0, 0, 900],
    [S.school, 0, 2, 1500],
    [R.smallPark, 4, 0, 600],
    [R.smallPark, 4, 1, 2000],
    [S.library, 3, 2, 7000],
    [R.fountain, 0, 4, 3000],
    [R.smallPark, 1, 4, 3500],
    [R.smallPark, 2, 4, 4000],
    [R.smallPark, 3, 4, 4500],
  ],
  [
    [S.hospital, 0, 0, 3500],
    [S.police, 3, 0, 5000],
    [S.fire, 3, 2, 5000],
    [S.school, 0, 3, 6000],
    [R.smallPark, 3, 4, 6000],
  ],
  [
    [S.college, 0, 0, 12000],
    [R.smallPark, 4, 0, 9000],
    [R.smallPark, 4, 1, 9000],
    [R.fountain, 4, 2, 10000],
    [R.smallPark, 4, 3, 10000],
    [TRANSPORT_DEFS.busDepot, 0, 4, 100000],
  ],
  [
    [R.bigPark, 0, 0, 6000],
    [S.police, 3, 0, 9000],
    [S.fire, 3, 2, 9000],
    [S.school, 0, 3, 10000],
    [R.smallPark, 3, 4, 10000],
  ],
  [
    [R.stadium, 0, 0, 18000],
    [R.smallPark, 4, 0, 14000],
    [R.smallPark, 4, 1, 14000],
    [R.smallPark, 4, 2, 14000],
    [R.fountain, 4, 3, 14000],
  ],
  [
    [S.museum, 0, 0, 20000],
    [S.police, 3, 0, 14000],
    [S.fire, 3, 2, 14000],
    [S.school, 0, 3, 14000],
    [S.library, 3, 3, 16000],
  ],
  [
    [S.hospital, 0, 0, 16000],
    [S.police, 3, 0, 18000],
    [S.fire, 3, 2, 18000],
    [S.school, 0, 3, 18000],
    [R.smallPark, 3, 4, 18000],
  ],
  [
    [R.zoo, 0, 0, 26000],
    [R.smallPark, 4, 0, 20000],
    [R.smallPark, 4, 1, 20000],
    [R.fountain, 4, 2, 20000],
    [R.smallPark, 4, 3, 20000],
  ],
  [
    [S.prison, 0, 0, 24000],
    [R.smallPark, 4, 0, 24000],
    [R.smallPark, 4, 1, 24000],
    [R.smallPark, 4, 2, 24000],
    [R.smallPark, 4, 3, 24000],
  ],
];

/** Plants the mayor considers, best first. All are 3×3 or 4×4 and fit a utility block. */
const PLANT_CHOICES: string[] = [PLANT_KEYS.fusion, PLANT_KEYS.orbital, PLANT_KEYS.nuclear, PLANT_KEYS.gas, PLANT_KEYS.coal, PLANT_KEYS.oil, PLANT_KEYS.solar];

/** A block grid that fits the map with a margin, centred. */
export function planFor(size: number): MayorPlan {
  const n = Math.max(4, Math.min(14, Math.floor((size - 16) / PITCH)));
  const span = n * PITCH + 1;
  const origin = Math.floor((size - span) / 2);
  return { x0: origin, y0: origin, cols: n, rows: n };
}

/**
 * A block grid of `blocks` × `blocks` placed where the map has the least water under it
 * (ties go to the position nearest the map centre). Used for generated maps.
 */
export function planOnDryLand(sim: SimCore, blocks: number): MayorPlan {
  const world = sim.world;
  const size = world.size;
  const span = blocks * PITCH + 1;
  const pad = 6;
  let best: MayorPlan = { x0: Math.floor((size - span) / 2), y0: Math.floor((size - span) / 2), cols: blocks, rows: blocks };
  let bestScore = Infinity;
  for (let y0 = pad; y0 + span + pad <= size; y0 += 2) {
    for (let x0 = pad; x0 + span + pad <= size; x0 += 2) {
      let wet = 0;
      for (let y = y0 - 3; y < y0 + span + 3; y += 2) {
        for (let x = x0 - 3; x < x0 + span + 3; x += 2) if (world.isWater(world.idx(x, y))) wet++;
      }
      const centre = Math.abs(x0 + span / 2 - size / 2) + Math.abs(y0 + span / 2 - size / 2);
      const score = wet * 50 + centre;
      if (score < bestScore) {
        bestScore = score;
        best = { x0, y0, cols: blocks, rows: blocks };
      }
    }
  }
  return best;
}

/** Tiles (clipped to the map) the plan covers, with a margin of `pad`. */
function planRect(sim: SimCore, plan: MayorPlan, pad: number): { x0: number; y0: number; x1: number; y1: number } {
  const size = sim.world.size;
  return {
    x0: Math.max(0, plan.x0 - pad),
    y0: Math.max(0, plan.y0 - pad),
    x1: Math.min(size - 1, plan.x0 + plan.cols * PITCH + pad),
    y1: Math.min(size - 1, plan.y0 + plan.rows * PITCH + pad),
  };
}

/**
 * Levels the building site with the terrain tools (free before the city is founded) so the
 * street grid can be laid on any generated map. Returns the height it levelled to.
 */
export function prepareSite(sim: SimCore, plan: MayorPlan): number {
  const world = sim.world;
  const rect = planRect(sim, plan, 6);
  // Level to the most common land height of the site, at least two levels above the sea.
  const counts = new Map<number, number>();
  for (let y = rect.y0; y <= rect.y1; y++) {
    for (let x = rect.x0; x <= rect.x1; x++) {
      const h = world.tileMaxH(world.idx(x, y));
      counts.set(h, (counts.get(h) ?? 0) + 1);
    }
  }
  let target = world.seaLevel + 2;
  let best = -1;
  for (const [h, n] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (h >= world.seaLevel + 2 && n > best) {
      best = n;
      target = h;
    }
  }
  for (let pass = 0; pass < 40; pass++) {
    let changed = 0;
    for (let y = rect.y0; y <= rect.y1; y++) {
      for (let x = rect.x0; x <= rect.x1; x++) {
        const i = world.idx(x, y);
        if (world.tileMinH(i) === target && world.tileMaxH(i) === target && !world.isWater(i)) continue;
        const r = sim.commands.execute(TerrainCommands.Sculpt, { tool: 'level', x, y, level: target });
        if (r.ok && r.data.changed > 0) changed += r.data.changed;
      }
    }
    if (changed === 0) break;
  }
  for (let y = rect.y0; y <= rect.y1; y++) {
    for (let x = rect.x0; x <= rect.x1; x++) {
      if (world.trees.get(world.idx(x, y)) > 0) sim.commands.execute(TerrainCommands.Sculpt, { tool: 'clearTrees', x, y });
    }
  }
  return target;
}

export interface MayorOptions {
  /** Funds the mayor never spends below (default 1,500). */
  reserve?: number;
  /** Also build the showcase projects of the demo city: transit, ports, ordinances, a bond. */
  showcase?: boolean;
}

export class Mayor {
  readonly blocks: Block[] = [];
  /** What the mayor did, for logs and debugging. */
  readonly log: string[] = [];
  private civicCount = 0;
  private readonly reserve: number;
  private readonly showcase: boolean;
  private readonly seed: Block;
  private months = 0;
  private saving = false;
  private projects = new Set<string>();

  constructor(
    private readonly sim: SimCore,
    readonly plan: MayorPlan,
    opts: MayorOptions = {},
  ) {
    this.reserve = opts.reserve ?? 1500;
    this.showcase = opts.showcase ?? false;
    const mid = Math.floor(plan.rows / 2);
    for (let row = 0; row < plan.rows; row++) {
      for (let col = 0; col < plan.cols; col++) {
        let role: BlockRole = 'rc';
        if (col === plan.cols - 1) role = 'utility';
        else if (col >= plan.cols - 3) role = 'i';
        else if (col % 3 === 1 && row % 3 === 1) role = 'civic';
        if (col === plan.cols - 2 && row === Math.floor(plan.rows / 2) + 2) role = 'airport';
        this.blocks.push({
          col,
          row,
          x: plan.x0 + col * PITCH + 1,
          y: plan.y0 + row * PITCH + 1,
          role,
          built: null,
          blocked: false,
          pending: [],
          hasPlant: false,
          pumps: 0,
        });
      }
    }
    this.seed = this.at(plan.cols - 4, mid)!;
  }

  // ------------------------------------------------------------------ helpers

  private at(col: number, row: number): Block | undefined {
    if (col < 0 || row < 0 || col >= this.plan.cols || row >= this.plan.rows) return undefined;
    return this.blocks[row * this.plan.cols + col];
  }

  private run<P, T>(def: CommandDef<P, T>, payload: P): boolean {
    const r = this.sim.commands.executeByName(def.name, payload, 'player');
    if (!r.ok) this.log.push(`${this.sim.clock.label}: ${def.name} failed: ${r.error}`);
    return r.ok;
  }

  private get funds(): number {
    return this.sim.treasury.funds;
  }
  private canSpend(amount: number): boolean {
    return this.funds - amount >= this.reserve;
  }
  private get residents(): number {
    return this.sim.queries.tryGet(PopulationQ)?.total() ?? 0;
  }

  private tiles(x: number, y: number, w: number, h: number): number[] {
    return this.sim.world.rectTiles(x, y, w, h);
  }

  private place(key: string, x: number, y: number): boolean {
    const def = this.sim.structures.defs.get(key);
    if (!def || this.sim.lockReason(key) || !this.canSpend(def.cost)) return false;
    if (this.sim.structures.check(key, x, y)) return false;
    return this.run(CoreCommands.PlaceStructure, { key, x, y });
  }

  private neighbours(b: Block): Block[] {
    const out: Block[] = [];
    for (const [dc, dr] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const n = this.at(b.col + dc, b.row + dr);
      if (n) out.push(n);
    }
    return out;
  }

  private frontier(role: BlockRole): Block | null {
    let best: Block | null = null;
    let bestD = Infinity;
    for (const b of this.blocks) {
      if (b.built || b.blocked || b.role !== role) continue;
      if (!this.neighbours(b).some((n) => n.built)) continue;
      const d = Math.abs(b.col - this.seed.col) + Math.abs(b.row - this.seed.row) + (b.row * this.plan.cols + b.col) / 10000;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ building blocks

  /** Roads around the block, pipes under them, and the block's own content. */
  private buildBlock(b: Block, kind: BlockKind): boolean {
    const w = this.sim.world;
    const { x, y } = b;
    const ring: number[] = [];
    for (let k = -1; k <= BLOCK; k++) {
      ring.push(w.idx(x + k, y - 1), w.idx(x + k, y + BLOCK));
      if (k >= 0 && k < BLOCK) ring.push(w.idx(x - 1, y + k), w.idx(x + BLOCK, y + k));
    }
    const line = (x0: number, y0: number, x1: number, y1: number): number[] => {
      const out: number[] = [];
      const dx = Math.sign(x1 - x0);
      const dy = Math.sign(y1 - y0);
      for (let xx = x0, yy = y0; ; xx += dx, yy += dy) {
        out.push(w.idx(xx, yy));
        if (xx === x1 && yy === y1) break;
      }
      return out;
    };
    const sides = [line(x - 1, y - 1, x + BLOCK, y - 1), line(x - 1, y + BLOCK, x + BLOCK, y + BLOCK), line(x - 1, y - 1, x - 1, y + BLOCK), line(x + BLOCK, y - 1, x + BLOCK, y + BLOCK)];
    const roads = this.sim.queries.tryGet(TransportQ);
    for (const side of sides) {
      // Sides shared with a built neighbour are already paved.
      if (roads && side.every((i) => roads.isRoad(i))) continue;
      if (!this.run(TransportCommands.Build, { kind: 'road', tiles: side })) {
        b.blocked = true;
        return false;
      }
    }
    this.run(WaterCommands.Pipe, { tiles: ring });
    if (kind === 'r' || kind === 'c' || kind === 'i') {
      const zone = kind === 'r' ? ZONE_RES_DENSE : kind === 'c' ? ZONE_COM_DENSE : ZONE_IND_DENSE;
      if (!this.run(ZoningCommands.Zone, { zone, tiles: this.tiles(x, y, BLOCK, BLOCK) })) {
        b.blocked = true;
        return false;
      }
    } else if (kind === 'airport') {
      // The airport fills the top four rows; power runs along the south inner edge.
      if (!this.run(CoreCommands.PlaceStructure, { key: PORT_DEFS.airport, x, y })) {
        b.blocked = true;
        return false;
      }
      this.run(PowerCommands.Line, { tiles: line(x, y + BLOCK - 1, x + BLOCK - 1, y + BLOCK - 1) });
      this.run(PowerCommands.Line, { tiles: line(x + BLOCK - 1, y + BLOCK - 2, x + BLOCK - 1, y + BLOCK - 1) });
    } else {
      // Unzoned blocks carry power along their south and east inner edges.
      this.run(PowerCommands.Line, { tiles: [...line(x, y + BLOCK - 1, x + BLOCK - 1, y + BLOCK - 1), ...line(x + BLOCK - 1, y + BLOCK - 2, x + BLOCK - 1, y)] });
    }
    b.built = kind;
    // Power crossings over the roads to every built neighbour (always at interior index 5).
    for (const n of this.neighbours(b)) {
      if (!n.built) continue;
      if (n.row === b.row) {
        const rx = Math.max(b.x, n.x) - 1;
        this.run(PowerCommands.Line, { tiles: line(rx - 1, y + BLOCK - 1, rx + 1, y + BLOCK - 1) });
      } else {
        const ry = Math.max(b.y, n.y) - 1;
        this.run(PowerCommands.Line, { tiles: line(x + BLOCK - 1, ry - 1, x + BLOCK - 1, ry + 1) });
      }
    }
    if (kind === 'civic') {
      const template = CIVIC_TEMPLATES[this.civicCount % CIVIC_TEMPLATES.length] ?? [];
      this.civicCount++;
      b.pending = template.map((t) => [t[0], t[1], t[2], t[3]]);
    }
    this.log.push(`${this.sim.clock.label}: built ${kind} block ${b.col},${b.row}`);
    return true;
  }

  private tryBlock(role: BlockRole, kind: BlockKind, cost = 1100): boolean {
    if (!this.canSpend(cost)) return false;
    const b = this.frontier(role);
    return b ? this.buildBlock(b, kind) : false;
  }

  // ------------------------------------------------------------------ utilities

  private addPlant(): boolean {
    let block = this.blocks.find((b) => b.built === 'utility' && !b.hasPlant);
    // The cheapest plant that covers the foreseeable need; failing that, the biggest affordable one.
    const power = this.sim.queries.tryGet(PowerQ);
    const need = 60 + (power ? power.demand() * 0.6 : 0);
    const affordable = PLANT_CHOICES.map((key) => this.sim.structures.defs.get(key)).filter(
      (def): def is StructureDef => !!def && !this.sim.lockReason(def.key) && this.canSpend(def.cost + (block ? 0 : 1100)),
    );
    const mw = (def: StructureDef): number => def.meta?.['mw'] ?? 0;
    const enough = affordable.filter((def) => mw(def) >= need).sort((a, b) => a.cost - b.cost);
    const choice = (enough[0] ?? affordable.sort((a, b) => mw(b) - mw(a))[0])?.key;
    if (!choice) return false;
    if (!block) {
      const b = this.frontier('utility');
      if (!b || !this.buildBlock(b, 'utility')) return false;
      block = b;
    }
    if (!this.run(CoreCommands.PlaceStructure, { key: choice, x: block.x, y: block.y })) return false;
    block.hasPlant = true;
    const w = this.sim.world;
    this.run(PowerCommands.Line, { tiles: [w.idx(block.x + 2, block.y + 3), w.idx(block.x + 2, block.y + 4)] });
    this.log.push(`${this.sim.clock.label}: built ${choice}`);
    return true;
  }

  private addPump(): boolean {
    const def = this.sim.structures.defs.get(WATER_DEFS.pump);
    if (!def || !this.canSpend(def.cost)) return false;
    let block = this.blocks.find((b) => b.built === 'utility' && b.pumps < PUMP_SLOTS.length);
    if (!block) {
      if (!this.canSpend(def.cost + 1100)) return false;
      const b = this.frontier('utility');
      if (!b || !this.buildBlock(b, 'utility')) return false;
      block = b;
    }
    const slot = PUMP_SLOTS[block.pumps]!;
    block.pumps++;
    return this.run(CoreCommands.PlaceStructure, { key: WATER_DEFS.pump, x: block.x + slot[0], y: block.y + slot[1] });
  }

  // ------------------------------------------------------------------ monthly decisions

  /** Founds the first blocks: utility with a plant and a pump, industry, housing and shops. */
  start(): void {
    const mid = this.seed.row;
    const c = this.plan.cols;
    const first: Array<[number, BlockKind]> = [
      [c - 1, 'utility'],
      [c - 2, 'i'],
      [c - 3, 'i'],
      [c - 4, 'r'],
      [c - 5, 'r'],
    ];
    for (const [col, kind] of first) {
      const b = this.at(col, mid);
      if (b) this.buildBlock(b, kind);
    }
    const above = this.at(c - 4, mid - 1);
    if (above && above.role === 'rc') this.buildBlock(above, 'c');
    this.addPlant();
    this.addPump();
  }

  /** Call once per simulated month (after the month's ticks). */
  month(): void {
    this.months++;
    const sim = this.sim;
    const power = sim.queries.tryGet(PowerQ);
    const water = sim.queries.tryGet(WaterQ);
    const demand = sim.queries.tryGet(DemandQ);
    const zoning = sim.queries.tryGet(ZoningQ);
    const pop = this.residents;

    this.saving = false;
    this.projectsFor(pop);

    if (power && (power.capacity() === 0 || power.demand() > power.capacity() * 0.82)) this.addPlant();
    if (water && water.demand() > water.supply() * 0.8) {
      this.addPump();
      if (water.demand() > water.supply()) this.addPump();
    }

    // Civic buildings that are due and affordable, cheapest first.
    for (const b of this.blocks) {
      if (b.built !== 'civic' || b.pending.length === 0) continue;
      const due = b.pending.filter((p) => pop >= p[3]);
      due.sort((p, q) => (sim.structures.defs.get(p[0])?.cost ?? 0) - (sim.structures.defs.get(q[0])?.cost ?? 0));
      for (const item of due) {
        if (this.place(item[0], b.x + item[1], b.y + item[2])) b.pending.splice(b.pending.indexOf(item), 1);
        else if (sim.structures.check(item[0], b.x + item[1], b.y + item[2])) b.pending.splice(b.pending.indexOf(item), 1);
        else break;
      }
    }

    // New civic blocks as the city reaches them.
    if (pop > 300 && !this.saving) this.tryBlock('civic', 'civic', 1700);

    // Zoning follows demand; only open new land when the zoned land is nearly used up.
    // The military offer: the demo city accepts it, the plain mayor declines.
    if (sim.models.get(PortsModels.State)?.baseOfferPending) this.run(PortsCommands.AnswerBaseOffer, { accept: this.showcase });

    if (demand && zoning && !this.saving) {
      const wants: Array<[BlockKind, number, BlockRole]> = [
        ['r', demand.r(), 'rc'],
        ['c', demand.c(), 'rc'],
        ['i', demand.i(), 'i'],
      ];
      wants.sort((a, b) => b[1] - a[1]);
      let built = 0;
      for (const [kind, value, role] of wants) {
        if (value < 10 || built >= 2) continue;
        if (zoning.vacantTiles(kind as 'r' | 'c' | 'i') > 20) continue;
        if (this.tryBlock(role, kind)) built++;
      }
    }

    // Keep the city solvent: borrow when the cash is gone, repay when flush.
    const budget = sim.queries.tryGet(BudgetQ);
    if (budget) {
      if (this.funds < 300 && budget.debt() < 30000) this.run(BudgetCommands.IssueBond, undefined);
      // Pay bonds back once the treasury is comfortable.
      if (this.months % 12 === 0 && budget.debt() > 0 && this.funds > 16000 + this.reserve) this.repayOne();
    }
  }

  private repayOne(): void {
    const model = this.sim.models.get(BudgetModels.State);
    const bond = model?.bonds[0];
    if (bond) this.run(BudgetCommands.RepayBond, { id: bond.id });
  }

  // ------------------------------------------------------------------ showcase (demo city)

  /**
   * Runs a one-off project when it is due. A due project the city cannot pay for yet puts
   * the mayor in saving mode: no new blocks until it is built.
   */
  private once(id: string, due: boolean, cost: number, fn: () => boolean): void {
    if (this.projects.has(id) || !due) return;
    if (!this.canSpend(cost)) {
      // Big projects are financed with a bond (at most three outstanding).
      const budget = this.sim.queries.tryGet(BudgetQ);
      if (budget && budget.debt() < 30000) this.run(BudgetCommands.IssueBond, undefined);
      if (!this.canSpend(cost)) {
        this.saving = true;
        return;
      }
    }
    if (fn()) {
      this.projects.add(id);
      this.log.push(`${this.sim.clock.label}: project ${id}`);
    } else {
      // A project that cannot be built on this map is skipped for good.
      this.projects.add(id);
      this.log.push(`${this.sim.clock.label}: skipped ${id}`);
    }
  }

  /** Ids of the one-off projects completed so far. */
  get completedProjects(): ReadonlySet<string> {
    return this.projects;
  }

  private line(x0: number, y0: number, x1: number, y1: number): number[] {
    const w = this.sim.world;
    const out: number[] = [];
    const dx = Math.sign(x1 - x0);
    const dy = Math.sign(y1 - y0);
    for (let xx = x0, yy = y0; ; xx += dx, yy += dy) {
      if (w.inBounds(xx, yy)) out.push(w.idx(xx, yy));
      if (xx === x1 && yy === y1) break;
    }
    return out;
  }

  /**
   * One-off projects. The freight rail link and the airport lift the industrial and
   * commercial caps (SPEC 12) and are always built; the rest only for the demo city.
   */
  private projectsFor(pop: number): void {
    const show = this.showcase;
    const sim = this.sim;
    const plan = this.plan;
    const size = sim.world.size;
    const gx1 = plan.x0 + plan.cols * PITCH;
    const midRoadY = plan.y0 + this.seed.row * PITCH;

    this.once('ordinances', show && pop >= 5000, 0, () => {
      this.run(BudgetCommands.SetOrdinance, { key: 'watchGroups', on: true });
      this.run(BudgetCommands.SetOrdinance, { key: 'literacyDrive', on: true });
      this.run(BudgetCommands.SetOrdinance, { key: 'cleanAir', on: true });
      return true;
    });
    // A road to the west map edge: the first neighbour connection.
    this.once('westRoad', show && pop >= 3000, 600, () => this.run(TransportCommands.Build, { kind: 'road', tiles: this.line(plan.x0 - 1, midRoadY, 0, midRoadY) }));
    // A freight and commuter rail line along the east side, from the north edge to the south edge,
    // with a station beside the first utility block (powered across the road from it).
    const railX = gx1 + 3;
    const station = (b: Block): boolean => {
      const sy = b.y + 1;
      if (!this.run(CoreCommands.PlaceStructure, { key: TRANSPORT_DEFS.railStation, x: gx1 + 1, y: sy })) return false;
      this.run(PowerCommands.Line, { tiles: this.line(gx1 - 1, sy, gx1 + 1, sy) });
      return true;
    };
    this.once('rail', pop >= 8000, 4500, () => {
      if (railX >= size - 1) return false;
      if (!this.run(TransportCommands.Build, { kind: 'rail', tiles: this.line(railX, 0, railX, size - 1) })) return false;
      const first = this.at(plan.cols - 1, this.seed.row);
      return first ? station(first) : false;
    });
    const second = this.blocks.find((b) => b.built === 'utility' && Math.abs(b.row - this.seed.row) >= 2);
    this.once('railStation2', this.projects.has('rail') && !!second, 700, () => (second ? station(second) : false));
    // A subway under a row of civic blocks, with a station in each built one (interior tile 4,4
    // is kept free for it and sits next to the block's power line).
    const civicRow = this.blocks.filter((b) => b.role === 'civic' && b.built === 'civic');
    const rowCounts = new Map<number, Block[]>();
    for (const b of civicRow) rowCounts.set(b.row, [...(rowCounts.get(b.row) ?? []), b]);
    const line = [...rowCounts.values()].find((list) => list.length >= 2);
    this.once('subway', show && pop >= 16000 && !sim.lockReason(TRANSPORT_DEFS.subwayStation) && !!line, 7500, () => {
      if (!line) return false;
      const xs = line.map((b) => b.x + 4);
      const y = line[0]!.y + 4;
      if (!this.run(TransportCommands.Build, { kind: 'subway', tiles: this.line(Math.min(...xs), y, Math.max(...xs), y) })) return false;
      let stations = 0;
      for (const b of line) if (this.run(CoreCommands.PlaceStructure, { key: TRANSPORT_DEFS.subwayStation, x: b.x + 4, y })) stations++;
      return stations >= 2;
    });
    // A highway bypass north of the grid, linked to the grid by ramps and running to both edges.
    this.once('highway', show && pop >= 22000, 6500, () => {
      const hy = plan.y0 - 4;
      if (hy < 2) return false;
      if (!this.run(TransportCommands.Build, { kind: 'highway', tiles: this.line(0, hy, size - 1, hy) })) return false;
      for (const col of [1, plan.cols - 3]) {
        const rx = plan.x0 + col * PITCH;
        this.run(TransportCommands.Build, { kind: 'road', tiles: this.line(rx, hy + 2, rx, plan.y0) });
        this.run(TransportCommands.Build, { kind: 'ramp', tiles: this.line(rx, hy + 1, rx, hy + 1) });
      }
      return true;
    });
    const airportSite = this.blocks.find((x) => x.role === 'airport' && !x.built);
    this.once('airport', pop >= 18000 && !sim.lockReason(PORT_DEFS.airport) && !!airportSite && this.neighbours(airportSite).some((n) => n.built), 9500, () => {
      const b = this.blocks.find((x) => x.role === 'airport' && !x.built);
      return b ? this.buildBlock(b, 'airport') : false;
    });
    this.once('taxes', show && pop >= 12000, 0, () => {
      this.run(BudgetCommands.SetTax, { zone: 'c', rate: 8 });
      this.run(BudgetCommands.SetFunding, { dept: 'education', level: 1.1 });
      return true;
    });
    void this.months;
  }
}
