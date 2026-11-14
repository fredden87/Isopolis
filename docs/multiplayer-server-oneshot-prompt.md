# One-run prompt: carry out the city server multiplayer plan

You are going to carry out `docs/MULTIPLAYER_SERVER_PLAN.md` from start to finish in one long session,
without stopping to ask me questions. Isopolis is a browser city builder (Three.js, TypeScript, Vite)
with a deterministic simulation in a Web Worker. Today it has co-op multiplayer through deterministic
lockstep: every browser simulates, Trystero/Nostr carries peer-to-peer messages, and an optional relay
lives in `server/`. The plan replaces all of that with the model and tech of my other project
`gta2-web` (`/home/devbox/src/gta2-web`):

- an **authoritative Node server** that runs inside `vite dev` and `vite preview` on one HTTP port;
- the simulation in a `worker_thread` per city;
- browsers that send only commands and draw the state the server streams to them;
- **WebRTC data channels through geckos.io and node-datachannel**, with a reliable layer and a
  WebSocket fallback.

Afterwards I want to run `npm run build && npx vite preview --host 0.0.0.0`, open the game in two
browsers (one through the tailnet HTTPS URL), send an invite link to the second, and build together.
The single-player game must stay exactly as good as today and must still work from a static host with
no server.

Make reasonable decisions yourself, write them down, and keep going. The session is finished only when
the Definition of Done at the bottom is met.

## Read first

1. `docs/MULTIPLAYER_SERVER_PLAN.md`: the plan. It is the source of truth for the architecture, the
   phases, the file list and the acceptance checks. This prompt only adds how to work and what I have
   decided.
2. `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` and `docs/MULTIPLAYER_PLAN.md`: the slice architecture,
   the lint rules, and the multiplayer you are replacing. Knowing what it does keeps you from losing a
   feature.
3. The gta2-web reference implementation, **read-only**. Never edit anything in that repository; copy
   ideas and code into Isopolis and translate them to TypeScript:
   - `docs/multiplayer.md` (the main reference) and `docs/multiplayer-backlog.md`;
   - `server/multiplayer.js` (Vite plugin, one port, connection flow, `LIMITS`, `Bucket`);
   - `server/geckos.js` (geckos setup, UDP environment variables, announced candidates, the quirk guards);
   - `server/world.js` (worlds, slots, queue, resume holds, crash restart) and `server/roomWorker.js`;
   - `server/hosts.js` (Host and Origin checks);
   - `src/net/protocol.js` (`Writer`/`Reader`, `MSG`, versioning) and `src/net/datagram.js` (reliable layer);
   - `src/net/transport.js` (`GeckosTransport`, `FallbackTransport`, `WebSocketTransport`, `DelayedTransport`);
   - `src/app/multiplayer.js` (client reconnect, `sessionStorage` place);
   - the tests `tests/net*.test.js`, `tests/mp-geckos.test.js`, `tests/world.test.js` and
     `tests/real-multiplayer-server.test.js` (node-datachannel acting as the browser).
4. The Isopolis code the plan touches:
   - `src/core/worker/{host,protocol,connection,bootstrap}.ts`, `src/app/{sim.worker,simSlices,main}.ts`;
   - `src/core/client/{simClient,clientCore}.ts`;
   - `src/core/net/*` and `src/features/multiplayer/*`;
   - `src/core/bus/commands.ts`, `src/core/sim/{simCore,contracts}.ts`, `vite.config.ts`;
   - `tests/integration/{multiplayer,net}.test.ts` and `tests/e2e/multiplayer.spec.ts`.

## Decisions I have made

1. **Scope:** all four phases, in order. Phases 1–3 build the new path behind `?mp=server` while the
   old lockstep multiplayer keeps working. Phase 4 deletes the old path. Do not start phase 4.5 (the
   removal) until the new path passes every co-op scenario from the old
   `tests/integration/multiplayer.test.ts` that still makes sense with a server.
2. **Open questions in the plan:**
   - An empty city pauses, and its worker stops after 5 minutes.
   - Loading a city into a running one is owner-only.
   - WebRTC (phase 3) is in scope. It must degrade to WebSocket on its own when the native module or
     UDP is unavailable.
3. **Dependencies:**
   - Pin as the plan says: `@geckos.io/client@^3.1.0`, `@geckos.io/server@^3.1.0`,
     `node-datachannel@0.32.1` (exact) and `ws@^8.22.0`.
   - No other new runtime dependency without a `docs/DECISIONS.md` entry saying why.
   - Bundle the Node simulation with the esbuild that Vite already brings. Do not add `tsx` or
     `vite-node` to the server's runtime path.
