# Multiplayer plan v2: an authoritative city server (the gta2-web model)

This plan replaces today's multiplayer (deterministic lockstep, peer-to-peer through Trystero and
Nostr, with an optional relay in `server/`; see `docs/MULTIPLAYER_PLAN.md`). It moves to the model
and tech that `gta2-web` uses (`/home/devbox/src/gta2-web`, `docs/multiplayer.md` there):

- One **authoritative Node server**, running inside the Vite dev and preview server.
- The simulation runs in a `worker_thread` on the server, one per city.
- Browsers send only **commands** and draw the state the server streams to them.
- The transport is **WebRTC data channels through geckos.io and node-datachannel**, with a home-made
  reliable layer and a **WebSocket fallback**. Everything except the UDP data shares one HTTP port.

There are four phases. Status values follow `docs/PLAN.md`: `todo`, `in-progress`, `done`, `verified`.

**Ground rules for every phase**

- **The server owns the city.** It runs the only simulation that counts. A client never sends
  state, only `{ seq, name, payload }` commands, which the server checks and runs on its own tick. A
  client's simulation worker is not used in a multiplayer game.
- **The state stream reuses the worker protocol.** `SimHost` already turns the simulation into
  `snapshot`, `diff` and `result` messages (`core/worker/protocol.ts`). The server's `SimHost` produces
  them and the server sends them on. In the browser, a `RemoteConnection` implements the existing
  `SimConnection` (`core/worker/connection.ts`), so `ClientCore`, the renderer and the UI cannot tell
  a remote city from a local worker.
- **Single player stays exactly as it is:** `LoopbackSession` with a local worker, and no server
  needed. A static build with no server (any static host) keeps working. The Multiplayer menu then
  says the city server is unreachable.
- **One port.** One `http.Server` carries the page, `/mp/health`, the geckos signalling
  (`/.wrtc/v2/...`) and the WebSocket upgrade on `/mp`. `tailscale serve` therefore covers everything
  except the WebRTC UDP data, which goes straight to the machine's Tailscale or LAN IP (the same
  setup as gta2-web).
- **Exact build match.** HELLO carries `PROTOCOL_VERSION` and `BUILD_ID` (`core/net/build.ts`, the
  SHA-256 of `src/`). The server accepts only its own build and tells an older page to reload.
- **Friends-only trust, but nothing a client sends can crash the server.** Use token buckets, frame
  size limits, per-command payload validation, and Host and Origin checks against DNS rebinding.
- **Slice rules still apply.** The server code lives in a new top-level `server/` folder (it
  replaces the relay) and imports only `core/` and the slices' `contracts.ts` and `sim/` code. It
  never imports render, ui or DOM code. `scripts/check-architecture.mjs` enforces this.
- **Keep the old stack until the new one is verified.** Phases 1–3 build the new path behind
  `?mp=server`. Phase 4 deletes the lockstep networking. `npm run check` stays green after every
  phase.

---

## Target architecture

```
 Browser (any number, up to 16 per city)        Node: vite dev / vite preview (one HTTP port)
┌───────────────────────────────────┐          ┌──────────────────────────────────────────────┐
│ UI ─cmd─▶ ClientCore ─▶ SimClient │          │ isopolisMultiplayerPlugin                    │
│              ▲            │       │  HELLO   │  ├ /mp/health      (JSON: cities, players)   │
│   snapshot / │            ▼       │  CMD     │  ├ /mp             (WebSocket fallback)      │
│   diff /     │   RemoteConnection │─────────▶│  ├ /.wrtc/v2/*     (geckos signalling)       │
│   result     │   (SimConnection)  │          │  └ Cities ──▶ City (rooms, roles, limits)    │
│              └─── codec ◀─────────│◀─────────│        │  bytes in / bytes out                │
│   Transport: Geckos ─6 s─▶ WS     │ WELCOME  │        ▼                                     │
└───────────────────────────────────┘ SNAPSHOT │  worker_thread per city: SimHost + SimCore   │
            ▲  UDP (WebRTC data channel)  DIFF │  (same code as the browser worker, bundled  │
            └───────────────────────────────── │   for Node by esbuild)  ─▶ autosave to disk │
                                         RESULT└──────────────────────────────────────────────┘
```

**Mapping to gta2-web (concept → Isopolis):**

