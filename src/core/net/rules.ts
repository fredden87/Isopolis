/**
 * Who may send what (docs/MULTIPLAYER_PLAN.md steps 5.3, 5.4 and 5.8). The host's session checks
 * every intent before it is sequenced; a refused intent never reaches any simulation.
 */
import type { NetSnapshot, Role, RoomOptions } from './protocol';
import type { FollowerReport } from './sequencer';

/** Commands only the host may send, whatever the room options. */
const HOST_ONLY = new Set(['core.step', 'core.setPlayer', 'disasters.setEnabled']);
/** Bonds, the bailout and ordinances: host only unless the room opens them to builders. */
const FINANCE = new Set(['budget.issueBond', 'budget.repayBond', 'budget.acceptBailout', 'budget.setOrdinance']);
/** Starting a disaster by hand: host only unless the room allows it. */
const DISASTERS = new Set(['disasters.trigger']);

export const SPEED_COMMAND = 'core.setSpeed';

/** Returns the reason an intent is refused, or null when the player may send it. */
export function refusal(role: Role, name: string, options: RoomOptions): string | null {
  if (role === 'host') return null;
  if (role === 'viewer') return 'Viewers cannot change the city';
  if (HOST_ONLY.has(name)) return 'Only the host can do that';
  if (FINANCE.has(name) && options.finance === 'host') return 'Only the host can manage bonds and ordinances in this room';
  if (DISASTERS.has(name) && !options.disasters) return 'Only the host can start disasters in this room';
  if (name === SPEED_COMMAND && options.speed === 'host') return 'Only the host can change the speed in this room';
  return null;
}

/** Player colours, in the order players join (readable on the map and in the list). */
export const PLAYER_COLORS = ['#e8b04a', '#58a6ff', '#ef6b73', '#5fd38d', '#c58af9', '#f08c3a', '#4fd1c5', '#e879b9'] as const;

export const MAX_PLAYERS = 8;

/** Ticks of input delay for a round-trip time at a speed (step 2.5): ceil(rtt / tick) + 1, capped. */
export function inputDelayFor(rttMs: number, ticksPerSecond: number): number {
  if (!(ticksPerSecond > 0) || ticksPerSecond === Infinity) return 0;
  const tickMs = 1000 / ticksPerSecond;
  return Math.min(8, Math.ceil(rttMs / tickMs) + 1);
}

// ---------------------------------------------------------------- relay (phase 4)

/** One game year in ticks: the relay asks for a fresh snapshot this often (step 4.2). */
export const RELAY_SNAPSHOT_TICKS = 288;
/** Most ticks a single clock request may raise the relay's frame limit by. */
export const RELAY_MAX_TICK_STEP = 20000;

/**
 * The follower state a snapshot describes (the relay resets its sequencer from it, the clock
 * client its pacer). `founded` comes from the save; the rest from the snapshot's extra state.
 */
export function snapshotReport(s: NetSnapshot): FollowerReport {
  const extra = (s.extra ?? {}) as Partial<{ speed: number; upTo: number; frame: number; speedCmds: number }>;
  const save = (s.save ?? {}) as { core?: { city?: { founded?: unknown } } };
  const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const tick = num(s.tick, 0);
  return {
    tick,
    upTo: num(extra.upTo, tick),
    speed: num(extra.speed, 0),
    founded: save.core?.city?.founded === true,
    frame: num(extra.frame, 0),
    speedCmds: num(extra.speedCmds, 0),
  };
}
