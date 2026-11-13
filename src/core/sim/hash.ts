/** FNV-1a hashing of simulation state, for the determinism tests and save/load checks. */
export class Hasher {
  private h = 0x811c9dc5;

  bytes(data: ArrayBufferView): this {
    const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let h = this.h;
    for (let i = 0; i < u8.length; i++) {
      h ^= u8[i]!;
      h = Math.imul(h, 0x01000193);
    }
    this.h = h;
    return this;
  }
  str(s: string): this {
    let h = this.h;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    this.h = h;
    return this;
  }
  num(n: number): this {
    return this.str(String(n) + ';');
  }
  /** Hashes any JSON-serializable value with stable typed-array handling. */
  json(value: unknown): this {
    return this.str(
      JSON.stringify(value, (_k, v: unknown) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v)) ??
        'undefined',
    );
  }
  digest(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}
