/**
 * Facing tests (docs/BLENDER_ASSETS_PLAN.md, "Asset contract"): the views turn some models toward
 * water, roads or tracks. Crafted models keep the convention of the procedural ones (the side
 * that must face it is +Z), so for every rotating family this checks two things:
 *   1. the crafted mesh really has its waterfront / street side on +Z (measured on the geometry,
 *      by where the parts painted with a telling role lie),
 *   2. the rotation the view computes takes +Z to the water, road or track next to the structure.
 */
import { describe, expect, it } from 'vitest';
import { ClientWorld } from '@core/client/clientWorld';
import { WATER_FRESH, WATER_SALT, type Structure } from '@core/grid';
import { loadAsset } from '@core/render/assetFiles';
import { anchorPoints, type MeshAsset } from '@core/render';
import { facingWater as hydroFacing } from '@features/power/render/models';
import { portPlacement, waterSide } from '@features/ports/render/models';
import { PORT_DEFS } from '@features/ports/contracts';
import { facingWater as marinaFacing } from '@features/recreation/render/models';
import { SURFACE_RAIL, SURFACE_ROAD, TRANSPORT_DEFS } from '@features/transport/contracts';
import { facing as stationFacing } from '@features/transport/render/stations';
import { isRailSurface } from '@features/transport/rules';
import { WATER_DEFS } from '@features/water/contracts';
import { modelRotation } from '@features/water/render/models';

/** Mean position and mean normal of the triangles painted with a role (prefix match). */
function roleCentre(asset: MeshAsset, role: string): { x: number; z: number; nx: number; nz: number; maxX: number; maxZ: number; count: number } {
  const p = asset.lods[0];
  const ids = asset.roles.map((r, i) => (r.name.startsWith(role) ? i : -1)).filter((i) => i >= 0);
  let x = 0;
  let z = 0;
  let nx = 0;
  let nz = 0;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let count = 0;
  for (let i = 0; i < p.count; i++) {
    if (!ids.includes(p.role[i]!)) continue;
    x += p.position[i * 3]!;
    z += p.position[i * 3 + 2]!;
    nx += p.normal[i * 3]!;
    nz += p.normal[i * 3 + 2]!;
    maxX = Math.max(maxX, p.position[i * 3]!);
    maxZ = Math.max(maxZ, p.position[i * 3 + 2]!);
    count++;
  }
  return { x: x / count, z: z / count, nx: nx / count, nz: nz / count, maxX, maxZ, count };
}

/** Where a structure rotation takes the model's +Z side: a unit step in tiles. */
function frontOf(rotation: number): [number, number] {
  const a = (rotation * Math.PI) / 2;
  // `+ 0` turns the -0 that rounding a tiny negative sine gives into a plain 0.
  return [Math.round(Math.sin(a)) + 0, Math.round(Math.cos(a)) + 0];
}

/** Tile steps to the four sides: north, east, south, west (Y grows to the south). */
const SIDES: Array<[string, number, number]> = [
  ['north', 0, -1],
  ['east', 1, 0],
  ['south', 0, 1],
  ['west', -1, 0],
];

function structure(key: string, w: number, h: number): Structure {
  return { id: 1, key, x: 10, y: 10, w, h, built: 0, level: 0, variant: 0, state: 0, pop: 0, jobs: 0, powerUse: 0, waterUse: 0, hp: 100, value: 0 };
}

/** A flat world with one strip of water or of a surface just outside one side of the structure. */
function worldWith(s: Structure, dx: number, dy: number, paint: (w: ClientWorld, i: number) => void): ClientWorld {
  const w = new ClientWorld();
  w.reset(32, 0);
  const x0 = dx > 0 ? s.x + s.w : dx < 0 ? s.x - 1 : s.x;
  const y0 = dy > 0 ? s.y + s.h : dy < 0 ? s.y - 1 : s.y;
  const n = dx !== 0 ? s.h : s.w;
  for (let k = 0; k < n; k++) paint(w, w.idx(dx !== 0 ? x0 : x0 + k, dx !== 0 ? y0 + k : y0));
  return w;
}