4. **Determinism stays.** Lockstep no longer needs it, but keep `core/sim/detMath.ts`, lint rule 5 and
   the cross-browser golden test. Do not change simulation maths or golden hashes in this work. If a
   change seems to need that, it is outside the scope of this plan: stop that part and record it.
5. **Validators:** every `replicated` and `host` command gets a payload validator next to its
   `defineCommand`. A test lists every such command and fails if one has no validator. Tighten
   validation if needed, but never loosen what a command may do in single player.
6. **Single player** keeps `LoopbackSession` and the local worker. If you move pacing out of the
   `Sequencer` (step 4.5), Warp must reach the same ticks per second as before: measure before and
   after, in the worker.

## How to work in a long session

- **The repository is your memory.** Your context will be summarised several times.
  - After every finished step, update the Status column in `docs/MULTIPLAYER_SERVER_PLAN.md`.
  - Append a section `# Multiplayer v2 (docs/MULTIPLAYER_SERVER_PLAN.md), branch multiplayer-server`
    to `docs/PROGRESS.md`, with what you did, what you verified and what comes next.
  - When you resume or are unsure, read those two first.
  - Record non-obvious decisions in `docs/DECISIONS.md`.
- **Keep it green.** After every step, `npm run typecheck && npm run lint && npm run test && npm run build`
  must pass, and `npm run check` must pass at the end of every phase. Never weaken or skip a test to get
  there. A test of the old multiplayer may be deleted only in phase 4.5, together with the code it
  tests, and only once its scenario is covered by a new server test (say which one in the commit
  message).
- **Git:**
  - Work on a new branch `multiplayer-server` from `main`.
  - Commit `docs/MULTIPLAYER_SERVER_PLAN.md` and this prompt first if they are not committed yet.
  - Commit after every green step with a clear message.
  - Do not push and do not open a pull request; I will do that after looking at the result.
- **Security matters now.** The server faces every tailnet and LAN device.
  - Nothing a client sends may crash the server or a city worker.
  - Every failure on a connection ends in closing that connection.
  - Fuzz every message type and every command payload in tests.
- **Subagents:**
  - Phase 1 freezes the wire format (`core/net/wire.ts`), the `RemoteConnection` / `ServerSession`
    seam and the city-process interface. Do phase 1 yourself.
  - After that, you may hand independent parts to subagents in parallel, each owning its own files.
    Examples: the validators per slice (2.4), the reliable layer and transports (3.4–3.5), the geckos
    server setup (3.2–3.3), and persistence (4.2). Give each the plan, the frozen interfaces and the
    test it must pass; you integrate.
  - After each phase, have a fresh reviewer that has not seen the work review the diff for:
    - commands that bypass the server's rules or validators;
    - per-player state leaking between players;
    - unbounded buffers or queues;
    - crash paths from malformed input;
    - single-player regressions.

    Fix every real finding.
- **The stuck rule.** If the same problem survives three serious attempts, take the simpler approach
  that works, record it in `docs/DECISIONS.md`, and move on. For example, if WebRTC cannot be made to
  work in tests here, keep the WebSocket path and document what blocks WebRTC.
- **Do not stop early.** Finishing a phase is not finishing the task.

## Facts about this machine and this codebase

