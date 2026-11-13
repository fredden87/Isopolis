import type { Layer, Structure } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { BudgetQ } from '@features/budget/contracts';
import { CrimeQ } from '@features/crime/contracts';
import { TransportQ } from '@features/transport/contracts';
import { KIND_DEPT, KIND_LABEL, SERVICE_KINDS, SERVICE_ROLES, SERVICE_STRUCTURES } from '../config';
import { SERVICE_DEFS, SERVICE_LAYERS, ServicesModels, ServicesQ, type ServiceKind } from '../contracts';
import {
  capacityScale,
  cultureOf,
  inmateDemand,
  paintCoverage,
  prisonLoadOf,
  stationStrength,
  works,
  type Emitter,
} from './coverage';

interface ServicesState {
  /** Population-weighted coverage per kind, 0..1 (SPEC 16, read by population). */
  city: Record<ServiceKind, number>;
  prisonLoad: number;
  culture: number;
  /** A service building appeared or vanished since the last repaint. */
  dirty: boolean;
}

function freshState(): ServicesState {
  return { city: { police: 0, fire: 0, health: 0, education: 0 }, prisonLoad: 0, culture: 0, dirty: false };
}

interface Capacities {
  health: number;
  education: number;
  culture: number;
  prison: number;
}

/** Registers the simulation part of the services slice (SPEC 16). */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  sim.structures.define(SERVICE_STRUCTURES);
  const layers: Record<ServiceKind, Layer<Uint8Array>> = {
    police: world.addLayer<Uint8Array>({ id: SERVICE_LAYERS.police, type: 'u8', sync: true }),
    fire: world.addLayer<Uint8Array>({ id: SERVICE_LAYERS.fire, type: 'u8', sync: true }),
    health: world.addLayer<Uint8Array>({ id: SERVICE_LAYERS.health, type: 'u8', sync: true }),
    education: world.addLayer<Uint8Array>({ id: SERVICE_LAYERS.education, type: 'u8', sync: true }),
  };
  let state = freshState();

  const isService = (key: string): boolean => SERVICE_ROLES[key] !== undefined;

  sim.events.on(CoreEvents.Reset, () => {
    state = freshState();
  });
  sim.events.on(CoreEvents.Rebuild, ({ reason }) => {
    if (reason === 'undo') state.dirty = true;
  });
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    const s = sim.structures.get(id);
    if (s && isService(s.key)) state.dirty = true;
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure }) => {
    if (isService(structure.key)) state.dirty = true;
  });

  /** Residents: every structure's pop except prison inmates (SPEC 18). */
  const countResidents = (): number => {
    let n = 0;
    for (const s of sim.structures.all()) if (s.key !== SERVICE_DEFS.prison) n += s.pop;
    return n;
  };

  const capacities = (): Capacities => {
    const cap: Capacities = { health: 0, education: 0, culture: 0, prison: 0 };
    for (const s of sim.structures.ofOwner('services')) {
      const role = SERVICE_ROLES[s.key];
      if (!role || !works(s.state)) continue;
      if (role.kind === 'health') cap.health += role.capacity;
      else if (role.kind === 'education') cap.education += role.capacity;
      if (role.culture) cap.culture += role.capacity;
      if (s.key === SERVICE_DEFS.prison) cap.prison += role.capacity;
    }
    return cap;
  };

  const accessible = (s: Structure): boolean => {
    const transport = sim.queries.tryGet(TransportQ);
    if (!transport) return true;
    for (let y = s.y; y < s.y + s.h; y++) {
      for (let x = s.x; x < s.x + s.w; x++) if (transport.hasAccess(world.idx(x, y))) return true;
    }
    return false;
  };

  /** Coverage strength of one station right now (0 for buildings that paint no coverage). */
  const strengthOf = (s: Structure, cap: Capacities, residents: number): number => {
    const role = SERVICE_ROLES[s.key];
    if (!role || !role.kind) return 0;
    const kind = role.kind;
    const budget = sim.queries.tryGet(BudgetQ);
    const funding = budget ? budget.funding(KIND_DEPT[kind]) : 1;
    const modifier = kind === 'police' || !budget ? 1 : budget.modifier(kind);
    const scale = kind === 'health' ? capacityScale(cap.health, residents) : kind === 'education' ? capacityScale(cap.education, residents) : 1;
    return stationStrength({ funding, modifier, accessible: accessible(s), working: works(s.state), capacityScale: scale });
  };

  const cityCoverage = (): Record<ServiceKind, number> => {
    const acc: Record<ServiceKind, number> = { police: 0, fire: 0, health: 0, education: 0 };
    let total = 0;
    for (const s of sim.structures.all()) {
      if (s.pop <= 0 || s.key === SERVICE_DEFS.prison) continue;
      const i = world.idx(s.x + (s.w >> 1), s.y + (s.h >> 1));
      total += s.pop;
      for (const kind of SERVICE_KINDS) acc[kind] += (layers[kind].data[i] ?? 0) * s.pop;
    }
    if (total <= 0) return { police: 0, fire: 0, health: 0, education: 0 };
    return {
      police: acc.police / (255 * total),
      fire: acc.fire / (255 * total),
      health: acc.health / (255 * total),
      education: acc.education / (255 * total),
    };
  };

  /** Repaints the four coverage layers from the working stations. */
  const paint = (): void => {
    const residents = countResidents();
    const cap = capacities();
    const emitters: Record<ServiceKind, Emitter[]> = { police: [], fire: [], health: [], education: [] };
    for (const s of sim.structures.ofOwner('services')) {
      const role = SERVICE_ROLES[s.key];
      if (!role || !role.kind) continue;
      emitters[role.kind].push({ cx: s.x + s.w / 2, cy: s.y + s.h / 2, radius: role.radius, strength: strengthOf(s, cap, residents) });
    }
    for (const kind of SERVICE_KINDS) {
      paintCoverage(layers[kind].data, world.size, emitters[kind]);
      layers[kind].touchAll();
    }
    state.city = cityCoverage();
  };

  /** Monthly: prison occupancy, prison load and culture. */
  const monthly = (): void => {
    const residents = countResidents();
    const cap = capacities();
    const crime = sim.queries.tryGet(CrimeQ);
    const avgCrime = crime ? crime.average() : 0;
    state.prisonLoad = prisonLoadOf(residents, avgCrime, cap.prison);
    state.culture = cultureOf(cap.culture, residents);
    let inmates = Math.round(Math.min(cap.prison, inmateDemand(residents, avgCrime)));
    for (const s of sim.structures.ofKey(SERVICE_DEFS.prison)) {
      const role = SERVICE_ROLES[s.key];
      const held = role && works(s.state) ? Math.min(role.capacity, inmates) : 0;
      inmates -= held;
      if (s.pop !== held) {
        s.pop = held;
        sim.structures.touch(s);
      }
    }
  };

  const stationCount = (kind: ServiceKind): number => {
    let n = 0;
    for (const s of sim.structures.ofOwner('services')) {
      const role = SERVICE_ROLES[s.key];
      if (role && role.kind === kind && works(s.state)) n++;
    }
    return n;
  };

  const publish = (): void => {
    sim.models.set(ServicesModels.State, {
      coverage: { ...state.city },
      stations: { police: stationCount('police'), fire: stationCount('fire'), health: stationCount('health'), education: stationCount('education') },
      prisonLoad: state.prisonLoad,
    });
  };

  sim.events.on(CoreEvents.Rebuild, () => publish());

  sim.systems.add({
    id: 'services.coverage',
    phase: Phase.Services,
    every: 1,
    run: () => {
      if (sim.clock.isMonthStart) {
        paint();
        monthly();
      } else if (state.dirty) {
        paint();
      } else return;
      state.dirty = false;
      publish();
    },
  });

  sim.queries.provide(ServicesQ, {
    coverage: (kind, i) => layers[kind]?.data[i] ?? 0,
    cityCoverage: (kind) => state.city[kind] ?? 0,
    stationCount,
    prisonLoad: () => state.prisonLoad,
    culture: () => state.culture,
  });

  sim.persistence.register<ServicesState>({
    key: 'services',
    version: 1,
    save: () => ({ city: { ...state.city }, prisonLoad: state.prisonLoad, culture: state.culture, dirty: state.dirty }),
    load: (d) => {
      const fresh = freshState();
      state = {
        city: { ...fresh.city, ...(d.city ?? {}) },
        prisonLoad: Number(d.prisonLoad) || 0,
        culture: Number(d.culture) || 0,
        dirty: Boolean(d.dirty),
      };
    },
  });

  sim.inspect.add((i, rows) => {
    for (const kind of SERVICE_KINDS) {
      const v = layers[kind].data[i] ?? 0;
      rows.push({ group: 'Services', label: KIND_LABEL[kind], value: v > 0 ? `${Math.round((v / 255) * 100)}%` : 'none' });
    }
    const s = sim.structures.at(i);
    const role = s ? SERVICE_ROLES[s.key] : undefined;
    if (!s || !role) return;
    const residents = countResidents();
    const cap = capacities();
    if (role.kind) {
      rows.push({ group: 'Service', label: 'Reach', value: `${role.radius} tiles` });
      rows.push({ group: 'Service', label: 'Strength', value: `${Math.round(strengthOf(s, cap, residents) * 100)}%` });
      const notes: string[] = [];
      if (!works(s.state)) notes.push('not operating');
      else if (!accessible(s)) notes.push('halved: no road within 3 tiles');
      const budget = sim.queries.tryGet(BudgetQ);
      const funding = budget ? budget.funding(KIND_DEPT[role.kind]) : 1;
      if (funding < 1) notes.push(`funded at ${Math.round(funding * 100)}%`);
      if (role.capacity > 0 && residents > (role.kind === 'health' ? cap.health : cap.education)) notes.push('over capacity');
      if (notes.length) rows.push({ group: 'Service', label: 'Notes', value: notes.join('; ') });
    }
    if (s.key === SERVICE_DEFS.prison) {
      rows.push({ group: 'Service', label: 'Inmates', value: `${s.pop.toLocaleString('en-US')} / ${role.capacity.toLocaleString('en-US')}` });
      rows.push({ group: 'Service', label: 'City prison load', value: `${Math.round(state.prisonLoad * 100)}%` });
    } else if (role.capacity > 0) {
      rows.push({ group: 'Service', label: 'Serves', value: `${role.capacity.toLocaleString('en-US')} residents` });
    }
    if (role.culture) rows.push({ group: 'Service', label: 'City culture', value: `${Math.round(state.culture * 100)}%` });
  });
}
