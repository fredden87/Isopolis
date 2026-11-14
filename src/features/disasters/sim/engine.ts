/**
 * The disaster engine (SPEC 23): starting each kind, stepping fires, riots, floods and the
 * moving disasters, emergency units and the monthly rolls. Persistent truth is the four
 * disaster layers, the structures and `state`; the tile sets below are caches rebuilt from
 * the layers on CoreEvents.Rebuild.
 */
import { fail, ok, type CommandResult } from '@core/bus';
import { DIRS4, S_BURNING, S_DISABLED, SURFACE_RUBBLE, WATER_SALT, type Layer, type Structure } from '@core/grid';
import { ANGLE_STEPS, angleOf, cosA, dist, dist2, sinA, wrapAngle, type SimCore } from '@core/sim';
import { CrimeQ } from '@features/crime/contracts';
import { PopulationQ } from '@features/population/contracts';
import { PortsQ } from '@features/ports/contracts';
import { PLANT_KEYS } from '@features/power/contracts';
import { ServicesQ } from '@features/services/contracts';
import { AIR_CRASH, BEAM, CYCLONE, DISASTER_INFO, FIRE, FLOOD, MELTDOWN, MOSSBACK, QUAKE, RIOT, STEPS_PER_MONTH, TORNADO } from '../config';
import { DISASTER_KINDS, DISASTER_LAYERS, DisastersEvents, DisastersModels, type DisasterKind, type DisastersModel } from '../contracts';
import { defaultState, monthlyChance, newActive, randomAllowed, type ActiveDisaster, type ChanceContext, type DisasterState } from './state';

const MOVERS: readonly DisasterKind[] = ['tornado', 'cyclone', 'mossback'];
/** Kinds that live in a layer and merge new outbreaks into the running one. */
const SPREADING: readonly DisasterKind[] = ['fire', 'riot'];

const START_TEXT: Record<DisasterKind, string> = {
  fire: 'Fire! Send fire crews from the Emergency tools.',
  flood: 'Flood warning: the water is rising along the shore.',
  tornado: 'A tornado has touched down!',
  earthquake: 'Earthquake!',
  cyclone: 'A cyclone is sweeping in from the sea!',
  riot: 'Riots have broken out! Send the police.',
  meltdown: 'Reactor meltdown! Radiation is spreading around the plant.',
  beamMisfire: 'The orbital power beam has missed its receiver!',
  airCrash: 'A plane has crashed near the airport!',
  mossback: 'Mossback, the colossal tortoise, is wading ashore!',
};

const END_TEXT: Partial<Record<DisasterKind, string>> = {
  fire: 'The fires are out.',
  flood: 'The flood waters have receded.',
  tornado: 'The tornado has blown itself out.',
  cyclone: 'The cyclone has passed.',
  riot: 'Calm has returned to the streets.',
  mossback: 'Mossback has slipped back beneath the waves.',
};

export class DisasterEngine {
  state: DisasterState = defaultState();
  readonly fire: Layer<Uint8Array>;
  readonly flood: Layer<Uint8Array>;
  readonly radiation: Layer<Uint8Array>;
  readonly riot: Layer<Uint8Array>;
  /** Caches (rebuilt from layers and structures). */
  private burning = new Set<number>();
  private rioting = new Set<number>();
  private flooded = new Set<number>();
  private burningStructures = new Set<number>();
  private floodDisabled = new Set<number>();
  private dirty = true;

  constructor(private readonly sim: SimCore) {
    const world = sim.world;
    this.fire = world.addLayer<Uint8Array>({ id: DISASTER_LAYERS.fire, type: 'u8', sync: true });
    this.flood = world.addLayer<Uint8Array>({ id: DISASTER_LAYERS.flood, type: 'u8', sync: true });
    this.radiation = world.addLayer<Uint8Array>({ id: DISASTER_LAYERS.radiation, type: 'u8', sync: true });
    this.riot = world.addLayer<Uint8Array>({ id: DISASTER_LAYERS.riot, type: 'u8', sync: true });
  }

  // ------------------------------------------------------------------ lifecycle

  reset(): void {
    this.state = defaultState();
    this.burning.clear();
    this.rioting.clear();
    this.flooded.clear();
    this.burningStructures.clear();
    this.floodDisabled.clear();
    this.dirty = true;
  }

  /** Rebuilds the tile and structure caches from the layers (new game, load, undo). */
  rebuild(): void {
    this.burning = nonZero(this.fire.data);
    this.rioting = nonZero(this.riot.data);
    this.flooded = nonZero(this.flood.data);
    this.burningStructures.clear();
    this.floodDisabled.clear();
    for (const s of this.sim.structures.all()) if (s.state & S_BURNING) this.burningStructures.add(s.id);
    for (const i of this.flooded) {
      const s = this.sim.structures.at(i);
      if (s) this.floodDisabled.add(s.id);
    }
    this.dirty = true;
  }

  isActive(kind: DisasterKind): boolean {
    return this.state.active.some((a) => a.kind === kind);
  }
  activeCount(): number {
    return this.state.active.length;
  }

  // ------------------------------------------------------------------ helpers

  private start(kind: DisasterKind, tile: number, init: Partial<ActiveDisaster> = {}, text?: string): ActiveDisaster {
    const a = newActive(this.state.nextId++, kind, tile, init);
    this.state.active.push(a);
    this.sim.events.emit(DisastersEvents.Started, { kind, tile });
    this.sim.notify({ text: text ?? START_TEXT[kind], kind: 'alert', tile });
    this.dirty = true;
    return a;
  }