- **Machine and deploy:**
  - Linux under WSL2, Node 24, npm with `package-lock.json`.
  - Run `npm ci` first if `node_modules` is missing or stale. npm 11 needs `allowScripts` for
    `node-datachannel@0.32.1` to install its prebuilt binary (see gta2-web's `package.json`).
  - No GPU: headless Chromium renders WebGL in software. Screenshots are valid, frame rates are not.
  - The game is deployed with `vite preview` behind `tailscale serve` (HTTPS on port 8446, local port
    5182). `tailscale serve` proxies only TCP, so WebRTC UDP must reach the machine's Tailscale or LAN
    IP directly.
  - gta2-web already uses UDP port 5181, so pick another one (for example 5183) in the docs.
- **The server's starting point:**
  - `SimHost` already turns the simulation into `snapshot`, `diff` and `result` messages
    (`core/worker/protocol.ts`).
  - `SimConnection` (`core/worker/connection.ts`) is the seam a `RemoteConnection` implements.
  - `localConnection` already runs `SimCore` + `SimHost` in-process in Node for tests, so the
    simulation is known to run in Node. Only the bundling for a `worker_thread` and the `@core` /
    `@features` aliases are new.
  - `commandNet()` already marks every command `local`, `host` or `replicated`.
  - `SimCore` already has `players`, `actor`, per-player undo, `Notice.by` and `CoreModels.Spending`.
  - `core/net/rules.ts` already has `refusal()`, roles and room options.
- **Lint:**
  - `npm run lint` rejects words such as "placeholder", "stub" and "TODO" anywhere under `src/`.
  - It enforces the slice import rules (`core/` never imports `features/`).
  - Extend `scripts/check-architecture.mjs` so `server/` never imports render, ui, DOM or Three.js code.
- **Tests must not depend on the internet.** Run the server in-process on an ephemeral port. For
  WebRTC tests, use node-datachannel's `RTCPeerConnection` as the browser, as gta2-web does, with host
  candidates only (no STUN).
- **The old relay `server/` folder** has its own `package.json` and a `test:server` script in `check`.
  The new server code is part of the main package. Rename or remove the old one as phase 4.5 says, and
  keep `npm run check` meaningful throughout.

## Definition of Done

Check every item and record the evidence in `docs/PROGRESS.md`.

1. **Plan status:** every step in phases 1–4 is `done` or `verified`. Anything that truly needs my
   hardware, network or firewall stays `todo` with exact instructions for me: a Windows Hyper-V
   firewall rule for UDP under WSL2, internet play through a forwarded UDP port or
   `ISOPOLIS_MP_ICE_SERVERS`, or a test across two physical machines.
2. **Single player unchanged:**
   - `npm run check` passes, including the soak, the determinism golden test and the existing e2e tests.
   - Warp reaches the same ticks per second as before.
   - A static build served without the server plays single player and says the city server is
     unreachable in the Multiplayer menu.
3. **One port:** `vite preview` serves the page, `/mp/health`, the WebSocket on `/mp` and the geckos
   signalling. A wrong Host or Origin is refused, and an outdated build is told to reload.
4. **Two-page e2e test:** host a city, join it with an invite link, build from both pages, chat, close
   and reopen a tab (back as the same player), and repeat over `?mptransport=ws`.
5. **Server rules:** viewer refusal, owner-only commands, per-player undo, speed votes, rate-limit
   strikes, the player and address limits, and the queue are covered by tests. Fuzzing every message
   and command payload never kills a worker.
6. **WebRTC:** a real-server test with node-datachannel as the browser joins over WebRTC. Loss and
   reordering still deliver every DIFF in order, and with UDP blocked the client falls back to
   WebSocket within 7 s.
7. **Persistence:** two cities run side by side. Restarting the server brings both back, losing at most
   one in-game month. A crashing worker restarts from its last save.
8. **Removal:** no Trystero, Nostr, lockstep sequencer frames, month-hash resync or old relay code is
   left. `package.json` has no `trystero`, and `VITE_TURN_*` and `VITE_RELAY_URL` are gone from code
   and docs.
9. **Measured budgets are written into the plan:**
   - first-SNAPSHOT bytes and load time for the demo city and for a 256×256 city;
   - DIFF bytes per second per client at warp with 8 players;
   - server CPU per tick with 16 bots;
   - whether interest management (4.4) was needed.
10. **Docs:**
    - README "Play with friends" describes the server flow.
    - `docs/SELF_HOSTING.md` covers `npm run build && vite preview`, every `ISOPOLIS_MP_*` and
      `ISOPOLIS_ALLOWED_HOSTS` variable, the UDP port, tailnet and LAN.
    - `docs/ARCHITECTURE.md` explains the server, the wire format and `RemoteConnection`.
    - `docs/DECISIONS.md` has the "authoritative server instead of lockstep" entry, superseding the
      old ones.
    - `docs/MULTIPLAYER_PLAN.md` is marked as replaced.

## Final report

End with a short report:
- what was built, and what you verified and how;
- the measured numbers (snapshot size and load time, DIFF bandwidth, server CPU per tick, Warp ticks
  per second before and after, WebRTC versus WebSocket round trip on this machine);
- what you dropped or simplified and why;
- what is left for me (firewall rules, internet play, a two-machine test), with the exact environment
  variables to set for my `/build-deploy` deployment.

Say plainly if any security or crash path from client input is still open.
