/**
 * The server's check of a client's command (docs/MULTIPLAYER_SERVER_PLAN.md step 2.4), before it
 * reaches the city's simulation: the command exists, its network mode, the player's role and the
 * city's options (core/net/rules.ts cityRefusal), and its payload validator.
 */
import { commandNet, commandValidator, isCommand, type CommandNet } from '../src/core/bus/commands';
import { cityRefusal } from '../src/core/net/rules';
import type { CityOptions, CityRole } from '../src/core/net/wire';
import './commandTable';

/** Largest payload a command may carry (JSON characters). */
export const MAX_PAYLOAD = 512 * 1024;

/**
 * `local` commands only read this player's view of the city (inspect, graphs, save, hash): the
 * server runs them for the player. These local commands are refused: they would change the city.
 */
const LOCAL_REFUSED = new Set(['core.debugDesync']);

export type CommandCheck = { ok: true; net: CommandNet } | { ok: false; error: string };

export function checkCommand(name: string, payload: unknown, role: CityRole, options: CityOptions, size: number, maxPayload = MAX_PAYLOAD): CommandCheck {
  if (!isCommand(name)) return { ok: false, error: `Unknown command: ${name.slice(0, 64)}` };
  const net = commandNet(name);
  if (net === 'local') {
    if (LOCAL_REFUSED.has(name)) return { ok: false, error: 'That command is not available on the city server' };
  } else {
    const why = cityRefusal(role, name, net, options);
    if (why) return { ok: false, error: why };
  }
  const validate = commandValidator(name);
  if (!validate) return { ok: false, error: 'That command cannot be sent to the city server' };
  if (maxPayload !== Infinity) {
    let text: string;
    try {
      text = JSON.stringify(payload ?? null);
    } catch {
      return { ok: false, error: 'That command is malformed' };
    }
    if (text.length > maxPayload) return { ok: false, error: 'That command is too large' };
  }
  let why: string | null;
  try {
    why = validate(payload, { size });
  } catch {
    why = 'is malformed';
  }
  if (why) return { ok: false, error: `Refused ${name}: ${why}` };
  return { ok: true, net };
}