describe('crafted models face the way their views turn them', () => {
  it('the geometry puts the waterfront and street sides on +Z', () => {
    // Hydro: the spillway water is on the far +Z side, pouring outward.
    const spill = roleCentre(loadAsset('power/hydro'), 'POWER.hydro.spill');
    expect(spill.count).toBeGreaterThan(0);
    expect(spill.z).toBeGreaterThan(0.8);
    // Pump: the intake pipe runs to +Z.
    expect(roleCentre(loadAsset('water/pump'), 'WATERWORKS.pump.pipe').z).toBeGreaterThan(0.1);
    // Desalination: intake and outfall end at the +Z edge.
    expect(roleCentre(loadAsset('water/desalination'), 'WATERWORKS.desal.outfall').z).toBeGreaterThan(0.9);
    expect(roleCentre(loadAsset('water/desalination'), 'WATERWORKS.desal.spill').z).toBeGreaterThan(1.3);
    // Marina: the piles stand in the water beyond the +Z edge of the 3-tile lot.
    expect(roleCentre(loadAsset('recreation/marina'), 'PARKS.marina.pile').z).toBeGreaterThan(1.5);
    // Seaport: crane booms reach over the +Z edge; the side model's over the +X edge.
    expect(roleCentre(loadAsset('ports/seaport'), 'PORTS.craneOrange').maxZ).toBeGreaterThan(1.5);
    const side = roleCentre(loadAsset('ports/seaportSide'), 'PORTS.craneOrange');
    expect(side.maxX).toBeGreaterThan(2.0);
    expect(side.maxZ).toBeLessThan(1.5);
    // Naval yard: the dock basin lies on the +Z half.
    expect(roleCentre(loadAsset('ports/navalYard'), 'PORTS.naval.dock').z).toBeGreaterThan(1.0);
    // Bus depot: the bay doors look to +Z. Rail station: the platform edge is on +Z.
    const doors = roleCentre(loadAsset('transport/busDepot'), 'TRANSPORT.busDepot.door');
    expect(doors.nz).toBeGreaterThan(0.9);
    expect(roleCentre(loadAsset('transport/railStation'), 'MATERIAL.safetyYellow').z).toBeGreaterThan(0.8);
    // Subway entrance: the sign stands at the street edge. Junction: the portal is at the far
    // end, so trains enter from +Z.
    expect(roleCentre(loadAsset('transport/subwayStation'), 'TRANSPORT.subwayStation.sign').z).toBeGreaterThan(0.2);
    expect(roleCentre(loadAsset('transport/junction'), 'TRANSPORT.tunnel').z).toBeLessThan(-0.4);
  });

  it('the views turn +Z to the water for hydro, pump, desalination, marina and naval yard', () => {
    for (const [name, dx, dy] of SIDES) {
      const cases: Array<[string, Structure, number, (w: ClientWorld, s: Structure) => number]> = [
        ['hydro', structure('power.hydro', 2, 2), WATER_FRESH, (w, s) => hydroFacing(w, s)],
        ['pump', structure(WATER_DEFS.pump, 1, 1), WATER_FRESH, (w, s) => modelRotation(w, s)],
        ['desalination', structure(WATER_DEFS.desalination, 3, 3), WATER_SALT, (w, s) => modelRotation(w, s)],
        ['marina', structure('recreation.marina', 3, 3), WATER_SALT, (w, s) => marinaFacing(w, s)],
        ['naval yard', structure(PORT_DEFS.navy, 6, 6), WATER_SALT, (w, s) => portPlacement(s.key, waterSide(w, s)).rotation],
      ];
      for (const [label, s, kind, rotationOf] of cases) {
        const world = worldWith(s, dx, dy, (w, i) => {
          w.water.data[i] = kind;
        });
        expect(frontOf(rotationOf(world, s)), `${label}, water to the ${name}`).toEqual([dx, dy]);
      }
    }
  });

  it('the seaport picks the model whose quay is on the water side', () => {
    const s = structure(PORT_DEFS.seaport, 4, 3);
    for (const [name, dx, dy] of SIDES) {
      const world = worldWith(s, dx, dy, (w, i) => {
        w.water.data[i] = WATER_SALT;
      });
      const place = portPlacement(s.key, waterSide(world, s));
      // The quay is on +Z in `seaport` and on +X in `seaportSide`; half turns only.
      const a = (place.rotation * Math.PI) / 2;
      const quay = place.model === 'seaport' ? frontOf(place.rotation) : [Math.round(Math.cos(a)) + 0, -Math.round(Math.sin(a)) + 0];
      expect(place.rotation % 2, name).toBe(0);
      expect(quay, `water to the ${name}`).toEqual([dx, dy]);
    }
  });

  it('the stations turn +Z to the road or the tracks', () => {
    const isRoad = (surface: number): boolean => surface === SURFACE_ROAD;
    for (const [name, dx, dy] of SIDES) {
      const cases: Array<[Structure, number, (s: number) => boolean]> = [
        [structure(TRANSPORT_DEFS.busDepot, 2, 2), SURFACE_ROAD, isRoad],
        [structure(TRANSPORT_DEFS.subwayStation, 1, 1), SURFACE_ROAD, isRoad],
        [structure(TRANSPORT_DEFS.railStation, 2, 2), SURFACE_RAIL, isRailSurface],
        [structure(TRANSPORT_DEFS.junction, 1, 1), SURFACE_RAIL, isRailSurface],
      ];
      for (const [s, surface, test] of cases) {
        const world = worldWith(s, dx, dy, (w, i) => {
          w.surface.data[i] = surface;
        });
        expect(frontOf(stationFacing(world, s, test)), `${s.key}, ${name}`).toEqual([dx, dy]);
      }
    }
  });

  it('anchors turn with the model, so effects stay on their chimneys and nozzles', () => {
    const hydro = loadAsset('power/hydro');
    const [spray] = anchorPoints(hydro, 'spray');
    expect(spray![2]).toBeGreaterThan(0.9);
    // Water to the east: the view turns the model by one quarter and the spray goes east with it.
    const [turned] = anchorPoints(hydro, 'spray', 1, [11, 0, 11]);
    expect(turned![0]).toBeGreaterThan(11.9);
    expect(turned![2]).toBeCloseTo(11, 1);
  });
});