| gta2-web | Isopolis |
|---|---|
| `gta2MultiplayerPlugin` with `configureServer` and `configurePreviewServer` (`server/multiplayer.js`) | `isopolisMultiplayerPlugin` in `server/plugin.ts`, registered in `vite.config.ts` |
| `World` / `Worlds`, a worker per world, idle stop after 5 min, crash restart (`server/world.js`) | `City` / `Cities`. A city also saves to disk, because a city lives for weeks, not one match |
| `RoomGame.step(cmds)` at 30 Hz, snapshots at 20 Hz | `SimHost` paced as today (speed setting). State goes out at most 10 times a second, as cumulative `diff`s |
| Delta against the snapshot the client acknowledged | A reliable ordered stream of `diff`s. A gap or a slow client gets a fresh full `snapshot` (as `resync` does today) |
| Interest radius of 24 blocks | Phase 4, only if measured necessary: per-chunk layer patches limited to the client's camera rectangle |
| Client prediction plus reconciliation | Not needed for a city. Instead, an **optimistic ghost** of the pending command (zone, road, building), removed when its `result` arrives |
| Interpolation 100 ms in the past | Not needed. Diffs are applied as they arrive, as from the local worker |
| Binary `Writer`/`Reader` and `MSG` numbers (`src/net/protocol.js`) | `core/net/wire.ts`: binary envelope, raw typed arrays for layer patches, JSON for small parts |
| `datagram.js`: kind byte, u32 seq, ACK plus a 32-bit mask, RFC 6298 RTO | Ported to `core/net/datagram.ts` with the same constants |
| HELLO with code version, JOIN or RESUME, WELCOME, token held for 60 s, `sessionStorage` | The same, plus a long-lived **owner token** in `localStorage` for the city's creator |
| `GTA2_MP_UDP_PORT_MIN/MAX`, `_ANNOUNCE`, `_BIND`, `_ICE_SERVERS`, `GTA2_MP_GECKOS=0`, `GTA2_ALLOWED_HOSTS` | `ISOPOLIS_MP_*` with the same meanings |

**What stays, what goes:**

| Today | In this plan |
|---|---|
| `CommandNet` (`local`, `host`, `replicated`), `commandNet()`, `actor`, per-player undo, `SimCore.players`, `core.setPlayer`, `Notice.by`, `CoreModels.Spending` | **Keep.** The server sets the actor for every command it runs |
| `SessionPort` / `ClientPort`, `LoopbackSession` | **Keep.** Add `ServerSession implements SessionPort` |
| `core/net/rules.ts` (`refusal`, `HOST_ONLY`, `FINANCE`, `DISASTERS`, colours), `RoomOptions`, roles, votes | **Keep and move the checks to the server.** "Host" becomes the city's **owner** |
| `features/multiplayer/*` (menu, Players window, chat, cursors, badge, invite modal) | **Keep and rewire** to `ServerSession` |
| `FollowerSnapshot`, `saveVolatile`, `core/persistence/codec.ts`, `BUILD_ID` | **Keep.** The join snapshot is `SimHost`'s `snapshot` message, and city files on disk use the save codec |
| `detMath.ts` and lint rule 5 | **Keep.** No longer needed by the network, but the golden replay, saves and the cross-browser test still rely on them |
| `Sequencer`, frames, `FrameMsg`, `hashAt`, `HostSession`, `GuestSession`, `relay.ts`, `trysteroTransport.ts`, `wsTransport.ts`, `BroadcastTransport`, the relay `server/`, `trystero`, the build-time TURN and relay URL variables | **Remove in phase 4.** The loopback path keeps only the parts single player uses |

---

## Phase 1: City server foundation (one port, WebSocket only)

Get one city running on the server and two browsers watching and building in it over a plain
WebSocket. No WebRTC yet, no rooms (one city named `main`), no persistence.

