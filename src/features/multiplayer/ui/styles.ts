/** Styles of the multiplayer slice (badge, players, chat, cursors). */
export const MULTIPLAYER_CSS = `
.mp-badge { cursor: pointer; padding: 0 8px; white-space: nowrap; font-size: 12px; }
.mp-badge.mp-hosting, .mp-badge.mp-joined { color: #8fe3a8; }
.mp-badge.mp-connecting { color: #f0c96a; }
.mp-badge.mp-lost, .mp-badge.mp-refused { color: #ff8a8a; }
.mp-players { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.mp-player { display: flex; align-items: center; gap: 8px; }
.mp-player.mp-offline { opacity: 0.55; }
.mp-dot { width: 12px; height: 12px; border-radius: 50%; flex: none; box-shadow: 0 0 0 1px rgba(0,0,0,0.4); }
.mp-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-options .iso-row { justify-content: space-between; }
.mp-link { width: 100%; box-sizing: border-box; font-family: monospace; font-size: 12px; margin: 6px 0; }
.mp-chat-log { height: 230px; overflow-y: auto; font-size: 13px; line-height: 1.4; margin-bottom: 6px; }
.mp-chat-line { word-wrap: break-word; }
.mp-chat-input { width: 100%; box-sizing: border-box; }
.mp-cursors { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.mp-cursor { position: absolute; transform: translate(-50%, -50%); pointer-events: none; }
.mp-cursor-mark { width: 22px; height: 12px; border: 2px solid; border-radius: 50%; margin: 0 auto; background: rgba(255,255,255,0.12); }
.mp-cursor-label { margin-top: 2px; padding: 1px 6px; border-radius: 8px; font-size: 11px; color: #111; white-space: nowrap; text-align: center; }
.mp-ghosts { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.mp-ghost { position: absolute; left: 0; top: 0; width: 1px; height: 1px; transform-origin: 0 0; background: var(--mp-ghost, #999); opacity: 0.45; pointer-events: none; animation: mp-ghost-pulse 1.1s ease-in-out infinite alternate; }
@keyframes mp-ghost-pulse { from { opacity: 0.3; } to { opacity: 0.6; } }
@media (prefers-reduced-motion: reduce) { .mp-ghost { animation: none; } }
`;
