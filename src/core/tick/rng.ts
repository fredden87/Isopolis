/**
 * Deterministic PRNG (sfc32). The whole simulation draws from one instance whose
 * state is part of the save file, so the same seed and command log always produce
 * the same city.
 */
export class Rng {
  private a = 0;
  private b = 0;
  private c = 0;
  private d = 1;

  constructor(seed = 1) {
    this.seed(seed);
  }

  seed(seed: number): void {
    this.a = seed | 0;
    this.b = (seed * 0x9e3779b1) | 0;
    this.c = (seed ^ 0x5bd1e995) | 0;
    this.d = 1;
    for (let i = 0; i < 12; i++) this.u32();
  }

  /** Uniform 32-bit unsigned integer. */
  u32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    return this.u32() / 4294967296;
  }
  /** Uniform integer in [0, n). */
  int(n: number): number {
    return n <= 0 ? 0 : Math.floor(this.next() * n);
  }
  /** Uniform integer in [lo, hi] inclusive. */
  range(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }
  /** True with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(items: readonly T[]): T {
    const v = items[this.int(items.length)];
    if (v === undefined) throw new Error('Rng.pick on an empty list');
    return v;
  }

  get state(): [number, number, number, number] {
    return [this.a, this.b, this.c, this.d];
  }
  set state(s: [number, number, number, number]) {
    [this.a, this.b, this.c, this.d] = s;
  }
}

/** Stateless integer hash of up to three integers, in [0, 2^32). For stable per-tile variation. */
export function hash3(x: number, y = 0, z = 0): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (z | 0) * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return h >>> 0;
}
/** Stateless hash mapped to [0, 1). */
export function hash01(x: number, y = 0, z = 0): number {
  return hash3(x, y, z) / 4294967296;
}