  private finish(a: ActiveDisaster): void {
    const k = this.state.active.indexOf(a);
    if (k < 0) return;
    this.state.active.splice(k, 1);
    this.sim.events.emit(DisastersEvents.Ended, { kind: a.kind });
    const text = END_TEXT[a.kind];
    if (text) this.sim.notify({ text, kind: 'info', tile: a.tile });
    this.dirty = true;
  }

  private effect(effect: string, tile: number, power: number): void {
    this.sim.events.emit(DisastersEvents.Effect, { effect, tile, power });
  }

  private valid(i: number | undefined): i is number {
    return typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < this.sim.world.tileCount;
  }

  private centre(s: Structure): number {
    return this.sim.world.idx(s.x + Math.floor(s.w / 2), s.y + Math.floor(s.h / 2));
  }

  private sortedStructures(): Structure[] {
    return [...this.sim.structures.all()].sort((a, b) => a.id - b.id);
  }

  private isProtected(s: Structure): boolean {
    return this.sim.structures.defs.get(s.key)?.protected === true;
  }

  /** How readily fire spreads onto tile i (0..100). */
  flammability(i: number): number {
    const world = this.sim.world;
    if (world.isWater(i)) return 0;
    const s = this.sim.structures.at(i);
    if (s) return this.sim.structures.defs.get(s.key)?.flammability ?? FIRE.structureDefault;
    const kind = world.surface.data[i] ?? 0;
    if (kind > SURFACE_RUBBLE) return world.surfaces.get(kind)?.flammability ?? 0;
    if (kind === SURFACE_RUBBLE) return 0;
    return (world.trees.data[i] ?? 0) > 0 ? FIRE.trees : 0;
  }

  /** Destroys what stands on a tile (structure, network, trees). Returns 1 when something was wrecked. */
  destroyTile(i: number): number {
    const world = this.sim.world;
    const s = this.sim.structures.at(i);
    if (s) {
      if (this.isProtected(s)) return 0;
      return this.sim.structures.remove(s.id, 'disaster') ? 1 : 0;
    }
    if ((world.trees.data[i] ?? 0) > 0) world.trees.set(i, 0);
    if ((world.surface.data[i] ?? 0) >= 10) {
      this.sim.clearSurface(i, 'disaster', !world.isWater(i));
      return 1;
    }
    return 0;
  }

  /** Sets tile i on fire (at least intensity v). Returns false for water or off-map tiles. */
  setFire(i: number, v: number): boolean {
    if (!this.valid(i) || this.sim.world.isWater(i)) return false;
    if ((this.fire.data[i] ?? 0) < v) this.fire.set(i, Math.min(255, v));
    this.burning.add(i);
    if (!this.isActive('fire')) this.start('fire', i);
    return true;
  }

  private setRiot(i: number, v: number): void {
    if ((this.riot.data[i] ?? 0) < v) this.riot.set(i, Math.min(255, v));
    this.rioting.add(i);
  }

  private nearUnit(unit: 'fire' | 'police', i: number, radius: number): boolean {
    const world = this.sim.world;
    const x = world.xOf(i);
    const y = world.yOf(i);
    for (const u of this.state.units) {
      if (u.unit !== unit) continue;
      const dx = world.xOf(u.tile) - x;
      const dy = world.yOf(u.tile) - y;
      if (dx * dx + dy * dy <= radius * radius) return true;
    }
    return false;
  }

  private isOccupied(i: number): boolean {
    const s = this.sim.structures.at(i);
    return !!s && (s.pop > 0 || s.jobs > 0);
  }

  /** Water tiles with a dry 4-neighbour. */
  private shoreTiles(): number[] {
    const world = this.sim.world;
    const out: number[] = [];
    for (let i = 0; i < world.tileCount; i++) {
      if (!world.isWater(i)) continue;
      let dry = false;
      world.forNeighbors4(i, (n) => {
        if (!world.isWater(n)) dry = true;
      });
      if (dry) out.push(i);
    }
    return out;
  }

