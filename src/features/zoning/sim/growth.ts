/**
 * Zone growth, upgrade, decay, abandonment and collapse (SPEC 11.2-11.3).
 * The map is visited in GROWTH_BANDS row bands, one band every GROWTH_EVERY ticks,
 * so each zoned tile and each zone building is visited once per month.
 */
import {
  SURFACE_NONE,
  SURFACE_RUBBLE,
  SURFACE_STRUCTURE,
  S_ABANDONED,
  S_BURNING,
  S_CONSTRUCTING,
  S_NO_ACCESS,
  type Layer,
  type Structure,
} from '@core/grid';
import type { InspectRow, SimCore } from '@core/sim';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { DemandQ } from '@features/demand/contracts';
import { DISASTER_LAYERS, DisastersQ } from '@features/disasters/contracts';
import { LandValueQ } from '@features/land-value/contracts';
import { PollutionQ } from '@features/pollution/contracts';
import { PORT_DEFS } from '@features/ports/contracts';
import { PowerQ } from '@features/power/contracts';
import {
  SURFACE_CROSSING,
  SURFACE_HIGHWAY,
  SURFACE_RAIL,
  SURFACE_RAMP,
  TRANSPORT_DEFS,
  TransportQ,
} from '@features/transport/contracts';
import { WaterQ } from '@features/water/contracts';
import { ZONE_DEFS, zoneClass, zoneIsDense, type ZoneClass } from '../contracts';
import {
  CAPACITY,
  CLASS_NAMES,
  COLLAPSE_MONTHS,
  CONSTRUCTION_MONTHS,
  DECAY_CHANCE,
  DECAY_DESIRABILITY,
  GROWTH_BANDS,
  INDUSTRY_LINK_RADIUS,
  LIGHT_MAX_STAGE,
  MAX_STAGE,
  OCCUPANCY_STEP,
  RECOVER_DEMAND,
  RUBBLE_CLEAR_MONTHS,
  STAGE_FOOTPRINT,
  STAGE_NAMES,
  START_CHANCE,
  START_MIN_DEMAND,
  UPGRADE_CHANCE,
  UPGRADE_MIN_DEMAND,
  VARIANTS,
  ZONE_LABELS,
  classOfKey,
  eraOf,
  packVariant,
  unpackVariant,
  wealthTier,
} from '../config';
import { chebyshevDistance, decayCause, desirability, occupants, upgradeBlocker, utilityDraw } from './rules';
import { newBuildingState, type BuildingState, type BuildingStates } from './state';

/** Other slices' values for one growth step, resolved lazily with neutral fallbacks. */
export interface ZoneEnv {
  demand: Record<ZoneClass, number>;
  isPowered(i: number): boolean;
  isWatered(i: number): boolean;
  hasAccess(i: number): boolean;
  traffic(i: number): number;
  commute(i: number): number;
  landValue(i: number): number;
  pollution(i: number): number;
  crime(i: number): number;
  radiation(i: number): number;
  burning(i: number): boolean;
  flooded(i: number): boolean;
  powerMod: number;
  waterMod: number;
}

/** Land value assumed when the land-value slice is not registered. */
const NEUTRAL_LAND_VALUE = 100;

export function resolveEnv(sim: SimCore): ZoneEnv {
  const q = sim.queries;
  const demand = q.tryGet(DemandQ);
  const power = q.tryGet(PowerQ);
  const water = q.tryGet(WaterQ);
  const transport = q.tryGet(TransportQ);
  const lv = q.tryGet(LandValueQ);
  const pollution = q.tryGet(PollutionQ);
  const crime = q.tryGet(CrimeQ);
  const disasters = q.tryGet(DisastersQ);
  const budget = q.tryGet(BudgetQ);
  const flood = sim.world.hasLayer(DISASTER_LAYERS.flood) ? sim.world.layer(DISASTER_LAYERS.flood) : null;
  return {
    demand: { r: demand ? demand.r() : 0, c: demand ? demand.c() : 0, i: demand ? demand.i() : 0 },
    isPowered: power ? (i) => power.isPowered(i) : () => true,
    isWatered: water ? (i) => water.isWatered(i) : () => true,
    hasAccess: transport ? (i) => transport.hasAccess(i) : () => true,
    traffic: transport ? (i) => transport.trafficAt(i) : () => 0,
    commute: transport ? (i) => transport.commuteScore(i) : () => 1,
    landValue: lv ? (i) => lv.at(i) : () => NEUTRAL_LAND_VALUE,
    pollution: pollution ? (i) => pollution.at(i) : () => 0,
    crime: crime ? (i) => crime.at(i) : () => 0,
    radiation: disasters ? (i) => disasters.radiationAt(i) : () => 0,
    burning: disasters ? (i) => disasters.isBurning(i) : () => false,
    flooded: flood ? (i) => (flood.data[i] ?? 0) > 0 : () => false,
    powerMod: budget ? budget.modifier('powerUse') : 1,
    waterMod: budget ? budget.modifier('waterUse') : 1,
  };
}