| # | Step | Files | Status |
|---|---|---|---|
| 1.1 | **Node build of the simulation.** Add `server/simWorker.ts`, a `worker_thread` entry that calls `createSim(registrars)` with the same registrars as `src/app/sim.worker.ts` (`src/app/simSlices.ts`) and wraps it in `SimHost`, wired to `parentPort`. Bundle it with esbuild (already installed through Vite) to `dist-server/simWorker.mjs`, honouring the `@core` and `@features` aliases. Run it in `npm run build` (`build:server`) and as an esbuild watch during `npm run dev`. Lint: no DOM, Three.js or `window` reachable from this entry. | `server/simWorker.ts`, `server/build.mjs`, `package.json`, `scripts/check-architecture.mjs` | verified (`dist-server/simWorker.mjs`; build fails on Three.js / client imports; architecture rule 6) |
| 1.2 | **Vite plugin, one port.** `isopolisMultiplayerPlugin()` in both `configureServer` and `configurePreviewServer`: middleware `/mp/health` (JSON: build, cities, players, slots), a `ws` `noServer` upgrade on `/mp` only (Vite's HMR upgrades pass through), and the Host and Origin checks ported from gta2-web's `server/hosts.js`. Extra allowed hosts come from `ISOPOLIS_ALLOWED_HOSTS` (for example the tailnet name). | `server/plugin.ts`, `server/hosts.ts`, `vite.config.ts` | verified (`tests/integration/server.test.ts`: health, Origin and Host refused) |
| 1.3 | **Binary wire format.** In `core/net/wire.ts`: a little-endian `Writer`/`Reader` over `DataView`, `MSG` numbers that are never reused, and `PROTOCOL_VERSION = 2`. Client to server: HELLO, JOIN, RESUME, CMD, PING, LEAVE, CHAT, CURSOR. Server to client: WELCOME, REFUSE, SNAPSHOT, DIFF, RESULT, ROSTER, CHAT, CURSOR, PONG, ERROR. `LayerPatch.idx` and `val` are written as raw typed arrays; models and events as length-prefixed JSON. Golden encode/decode tests for every message. | `core/net/wire.ts`, `core/net/wire.test.ts` | verified (`decodeClient`/`decodeServer` round trips; fuzzed in `server-validators` and `server-coop`) |
| 1.4 | **City process.** `server/city.ts` starts the worker on first join and keeps the latest `snapshot` plus the cumulative diffs since it. The worker's `diff`s are coalesced to at most 10 per second (layer patches merged by cell, structure add/chg/del folded, latest `state` and models), encoded **once**, and the same bytes go to every client. `result`s go only to the sender. | `server/city.ts`, `server/diffMerge.ts` | verified (`server/diffMerge.ts`; diffs ≤10/s encoded once per overlay set) |
| 1.5 | **Remote connection in the browser.** `RemoteConnection implements SimConnection` turns a transport into `onMessage(ToClient)` and `post(ToSim)`. `ServerSession implements SessionPort` sends replicated and host commands as CMD with a per-page `seq`, and resolves them from RESULT. `SimClient.useSession()` swaps the local worker connection for the remote one; `ClientCore` treats the first SNAPSHOT as `reason: 'sync'`. Behind `?mp=server`. | `core/net/remoteConnection.ts`, `core/net/serverSession.ts`, `core/client/simClient.ts`, `src/app/main.ts` | verified (`?city=` links; `SimClient.useConnection`; e2e) |
| 1.6 | **Integration test, in-process.** Start the plugin on an ephemeral port with a real `http.Server`. Two `ws` clients join, one zones and builds a road, and both receive the same layer state. A malformed frame closes only that socket. | `tests/integration/server.test.ts` | verified |

**Acceptance:** `npm run preview` and two browser tabs on `/?mp=server` show one city. Building in
one tab appears in the other within 200 ms on the LAN, with nothing simulated in the guests.
`npm run check` is green and single player is unchanged.

**Risks:** the bundled simulation may pull in browser-only code through a slice's `sim/` imports.
The lint in 1.1 and an esbuild `platform: 'node'` build that fails on DOM globals catch this early.
Big cities make the first SNAPSHOT large (0.3 MB of JSON today). The binary encoding plus
`permessage-deflate` keeps it well under that; measure it in 1.6.

---

## Phase 2: Players, rules and the co-op features on the server

Make the server a proper game host: identity, reconnect, roles and permissions, limits, and the
existing co-op UI (roster, chat, cursors, spending), now enforced by the server.

| # | Step | Files | Status |
|---|---|---|---|
| 2.1 | **Join flow** (gta2-web `connection()`): HELLO within 10 s with protocol and build, then JOIN `{ name }` or RESUME `{ token }`, answered by WELCOME `{ player, colour, role, resumeToken, slots }` and a SNAPSHOT. Names are cleaned and made unique case-insensitively ("Anna 2"). Tokens are `crypto.randomBytes(12)`. | `server/connection.ts`, `server/city.ts` | verified (`server-coop.test.ts`) |
| 2.2 | **Reconnect.** A lost player's place is held for 60 s. The client retries with backoff for 55 s, and keeps the token in `sessionStorage` (`isopolis.mp.place.<city>`), so a tab reload resumes as the same player with the same colour, undo history and spending. | `server/city.ts`, `core/net/serverSession.ts` | verified (`server-coop.test.ts`, e2e close and reopen) |
| 2.3 | **Actor and undo.** The server posts `core.setPlayer` to the worker when a player first joins, and runs every CMD with that player as `actor`. Per-player undo, `Notice.by` and `CoreModels.Spending` then work unchanged. | `server/city.ts`, `server/simWorker.ts` | verified |
| 2.4 | **Rules on the server.** `rules.ts` `refusal(role, name, options)` runs before a command reaches the worker. Clients may send only `replicated` commands, plus `host` ones from the owner. Every payload is checked by a per-command validator (shape, ranges, tile rectangle inside the map, at most 512 KB), so a hand-made frame cannot crash the worker. The first player to create a city is its **owner**, with a long-lived owner token in `localStorage`. | `core/net/rules.ts`, `server/validate.ts`, slice `contracts.ts` (validators next to the command defs) | verified (`server-validators.test.ts`: coverage + fuzz) |
| 2.5 | **Speed and votes.** The server owns the speed setting (`RoomOptions.speed`: `owner`, `anyone` or `vote`). Votes are counted on the server; the city pauses only when the server says so. While the city is empty, it pauses and stops after 5 minutes (as gta2-web's `WORLD_IDLE_MS`). | `server/city.ts`, `core/net/rules.ts` | verified (votes, idle pause and stop) |
| 2.6 | **Limits** (gta2-web `LIMITS`): token buckets for frames (60/s, burst 120), bytes (32 KB/s), commands (20/s, burst 60), chat (one per 2 s) and join/resume (1/s). Client frames are at most 64 KB. Repeated strikes close the connection. At most 16 players per city, 4 per address, and 64 sockets in all. | `server/limits.ts`, `server/connection.ts` | verified (strikes, limits, queue) |
| 2.7 | **Co-op UI rewired.** The Players window, roles (builder or viewer), room options, chat, cursors (now `CURSOR` frames through the server at 10 Hz), the badge and toasts all talk to `ServerSession` instead of `HostSession`. The invite modal copies `/?mp=server&city=main`. | `features/multiplayer/client.ts`, `features/multiplayer/connect.ts` | verified (e2e) |
| 2.8 | **Optimistic ghost.** While a placement CMD waits for its RESULT, draw the tool's preview at that spot in the player's colour, and remove it when the result (or a refusal toast) arrives. This is the city-builder counterpart of gta2-web's prediction; no simulation runs on the client. | `core/client/clientCore.ts`, `core/render/` (preview layer), `features/multiplayer/ui/` | done (`features/multiplayer/ui/ghosts.ts`, unit test) |
| 2.9 | **Tests.** Port the scenarios of `tests/integration/multiplayer.test.ts` to the server: join and build, late join while the city runs at warp, rejoin with the same id and colour, version refusal, a viewer cannot build, a guest cannot send host or local commands, per-player undo, the tile conflict, spending, votes, plus rate-limit strikes and a malformed payload for every command. | `tests/integration/server-coop.test.ts` | verified |

**Acceptance:** two to eight players on the LAN build together over the WebSocket. Closing a tab
and reopening the link brings the player back as themselves in under 3 s. A viewer's build is
refused by the server, not just hidden in the UI. Fuzzing every command with random payloads
(2.9) never kills the worker.

**Risks:** command payloads were trusted until now (only the local player could send them), so the
validators in 2.4 are the biggest piece of work. Do them per slice next to `defineCommand`, so a new
command cannot be added without one (enforced by a test that lists every replicated command).

---

## Phase 3: WebRTC transport (geckos.io), reliable layer and fallback

Bring in gta2-web's transport stack. For a city the gain is less than for a racing game, because
most traffic must arrive in order anyway. It still keeps cursors and pings off the TCP
head-of-line queue, and keeps one transport story across both projects.

| # | Step | Files | Status |
|---|---|---|---|
| 3.1 | **Dependencies,** pinned as in gta2-web: `@geckos.io/client@^3.1.0` (dependency), `@geckos.io/server@^3.1.0`, `node-datachannel@0.32.1` (exact) and `ws@^8.22.0` (devDependencies, because the server runs inside Vite). Add `"allowScripts": { "node-datachannel@0.32.1": true }` and `engines.node` `^22.12.0 \|\| >=24.0.0`. | `package.json` | done |
| 3.2 | **geckos server on the same `http.Server`** (`io.addServer`), with signalling under `/.wrtc/v2/`, an Origin-checking `cors`, `autoManageBuffering: false` and at most 64 peers. Load it with a dynamic import inside try/catch, so a missing native module means WebSocket only. Port the `live`-endpoint guard and the double-answer guard (geckos.io quirks noted in gta2-web `server/geckos.js:34-41`). | `server/geckos.ts`, `server/plugin.ts` | verified (`mp-geckos.test.ts`, `real-server.test.ts`) |
| 3.3 | **UDP settings,** parsed and range-checked like gta2-web's `geckosOptions`: `ISOPOLIS_MP_UDP_PORT_MIN`/`MAX` (both or neither), `ISOPOLIS_MP_UDP_ANNOUNCE` (extra `typ host` candidates, needed because libjuice gathers only about 9 interface addresses), `ISOPOLIS_MP_UDP_BIND`, `ISOPOLIS_MP_ICE_SERVERS` and `ISOPOLIS_MP_GECKOS=0`. Unit-test the parsing and the announced candidates. | `server/geckos.ts`, `tests/integration/mp-geckos.test.ts` | verified |
| 3.4 | **Reliable layer** ported from gta2-web `src/net/datagram.js`: a kind byte (`UNRELIABLE`, `RELIABLE` with a u32 seq, `ACK` with a cumulative value plus a 32-bit mask, `CLOSE`), RFC 6298 retransmission with Karn's rule (first RTO 200 ms, then 30 ms–2 s, keepalive 1 s, dead after 30 s, at most 256 frames or 256 KB ahead of a gap). Over it, SNAPSHOT, DIFF, RESULT, ROSTER, CHAT and CMD go reliable and in order; CURSOR, PING and PONG go unreliable. A SNAPSHOT larger than one datagram is split into chunks on the reliable stream. | `core/net/datagram.ts`, `core/net/datagram.test.ts` | verified (`datagram.test.ts`, `net-unordered.test.ts`) |
| 3.5 | **Transports** (gta2-web `src/net/transport.js`): `GeckosTransport` waits at most 6 s for the data channel; `FallbackTransport` then opens `WebSocketTransport` on `/mp` and shows a toast. `?mptransport=ws` forces the WebSocket. `DelayedTransport` (`?mplatency`, `?mpjitter`, `?mploss`) simulates bad networks for tests and manual checks. | `core/net/transport.ts`, `core/net/geckosTransport.ts` | verified (e2e over WebRTC and `?mptransport=ws`) |
| 3.6 | **Real transport tests.** A real server, with node-datachannel's `RTCPeerConnection` acting as the browser: join over WebRTC, build, and check that the state equals the WebSocket client's; 30 % loss with reordering still delivers every DIFF in order; with UDP blocked, the client falls back to WebSocket within 7 s. | `tests/integration/real-server.test.ts`, `tests/integration/net-unordered.test.ts` | verified |
| 3.7 | **Deploy settings.** Document the tailnet setup: `tailscale serve` proxies the page, signalling and WebSocket, while the UDP port range goes straight to the Tailscale IP. Pin one UDP port (for example `ISOPOLIS_MP_UDP_PORT_MIN=MAX=5183`) and announce the LAN IP, through the `ENV=` line of the `/build-deploy` state file, as gta2-web does. Under WSL2, note the Hyper-V firewall rule for that UDP port. | `docs/SELF_HOSTING.md` | done (`docs/SELF_HOSTING.md`; the tailnet check is 3.8) |

| 3.8 | **Tailnet check (needs the owner's machine and network).** Deploy with `/build-deploy` and the `ENV=` line of `docs/SELF_HOSTING.md`, open the tailnet HTTPS URL on a second device and check the badge says "WebRTC"; under WSL2 first add the Windows firewall rules for UDP 5183 and use mirrored networking (`docs/SELF_HOSTING.md`). Without them the game falls back to WebSocket on its own. | `docs/SELF_HOSTING.md` | todo (owner) |

**Acceptance:** on the tailnet HTTPS URL, the badge shows "WebRTC" and building works. With
`?mploss=0.1&mplatency=80`, cursors stay smooth and no build is lost. Blocking UDP falls back to
WebSocket automatically within 7 s with a toast.

**Risks:** node-datachannel is a native module (a prebuilt binary). If it fails to load on a host,
3.2's try/catch keeps the game playable over WebSocket. WebRTC through `tailscale serve` only works
because UDP bypasses the proxy, so internet play needs the UDP range forwarded or
`ISOPOLIS_MP_ICE_SERVERS`.

---

## Phase 4: Cities, persistence, removing the lockstep stack, docs

Turn the single `main` city into several named, saved cities. Delete the old networking, and
finish tests, budgets and docs.

| # | Step | Files | Status |
|---|---|---|---|
| 4.1 | **Cities.** `Cities` holds one default city plus named cities created from the Multiplayer menu (**Host on the city server…**, which uploads the current save as the starting city). An invite link is `/?city=<id>`, with a 128-bit random id. At most 12 cities run at once (`ISOPOLIS_MP_MAX_CITIES`); an idle city's worker stops and starts again from disk on the next join. | `server/cities.ts`, `features/multiplayer/connect.ts` | verified (`server-persistence.test.ts`, e2e) |
| 4.2 | **Persistence.** Each city autosaves through `core.save` every in-game month and on shutdown (SIGINT/SIGTERM), written atomically to `<ISOPOLIS_MP_DATA_DIR>/cities/<id>.json` with the save codec. If a worker crashes, it restarts from the latest save; after 3 crashes before it ever runs, the city gives up. The owner can download a copy (File ▸ Save keeps working for everyone) and load a saved city into the running one (`core.load`, owner only). | `server/store.ts`, `server/city.ts` | verified (`server-persistence.test.ts`; SIGTERM/SIGINT save checked against `vite preview`) |
| 4.3 | **Watchers and queue.** A full city (16 players) lets more people in as viewers in a queue of 8. They are promoted when a place frees, without reloading. `/mp/health` reports players and queue per city, and the Multiplayer menu shows it before joining (gta2-web's NETWORK page). | `server/city.ts`, `features/multiplayer/client.ts` | verified (`server-coop.test.ts` queue) |
| 4.4 | **Interest management, only if measured necessary.** Record DIFF bytes per second for a 256×256 city at warp with 8 players. If it is over 30 KB/s per client, split layer patches by 32×32 chunk and send each client only the chunks around its camera (camera rectangle in the CURSOR frame), plus a full catch-up of a chunk when the camera enters it. | `server/diffMerge.ts`, `core/net/wire.ts`, `docs/MULTIPLAYER_SERVER_PLAN.md` (measured table) | done (measured: per-layer interest instead of chunks; table below) |
| 4.5 | **Remove the lockstep networking:** `HostSession`, `GuestSession`, `relay.ts`, `trysteroTransport.ts`, `wsTransport.ts`, `BroadcastTransport`, the relay-only `NetMessage` variants, the `Sequencer`'s relay methods, `hashAt` and month digests in `SimHost`, the old `server/` relay with its Dockerfile and systemd unit, the `trystero` dependency, `test:server`, and the build-time TURN and relay URL variables. `LoopbackSession` keeps only what single player needs (the sequencer as a local pacer, or move pacing back into `SimHost`). Drop `?mp=server`; the server is now the only multiplayer. | `src/core/net/*`, `src/core/worker/host.ts`, `server/`, `package.json`, `src/app/main.ts` | done |
| 4.6 | **End-to-end and soak.** Playwright with two pages against `vite preview`: host a city, open the invite in a second page, build, chat, close and reopen a tab, and fall back to WebSocket with `?mptransport=ws`. A server soak (`SOAK_SECONDS`): 16 bots building at warp for 10 minutes. Budgets: under 8 ms of server CPU per tick, under 30 KB/s per client, and no heap growth. | `tests/e2e/multiplayer.spec.ts`, `tests/soak/server.soak.ts` | verified (`tests/e2e/multiplayer.spec.ts`, `tests/soak/server.soak.ts`) |
| 4.7 | **Docs.** Rewrite README "Play with friends", `docs/SELF_HOSTING.md` (the server is `npm run build && vite preview`, the environment variables, the UDP port and firewall, tailnet and LAN), the net part of `docs/ARCHITECTURE.md`, and new `docs/DECISIONS.md` entries. The main decision, "authoritative server instead of lockstep", supersedes the lockstep, relay and Trystero entries. Mark `docs/MULTIPLAYER_PLAN.md` as replaced by this file. New screenshots `19-multiplayer-host.png` and `20-multiplayer-guest.png`. | `README.md`, `docs/*` | done |

| 4.8 | **Two physical machines and internet play (needs the owner).** Two machines on the LAN or tailnet (not two pages of one machine), and for internet play a forwarded TCP port plus the pinned UDP port with `ISOPOLIS_MP_UDP_ANNOUNCE=<public IPv4>` or `ISOPOLIS_MP_ICE_SERVERS`. | `docs/SELF_HOSTING.md` | todo (owner) |

**Acceptance:** two cities run side by side on the server. Restarting the server brings both back
where they were (losing at most one in-game month). `npm run check` is green with no Trystero, Nostr
or lockstep code left. The e2e test passes over WebRTC and over WebSocket. The soak stays within
budget.

**Risks:** deleting the sequencer touches single player's pacing. Keep the existing single-player
pacing tests (`tests/integration/net.test.ts`, Warp lead, Step, pause) and run them before and after
4.5. A long-lived server-side city also needs save migrations to keep working across releases,
because the server refuses old builds but loads old city files.

---

## Measured budgets (2026-11-14, this WSL2 machine, no GPU)

| What | Measured | Where |
|---|---|---|
| First SNAPSHOT, 64x64 flat test city | 10.6 KB, join 13 ms | `tests/integration/server.test.ts` |
| First SNAPSHOT, demo city (128x128, 311 KB save) | 190.7 KB, join 9 ms (worker warm); creating the city from the upload 64 ms | `tests/integration/server-persistence.test.ts` |
| First SNAPSHOT, 256x256 natural terrain | 67.7 KB; first join (starts the city's worker) 149 ms, next join 12 ms | `tests/soak/server.soak.ts` |
| DIFF bytes per client at Warp, 256x256, before step 4.4 | ~598 KB/s (eight bulk layers recomputed every month) | probe, one client, continuous Warp |
| DIFF bytes per client at Warp, 256x256, after 4.4 | 27.6 KB/s (10.0 KB/s after permessage-deflate) with no overlay shown | probe, one client, continuous Warp |
| DIFF bytes per client, 8 players building, 256x256, Warp | 20.8 KB/s (29 frames/s: results flush) | `tests/soak/server.soak.ts` |
| Server CPU per tick, 16 bots building, 256x256 | 0.31 ms (budget 8 ms); main-process heap growth 0 MB | `tests/soak/server.soak.ts` |
| Round trip on this machine (loopback) | WebRTC 1.0 ms, WebSocket 1.5–1.9 ms | `tests/integration/real-server.test.ts` |
| Fallback with UDP blocked | WebSocket after 5.5 s (budget 7 s), one toast | `tests/integration/real-server.test.ts` |
| Single-player Warp, headless (demo city) | before 1,894 / 2,061 / 1,937 ticks/s; after 4.5 1,998 / 1,864 / 1,942 | `scripts/measure-warp-node.ts` |
| Single-player Warp, browser worker (demo city), interleaved A/B on a loaded machine | baseline build 3,721 / 3,660 / 3,542 ticks/s; this branch 3,713 / 3,701 / 3,565 | `scripts/measure-warp.mjs` |

**Interest management (4.4):** needed, but not by camera chunks. The bytes were whole overlay layers,
not the area around players: sending overlay layers only to pages that show them (at most twice a
second), traffic at most once a second and read models at most twice a second brought a client from
~598 to 27.6 KB/s. Chunk interest would not have helped (the overlays change everywhere at once).

## Not doing (for now)

- **Accounts or passwords.** Identity is a name plus a resume token, and owner rights are a token
  in `localStorage`, as in gta2-web. Anyone with an invite link can join.
- **Running the simulation on clients** (prediction or rollback). City commands are rare and can
  wait a round trip; the optimistic ghost covers the feel.
- **Peer-to-peer play without the server.** Multiplayer needs the Isopolis server running;
  single player works on any static host.
- **Kick or ban.** The owner can make a player a viewer. Chat `/mute` as in gta2-web.

## Open questions

- Should a city with no players keep running (a living city) or pause? This plan pauses after the
  last player leaves, and stops the worker after 5 minutes.
- Should a guest's File ▸ Load be allowed to propose a city to the owner, or is loading owner-only?
  This plan makes it owner-only.
- Is WebRTC worth its native dependency for this game? The plan says yes, for one transport across
  both projects. Phase 3 can be skipped without affecting phases 1, 2 or 4.
