import { describe, expect, it } from 'vitest';
import { ghostTiles, MAX_GHOST_TILES, type FootprintOf } from './ghosts';

const SIZE = 16;
const defs: Record<string, { w: number; h: number }> = { 'test.hut': { w: 2, h: 3 } };
const footprintOf: FootprintOf = (key) => defs[key];
const at = (x: number, y: number): number => y * SIZE + x;

describe('ghostTiles', () => {
  it('reads the tiles of zoning, transport, power, water and bulldozer commands', () => {
    const tiles = [1, 2, 3];
    for (const name of ['zoning.zone', 'transport.build', 'power.line', 'water.pipe', 'bulldozer.clear', 'zoning.dezone', 'water.removePipes']) {
      expect(ghostTiles([{ name, payload: { tiles, kind: 'road', zone: 1 } }], SIZE, footprintOf)).toEqual(tiles);
    }
  });

  it('covers the whole footprint of core.placeStructure, from its top-left tile', () => {
    const got = ghostTiles([{ name: 'core.placeStructure', payload: { key: 'test.hut', x: 3, y: 4 } }], SIZE, footprintOf);
    expect(got).toEqual([at(3, 4), at(4, 4), at(3, 5), at(4, 5), at(3, 6), at(4, 6)]);
  });

  it('clips a footprint at the map edge and ignores unknown structures', () => {
    const edge = ghostTiles([{ name: 'core.placeStructure', payload: { key: 'test.hut', x: SIZE - 1, y: 0 } }], SIZE, footprintOf);
    expect(edge).toEqual([at(SIZE - 1, 0), at(SIZE - 1, 1), at(SIZE - 1, 2)]);
    expect(ghostTiles([{ name: 'core.placeStructure', payload: { key: 'nope', x: 1, y: 1 } }], SIZE, footprintOf)).toEqual([]);
  });

  it('reads the single tile of a blast or a dispatch', () => {
    expect(ghostTiles([{ name: 'bulldozer.blast', payload: { i: 7 } }], SIZE, footprintOf)).toEqual([7]);
    expect(ghostTiles([{ name: 'disasters.dispatch', payload: { unit: 'fire', tile: 9 } }], SIZE, footprintOf)).toEqual([9]);
  });

  it('draws nothing for commands that place nothing, and for malformed payloads', () => {
    const none = [
      { name: 'budget.setTax', payload: { zone: 'r', rate: 9 } },
      { name: 'core.setSpeed', payload: { speed: 2 } },
      { name: 'core.save', payload: undefined },
      { name: 'zoning.zone', payload: { tiles: 'abc' } },
      { name: 'zoning.zone', payload: null },
      { name: 'core.placeStructure', payload: { key: 'test.hut', x: 'a', y: 1 } },
    ];
    expect(ghostTiles(none, SIZE, footprintOf)).toEqual([]);
    expect(ghostTiles([{ name: 'zoning.zone', payload: { tiles: [1] } }], 0, footprintOf)).toEqual([]);
  });

  it('ignores tiles outside the map and fractions, and drops duplicates', () => {
    const got = ghostTiles([{ name: 'power.line', payload: { tiles: [-1, 0, 0.5, SIZE * SIZE, SIZE * SIZE - 1, 5, 5, '6', NaN] } }], SIZE, footprintOf);
    expect(got).toEqual([0, SIZE * SIZE - 1, 5]);
  });

  it('merges several waiting commands in order', () => {
    const got = ghostTiles(
      [
        { name: 'zoning.zone', payload: { zone: 1, tiles: [1, 2] } },
        { name: 'power.line', payload: { tiles: [2, 3] } },
      ],
      SIZE,
      footprintOf,
    );
    expect(got).toEqual([1, 2, 3]);
  });

  it('never returns more than the cap', () => {
    const big = Array.from({ length: 5000 }, (_, i) => i);
    const got = ghostTiles([{ name: 'zoning.zone', payload: { zone: 1, tiles: big } }], 128, footprintOf);
    expect(got).toHaveLength(MAX_GHOST_TILES);
    expect(got[0]).toBe(0);
    expect(ghostTiles([{ name: 'zoning.zone', payload: { tiles: big } }], 128, footprintOf, 10)).toHaveLength(10);
    const stamped = ghostTiles(
      [
        { name: 'power.line', payload: { tiles: [0, 1] } },
        { name: 'core.placeStructure', payload: { key: 'test.hut', x: 4, y: 4 } },
      ],
      SIZE,
      footprintOf,
      4,
    );
    expect(stamped).toHaveLength(4);
  });
});
