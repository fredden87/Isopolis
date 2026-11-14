/**
 * Network protocol of a multiplayer session (docs/MULTIPLAYER_PLAN.md). Only commands travel:
 * players send intents to the sequencer, the sequencer sends frames to everyone. A full
 * snapshot is sent only when a player joins or must be resynced.
 *
 * Messages are plain JSON; typed arrays (layers in a snapshot) use the run-length base64
 * encoding of save files (`core/persistence/codec.ts`).
 */
import type { FrameMsg } from '../worker/protocol';
import { saveFromJson, saveToJson } from '../persistence/codec';

/** Bumped on any incompatible change of the messages below. */
export const PROTOCOL_VERSION = 1;

/** A player wants to run a command. `seq` is the player's own counter; results come back under it. */
export interface Intent {
  player: number;
  seq: number;
  name: string;
  payload: unknown;
}

/** Player roles (step 5.4). Viewers send no intents. */
export type Role = 'host' | 'builder' | 'viewer';

export interface RosterEntry {
  id: number;
  name: string;
  /** CSS colour, e.g. `#e0b04a`. */
  color: string;
  role: Role;
  online: boolean;
}

/** Room options the host can change (phase 5). */
export interface RoomOptions {
  /** Who may change the speed: only the host, anyone, or a majority vote. */
  speed: 'host' | 'anyone' | 'vote';
  /** Bonds, loans and ordinances: host only, or every builder. */
  finance: 'host' | 'builders';
  /** May guests start disasters from the menu? */
  disasters: boolean;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = { speed: 'host', finance: 'host', disasters: false };

/**
 * A network snapshot: everything a joining player needs to continue exactly where the host is.
 * `save` is the ordinary save (`SimCore.save()`); `extra` is state that is not in save files but
 * still shapes the future (undo records, the speed, notice cooldowns).
 */
export interface NetSnapshot {
  tick: number;
  save: unknown;
  extra: unknown;
}

export type NetMessage =
  /** Guest → host, first message. */
  /** `playerId` + `token`: rejoin as that player (the token came with the earlier welcome). */
  | { t: 'hello'; name: string; protocol: number; build: string; playerId?: number; token?: string; ping: number }
  /** Host → guest: who you are, the room, and the snapshot to start from (frames after `frame` follow). */
  | {
      t: 'welcome';
      playerId: number;
      /** Secret for rejoining as this player (kept by the guest with the player id). */
      token: string;
      roster: RosterEntry[];
      options: RoomOptions;
      snapshot: NetSnapshot;
      frame: number;
      inputDelay: number;
      ping: number;
    }
  /** Host → guest: the join was refused (version mismatch, room full, wrong password). */
  | { t: 'refuse'; reason: string; code: 'version' | 'full' | 'denied' }
  /** Guest → host. */
  | { t: 'intent'; intent: Intent }
  /** Host → everyone. */
  | { t: 'frame'; frame: FrameMsg }
  /** Host → one guest: an intent was refused before sequencing (role or rule), so its promise fails. */
  | { t: 'rejected'; seq: number; error: string }
  /** Guest → host: my state hash at the start of a month. */
  | { t: 'hash'; tick: number; hash: string }
  /** Host → guest(s): replace your simulation with this snapshot, then follow frames after `frame`. */
  | {
      t: 'resync';
      reason: 'desync' | 'load' | 'behind';
      snapshot: NetSnapshot;
      frame: number;
      /** On a desync: the host's per-slice hashes at the tick that differed, for the guest's log. */
      check?: { tick: number; slices: Record<string, string> };
    }
  | { t: 'roster'; roster: RosterEntry[]; options: RoomOptions }
  /** Unsequenced: where a player points and which tool they hold (step 5.5). */
  | { t: 'cursor'; player: number; tile: number; tool: string | null }
  | { t: 'chat'; player: number; text: string; at: number }
  /** A guest's request for the host to change room options, kick, or a speed vote. */
  | { t: 'vote'; player: number; speed: number }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number }
  /** Guest → host: frames up to `frame` are applied (slow-guest detection). */
  | { t: 'ack'; frame: number; tick: number }
  | { t: 'bye' }
  // ---- relay only (docs/MULTIPLAYER_PLAN.md phase 4): a client talks to a self-hosted relay that
  // runs the sequencer but no simulation. The relay speaks the host's messages above as well.
  /** Relay → client, first message: prove that you know the room password. */
  | { t: 'challenge'; nonce: string }
  /** Creator → relay, before its `auth`: create this room with this password verifier. */
  | { t: 'create'; room: string; keyHash: string }
  /** Client → relay: HMAC-SHA256 of the challenge nonce, keyed with the room's verifier. */
  | { t: 'auth'; room: string; mac: string }
  /** Relay → client: you are (or are no longer) the clock that paces the room (step 4.3). */
  | { t: 'clock'; on: boolean }
  /** Clock client → relay: raise the frame limit to `upTo`; the clock's own state comes along. */
  | { t: 'tick'; upTo: number; state: RelayClockState }
  /** Relay → clock client: send a snapshot of your simulation. Creator → relay: id 0, the first city. */
  | { t: 'snapshotReq'; id: number }
  | { t: 'snapshot'; id: number; snapshot: NetSnapshot }
  /** Client → relay: month digests in batches (the clock's are the reference; it may add per-slice hashes). */
  | { t: 'hashes'; reports: Array<{ tick: number; hash: string; slices?: Record<string, string> }> }
  /** Host-role client → relay: stop stamping, a host command (new game, load) will replace the city. */
  | { t: 'hold' }
  /** Relay → that client: stamping stopped after frame `frame`. */
  | { t: 'held'; frame: number }
  /** Host-role client → relay: the new city; every other player is resynced to it. */
  | { t: 'replace'; snapshot: NetSnapshot }
  /** Host-role client → relay: the host command failed, carry on with the old city. */
  | { t: 'release' }
  /** Host-role client → relay: room options and roles (as HostSession.setOptions / setRole). */
  | { t: 'options'; options: Partial<RoomOptions> }
  | { t: 'role'; player: number; role: Exclude<Role, 'host'> };

/** What the clock client reports with each tick request (the relay learns speed and founding). */
export interface RelayClockState {
  tick: number;
  speed: number;
  founded: boolean;
  frame: number;
  upTo: number;
  speedCmds: number;
}

/** JSON text of a message (typed arrays compressed as in save files). */
export function encodeMessage(msg: NetMessage): string {
  return saveToJson(msg);
}

/** Parses a message. Throws on malformed text; callers drop such messages. */
export function decodeMessage(text: string): NetMessage {
  const msg = saveFromJson(text) as NetMessage;
  if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') throw new Error('Malformed message');
  return msg;
}
