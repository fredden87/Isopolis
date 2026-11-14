/** Unit tests of the payload validator helpers (core/bus/validate.ts). */
import { describe, expect, it } from 'vitest';
import { all, bool, coord, cornerCoord, int, isPlainObject, MAX_TILES, none, num, object, oneOf, optional, str, tile, tileList } from './validate';

const ctx = { size: 8 };

describe('isPlainObject', () => {
  it('accepts object literals only', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject('x')).toBe(false);
    expect(isPlainObject(new Map())).toBe(false);
  });
});

describe('scalars', () => {
  it('int', () => {
    const c = int(0, 4);
    expect(c(0, ctx)).toBeNull();
    expect(c(4, ctx)).toBeNull();
    expect(c(5, ctx)).not.toBeNull();
    expect(c(-1, ctx)).not.toBeNull();
    expect(c(1.5, ctx)).not.toBeNull();
    expect(c(NaN, ctx)).not.toBeNull();
    expect(c(Infinity, ctx)).not.toBeNull();
    expect(c('1', ctx)).not.toBeNull();
    expect(c(undefined, ctx)).not.toBeNull();
  });

  it('num', () => {
    const c = num(0, 1.2);
    expect(c(0.5, ctx)).toBeNull();
    expect(c(1.2, ctx)).toBeNull();
    expect(c(1.3, ctx)).not.toBeNull();
    expect(c(NaN, ctx)).not.toBeNull();
    expect(c(-Infinity, ctx)).not.toBeNull();
    expect(c(null, ctx)).not.toBeNull();
  });

  it('bool, oneOf', () => {
    expect(bool(true, ctx)).toBeNull();
    expect(bool(0, ctx)).not.toBeNull();
    const c = oneOf('a', 'b', 3);
    expect(c('a', ctx)).toBeNull();
    expect(c(3, ctx)).toBeNull();
    expect(c('c', ctx)).not.toBeNull();
    expect(c('3', ctx)).not.toBeNull();
    expect(c({}, ctx)).not.toBeNull();
  });

  it('str limits length and refuses control characters', () => {
    const c = str(5);
    expect(c('', ctx)).toBeNull();
    expect(c('hello', ctx)).toBeNull();
    expect(c('hello!', ctx)).not.toBeNull();
    expect(c('a\nb', ctx)).not.toBeNull();
    expect(c('a\u0000b', ctx)).not.toBeNull();
    expect(c(5, ctx)).not.toBeNull();
  });
});

describe('map checks', () => {
  it('tile, coord, cornerCoord follow the map size', () => {
    expect(tile(0, ctx)).toBeNull();
    expect(tile(63, ctx)).toBeNull();
    expect(tile(64, ctx)).not.toBeNull();
    expect(tile(-1, ctx)).not.toBeNull();
    expect(tile(1.5, ctx)).not.toBeNull();
    expect(tile('3', ctx)).not.toBeNull();
    expect(coord(7, ctx)).toBeNull();
    expect(coord(8, ctx)).not.toBeNull();
    expect(cornerCoord(8, ctx)).toBeNull();
    expect(cornerCoord(9, ctx)).not.toBeNull();
    expect(tile(63, { size: 64 })).toBeNull();
  });

  it('tileList', () => {
    const c = tileList();
    expect(c([0, 1, 63], ctx)).toBeNull();
    expect(c([], ctx)).not.toBeNull();
    expect(c([64], ctx)).not.toBeNull();
    expect(c([1, NaN], ctx)).not.toBeNull();
    expect(c([1, '2'], ctx)).not.toBeNull();
    expect(c('0', ctx)).not.toBeNull();
    expect(c(new Array(MAX_TILES + 1).fill(0), ctx)).not.toBeNull();
    expect(c(new Array(MAX_TILES).fill(0), { size: 64 })).toBeNull();
    expect(tileList(2)([0, 1, 2], ctx)).not.toBeNull();
  });
});

describe('combinators', () => {
  it('optional accepts a missing value, otherwise applies the check', () => {
    const c = optional(int(0, 3));
    expect(c(undefined, ctx)).toBeNull();
    expect(c(null, ctx)).toBeNull();
    expect(c(2, ctx)).toBeNull();
    expect(c(9, ctx)).not.toBeNull();
  });

  it('all runs every check', () => {
    const c = all(int(0, 10), (v) => ((v as number) % 2 === 0 ? null : 'must be even'));
    expect(c(4, ctx)).toBeNull();
    expect(c(5, ctx)).toBe('must be even');
    expect(c(12, ctx)).not.toBeNull();
  });

  it('none takes no payload', () => {
    expect(none(undefined, ctx)).toBeNull();
    expect(none(null, ctx)).toBeNull();
    expect(none({}, ctx)).not.toBeNull();
    expect(none(0, ctx)).not.toBeNull();
  });

  it('object checks every field and refuses unknown ones', () => {
    const v = object({ a: int(0, 9), b: optional(str(4)), t: tile });
    expect(v({ a: 1, t: 3 }, ctx)).toBeNull();
    expect(v({ a: 1, b: 'xy', t: 3 }, ctx)).toBeNull();
    expect(v({ a: 1, t: 64 }, ctx)).toMatch(/^t:/);
    expect(v({ t: 3 }, ctx)).toMatch(/^a:/);
    expect(v({ a: 1, t: 3, c: 1 }, ctx)).toMatch(/unknown field c/);
    expect(v(null, ctx)).not.toBeNull();
    expect(v([], ctx)).not.toBeNull();
    expect(v('x', ctx)).not.toBeNull();
  });

  it('object refuses __proto__ and inherited keys, and never throws', () => {
    const v = object({ a: int(0, 9) });
    expect(v(JSON.parse('{"a":1,"__proto__":{"x":1}}'), ctx)).not.toBeNull();
    expect(v(JSON.parse('{"a":1,"constructor":1}'), ctx)).not.toBeNull();
    expect(v(Object.create({ a: 1 }), ctx)).not.toBeNull();
    expect(v(JSON.parse('{"a":{"__proto__":1}}'), ctx)).not.toBeNull();
    expect(object({})({ ['k'.repeat(500)]: 1 }, ctx)).toMatch(/unknown field/);
  });
});
