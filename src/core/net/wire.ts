/**
 * Wire format of the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 1.3): binary frames read and
 * written with a DataView, little-endian. Every frame starts with its message number (u8). Numbers
 * are never reused: a retired message stays an unknown number, so an old frame can never be read as
 * a new message.
 *
 *   client -> server
 *     HELLO     u16 protocol, str build
 *     JOIN      str city, str name, str owner token ('' none)
 *     RESUME    str city, str resume token
 *     CMD       u32 seq, str command name, json payload
 *     PING      f64 stamp
 *     LEAVE
 *     CHAT      str text
 *     CURSOR    i32 tile (-1 none), str tool ('' none)
 *     ROOM      json { role?: { player, role }, options?: Partial<CityOptions> }   (owner only)
 *     VIEW      u8 n, n x str layer id    (the overlay layers this page shows: step 4.4)
 *   server -> client
 *     WELCOME   json Welcome
 *     REFUSE    u8 code, str reason                       (the join was refused; the socket closes)
 *     SNAPSHOT  u8 reason, json state, layers, json structures, json models
 *     DIFF      json state, layers, json structure patch (null none), json models, json events
 *     RESULT    u32 seq, json result (the save codec's JSON: typed arrays run-length base64)
 *     ROSTER    json { roster, options, queue }
 *     CHAT      u16 player, f64 at, str text
 *     CURSOR    u16 player, i32 tile, str tool
 *     PONG      f64 stamp
 *     ERROR     u8 code, str message                      (the server closes the connection after it)
 *     NOTICE    u8 kind, str text                         (joined, left, voted speed, ...)
 *
 * Strings are a u16 byte length plus UTF-8; json is a u32 byte length plus UTF-8 JSON text. Layers
 * are a u16 count, then per layer: str id, u8 encoding (0 all raw, 1 sparse, 2 all run-length),
 * u8 element type, u32 element count, then the bytes: the raw typed array (all), the u32 cell
 * indices followed by the values (sparse), or u32 byte length plus (count, byte) pairs over the
 * typed array's bytes (run-length). Typed arrays are little-endian, like every browser and Node
 * platform this game runs on.
 */
import type { CommandResult } from '../bus/commands';
import { saveFromJson, saveToJson } from '../persistence/codec';
import type { LayerData } from '../grid/layers';
import type { Structure } from '../grid/structures';
import type { DiffMsg, LayerPatch, SimState, SnapshotMsg, StructurePatch } from '../worker/protocol';

/** Bumped on any incompatible change (1 was the lockstep protocol of docs/MULTIPLAYER_PLAN.md). */
export const PROTOCOL_VERSION = 2;
/** The largest frame a client may send (step 2.6). */
export const MAX_CLIENT_FRAME = 64 * 1024;
/** The largest frame the server sends (a 256x256 snapshot is far below it). */
export const MAX_SERVER_FRAME = 32 * 1024 * 1024;
/** Longest string (bytes) a reader accepts. */
const MAX_STR = 4096;

export const MSG = Object.freeze({
  HELLO: 1,
  JOIN: 2,
  RESUME: 3,
  CMD: 4,
  PING: 5,
  LEAVE: 6,
  CHAT: 7,
  CURSOR: 8,
  ROOM: 9,
  VIEW: 10,
  WELCOME: 32,
  REFUSE: 33,
  SNAPSHOT: 34,
  DIFF: 35,
  RESULT: 36,
  ROSTER: 37,
  S_CHAT: 38,
  S_CURSOR: 39,
  PONG: 40,
  ERROR: 41,
  NOTICE: 42,
});

/** REFUSE codes. */
/** BUSY: the place of that RESUME token is still connected (a reopened tab may try again shortly). */
export const REFUSE_CODE = Object.freeze({ VERSION: 1, FULL: 2, NO_CITY: 3, RESUME: 4, DENIED: 5, BUSY: 6 });
export type RefuseCode = (typeof REFUSE_CODE)[keyof typeof REFUSE_CODE];
/** ERROR codes. */
/** REPLACED: the same player opened the city on another page; this page must not reconnect. */
export const ERROR_CODE = Object.freeze({ BAD_MESSAGE: 1, STATE: 2, RATE: 3, SERVER: 4, TIMEOUT: 5, SHUTDOWN: 6, REPLACED: 7 });
export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

/** A player's role in a city: the owner created it; viewers watch and chat. */
export type CityRole = 'owner' | 'builder' | 'viewer';