interface Site {
  x: number;
  y: number;
  size: number;
  ids: number[];
}

/** Counts gathered while visiting, used for advice notices. */
export interface GrowthTally {
  waitingPower: number;
  waitingAccess: number;
}

export class ZoneGrowth {
  /** Chebyshev distance to the nearest rail, highway, ramp, crossing, rail station or seaport (capped). */
  private freight = new Uint8Array(0);
  private freightMonth = -1;
  readonly tally: GrowthTally = { waitingPower: 0, waitingAccess: 0 };
  /** Set whenever the zone layer or zone buildings change (ZoningQ counts are recomputed lazily). */
  onZonesChanged: () => void = () => undefined;

  constructor(
    private readonly sim: SimCore,
    private readonly zone: Layer<Uint8Array>,
    private readonly rubble: Layer<Uint8Array>,
    private readonly states: BuildingStates,
  ) {}

  /** Drops derived caches (reset, load, undo). */
  invalidate(): void {
    this.freightMonth = -1;
    this.tally.waitingPower = 0;
    this.tally.waitingAccess = 0;
  }

  // ------------------------------------------------------------------ visiting

  /** Visits one row band of the map. `band` is in 0..GROWTH_BANDS-1. */
  visitBand(band: number): void {
    const sim = this.sim;
    const world = sim.world;
    const size = world.size;
    if (size === 0) return;
    const env = resolveEnv(sim);
    const month = sim.clock.monthIndex;
    const y0 = Math.floor((band * size) / GROWTH_BANDS);
    const y1 = Math.floor(((band + 1) * size) / GROWTH_BANDS);
    const sid = world.structure.data;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const id = sid[i] ?? 0;
        if (id !== 0) {
          const s = sim.structures.get(id);
          if (!s) continue;
          if (classOfKey(s.key) === null) {
            if (this.zone.data[i] !== 0) this.setZone(i, 0);
            continue;
          }
          if (s.x === x && s.y === y) this.visitBuilding(s, env, month);
          continue;
        }
        const z = this.zone.data[i] ?? 0;
        if (z !== 0) this.visitEmpty(i, x, y, z, env, month);
      }
    }
  }

  private setZone(i: number, z: number): void {
    if (this.zone.set(i, z)) this.onZonesChanged();
  }

  private visitEmpty(i: number, x: number, y: number, z: number, env: ZoneEnv, month: number): void {
    const sim = this.sim;
    const world = sim.world;
    const surf = world.surface.data[i] ?? 0;
    if (world.isWater(i) || surf >= 10) {
      // A network or water took the tile: it no longer carries a zone.
      this.setZone(i, 0);
      if (this.rubble.data[i]) this.rubble.data[i] = 0;
      return;
    }
    if (surf === SURFACE_RUBBLE) {
      const age = (this.rubble.data[i] ?? 0) + 1;
      if (age >= RUBBLE_CLEAR_MONTHS) {
        this.rubble.data[i] = 0;
        sim.clearSurface(i, 'decay');
      } else this.rubble.data[i] = age;
      return;
    }
    if (this.rubble.data[i]) this.rubble.data[i] = 0;
    if (surf !== SURFACE_NONE) return;
    const cls = zoneClass(z);
    if (!cls) return;
    const d = env.demand[cls];
    if (d <= START_MIN_DEMAND) return;
    if (!world.isFlat(i)) return;
    if (!env.isPowered(i)) {
      this.tally.waitingPower++;
      return;
    }
    if (!env.hasAccess(i)) {
      this.tally.waitingAccess++;
      return;
    }
    if (env.radiation(i) > 0 || env.burning(i) || env.flooded(i)) return;
    if (!sim.rng.chance((d / 100) * START_CHANCE)) return;
    const shape = sim.rng.int(VARIANTS);
    const variant = packVariant(shape, wealthTier(env.landValue(i)), eraOf(sim.clock.year));
    const s = sim.structures.place(ZONE_DEFS[cls], x, y, { level: 1, variant, state: S_CONSTRUCTING }, true);
    if (typeof s === 'string') return;
    this.states.set(s.id, newBuildingState(month));
    this.onZonesChanged();
  }

  /** Centre tile of a footprint. */
  private centre(s: Structure): number {
    return this.sim.world.idx(s.x + (s.w >> 1), s.y + (s.h >> 1));
  }

  private footprintAccess(s: Structure, env: ZoneEnv): boolean {
    const world = this.sim.world;
    for (let yy = s.y; yy < s.y + s.h; yy++) {
      for (let xx = s.x; xx < s.x + s.w; xx++) if (env.hasAccess(world.idx(xx, yy))) return true;
    }
    return false;
  }

  /** Highest traffic on the ring of tiles around the footprint. */
  private nearbyTraffic(s: Structure, env: ZoneEnv): number {
    const world = this.sim.world;
    let best = 0;
    for (let yy = s.y - 1; yy <= s.y + s.h; yy++) {
      for (let xx = s.x - 1; xx <= s.x + s.w; xx++) {
        if (!world.inBounds(xx, yy)) continue;
        const t = env.traffic(world.idx(xx, yy));
        if (t > best) best = t;
      }
    }
    return best;
  }

  private ensureFreight(): void {
    const sim = this.sim;
    const world = sim.world;
    const month = sim.clock.monthIndex;
    if (this.freightMonth === month && this.freight.length === world.tileCount) return;
    this.freightMonth = month;
    if (this.freight.length !== world.tileCount) this.freight = new Uint8Array(world.tileCount);
    const surface = world.surface.data;
    const isSource = (i: number): boolean => {
      const k = surface[i] ?? 0;
      if (k === SURFACE_HIGHWAY || k === SURFACE_RAIL || k === SURFACE_CROSSING || k === SURFACE_RAMP) return true;
      if (k !== SURFACE_STRUCTURE) return false;
      const s = sim.structures.at(i);
      return !!s && (s.key === PORT_DEFS.seaport || s.key === TRANSPORT_DEFS.railStation);
    };
    chebyshevDistance(world.size, isSource, this.freight);
  }

  /** Desirability of a building (or of an empty 1x1 lot at `s`). */
  desirabilityOf(cls: ZoneClass, s: Structure, env: ZoneEnv): number {
    this.ensureFreight();
    const c = this.centre(s);
    return desirability(cls, {
      landValue: env.landValue(c),
      pollution: env.pollution(c),
      crime: env.crime(c),
      traffic: this.nearbyTraffic(s, env),
      commute: env.commute(c),
      freightLink: (this.freight[c] ?? 255) <= INDUSTRY_LINK_RADIUS,
    });
  }

  private visitBuilding(s: Structure, env: ZoneEnv, month: number): void {
    const sim = this.sim;
    const cls = classOfKey(s.key);
    if (!cls) return;
    let st = this.states.get(s.id);
    if (!st) {
      st = newBuildingState(month - 1, s.state & (S_CONSTRUCTING | S_ABANDONED) ? 0 : 100);
      this.states.set(s.id, st);
    }
    if (st.visited === month) return;
    st.visited = month;
    if (s.level < 1) {
      s.level = 1;
      sim.structures.touch(s);
    }
    const d = env.demand[cls];
    const c = this.centre(s);
    const powered = env.isPowered(c);
    const accessible = this.footprintAccess(s, env);
    const watered = env.isWatered(c);
    st.noPower = powered ? 0 : Math.min(255, st.noPower + 1);
    st.noAccess = accessible ? 0 : Math.min(255, st.noAccess + 1);
    st.dry = watered ? 0 : Math.min(255, st.dry + 1);
    sim.structures.setFlag(s, S_NO_ACCESS, !accessible);

    if (s.state & S_CONSTRUCTING) {
      st.con++;
      if (st.con >= CONSTRUCTION_MONTHS) {
        sim.structures.setFlag(s, S_CONSTRUCTING, false);
        st.con = 0;
        st.occ = powered ? OCCUPANCY_STEP : 0;
      }
      this.applyOccupants(s, st, cls, env);
      return;
    }

    const desir = this.desirabilityOf(cls, s, env);
    const cause = decayCause({
      stage: s.level,
      noPowerMonths: st.noPower,
      noAccessMonths: st.noAccess,
      dryMonths: st.dry,
      demand: d,
      desirability: desir,
    });
    const radiated = env.radiation(c) > 0;

    if (s.state & S_ABANDONED) {
      st.abandoned = Math.min(255, st.abandoned + 1);
      if (st.abandoned >= COLLAPSE_MONTHS) {
        this.collapse(s);
        return;
      }
      // SPEC 11.3: recover once nothing holds the building back any more and demand is back.
      const healthy = powered && accessible && !radiated && desir >= DECAY_DESIRABILITY && (s.level < 3 || watered);
      if (!cause && healthy && d > RECOVER_DEMAND) {
        sim.structures.setFlag(s, S_ABANDONED, false);
        st.abandoned = 0;
        st.occ = 0;
      }
      this.applyOccupants(s, st, cls, env);
      return;
    }

    if (cause && sim.rng.chance(DECAY_CHANCE)) {
      this.decay(s, st);
      this.applyOccupants(s, st, cls, env);
      return;
    }

    if (st.occ < 100) {
      if (powered) st.occ = Math.min(100, st.occ + OCCUPANCY_STEP);
      this.applyOccupants(s, st, cls, env);
      return;
    }

    if (!cause && !radiated && d > UPGRADE_MIN_DEMAND && powered && accessible && s.level < MAX_STAGE) {
      const target = s.level + 1;
      const zoneId = this.zone.data[s.y * sim.world.size + s.x] ?? 0;
      const blocker = upgradeBlocker({
        cls,
        target,
        dense: zoneIsDense(zoneId),
        watered,
        desirability: desir,
        landValue: env.landValue(c),
      });
      if (!blocker) {
        const fp = STAGE_FOOTPRINT[target] ?? 1;
        if (s.w >= fp) {
          if (sim.rng.chance((d / 100) * UPGRADE_CHANCE)) this.upgradeInPlace(s, st, cls, target, env);
        } else {
          const site = this.findSite(s, fp, zoneId, env);
          if (site && sim.rng.chance((d / 100) * UPGRADE_CHANCE)) {
            this.replace(s, site, target, env, month);
            return;
          }
        }
      }
    }
    this.applyOccupants(s, st, cls, env);
  }

  private decay(s: Structure, st: BuildingState): void {
    const sim = this.sim;
    if (s.level <= 1) {
      sim.structures.setFlag(s, S_ABANDONED, true);
      st.occ = 0;
      st.abandoned = 0;
      return;
    }
    s.level--;
    sim.structures.touch(s);
  }

  private collapse(s: Structure): void {
    const sim = this.sim;
    const tile = this.centre(s);
    sim.structures.remove(s.id, 'decay');
    this.states.delete(s.id);
    this.onZonesChanged();
    sim.notify({ text: 'An abandoned building has collapsed into rubble', kind: 'warn', tile, tag: 'zoning.collapse', cooldown: 6 });
  }

  private upgradeInPlace(s: Structure, st: BuildingState, cls: ZoneClass, target: number, env: ZoneEnv): void {
    const oldCap = CAPACITY[cls][s.level] ?? 1;
    const newCap = CAPACITY[cls][target] ?? oldCap;
    st.occ = Math.max(OCCUPANCY_STEP, Math.floor((st.occ * oldCap) / newCap));
    s.level = target;
    s.variant = packVariant(unpackVariant(s.variant).shape, wealthTier(env.landValue(this.centre(s))), eraOf(this.sim.clock.year));
    this.sim.structures.touch(s);
  }

  /** SPEC 11.2: a fp x fp window containing `s` whose other tiles are same-zone lots or stage <= 2 buildings of the class. */
  private findSite(s: Structure, fp: number, zoneId: number, env: ZoneEnv): Site | null {
    const sim = this.sim;
    const world = sim.world;
    const size = world.size;
    for (let ay = s.y + s.h - fp; ay <= s.y; ay++) {
      for (let ax = s.x + s.w - fp; ax <= s.x; ax++) {
        if (ax < 0 || ay < 0 || ax + fp > size || ay + fp > size) continue;
        if (world.rectFlatHeight(ax, ay, fp, fp) < 0) continue;
        const ids: number[] = [s.id];
        let ok = true;
        for (let yy = ay; yy < ay + fp && ok; yy++) {
          for (let xx = ax; xx < ax + fp && ok; xx++) {
            const t = yy * size + xx;
            if ((this.zone.data[t] ?? 0) !== zoneId || world.isWater(t) || env.radiation(t) > 0) {
              ok = false;
              break;
            }
            const surf = world.surface.data[t] ?? 0;
            if (surf === SURFACE_NONE || surf === SURFACE_RUBBLE) continue;
            if (surf !== SURFACE_STRUCTURE) {
              ok = false;
              break;
            }
            const o = sim.structures.at(t);
            if (!o) {
              ok = false;
              break;
            }
            if (o.id === s.id) continue;
            const inside = o.x >= ax && o.y >= ay && o.x + o.w <= ax + fp && o.y + o.h <= ay + fp;
            if (o.key !== s.key || o.level > LIGHT_MAX_STAGE || o.state & S_BURNING || !inside) {
              ok = false;
              break;
            }
            if (!ids.includes(o.id)) ids.push(o.id);
          }
        }
        if (ok) return { x: ax, y: ay, size: fp, ids };
      }
    }
    return null;
  }

  private replace(s: Structure, site: Site, target: number, env: ZoneEnv, month: number): void {
    const sim = this.sim;
    const key = s.key;
    for (const id of site.ids) {
      sim.structures.remove(id, 'replace');
      this.states.delete(id);
    }
    const shape = sim.rng.int(VARIANTS);
    const centre = sim.world.idx(site.x + (site.size >> 1), site.y + (site.size >> 1));
    const variant = packVariant(shape, wealthTier(env.landValue(centre)), eraOf(sim.clock.year));
    const n = sim.structures.place(
      key,
      site.x,
      site.y,
      { w: site.size, h: site.size, level: target, variant, state: S_CONSTRUCTING },
      true,
    );
    if (typeof n !== 'string') this.states.set(n.id, newBuildingState(month));
    this.onZonesChanged();
  }

  /** Sets pop / jobs / power / water from stage, footprint and occupancy. */
  applyOccupants(s: Structure, st: BuildingState, cls: ZoneClass, env: ZoneEnv): void {
    const working = (s.state & (S_CONSTRUCTING | S_ABANDONED)) === 0;
    const amount = working ? occupants(cls, s.level, s.w * s.h, st.occ) : 0;
    const pop = cls === 'r' ? amount : 0;
    const jobs = cls === 'r' ? 0 : amount;
    const draw = utilityDraw(cls, amount, env.powerMod, env.waterMod);
    if (s.pop !== pop || s.jobs !== jobs || s.powerUse !== draw.power || s.waterUse !== draw.water) {
      s.pop = pop;
      s.jobs = jobs;
      s.powerUse = draw.power;
      s.waterUse = draw.water;
      this.sim.structures.touch(s);
    }
  }

  // ------------------------------------------------------------------ explanation

  /** Query-tool rows for a tile: zone, stage, occupancy, desirability and what holds growth back. */
  explain(i: number): InspectRow[] {
    const sim = this.sim;
    const world = sim.world;
    const rows: InspectRow[] = [];
    if (!(i >= 0 && i < world.tileCount)) return rows;
    const s = sim.structures.at(i);
    const cls0 = s ? classOfKey(s.key) : null;
    const z = this.zone.data[i] ?? 0;
    if (z === 0 && !cls0) return rows;
    const env = resolveEnv(sim);
    const group = 'Zone';
    rows.push({ group, label: 'Zone', value: ZONE_LABELS[z] ?? 'Zoned' });
    if (!s || !cls0) {
      const cls = zoneClass(z);
      if (!cls) return rows;
      rows.push({ group, label: 'Status', value: 'Vacant lot' });
      const reasons: string[] = [];
      const surf = world.surface.data[i] ?? 0;
      if (surf === SURFACE_RUBBLE) reasons.push(`Rubble is being cleared (${RUBBLE_CLEAR_MONTHS - (this.rubble.data[i] ?? 0)} months left)`);
      if (!world.isFlat(i)) reasons.push('The ground is not level');
      if (!env.isPowered(i)) reasons.push('No power');
      if (!env.hasAccess(i)) reasons.push('No road within 3 tiles');
      if (env.radiation(i) > 0) reasons.push('Radioactive contamination');
      if (env.demand[cls] <= START_MIN_DEMAND) reasons.push(`Low ${CLASS_NAMES[cls].toLowerCase()} demand`);
      const lot: Structure = { ...EMPTY_LOT, x: world.xOf(i), y: world.yOf(i) };
      rows.push({ group, label: 'Desirability', value: String(this.desirabilityOf(cls, lot, env)) });
      rows.push({ group, label: 'Growth', value: reasons.length ? reasons.join('; ') : 'Ready to build' });
      return rows;
    }
    const cls = cls0;
    const st = this.states.get(s.id);
    rows.push({ group, label: 'Stage', value: `${s.level} of ${MAX_STAGE} · ${STAGE_NAMES[cls][s.level] ?? ''}` });
    const occ = st ? st.occ : 0;
    rows.push({ group, label: 'Occupancy', value: s.state & (S_CONSTRUCTING | S_ABANDONED) ? '—' : `${occ}%` });
    const desir = this.desirabilityOf(cls, s, env);
    rows.push({ group, label: 'Desirability', value: String(desir) });
    const c = this.centre(s);
    const reasons: string[] = [];
    if (s.state & S_CONSTRUCTING) {
      reasons.push(`Under construction (${Math.max(1, CONSTRUCTION_MONTHS - (st?.con ?? 0))} months left)`);
    } else if (s.state & S_ABANDONED) {
      const left = COLLAPSE_MONTHS - (st?.abandoned ?? 0);
      reasons.push(`Abandoned: collapses in ${left} months unless people return`);
    }
    if (!env.isPowered(c)) reasons.push('No power');
    if (!this.footprintAccess(s, env)) reasons.push('No road within 3 tiles');
    if (env.radiation(c) > 0) reasons.push('Radioactive contamination');
    const d = env.demand[cls];
    const cause = decayCause({
      stage: s.level,
      noPowerMonths: st?.noPower ?? 0,
      noAccessMonths: st?.noAccess ?? 0,
      dryMonths: st?.dry ?? 0,
      demand: d,
      desirability: desir,
    });
    if (cause) reasons.push(`Declining: ${cause}`);
    if (!(s.state & (S_CONSTRUCTING | S_ABANDONED)) && s.level < MAX_STAGE) {
      if (occ < 100) reasons.push('Still filling up');
      if (d <= UPGRADE_MIN_DEMAND) reasons.push(`${CLASS_NAMES[cls]} demand too low to grow taller`);
      const target = s.level + 1;
      const zoneId = this.zone.data[s.y * world.size + s.x] ?? 0;
      const blocker = upgradeBlocker({
        cls,
        target,
        dense: zoneIsDense(zoneId),
        watered: env.isWatered(c),
        desirability: desir,
        landValue: env.landValue(c),
      });
      if (blocker) reasons.push(blocker);
      else {
        const fp = STAGE_FOOTPRINT[target] ?? 1;
        if (s.w < fp && !this.findSite(s, fp, zoneId, env)) {
          reasons.push(`Needs a ${fp}×${fp} block of the same zone with only small buildings to grow`);
        }
      }
    }
    if (s.level >= MAX_STAGE && !(s.state & (S_CONSTRUCTING | S_ABANDONED))) reasons.push('Fully developed');
    rows.push({ group, label: 'Outlook', value: reasons.length ? reasons.join('; ') : 'Growing' });
    return rows;
  }
}

const EMPTY_LOT: Structure = {
  id: 0,
  key: '',
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  built: 0,
  level: 0,
  variant: 0,
  state: 0,
  pop: 0,
  jobs: 0,
  powerUse: 0,
  waterUse: 0,
  hp: 100,
  value: 0,
};
