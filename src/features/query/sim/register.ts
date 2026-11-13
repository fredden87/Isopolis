import { SURFACE_NONE, SURFACE_STRUCTURE, WATER_FRESH, WATER_NONE, WATER_SALT } from '@core/grid';
import type { SimCore } from '@core/sim';

/**
 * Registers the simulation part of the query slice. CoreCommands.Inspect does the work;
 * this adds the ground rows every tile has (water body and what lies on the surface).
 */
export function registerSim(sim: SimCore): void {
  sim.inspect.add((i, rows) => {
    const world = sim.world;
    const water = world.water.data[i] ?? WATER_NONE;
    if (water !== WATER_NONE) {
      const depth = Math.max(0, (world.waterLevel.data[i] ?? 0) - world.tileMinH(i));
      rows.push({ group: 'Site', label: 'Water', value: `${water === WATER_SALT ? 'Sea' : water === WATER_FRESH ? 'Fresh water' : 'Water'}, ${depth * 15} m deep` });
    }
    const kind = world.surface.data[i] ?? SURFACE_NONE;
    if (kind !== SURFACE_NONE && kind !== SURFACE_STRUCTURE) {
      rows.push({ group: 'Site', label: 'Surface', value: world.surfaces.get(kind)?.name ?? 'Unknown' });
    }
  }, 1);
}