/** City options the owner can change. */
export interface CityOptions {
  /** Who may change the speed: only the owner, anyone, or a majority vote. */
  speed: 'owner' | 'anyone' | 'vote';
  /** Bonds, loans and ordinances: owner only, or every builder. */
  finance: 'owner' | 'builders';
  /** May builders start disasters from the menu? */
  disasters: boolean;
}

export const DEFAULT_CITY_OPTIONS: CityOptions = { speed: 'anyone', finance: 'owner', disasters: false };

export interface CityPlayer {
  id: number;
  name: string;
  /** CSS colour, e.g. `#e8b04a`. */
  color: string;
  role: CityRole;
  online: boolean;
  /** Waiting in the queue for a builder's place (watching until then). */
  queued?: boolean;
}

export interface Welcome {
  city: string;
  player: number;
  color: string;
  role: CityRole;
  /** Secret for RESUME after a lost connection (kept in sessionStorage). */
  token: string;
  /** The long-lived owner token of this city when this player is its owner, else ''. */
  owner: string;
  /** Builder places of the city. */
  slots: number;
  /** Place in the queue (1 = next), 0 when not queued. */
  queue: number;
}

export interface RosterMsgBody {
  roster: CityPlayer[];
  options: CityOptions;
  /** People waiting in the queue. */
  queue: number;
}

export type NoticeKind = 'info' | 'good' | 'warn' | 'alert';
const NOTICE_KINDS: readonly NoticeKind[] = ['info', 'good', 'warn', 'alert'];

export type ClientMsg =
  | { t: 'hello'; protocol: number; build: string }
  | { t: 'join'; city: string; name: string; owner: string }
  | { t: 'resume'; city: string; token: string }
  | { t: 'cmd'; seq: number; name: string; payload: unknown }
  | { t: 'ping'; stamp: number }
  | { t: 'leave' }
  | { t: 'chat'; text: string }
  | { t: 'cursor'; tile: number; tool: string }
  | { t: 'room'; role?: { player: number; role: CityRole }; options?: Partial<CityOptions> }
  | { t: 'view'; layers: string[] };

export type ServerMsg =
  | ({ t: 'welcome' } & Welcome)
  | { t: 'refuse'; code: RefuseCode; reason: string }
  | { t: 'snapshot'; msg: SnapshotMsg }
  | { t: 'diff'; msg: DiffMsg }
  | { t: 'result'; seq: number; result: CommandResult<unknown> }
  | ({ t: 'roster' } & RosterMsgBody)
  | { t: 'chat'; player: number; at: number; text: string }
  | { t: 'cursor'; player: number; tile: number; tool: string }
  | { t: 'pong'; stamp: number }
  | { t: 'error'; code: ErrorCode; message: string }
  | { t: 'notice'; kind: NoticeKind; text: string };

/** A frame that cannot be read (truncated, unknown message, bad value). */
export class WireError extends Error {}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** A growing little-endian byte writer. */
export class Writer {
  private buf: ArrayBuffer;
  private dv: DataView;
  private o = 0;

  constructor(size = 256) {
    this.buf = new ArrayBuffer(size);
    this.dv = new DataView(this.buf);
  }

  private room(n: number): void {
    if (this.o + n <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.o + n) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(new Uint8Array(this.buf, 0, this.o));
    this.buf = next;
    this.dv = new DataView(next);
  }

  u8(v: number): this {
    this.room(1);
    this.dv.setUint8(this.o, v);
    this.o += 1;
    return this;
  }
  u16(v: number): this {
    this.room(2);
    this.dv.setUint16(this.o, v, true);
    this.o += 2;
    return this;
  }
  u32(v: number): this {
    this.room(4);
    this.dv.setUint32(this.o, v >>> 0, true);
    this.o += 4;
    return this;
  }
  i32(v: number): this {
    this.room(4);
    this.dv.setInt32(this.o, v | 0, true);
    this.o += 4;
    return this;
  }
  f64(v: number): this {
    this.room(8);
    this.dv.setFloat64(this.o, v, true);
    this.o += 8;
    return this;
  }
  /** Raw bytes. */
  raw(b: Uint8Array): this {
    this.room(b.length);
    new Uint8Array(this.buf, this.o, b.length).set(b);
    this.o += b.length;
    return this;
  }
  str(s: string): this {
    const b = encoder.encode(s);
    if (b.length > 0xffff) throw new RangeError(`string of ${b.length} bytes is too long`);
    this.u16(b.length);
    return this.raw(b);
  }
  json(v: unknown): this {
    return this.text(JSON.stringify(v ?? null));
  }
  /** JSON text written by the caller (the save codec's, for typed arrays in results). */
  text(t: string): this {
    const b = encoder.encode(t);
    this.u32(b.length);
    return this.raw(b);
  }
  bytes(): Uint8Array {
    return new Uint8Array(this.buf, 0, this.o).slice();
  }
}