  private nearest(list: readonly number[], to: number, maxDist = Infinity): number {
    const world = this.sim.world;
    const tx = world.xOf(to);
    const ty = world.yOf(to);
    let best = -1;
    let bestD = maxDist * maxDist;
    for (const i of list) {
      const dx = world.xOf(i) - tx;
      const dy = world.yOf(i) - ty;
      const d = dx * dx + dy * dy;
      if (d < bestD || (best < 0 && d <= bestD)) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ triggering

  /** Starts a disaster now (player or random roll). */
  trigger(kind: DisasterKind, tile?: number): CommandResult<{ tile: number }> {
    if (tile !== undefined && !this.valid(tile)) return fail('Outside the city limits');
    if (!SPREADING.includes(kind) && this.isActive(kind)) return fail(`A ${DISASTER_INFO[kind].name.toLowerCase()} is already under way`);
    switch (kind) {
      case 'fire':
        return this.triggerFire(tile);
      case 'flood':
        return this.triggerFlood(tile);
      case 'tornado':
        return this.triggerTornado(tile);
      case 'earthquake':
        return this.triggerQuake(tile);
      case 'cyclone':
        return this.triggerCyclone(tile);
      case 'riot':
        return this.triggerRiot(tile);
      case 'meltdown':
        return this.triggerMeltdown(tile);
      case 'beamMisfire':
        return this.triggerBeam(tile);
      case 'airCrash':
        return this.triggerCrash(tile);
      case 'mossback':
        return this.triggerMossback(tile);
    }
    return fail('Unknown disaster');
  }

  private triggerFire(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    if (tile !== undefined) {
      if (world.isWater(tile)) return fail('Water does not burn');
      this.setFire(tile, FIRE.ignite);
      return ok({ tile });
    }
    const services = this.sim.queries.tryGet(ServicesQ);
    const candidates = this.sortedStructures().filter((s) => this.flammability(this.centre(s)) > 0);
    if (candidates.length === 0) return fail('There is nothing to burn');
    const exposed = candidates.filter((s) => (services ? services.coverage('fire', this.centre(s)) : 0) < 100);
    const s = this.sim.rng.pick(exposed.length > 0 ? exposed : candidates);
    const at = this.centre(s);
    this.setFire(at, FIRE.ignite);
    return ok({ tile: at });
  }

  private startFlood(origin: number, rise: number): ActiveDisaster {
    const level = this.sim.world.waterLevel.data[origin] ?? this.sim.world.seaLevel;
    const hold = this.sim.rng.range(FLOOD.holdMonthsMin, FLOOD.holdMonthsMax) * STEPS_PER_MONTH;
    return this.start('flood', origin, { power: level + rise, phase: 0, last: 0, travel: hold });
  }

  private triggerFlood(tile?: number): CommandResult<{ tile: number }> {
    const shore = this.shoreTiles();
    if (shore.length === 0) return fail('There is no shore to flood');
    let origin = tile !== undefined ? this.nearest(shore, tile, FLOOD.radius) : -1;
    if (origin < 0) origin = this.sim.rng.pick(shore);
    const a = this.startFlood(origin, this.sim.rng.range(1, 2));
    this.raiseFlood(a);
    return ok({ tile: origin });
  }

  private randomLand(): number {
    const world = this.sim.world;
    for (let k = 0; k < 64; k++) {
      const i = this.sim.rng.int(world.tileCount);
      if (!world.isWater(i)) return i;
    }
    return -1;
  }

  private triggerTornado(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    if (tile !== undefined && world.isWater(tile)) return fail('Tornadoes touch down on land');
    const site = tile ?? this.randomLand();
    if (site < 0) return fail('There is no land for a tornado');
    const heading = this.sim.rng.int(ANGLE_STEPS);
    const travel = this.sim.rng.range(TORNADO.minPath, TORNADO.maxPath);
    this.start('tornado', site, { x: world.xOf(site) + 0.5, y: world.yOf(site) + 0.5, heading, travel, last: -1 });
    this.destroyTile(site);
    return ok({ tile: site });
  }

  private triggerQuake(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    const epi = tile ?? this.sim.rng.int(world.tileCount);
    const magnitude = 5 + this.sim.rng.int(31) / 10;
    this.start('earthquake', epi, { power: Math.round(magnitude * 10), travel: QUAKE.shakeSteps }, `Earthquake! Magnitude ${magnitude.toFixed(1)}.`);
    this.effect('quake', epi, magnitude);
    this.applyQuake(epi, magnitude);
    return ok({ tile: epi });
  }

  /** Destroys a share of buildings (more near the epicentre), breaks networks and starts fires. */
  applyQuake(epi: number, magnitude: number): void {
    const world = this.sim.world;
    const rng = this.sim.rng;
    const ex = world.xOf(epi) + 0.5;
    const ey = world.yOf(epi) + 0.5;
    const share = (magnitude - 4.5) * 0.06;
    const reach = world.size * 0.75;
    const falloff = (x: number, y: number): number => Math.max(0.2, 1 - dist(x - ex, y - ey) / reach);
    for (const s of this.sortedStructures()) {
      if (this.isProtected(s)) continue;
      const p = Math.min(0.9, share * 1.6 * falloff(s.x + s.w / 2, s.y + s.h / 2));
      if (!rng.chance(p)) continue;
      const spot = world.idx(s.x + rng.int(s.w), s.y + rng.int(s.h));
      this.sim.structures.remove(s.id, 'disaster');
      if (rng.chance(QUAKE.fireChance)) this.setFire(spot, FIRE.ignite);
    }
    for (let i = 0; i < world.tileCount; i++) {
      if ((world.surface.data[i] ?? 0) < 10) continue;
      const p = share * QUAKE.networkShare * falloff(world.xOf(i) + 0.5, world.yOf(i) + 0.5);
      if (rng.chance(p)) this.sim.clearSurface(i, 'disaster', !world.isWater(i));
    }
  }

  private triggerCyclone(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    const size = world.size;
    const edge: number[] = [];
    const anySalt: number[] = [];
    for (let i = 0; i < world.tileCount; i++) {
      if ((world.water.data[i] ?? 0) !== WATER_SALT) continue;
      anySalt.push(i);
      const x = world.xOf(i);
      const y = world.yOf(i);
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) edge.push(i);
    }
    if (anySalt.length === 0) return fail('A cyclone needs an open sea');
    const from = this.sim.rng.pick(edge.length > 0 ? edge : anySalt);
    const tx = tile !== undefined ? world.xOf(tile) + 0.5 : size / 2;
    const ty = tile !== undefined ? world.yOf(tile) + 0.5 : size / 2;
    const x = world.xOf(from) + 0.5;
    const y = world.yOf(from) + 0.5;
    const heading = wrapAngle(angleOf(tx - x, ty - y) + Math.round((this.sim.rng.next() - 0.5) * CYCLONE.aimSpread));
    this.start('cyclone', from, { x, y, heading, travel: size * 1.5, phase: 0, ox: world.xOf(from), oy: world.yOf(from), last: -1 });
    return ok({ tile: from });
  }

  private triggerRiot(tile?: number): CommandResult<{ tile: number }> {
    let s: Structure | undefined;
    if (tile !== undefined) {
      s = this.sim.structures.at(tile);
      if (!s || s.pop <= 0) return fail('Riots need a building where people live');
    } else {
      const homes = this.sortedStructures().filter((x) => x.pop > 0);
      if (homes.length === 0) return fail('There is nobody here to riot');
      const crime = this.sim.queries.tryGet(CrimeQ);
      if (crime) {
        let best = -1;
        for (const h of homes) {
          const c = crime.at(this.centre(h));
          if (c > best) {
            best = c;
            s = h;
          }
        }
      } else {
        s = this.sim.rng.pick(homes);
      }
    }
    if (!s) return fail('There is nobody here to riot');
    const world = this.sim.world;
    for (let y = s.y; y < s.y + s.h; y++) for (let x = s.x; x < s.x + s.w; x++) this.setRiot(world.idx(x, y), RIOT.ignite);
    const at = this.centre(s);
    const running = this.state.active.find((a) => a.kind === 'riot');
    if (running) running.age = 0;
    else this.start('riot', at);
    return ok({ tile: at });
  }

  private pickStructure(key: string, tile?: number): Structure | undefined {
    const list = this.sim.structures.ofKey(key).sort((a, b) => a.id - b.id);
    if (list.length === 0) return undefined;
    if (tile !== undefined) {
      const at = this.sim.structures.at(tile);
      if (at && at.key === key) return at;
    }
    return this.sim.rng.pick(list);
  }

  private triggerMeltdown(tile?: number): CommandResult<{ tile: number }> {
    const plant = this.pickStructure(PLANT_KEYS.nuclear, tile);
    if (!plant) return fail('There is no nuclear power plant');
    const at = this.centre(plant);
    this.start('meltdown', at, { travel: MELTDOWN.steps });
    this.applyMeltdown(plant);
    return ok({ tile: at });
  }

  /** Destroys the plant, sets the site on fire and contaminates a radius of 10 tiles. */
  applyMeltdown(plant: Structure): void {
    const world = this.sim.world;
    const rng = this.sim.rng;
    const cx = plant.x + plant.w / 2;
    const cy = plant.y + plant.h / 2;
    const footprint: number[] = [];
    for (let y = plant.y; y < plant.y + plant.h; y++) for (let x = plant.x; x < plant.x + plant.w; x++) footprint.push(world.idx(x, y));
    this.sim.structures.remove(plant.id, 'disaster');
    for (const t of footprint) this.setFire(t, 220);
    for (let k = 0; k < MELTDOWN.fires; k++) {
      const x = Math.floor(cx + rng.range(-4, 4));
      const y = Math.floor(cy + rng.range(-4, 4));
      if (world.inBounds(x, y)) this.setFire(world.idx(x, y), FIRE.ignite);
    }
    const r = MELTDOWN.radius;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (!world.inBounds(x, y)) continue;
        const d2 = dist2(x + 0.5 - cx, y + 0.5 - cy);
        if (d2 > r * r) continue;
        const d = Math.sqrt(d2);
        const v = Math.round(255 * (1 - d / (r + 1)));
        const i = world.idx(x, y);
        if (v > (this.radiation.data[i] ?? 0)) this.radiation.set(i, v);
      }
    }
    this.effect('explosion', world.idx(Math.floor(cx), Math.floor(cy)), 6);
  }

  private triggerBeam(tile?: number): CommandResult<{ tile: number }> {
    const rcv = this.pickStructure(PLANT_KEYS.orbital, tile);
    if (!rcv) return fail('There is no orbital beam receiver');
    const at = this.centre(rcv);
    this.start('beamMisfire', at, { travel: BEAM.steps });
    this.applyBeam(rcv, this.sim.rng.int(4));
    return ok({ tile: at });
  }

  /** Scorches a straight line of 12 tiles leading away from the receiver in direction `dir` (N, E, S, W). */
  applyBeam(rcv: Structure, dir: number): number[] {
    const world = this.sim.world;
    const midX = rcv.x + Math.floor(rcv.w / 2);
    const midY = rcv.y + Math.floor(rcv.h / 2);
    const [dx, dy] = DIRS4[((dir % 4) + 4) % 4]!;
    let x = dir === 1 ? rcv.x + rcv.w : dir === 3 ? rcv.x - 1 : midX;
    let y = dir === 2 ? rcv.y + rcv.h : dir === 0 ? rcv.y - 1 : midY;
    const line: number[] = [];
    for (let k = 0; k < BEAM.length && world.inBounds(x, y); k++) {
      const t = world.idx(x, y);
      line.push(t);
      this.destroyTile(t);
      this.setFire(t, 200);
      this.effect('scorch', t, k);
      x += dx;
      y += dy;
    }
    if (line.length > 0) this.effect('explosion', line[0]!, 3);
    return line;
  }

  private triggerCrash(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    const airport = this.sim.queries.tryGet(PortsQ)?.airportTile() ?? -1;
    if (!this.valid(airport)) return fail('There is no working airport');
    const ax = world.xOf(airport);
    const ay = world.yOf(airport);
    let site = -1;
    if (tile !== undefined && dist2(world.xOf(tile) - ax, world.yOf(tile) - ay) <= AIR_CRASH.range * AIR_CRASH.range) site = tile;
    for (let k = 0; k < 40 && site < 0; k++) {
      const x = ax + this.sim.rng.range(-AIR_CRASH.range, AIR_CRASH.range);
      const y = ay + this.sim.rng.range(-AIR_CRASH.range, AIR_CRASH.range);
      if (world.inBounds(x, y) && dist2(x - ax, y - ay) <= AIR_CRASH.range * AIR_CRASH.range) site = world.idx(x, y);
    }
    if (site < 0) site = airport;
    this.start('airCrash', site, { travel: AIR_CRASH.steps });
    this.applyCrash(site);
    return ok({ tile: site });
  }

  /** Explosion and fire in the 3x3 around the crash site. */
  applyCrash(site: number): void {
    const world = this.sim.world;
    this.effect('crash', site, 5);
    const sx = world.xOf(site);
    const sy = world.yOf(site);
    for (let y = sy - 1; y <= sy + 1; y++) {
      for (let x = sx - 1; x <= sx + 1; x++) {
        if (!world.inBounds(x, y)) continue;
        const t = world.idx(x, y);
        this.destroyTile(t);
        this.setFire(t, 200);
      }
    }
  }

  private triggerMossback(tile?: number): CommandResult<{ tile: number }> {
    const world = this.sim.world;
    const shore = this.shoreTiles();
    if (shore.length === 0) return fail('Mossback needs water to come from');
    let tx = world.size / 2;
    let ty = world.size / 2;
    if (tile !== undefined) {
      tx = world.xOf(tile) + 0.5;
      ty = world.yOf(tile) + 0.5;
    } else if (this.sim.structures.count > 0) {
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const s of this.sim.structures.all()) {
        sx += s.x + s.w / 2;
        sy += s.y + s.h / 2;
        n++;
      }
      tx = sx / n;
      ty = sy / n;
    }
    const from = tile !== undefined ? this.nearest(shore, tile) : this.sim.rng.pick(shore);
    const x = world.xOf(from) + 0.5;
    const y = world.yOf(from) + 0.5;
    const heading = angleOf(tx - x, ty - y);
    const travel = this.sim.rng.range(MOSSBACK.minPath, MOSSBACK.maxPath);
    this.start('mossback', from, { x, y, heading, travel, phase: 0, ox: world.xOf(from), oy: world.yOf(from), last: -1 });
    return ok({ tile: from });
  }

  // ------------------------------------------------------------------ stepping

  /** One disaster step (every 2 ticks). */
  step(): void {
    for (const a of [...this.state.active]) {
      a.age++;
      switch (a.kind) {
        case 'tornado':
          this.stepTornado(a);
          break;
        case 'cyclone':
          this.stepCyclone(a);
          break;
        case 'mossback':
          this.stepMossback(a);
          break;
        case 'flood':
          this.stepFlood(a);
          break;
        case 'fire':
        case 'riot':
          break;
        default:
          a.travel--;
          if (a.travel <= 0) this.finish(a);
      }
    }
    this.stepFire();
    this.stepRiot();
    this.syncFlood();
    for (const kind of SPREADING) {
      const a = this.state.active.find((x) => x.kind === kind);
      const empty = kind === 'fire' ? this.burning.size === 0 : this.rioting.size === 0;
      if (a && empty) this.finish(a);
    }
    if (this.state.active.length === 0 && this.state.units.length > 0) {
      this.state.units = [];
      this.dirty = true;
    }
    if (this.dirty || this.state.active.length > 0) this.publish();
  }

  private stepTornado(a: ActiveDisaster): void {
    const world = this.sim.world;
    const rng = this.sim.rng;
    a.heading = wrapAngle(a.heading + Math.round((rng.next() - 0.5) * TORNADO.wobble));
    a.x += cosA(a.heading) * TORNADO.speed;
    a.y += sinA(a.heading) * TORNADO.speed;
    a.travel -= TORNADO.speed;
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    if (!world.inBounds(tx, ty) || a.travel <= 0) {
      this.finish(a);
      return;
    }
    const t = world.idx(tx, ty);
    if (t === a.last) return;
    a.last = t;
    this.destroyTile(t);
    if (rng.chance(0.5)) {
      const [dx, dy] = DIRS4[rng.int(4)]!;
      if (world.inBounds(tx + dx, ty + dy)) this.destroyTile(world.idx(tx + dx, ty + dy));
    }
  }

  private stepCyclone(a: ActiveDisaster): void {
    const world = this.sim.world;
    const rng = this.sim.rng;
    a.heading = wrapAngle(a.heading + Math.round((rng.next() - 0.5) * CYCLONE.wobble));
    a.x += cosA(a.heading) * CYCLONE.speed;
    a.y += sinA(a.heading) * CYCLONE.speed;
    a.travel -= CYCLONE.speed;
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    if (!world.inBounds(tx, ty) || a.travel <= 0) {
      this.finish(a);
      return;
    }
    const t = world.idx(tx, ty);
    if (t === a.last) return;
    a.last = t;
    if (world.isWater(t)) {
      if (a.phase === 0) {
        a.ox = tx;
        a.oy = ty;
      }
    } else if (a.phase === 0) {
      a.phase = 1;
      const landfall = world.idx(a.ox, a.oy);
      if (!this.isActive('flood') && world.isWater(landfall)) {
        const f = this.startFlood(landfall, 2);
        this.raiseFlood(f);
      }
    }
    for (let y = ty - 1; y <= ty + 1; y++) {
      for (let x = tx - 1; x <= tx + 1; x++) {
        if (world.inBounds(x, y) && rng.chance(CYCLONE.damage)) this.destroyTile(world.idx(x, y));
      }
    }
  }

  private stepMossback(a: ActiveDisaster): void {
    const world = this.sim.world;
    const rng = this.sim.rng;
    if (a.age > MOSSBACK.maxAge) {
      this.finish(a);
      return;
    }
    if (a.phase === 2) a.heading = angleOf(a.ox + 0.5 - a.x, a.oy + 0.5 - a.y);
    else a.heading = wrapAngle(a.heading + Math.round((rng.next() - 0.5) * MOSSBACK.wobble));
    a.x += cosA(a.heading) * MOSSBACK.speed;
    a.y += sinA(a.heading) * MOSSBACK.speed;
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    if (!world.inBounds(tx, ty)) {
      this.finish(a);
      return;
    }
    const t = world.idx(tx, ty);
    const wet = world.isWater(t);
    if (a.phase === 0) {
      if (!wet) a.phase = 1;
      else return;
    }
    if (a.phase === 2 && wet) {
      this.finish(a);
      return;
    }
    if (t === a.last) return;
    a.last = t;
    for (let y = ty - 1; y <= ty + 1; y++) {
      for (let x = tx - 1; x <= tx + 1; x++) if (world.inBounds(x, y)) this.destroyTile(world.idx(x, y));
    }
    if (a.phase === 1) {
      a.travel -= 1;
      if (a.travel <= 0) a.phase = 2;
    }
  }

  private stepFlood(a: ActiveDisaster): void {
    if (a.phase === 0) {
      a.last++;
      this.raiseFlood(a);
      if (a.last >= FLOOD.radius) a.phase = 1;
    } else if (a.phase === 1) {
      a.travel--;
      if (a.travel <= 0) {
        a.phase = 2;
        a.travel = 0;
      }
    } else {
      a.travel++;
      if (a.travel % FLOOD.recedeEvery === 0) {
        for (const i of [...this.flooded].sort((p, q) => p - q)) {
          const v = (this.flood.data[i] ?? 0) - 1;
          this.flood.set(i, Math.max(0, v));
          if (v <= 0) this.flooded.delete(i);
        }
      }
      if (this.flooded.size === 0) this.finish(a);
    }
  }

  /** Floods dry low tiles next to water within the current reach of the rising water. */
  raiseFlood(a: ActiveDisaster): void {
    const world = this.sim.world;
    const size = world.size;
    const ox = world.xOf(a.tile);
    const oy = world.yOf(a.tile);
    const r = FLOOD.radius;
    const x0 = Math.max(0, ox - r);
    const y0 = Math.max(0, oy - r);
    const x1 = Math.min(size - 1, ox + r);
    const y1 = Math.min(size - 1, oy + r);
    const w = x1 - x0 + 1;
    const dist = new Int16Array(w * (y1 - y0 + 1)).fill(-1);
    const surface = a.power;
    const low = (i: number): boolean => !world.isWater(i) && world.tileMinH(i) < surface;
    const queue: number[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * size + x;
        if (!low(i)) continue;
        let wet = false;
        world.forNeighbors4(i, (n) => {
          if (world.isWater(n)) wet = true;
        });
        if (!wet) continue;
        dist[(y - y0) * w + (x - x0)] = 0;
        queue.push(i);
      }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!;
      const d = dist[(world.yOf(i) - y0) * w + (world.xOf(i) - x0)]!;
      if (d >= a.last) continue;
      world.forNeighbors4(i, (n) => {
        const nx = world.xOf(n);
        const ny = world.yOf(n);
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) return;
        const k = (ny - y0) * w + (nx - x0);
        if (dist[k] !== -1 || !low(n)) return;
        dist[k] = d + 1;
        queue.push(n);
      });
    }
    for (const i of queue) {
      const depth = Math.max(1, Math.min(FLOOD.maxDepth, surface - world.tileMinH(i)));
      if (depth > (this.flood.data[i] ?? 0)) this.flood.set(i, depth);
      this.flooded.add(i);
    }
  }

  /** Flooded structures stop working (S_DISABLED) until the water is gone. */
  private syncFlood(): void {
    if (this.flooded.size === 0 && this.floodDisabled.size === 0) return;
    const now = new Set<number>();
    for (const i of this.flooded) {
      const s = this.sim.structures.at(i);
      if (s) now.add(s.id);
    }
    for (const id of [...now].sort((a, b) => a - b)) {
      const s = this.sim.structures.get(id);
      if (!s) continue;
      this.sim.structures.setFlag(s, S_DISABLED, true);
      this.floodDisabled.add(id);
    }
    for (const id of [...this.floodDisabled]) {
      if (now.has(id)) continue;
      const s = this.sim.structures.get(id);
      if (s) this.sim.structures.setFlag(s, S_DISABLED, false);
      this.floodDisabled.delete(id);
    }
  }

  private stepFire(): void {
    const sim = this.sim;
    const world = sim.world;
    const rng = sim.rng;
    if (this.burning.size === 0) {
      this.coolStructures(new Map());
      return;
    }
    const services = sim.queries.tryGet(ServicesQ);
    const cover = (i: number): number => (services ? services.coverage('fire', i) : 0);
    const data = this.fire.data;
    const flood = this.flood.data;
    const trees = world.trees.data;
    const list = [...this.burning].sort((a, b) => a - b);
    const next: number[] = [];
    const ignite: number[] = [];
    const igniteSet = new Set<number>();
    const heat = new Map<number, number>();
    for (const i of list) {
      let v = data[i] ?? 0;
      if (v === 0) {
        next.push(i, 0);
        continue;
      }
      const c = cover(i);
      let suppress = Math.floor((c * c) / FIRE.coverageDiv);
      if (this.nearUnit('fire', i, FIRE.unitRadius)) suppress += FIRE.unitPower;
      const s = sim.structures.at(i);
      const kind = world.surface.data[i] ?? 0;
      const surfaceFuel = !s && kind > SURFACE_RUBBLE && (world.surfaces.get(kind)?.flammability ?? 0) > 0;
      const fuel = !!s || (trees[i] ?? 0) > 0 || surfaceFuel;
      v += fuel ? FIRE.grow : -FIRE.burnOut;
      v -= suppress;
      if ((flood[i] ?? 0) > 0) v = 0;
      v = Math.max(0, Math.min(255, v));
      next.push(i, v);
      if (v === 0) continue;
      world.forNeighbors4(i, (n) => {
        if ((data[n] ?? 0) !== 0 || igniteSet.has(n)) return;
        const flam = this.flammability(n);
        if (flam <= 0) return;
        const p = FIRE.spread * (flam / 100) * (1 - (cover(n) / 255) * FIRE.coverageShield);
        if (p > 0 && rng.chance(p)) {
          ignite.push(n);
          igniteSet.add(n);
        }
      });
      if (s) heat.set(s.id, Math.max(heat.get(s.id) ?? 0, v));
      const t = trees[i] ?? 0;
      if (t > 0 && v > 120 && rng.chance(0.25)) world.trees.set(i, t - 1);
      if (surfaceFuel && v >= FIRE.surfaceBurn) sim.clearSurface(i, 'fire');
    }
    for (let k = 0; k < next.length; k += 2) {
      const i = next[k]!;
      const v = next[k + 1]!;
      this.fire.set(i, v);
      if (v === 0) this.burning.delete(i);
    }
    for (const n of ignite) {
      if ((data[n] ?? 0) === 0) {
        this.fire.set(n, FIRE.spreadIgnite);
        this.burning.add(n);
      }
    }
    this.coolStructures(heat);
  }

  /** Applies fire damage to burning structures and clears S_BURNING on the ones that are out. */
  private coolStructures(heat: Map<number, number>): void {
    const sim = this.sim;
    for (const id of [...heat.keys()].sort((a, b) => a - b)) {
      const s = sim.structures.get(id);
      if (!s) continue;
      sim.structures.setFlag(s, S_BURNING, true);
      s.hp = Math.max(0, s.hp - (FIRE.damageBase + Math.floor((heat.get(id) ?? 0) / 64)));
      sim.structures.touch(s);
      if (s.hp <= 0) {
        sim.structures.remove(id, 'fire');
        this.burningStructures.delete(id);
      } else {
        this.burningStructures.add(id);
      }
    }
    for (const id of [...this.burningStructures]) {
      if (heat.has(id)) continue;
      const s = sim.structures.get(id);
      if (s) sim.structures.setFlag(s, S_BURNING, false);
      this.burningStructures.delete(id);
    }
  }

  private stepRiot(): void {
    if (this.rioting.size === 0) return;
    const sim = this.sim;
    const rng = sim.rng;
    const world = sim.world;
    const services = sim.queries.tryGet(ServicesQ);
    const police = (i: number): number => (services ? services.coverage('police', i) : 0);
    const running = this.state.active.find((a) => a.kind === 'riot');
    const anger = running ? RIOT.anger - Math.floor(running.age / RIOT.angerFade) : -RIOT.empty;
    const data = this.riot.data;
    const list = [...this.rioting].sort((a, b) => a - b);
    const next: number[] = [];
    const spread: number[] = [];
    const spreadSet = new Set<number>();
    const damaged = new Set<number>();
    for (const i of list) {
      let v = data[i] ?? 0;
      const pc = police(i);
      let suppress = Math.floor((pc * pc) / RIOT.coverageDiv);
      if (this.nearUnit('police', i, RIOT.unitRadius)) suppress += RIOT.unitPower;
      const occupied = this.isOccupied(i);
      v += occupied ? anger : -RIOT.empty;
      v -= suppress;
      v = Math.max(0, Math.min(255, v));
      next.push(i, v);
      if (v === 0) continue;
      if (occupied && anger > 0) {
        world.forNeighbors4(i, (n) => {
          if ((data[n] ?? 0) !== 0 || spreadSet.has(n) || !this.isOccupied(n)) return;
          const p = RIOT.spread * (1 - (police(n) / 255) * RIOT.coverageShield);
          if (rng.chance(p)) {
            spread.push(n);
            spreadSet.add(n);
          }
        });
      }
      const s = sim.structures.at(i);
      if (s && rng.chance(v / 512)) damaged.add(s.id);
      if (rng.chance((RIOT.arson * v) / 255)) this.setFire(i, FIRE.spreadIgnite);
    }
    for (let k = 0; k < next.length; k += 2) {
      const i = next[k]!;
      const v = next[k + 1]!;
      this.riot.set(i, v);
      if (v === 0) this.rioting.delete(i);
    }
    for (const n of spread) this.setRiot(n, RIOT.ignite);
    for (const id of [...damaged].sort((a, b) => a - b)) {
      const s = sim.structures.get(id);
      if (!s) continue;
      s.hp = Math.max(0, s.hp - 1);
      sim.structures.touch(s);
      if (s.hp <= 0) sim.structures.remove(id, 'disaster');
    }
  }

  // ------------------------------------------------------------------ monthly

  /** Monthly: flood losses, radiation decay, unit limits and the random rolls. */
  monthly(): void {
    const sim = this.sim;
    for (const id of [...this.floodDisabled].sort((a, b) => a - b)) {
      if (!sim.rng.chance(FLOOD.monthlyLoss)) continue;
      if (sim.structures.remove(id, 'disaster')) this.floodDisabled.delete(id);
    }
    this.decayRadiation();
    this.trimUnits();
    this.rollRandom();
    this.publish();
  }

  /** SPEC 23: contamination fades by one every other month (about 40 years from full strength). */
  decayRadiation(): void {
    const data = this.radiation.data;
    const parity = this.sim.clock.monthIndex & 1;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] ?? 0;
      if (v > 0 && (i & 1) === parity) this.radiation.set(i, v - 1);
    }
  }

  private available(unit: 'fire' | 'police'): number {
    return this.sim.queries.tryGet(ServicesQ)?.stationCount(unit) ?? 0;
  }

  private trimUnits(): void {
    for (const unit of ['fire', 'police'] as const) {
      const max = this.available(unit);
      let mine = this.state.units.filter((u) => u.unit === unit).length;
      while (mine > max) {
        const k = this.state.units.findIndex((u) => u.unit === unit);
        this.state.units.splice(k, 1);
        mine--;
        this.dirty = true;
      }
    }
  }

  /** Builds the facts the random rolls depend on. */
  chanceContext(): ChanceContext {
    const sim = this.sim;
    const world = sim.world;
    const services = sim.queries.tryGet(ServicesQ);
    const population = sim.queries.tryGet(PopulationQ);
    let shore = false;
    let sea = false;
    let water = false;
    for (let i = 0; i < world.tileCount && !(shore && sea); i++) {
      if (!world.isWater(i)) continue;
      water = true;
      if ((world.water.data[i] ?? 0) === WATER_SALT) sea = true;
      if (!shore) {
        world.forNeighbors4(i, (n) => {
          if (!world.isWater(n)) shore = true;
        });
      }
    }
    let flammable = false;
    let residents = false;
    for (const s of sim.structures.all()) {
      if (s.pop > 0) residents = true;
      if (!flammable && (sim.structures.defs.get(s.key)?.flammability ?? FIRE.structureDefault) > 0) flammable = true;
      if (flammable && residents) break;
    }
    return {
      fireCoverage: services ? services.cityCoverage('fire') : 0,
      avgCrime: sim.queries.tryGet(CrimeQ)?.average() ?? 0,
      unemployment: population ? population.unemployment() : 0,
      month: sim.clock.month,
      nuclearPlants: sim.structures.ofKey(PLANT_KEYS.nuclear).length,
      orbitalReceivers: sim.structures.ofKey(PLANT_KEYS.orbital).length,
      airport: (sim.queries.tryGet(PortsQ)?.airportTile() ?? -1) >= 0,
      shore,
      sea,
      water,
      residents,
      flammable,
    };
  }

  private rollRandom(): void {
    const sim = this.sim;
    const population = sim.queries.tryGet(PopulationQ)?.total() ?? 0;
    if (!randomAllowed(this.state.enabled, sim.clock.monthIndex, population)) return;
    const ctx = this.chanceContext();
    for (const kind of DISASTER_KINDS) {
      if (!this.state.kinds[kind]) continue;
      if (!SPREADING.includes(kind) && this.isActive(kind)) continue;
      const p = monthlyChance(kind, ctx, sim.city.difficulty);
      if (p > 0 && sim.rng.chance(p)) this.trigger(kind);
    }
  }

  // ------------------------------------------------------------------ commands

  setEnabled(kind: DisasterKind | 'all', on: boolean): CommandResult<void> {
    if (kind === 'all') this.state.enabled = on;
    else if ((DISASTER_KINDS as readonly string[]).includes(kind)) this.state.kinds[kind] = on;
    else return fail('Unknown disaster');
    this.publish();
    return ok();
  }

  dispatch(unit: 'fire' | 'police', tile: number): CommandResult<{ units: number }> {
    if (unit !== 'fire' && unit !== 'police') return fail('Unknown emergency unit');
    if (!this.valid(tile)) return fail('Outside the city limits');
    if (this.state.active.length === 0) return fail('There is no emergency to respond to');
    const max = this.available(unit);
    if (max <= 0) return fail(unit === 'fire' ? 'Build a working fire station first' : 'Build a working police station first');
    const units = this.state.units;
    if (units.filter((u) => u.unit === unit).length >= max) {
      units.splice(
        units.findIndex((u) => u.unit === unit),
        1,
      );
    }
    units.push({ unit, tile, since: this.sim.clock.tick });
    this.publish();
    return ok({ units: units.filter((u) => u.unit === unit).length });
  }

  // ------------------------------------------------------------------ read model

  model(): DisastersModel {
    const s = this.state;
    const kinds = {} as Record<DisasterKind, boolean>;
    for (const k of DISASTER_KINDS) kinds[k] = s.kinds[k];
    return {
      enabled: s.enabled,
      kinds,
      active: s.active.map((a) => a.kind),
      actors: s.active.filter((a) => MOVERS.includes(a.kind)).map((a) => ({ kind: a.kind, x: a.x, y: a.y, heading: (a.heading * 2 * Math.PI) / ANGLE_STEPS })),
      units: s.units.map((u) => ({ unit: u.unit, tile: u.tile })),
      available: { fire: this.available('fire'), police: this.available('police') },
    };
  }

  publish(): void {
    this.dirty = false;
    this.sim.models.set(DisastersModels.State, this.model());
  }

  /** Tile hazards for the query tool. */
  inspect(i: number, rows: Array<{ group: string; label: string; value: string }>): void {
    const fire = this.fire.data[i] ?? 0;
    const flood = this.flood.data[i] ?? 0;
    const rad = this.radiation.data[i] ?? 0;
    const riot = this.riot.data[i] ?? 0;
    if (fire > 0) rows.push({ group: 'Hazards', label: 'Fire', value: fire > 180 ? 'Raging' : fire > 90 ? 'Burning' : 'Smouldering' });
    if (flood > 0) rows.push({ group: 'Hazards', label: 'Flood', value: `${flood * 5} m of water` });
    if (rad > 0) rows.push({ group: 'Hazards', label: 'Radiation', value: `${Math.round((rad / 255) * 100)}% (nothing grows)` });
    if (riot > 0) rows.push({ group: 'Hazards', label: 'Unrest', value: riot > 150 ? 'Violent riot' : 'Rioting' });
  }

  /** Hooks into structure removal: forget cached ids. */
  forget(id: number): void {
    this.burningStructures.delete(id);
    this.floodDisabled.delete(id);
  }
}

function nonZero(data: Uint8Array): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < data.length; i++) if ((data[i] ?? 0) !== 0) out.add(i);
  return out;
}
