/**
 * JSON codec for save files (export / import). Typed arrays are run-length encoded
 * and stored as base64 so a 256x256 city stays a reasonably small text file.
 */
import { allocLayer, type LayerData, type LayerType } from '../grid/layers';

interface EncodedArray {
  $ta: LayerType;
  n: number;
  rle: string;
}

function typeOf(data: ArrayBufferView): LayerType | null {
  if (data instanceof Uint8Array) return 'u8';
  if (data instanceof Uint16Array) return 'u16';
  if (data instanceof Int16Array) return 'i16';
  if (data instanceof Int32Array) return 'i32';
  if (data instanceof Float32Array) return 'f32';
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    s += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Byte-level RLE: (count, value) pairs with count 1..255. */
function rleEncode(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const v = bytes[i]!;
    let n = 1;
    while (n < 255 && i + n < bytes.length && bytes[i + n] === v) n++;
    out.push(n, v);
    i += n;
  }
  return Uint8Array.from(out);
}

function rleDecode(bytes: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let o = 0;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i]!;
    const v = bytes[i + 1]!;
    if (o + n > length) throw new Error('Save file is damaged (array overflow)');
    out.fill(v, o, o + n);
    o += n;
  }
  if (o !== length) throw new Error('Save file is damaged (array length)');
  return out;
}

export function encodeArray(data: LayerData): EncodedArray {
  const type = typeOf(data) ?? 'u8';
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return { $ta: type, n: data.length, rle: toBase64(rleEncode(bytes)) };
}

/** Most elements an encoded array may have (far above any save's; a damaged or hostile file cannot exhaust memory). */
const MAX_ARRAY = 1 << 22;
const ARRAY_TYPES = new Set(['u8', 'u16', 'i16', 'i32', 'f32']);

export function decodeArray(enc: EncodedArray): LayerData {
  if (!ARRAY_TYPES.has(enc.$ta) || !Number.isInteger(enc.n) || enc.n < 0 || enc.n > MAX_ARRAY || typeof enc.rle !== 'string') {
    throw new Error('Save file is damaged (array header)');
  }
  const out = allocLayer(enc.$ta, enc.n);
  const bytes = rleDecode(fromBase64(enc.rle), out.byteLength);
  new Uint8Array(out.buffer).set(bytes);
  return out;
}

/** Serializes any save-like value to JSON text. */
export function saveToJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (ArrayBuffer.isView(v) && typeOf(v)) return encodeArray(v as LayerData);
    return v;
  });
}

/** Parses JSON text written by saveToJson. Throws on malformed input. */
export function saveFromJson(text: string): unknown {
  return JSON.parse(text, (_key, v: unknown) => {
    if (v && typeof v === 'object' && '$ta' in (v as object) && 'rle' in (v as object)) {
      return decodeArray(v as EncodedArray);
    }
    return v;
  });
}