/** A bounds-checked little-endian reader: every overrun throws WireError. */
export class Reader {
  private readonly dv: DataView;
  private o = 0;

  constructor(private readonly b: Uint8Array) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  private need(n: number): void {
    if (!(n >= 0) || this.o + n > this.b.length) throw new WireError('frame is truncated');
  }
  get left(): number {
    return this.b.length - this.o;
  }
  u8(): number {
    this.need(1);
    return this.dv.getUint8(this.o++);
  }
  u16(): number {
    this.need(2);
    const v = this.dv.getUint16(this.o, true);
    this.o += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  i32(): number {
    this.need(4);
    const v = this.dv.getInt32(this.o, true);
    this.o += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.dv.getFloat64(this.o, true);
    this.o += 8;
    return v;
  }
  /** A copy of the next `n` bytes (a fresh, aligned buffer). */
  raw(n: number): Uint8Array {
    this.need(n);
    const out = this.b.slice(this.o, this.o + n);
    this.o += n;
    return out;
  }
  str(max = MAX_STR): string {
    const n = this.u16();
    if (n > max) throw new WireError(`string of ${n} bytes (at most ${max})`);
    this.need(n);
    let s: string;
    try {
      s = decoder.decode(this.b.subarray(this.o, this.o + n));
    } catch {
      throw new WireError('string is not UTF-8');
    }
    this.o += n;
    return s;
  }
  json(max = MAX_SERVER_FRAME, parse: (text: string) => unknown = JSON.parse): unknown {
    const n = this.u32();
    if (n > max) throw new WireError(`json of ${n} bytes (at most ${max})`);
    this.need(n);
    let v: unknown;
    try {
      v = parse(decoder.decode(this.b.subarray(this.o, this.o + n)));
    } catch {
      throw new WireError('json is malformed');
    }
    this.o += n;
    return v;
  }
  end(): void {
    if (this.o !== this.b.length) throw new WireError(`${this.b.length - this.o} bytes after the message`);
  }
}

// ---------------------------------------------------------------- layers

const TYPES = ['u8', 'u16', 'i16', 'i32', 'f32'] as const;
type ElemType = (typeof TYPES)[number];
const CTORS = {
  u8: Uint8Array,
  u16: Uint16Array,
  i16: Int16Array,
  i32: Int32Array,
  f32: Float32Array,
} as const;
const SIZES: Record<ElemType, number> = { u8: 1, u16: 2, i16: 2, i32: 4, f32: 4 };

function elemType(data: LayerData): ElemType {
  if (data instanceof Uint8Array) return 'u8';
  if (data instanceof Uint16Array) return 'u16';
  if (data instanceof Int16Array) return 'i16';
  if (data instanceof Int32Array) return 'i32';
  return 'f32';
}

function view(data: ArrayBufferView): Uint8Array {
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function makeArray(type: ElemType, bytes: Uint8Array): LayerData {
  const Ctor = CTORS[type];
  return new Ctor(bytes.buffer, bytes.byteOffset, bytes.byteLength / SIZES[type]) as LayerData;
}

/** (count, value) pairs with count 1..255; returns null when not smaller than the input. */
function rle(bytes: Uint8Array): Uint8Array | null {
  const out = new Uint8Array(Math.min(bytes.length, 1 << 30));
  let o = 0;
  let i = 0;
  while (i < bytes.length) {
    const v = bytes[i]!;
    let n = 1;
    while (n < 255 && i + n < bytes.length && bytes[i + n] === v) n++;
    if (o + 2 > out.length) return null;
    out[o++] = n;
    out[o++] = v;
    i += n;
  }
  return out.subarray(0, o);
}

function unrle(r: Reader, byteLength: number): Uint8Array {
  const n = r.u32();
  if (n % 2 !== 0) throw new WireError('run-length data is odd');
  const src = r.raw(n);
  const out = new Uint8Array(byteLength);
  let o = 0;
  for (let i = 0; i < src.length; i += 2) {
    const c = src[i]!;
    if (c === 0 || o + c > byteLength) throw new WireError('run-length data overflows');
    out.fill(src[i + 1]!, o, o + c);
    o += c;
  }
  if (o !== byteLength) throw new WireError('run-length data is short');
  return out;
}

function writeLayers(w: Writer, layers: readonly LayerPatch[]): void {
  w.u16(layers.length);
  for (const p of layers) {
    w.str(p.id);
    if (p.all) {
      const type = elemType(p.all);
      const bytes = view(p.all);
      const packed = rle(bytes);
      if (packed && packed.length < bytes.length) {
        w.u8(2).u8(TYPES.indexOf(type)).u32(p.all.length).u32(packed.length).raw(packed);
      } else {
        w.u8(0).u8(TYPES.indexOf(type)).u32(p.all.length).raw(bytes);
      }
    } else if (p.idx && p.val) {
      const type = elemType(p.val);
      const n = Math.min(p.idx.length, p.val.length);
      w.u8(1).u8(TYPES.indexOf(type)).u32(n);
      w.raw(view(p.idx.subarray(0, n)));
      w.raw(view(p.val.subarray(0, n)));
    } else {
      throw new RangeError(`layer patch ${p.id} has no data`);
    }
  }
}

/** Most cells a layer may have (a 256x256 map's corners). */
const MAX_CELLS = 257 * 257;

function readLayers(r: Reader): LayerPatch[] {
  const count = r.u16();
  const out: LayerPatch[] = [];
  for (let k = 0; k < count; k++) {
    const id = r.str(128);
    const enc = r.u8();
    const type = TYPES[r.u8()];
    if (!type) throw new WireError('unknown layer element type');
    const n = r.u32();
    if (n > MAX_CELLS) throw new WireError(`layer of ${n} cells`);
    const size = SIZES[type];
    if (enc === 0) out.push({ id, all: makeArray(type, r.raw(n * size)) });
    else if (enc === 2) out.push({ id, all: makeArray(type, unrle(r, n * size)) });
    else if (enc === 1) {
      const idxBytes = r.raw(n * 4);
      const idx = new Uint32Array(idxBytes.buffer, idxBytes.byteOffset, n);
      out.push({ id, idx, val: makeArray(type, r.raw(n * size)) });
    } else throw new WireError('unknown layer encoding');
  }
  return out;
}

// ---------------------------------------------------------------- encode

const SNAPSHOT_REASONS: ReadonlyArray<SnapshotMsg['reason']> = ['init', 'new', 'load', 'sync'];

/** Encodes a client message. */
export function encodeClient(m: ClientMsg): Uint8Array {
  const w = new Writer();
  switch (m.t) {
    case 'hello':
      w.u8(MSG.HELLO).u16(m.protocol).str(m.build);
      break;
    case 'join':
      w.u8(MSG.JOIN).str(m.city).str(m.name).str(m.owner);
      break;
    case 'resume':
      w.u8(MSG.RESUME).str(m.city).str(m.token);
      break;
    case 'cmd':
      w.u8(MSG.CMD).u32(m.seq).str(m.name).json(m.payload === undefined ? null : m.payload);
      break;
    case 'ping':
      w.u8(MSG.PING).f64(m.stamp);
      break;
    case 'leave':
      w.u8(MSG.LEAVE);
      break;
    case 'chat':
      w.u8(MSG.CHAT).str(m.text);
      break;
    case 'cursor':
      w.u8(MSG.CURSOR).i32(m.tile).str(m.tool);
      break;
    case 'room':
      w.u8(MSG.ROOM).json({ role: m.role, options: m.options });
      break;
    case 'view':
      w.u8(MSG.VIEW).u8(Math.min(MAX_VIEW, m.layers.length));
      for (const id of m.layers.slice(0, MAX_VIEW)) w.str(id);
      break;
  }
  return w.bytes();
}

/** Encodes a server message. SNAPSHOT and DIFF are encoded once and the bytes go to every client. */
export function encodeServer(m: ServerMsg): Uint8Array {
  const w = new Writer(m.t === 'snapshot' ? 64 * 1024 : 256);
  switch (m.t) {
    case 'welcome': {
      const { t: _t, ...body } = m;
      w.u8(MSG.WELCOME).json(body);
      break;
    }
    case 'refuse':
      w.u8(MSG.REFUSE).u8(m.code).str(m.reason);
      break;
    case 'snapshot': {
      const s = m.msg;
      w.u8(MSG.SNAPSHOT).u8(Math.max(0, SNAPSHOT_REASONS.indexOf(s.reason))).json(s.state);
      writeLayers(w, s.layers);
      w.json(s.structures).json(s.models);
      break;
    }
    case 'diff': {
      const d = m.msg;
      w.u8(MSG.DIFF).json(d.state);
      writeLayers(w, d.layers);
      w.json(d.structures).json(d.models).json(d.events);
      break;
    }
    case 'result':
      // Results may carry typed arrays (File ▸ Save's save): the save codec writes them compactly.
      w.u8(MSG.RESULT).u32(m.seq).text(saveToJson(m.result));
      break;
    case 'roster':
      w.u8(MSG.ROSTER).json({ roster: m.roster, options: m.options, queue: m.queue });
      break;
    case 'chat':
      w.u8(MSG.S_CHAT).u16(m.player).f64(m.at).str(m.text);
      break;
    case 'cursor':
      w.u8(MSG.S_CURSOR).u16(m.player).i32(m.tile).str(m.tool);
      break;
    case 'pong':
      w.u8(MSG.PONG).f64(m.stamp);
      break;
    case 'error':
      w.u8(MSG.ERROR).u8(m.code).str(m.message);
      break;
    case 'notice':
      w.u8(MSG.NOTICE).u8(Math.max(0, NOTICE_KINDS.indexOf(m.kind))).str(m.text);
      break;
  }
  return w.bytes();
}

// ---------------------------------------------------------------- decode

/** Longest command name, chat line, player name and tool id a client may send. */
export const MAX_COMMAND_NAME = 64;
export const MAX_CHAT = 240;
export const MAX_NAME = 24;
export const MAX_TOOL = 40;
/** Most layers a VIEW names. */
export const MAX_VIEW = 16;
/** City ids: the default `main`, or 32 hex characters (128 random bits). */
export const CITY_ID = /^(main|[0-9a-f]{32})$/;

const finite = (v: number, what: string): number => {
  if (!Number.isFinite(v)) throw new WireError(`${what} is not a number`);
  return v;
};

/**
 * Decodes a client frame. Everything is checked against the format (sizes, numbers, UTF-8,
 * JSON); a command's payload is checked later by its validator (server/validate.ts).
 */
export function decodeClient(bytes: Uint8Array): ClientMsg {
  if (bytes.length > MAX_CLIENT_FRAME) throw new WireError(`frame of ${bytes.length} bytes`);
  const r = new Reader(bytes);
  const type = r.u8();
  let m: ClientMsg;
  switch (type) {
    case MSG.HELLO:
      m = { t: 'hello', protocol: r.u16(), build: r.str(64) };
      break;
    case MSG.JOIN:
      m = { t: 'join', city: r.str(64), name: r.str(MAX_NAME * 4), owner: r.str(64) };
      break;
    case MSG.RESUME:
      m = { t: 'resume', city: r.str(64), token: r.str(64) };
      break;
    case MSG.CMD:
      m = { t: 'cmd', seq: r.u32(), name: r.str(MAX_COMMAND_NAME), payload: r.json(MAX_CLIENT_FRAME) };
      break;
    case MSG.PING:
      m = { t: 'ping', stamp: finite(r.f64(), 'stamp') };
      break;
    case MSG.LEAVE:
      m = { t: 'leave' };
      break;
    case MSG.CHAT:
      m = { t: 'chat', text: r.str(MAX_CHAT * 4) };
      break;
    case MSG.CURSOR:
      m = { t: 'cursor', tile: r.i32(), tool: r.str(MAX_TOOL * 4) };
      break;
    case MSG.ROOM: {
      const body = r.json(4096);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new WireError('room change is not an object');
      const b = body as { role?: unknown; options?: unknown };
      const out: Extract<ClientMsg, { t: 'room' }> = { t: 'room' };
      if (b.role !== undefined && b.role !== null) {
        const role = b.role as { player?: unknown; role?: unknown };
        if (typeof role !== 'object' || !Number.isInteger(role.player) || (role.role !== 'builder' && role.role !== 'viewer')) throw new WireError('bad role change');
        out.role = { player: role.player as number, role: role.role };
      }
      if (b.options !== undefined && b.options !== null) {
        const o = b.options as Record<string, unknown>;
        if (typeof o !== 'object' || Array.isArray(o)) throw new WireError('bad options');
        const options: Partial<CityOptions> = {};
        for (const [k, v] of Object.entries(o)) {
          if (k === 'speed' && (v === 'owner' || v === 'anyone' || v === 'vote')) options.speed = v;
          else if (k === 'finance' && (v === 'owner' || v === 'builders')) options.finance = v;
          else if (k === 'disasters' && typeof v === 'boolean') options.disasters = v;
          else throw new WireError(`bad option ${k.slice(0, 20)}`);
        }
        out.options = options;
      }
      m = out;
      break;
    }
    case MSG.VIEW: {
      const n = r.u8();
      if (n > MAX_VIEW) throw new WireError(`a view of ${n} layers`);
      const layers: string[] = [];
      for (let k = 0; k < n; k++) layers.push(r.str(64));
      m = { t: 'view', layers };
      break;
    }
    default:
      throw new WireError(`unknown message ${type}`);
  }
  r.end();
  return m;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function asState(v: unknown): SimState {
  if (!isObj(v) || typeof v['tick'] !== 'number' || typeof v['size'] !== 'number') throw new WireError('bad state');
  return v as unknown as SimState;
}

/** Decodes a server frame (the client trusts the server's values, but never reads out of bounds). */
export function decodeServer(bytes: Uint8Array): ServerMsg {
  const r = new Reader(bytes);
  const type = r.u8();
  let m: ServerMsg;
  switch (type) {
    case MSG.WELCOME: {
      const b = r.json();
      if (!isObj(b) || typeof b['player'] !== 'number' || typeof b['token'] !== 'string') throw new WireError('bad welcome');
      m = { t: 'welcome', ...(b as unknown as Welcome) };
      break;
    }
    case MSG.REFUSE:
      m = { t: 'refuse', code: r.u8() as RefuseCode, reason: r.str() };
      break;
    case MSG.SNAPSHOT: {
      const reason = SNAPSHOT_REASONS[r.u8()] ?? 'sync';
      const state = asState(r.json());
      const layers = readLayers(r);
      const structures = r.json() as Structure[];
      const models = r.json() as Array<[string, unknown]>;
      if (!Array.isArray(structures) || !Array.isArray(models)) throw new WireError('bad snapshot');
      m = { t: 'snapshot', msg: { t: 'snapshot', reason, state, layers, structures, models } };
      break;
    }
    case MSG.DIFF: {
      const state = asState(r.json());
      const layers = readLayers(r);
      const structures = r.json() as StructurePatch | null;
      const models = r.json() as Array<[string, unknown]>;
      const events = r.json() as Array<[string, unknown]>;
      if (!Array.isArray(models) || !Array.isArray(events) || (structures !== null && !isObj(structures))) throw new WireError('bad diff');
      m = { t: 'diff', msg: { t: 'diff', state, layers, structures, models, events } };
      break;
    }
    case MSG.RESULT: {
      const seq = r.u32();
      const result = r.json(MAX_SERVER_FRAME, saveFromJson);
      if (!isObj(result) || typeof result['ok'] !== 'boolean') throw new WireError('bad result');
      m = { t: 'result', seq, result: result as unknown as CommandResult<unknown> };
      break;
    }
    case MSG.ROSTER: {
      const b = r.json();
      if (!isObj(b) || !Array.isArray(b['roster']) || !isObj(b['options'])) throw new WireError('bad roster');
      m = { t: 'roster', roster: b['roster'] as CityPlayer[], options: b['options'] as unknown as CityOptions, queue: Number(b['queue']) || 0 };
      break;
    }
    case MSG.S_CHAT:
      m = { t: 'chat', player: r.u16(), at: r.f64(), text: r.str() };
      break;
    case MSG.S_CURSOR:
      m = { t: 'cursor', player: r.u16(), tile: r.i32(), tool: r.str() };
      break;
    case MSG.PONG:
      m = { t: 'pong', stamp: r.f64() };
      break;
    case MSG.ERROR:
      m = { t: 'error', code: r.u8() as ErrorCode, message: r.str() };
      break;
    case MSG.NOTICE:
      m = { t: 'notice', kind: NOTICE_KINDS[r.u8()] ?? 'info', text: r.str() };
      break;
    default:
      throw new WireError(`unknown message ${type}`);
  }
  r.end();
  return m;
}

/** Cleans a player name: no control characters, trimmed, at most MAX_NAME characters. */
export function cleanName(name: unknown, fallback: string): string {
  let n = '';
  for (const ch of String(name ?? '')) if ((ch.codePointAt(0) ?? 0) >= 32 && ch !== '\u007f') n += ch;
  n = [...n.trim()].slice(0, MAX_NAME).join('').trim();
  return n || fallback;
}
