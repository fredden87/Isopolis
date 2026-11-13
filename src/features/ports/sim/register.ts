import { fail, ok } from '@core/bus';
import { S_BURNING, S_CONSTRUCTING, S_DISABLED, S_NO_ACCESS, S_NO_POWER, type Structure } from '@core/grid';
import { CoreEvents, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { PopulationQ } from '@features/population/contracts';
import { TransportQ } from '@features/transport/contracts';
import { ZoningQ } from '@features/zoning/contracts';
import { AIRPORT_CAPACITY, BASE_LOCK, BASE_OFFER_POPULATION, PORT_STRUCTURES, SEAPORT_CAPACITY } from '../config';
import { PORT_DEFS, PortsCommands, PortsModels, PortsQ } from '../contracts';

/** Persisted ports state. */
export interface PortsState {
  /** The base offer was made (it is made once per city). */
  offered: boolean;
  pending: boolean;
}

const BROKEN = S_NO_POWER | S_DISABLED | S_CONSTRUCTING | S_BURNING;

/** Registers the simulation part of the ports slice. */
export function registerSim(sim: SimCore): void {
  const world = sim.world;
  sim.structures.define(PORT_STRUCTURES);
  /** Bases are never player-built: they only arrive through the military offer. */
  const lockBases = (): void => {
    sim.structures.setLock(PORT_DEFS.navy, BASE_LOCK);
    sim.structures.setLock(PORT_DEFS.army, BASE_LOCK);
  };
  lockBases();
  let state: PortsState = { offered: false, pending: false };

  /** Road / station access for any footprint tile (SPEC 21: needs road access). */
  const accessible = (s: Structure): boolean => {
    const transport = sim.queries.tryGet(TransportQ);
    if (!transport) return true;
    for (let yy = s.y; yy < s.y + s.h; yy++) {
      for (let xx = s.x; xx < s.x + s.w; xx++) if (transport.hasAccess(world.idx(xx, yy))) return true;
    }
    return false;
  };

  /** Needs power (S_NO_POWER is set by the power slice) and road access. */
  const working = (s: Structure): boolean => (s.state & BROKEN) === 0 && accessible(s);
  const workingOf = (key: string): Structure[] => sim.structures.ofKey(key).filter(working);
  const hasBase = (): boolean => sim.structures.ofKey(PORT_DEFS.navy).length + sim.structures.ofKey(PORT_DEFS.army).length > 0;

  const publish = (): void => {
    sim.models.set(PortsModels.State, {
      seaports: sim.structures.ofKey(PORT_DEFS.seaport).length,
      airports: sim.structures.ofKey(PORT_DEFS.airport).length,
      militaryBase: hasBase(),
      baseOfferPending: state.pending,
    });
  };

  sim.events.on(CoreEvents.Reset, () => {
    state = { offered: false, pending: false };
    lockBases();
  });
  sim.events.on(CoreEvents.Rebuild, () => publish());
  sim.events.on(CoreEvents.StructureAdded, ({ id }) => {
    const s = sim.structures.get(id);
    if (s && s.key.startsWith('ports.')) publish();
  });
  sim.events.on(CoreEvents.StructureRemoved, ({ structure }) => {
    if (structure.key.startsWith('ports.')) publish();
  });

  sim.queries.provide(PortsQ, {
    seaportCapacity: () => workingOf(PORT_DEFS.seaport).length * SEAPORT_CAPACITY,
    airportCapacity: () => workingOf(PORT_DEFS.airport).length * AIRPORT_CAPACITY,
    hasSeaport: () => workingOf(PORT_DEFS.seaport).length > 0,
    hasAirport: () => workingOf(PORT_DEFS.airport).length > 0,
    hasMilitaryBase: hasBase,
    airportTile: () => {
      const a = workingOf(PORT_DEFS.airport)[0];
      if (!a) return -1;
      // The runway runs along the south row of the footprint.
      return world.idx(a.x + (a.w >> 1), a.y + a.h - 1);
    },
  });

  /** Monthly: access flags, the base offer (Phase.Events). */
  sim.systems.add({
    id: 'ports.update',
    phase: Phase.Events,
    order: 1,
    every: 'month',
    run: () => {
      for (const s of sim.structures.ofOwner('ports')) {
        if (s.key !== PORT_DEFS.seaport && s.key !== PORT_DEFS.airport) continue;
        sim.structures.setFlag(s, S_NO_ACCESS, !accessible(s));
      }
      const population = sim.queries.tryGet(PopulationQ);
      const residents = population ? population.total() : 0;
      if (!state.offered && residents >= BASE_OFFER_POPULATION) {
        state.offered = true;
        state.pending = true;
        sim.notify({ text: 'The military would like to build a base in the city. Your answer is awaited.', kind: 'info', tag: 'ports.baseOffer' });
      }
      publish();
    },
  });

  // ---------------------------------------------------------------- military base

  const zoneFree = (x: number, y: number, w: number, h: number): boolean => {
    const zoning = sim.queries.tryGet(ZoningQ);
    if (!zoning) return true;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (zoning.zoneAt(world.idx(xx, yy)) !== 0) return false;
    return true;
  };

  /** First coastal site for a naval yard in scan order, or null. */
  const navalSite = (): { x: number; y: number } | null => {
    const def = sim.structures.def(PORT_DEFS.navy);
    for (let y = 0; y + def.h <= world.size; y++) {
      for (let x = 0; x + def.w <= world.size; x++) {
        if (sim.structures.check(def.key, x, y) === null && zoneFree(x, y, def.w, def.h)) return { x, y };
      }
    }
    return null;
  };

  /** A site for the army base inside the largest connected area of free, flat land. */
  const armySite = (): { x: number; y: number } | null => {
    const def = sim.structures.def(PORT_DEFS.army);
    const size = world.size;
    const n = world.tileCount;
    const zoning = sim.queries.tryGet(ZoningQ);
    const free = new Uint8Array(n);
    for (let i = 0; i < n; i++) free[i] = world.isBuildable(i) && world.isFlat(i) && (!zoning || zoning.zoneAt(i) === 0) ? 1 : 0;
    const comp = new Int32Array(n).fill(-1);
    const sizes: number[] = [];
    const queue = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (!free[i] || comp[i]! >= 0) continue;
      const id = sizes.length;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      comp[i] = id;
      while (head < tail) {
        const cur = queue[head++]!;
        world.forNeighbors4(cur, (nb) => {
          if (free[nb] && comp[nb]! < 0) {
            comp[nb] = id;
            queue[tail++] = nb;
          }
        });
      }
      sizes.push(tail);
    }
    let best: { x: number; y: number } | null = null;
    let bestSize = -1;
    for (let y = 0; y + def.h <= size; y++) {
      for (let x = 0; x + def.w <= size; x++) {
        const c = comp[y * size + x]!;
        if (c < 0 || (sizes[c] ?? 0) <= bestSize) continue;
        if (sim.structures.check(def.key, x, y) !== null || !zoneFree(x, y, def.w, def.h)) continue;
        best = { x, y };
        bestSize = sizes[c] ?? 0;
      }
    }
    return best;
  };

  sim.commands.handle(PortsCommands.AnswerBaseOffer, ({ accept }) => {
    if (!state.pending) return fail('There is no military offer to answer');
    state.pending = false;
    if (!accept) {
      sim.notify({ text: 'The military offer was declined. The generals will look elsewhere.', kind: 'info' });
      publish();
      return ok({ placed: false });
    }
    const naval = navalSite();
    const key = naval ? PORT_DEFS.navy : PORT_DEFS.army;
    const site = naval ?? armySite();
    if (!site) {
      sim.notify({ text: 'The military found no site large enough for a base and withdrew the offer.', kind: 'warn' });
      publish();
      return ok({ placed: false });
    }
    const s = sim.structures.place(key, site.x, site.y);
    if (typeof s === 'string') {
      publish();
      return ok({ placed: false });
    }
    sim.notify({
      text: key === PORT_DEFS.navy ? 'A naval yard is being built on the waterfront: 600 jobs are on the way.' : 'An army base is being built: 600 jobs are on the way.',
      kind: 'good',
      tile: world.idx(site.x + 3, site.y + 3),
    });
    publish();
    return ok({ placed: true });
  });

  sim.persistence.register<PortsState>({
    key: 'ports',
    version: 1,
    save: () => ({ offered: state.offered, pending: state.pending }),
    load: (d) => {
      state = { offered: Boolean(d.offered), pending: Boolean(d.pending) };
    },
  });

  sim.inspect.add((i, rows) => {
    const s = sim.structures.at(i);
    if (!s || !s.key.startsWith('ports.')) return;
    if (s.key === PORT_DEFS.seaport || s.key === PORT_DEFS.airport) {
      const cap = s.key === PORT_DEFS.seaport ? `${SEAPORT_CAPACITY.toLocaleString('en-US')} industrial jobs` : `${AIRPORT_CAPACITY.toLocaleString('en-US')} commercial jobs`;
      rows.push({ group: 'Port', label: 'Serves', value: working(s) ? cap : `nothing (${(s.state & BROKEN) !== 0 ? 'not operating' : 'no road access'})` });
    } else {
      rows.push({ group: 'Port', label: 'Military', value: 'Protected federal site' });
    }
  }, 45);
}
