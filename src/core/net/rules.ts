/**
 * Who may send what on the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 2.4). The server checks
 * every command with `cityRefusal` before its payload validator and before the simulation; a
 * refused command never reaches the city.
 */
import type { CityOptions, CityRole } from './wire';

/** Commands only the owner may send, whatever the options. */
const OWNER_ONLY = new Set(['core.step', 'disasters.setEnabled']);
/** Bonds, the bailout and ordinances: owner only unless the options open them to builders. */
const FINANCE = new Set(['budget.issueBond', 'budget.repayBond', 'budget.acceptBailout', 'budget.setOrdinance']);
/** Starting a disaster by hand: owner only unless the options allow it. */
const DISASTERS = new Set(['disasters.trigger']);
/** Commands only the city server itself sends (player names). */
const SERVER_ONLY = new Set(['core.setPlayer']);

export const SPEED_COMMAND = 'core.setSpeed';

/**
 * The reason a player of this role may not send this replicated or host command, or null. Host
 * commands (new game, load) are the owner's.
 */
export function cityRefusal(role: CityRole, name: string, net: 'replicated' | 'host', options: CityOptions): string | null {
  if (SERVER_ONLY.has(name)) return 'Only the city server can do that';
  if (role === 'viewer') return 'Viewers cannot change the city';
  if (role === 'owner') return null;
  if (net === 'host') return "Only the city's owner can replace the city";
  if (OWNER_ONLY.has(name)) return "Only the city's owner can do that";
  if (FINANCE.has(name) && options.finance === 'owner') return "Only the city's owner can manage bonds and ordinances here";
  if (DISASTERS.has(name) && !options.disasters) return "Only the city's owner can start disasters here";
  if (name === SPEED_COMMAND && options.speed === 'owner') return "Only the city's owner can change the speed here";
  return null;
}

/** Player colours, in the order players join (readable on the map and in the list). */
export const PLAYER_COLORS = [
  '#e8b04a',
  '#58a6ff',
  '#ef6b73',
  '#5fd38d',
  '#c58af9',
  '#f08c3a',
  '#4fd1c5',
  '#e879b9',
  '#b8d94a',
  '#8f9bff',
  '#ff9f80',
  '#3fb8ff',
  '#d4a373',
  '#a3e4d7',
  '#ffd166',
  '#c9c9c9',
] as const;
