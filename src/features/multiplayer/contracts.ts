/**
 * multiplayer slice contract. The slice has no simulation part: networking is `core/net`, and the
 * simulation only knows player ids and names (`CoreCommands.SetPlayer`). Other slices name the
 * player behind a command with `sim.actorName()`.
 */
export const MULTIPLAYER_WINDOWS = { players: 'multiplayer.players', chat: 'multiplayer.chat' } as const;
