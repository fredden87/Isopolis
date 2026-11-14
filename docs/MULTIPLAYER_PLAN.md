# Multiplayer plan: co-op cities with friends

> **Replaced** by [`docs/MULTIPLAYER_SERVER_PLAN.md`](MULTIPLAYER_SERVER_PLAN.md) (the authoritative
> city server). The lockstep networking this plan built (the sequencer's frames for every browser,
> HostSession / GuestSession, hash checks and resyncs, Trystero, the relay) was removed in its step
> 4.5; phase 0 (deterministic maths, its lint and the cross-browser test) is kept. This file is the
> record of that design.

Six phases that let 2–8 friends build **one shared city** in real time. Based on the deep-research
report (2026-11-14) summarised at the end of this file. Status values follow `docs/PLAN.md`: `todo`,
`in-progress`, `done`, `verified`.

**Ground rules for every phase**

- **Network model: deterministic lockstep (command replication).** Every browser runs the full
  simulation in its own worker, and only player commands travel over the network. One **sequencer**
  (the host player, later optionally a relay) decides which tick each command runs on. Nobody sends
  tiles or state diffs, except a full snapshot when a player joins or resyncs.
- **The single-player game stays the same.** Single player is a session with one player and a
  loopback transport, so it runs the same code paths. `npm run check` stays green after each phase,
  and the existing determinism tests (`tests/integration/city.test.ts`) must keep passing.
- **Static site first.** Phases 0–3 need no backend of our own. The optional relay in phase 4 is a
  small self-hosted Node.js server (changed from a Cloudflare Durable Object at the owner's request).
- **Friends-only trust.** No anti-cheat. The sequencer only checks that commands are well formed and
  that the sender is allowed to send them.
- The slice rules still apply: networking lives in a new `core/net/` module plus a small
  `features/multiplayer/` slice for UI. Simulation code never imports networking.

---

## Target architecture

```
 Player A (host)                                        Player B, C … (guests)
┌─────────────────────────────────┐                    ┌─────────────────────────────────┐
│ main thread                     │                    │ main thread                     │
│  UI ──intent──▶ NetSession ─────┼──── transport ────▶│ NetSession ◀──intent── UI       │
│                  │  Sequencer   │◀──── intents ──────┼──┘                              │
│                  ▼ frames       │───── frames ──────▶│  ▼ frames                       │
│ worker: SimHost (follower)      │                    │ worker: SimHost (follower)      │
│         SimCore (deterministic) │                    │         SimCore (deterministic) │
└─────────────────────────────────┘                    └─────────────────────────────────┘
```

- **Intent:** `{ player, seq, name, payload }`. A player wants to run a command.
- **Frame:** `{ upTo, cmds: [{ tick, player, seq, name, payload }] }`. Comes from the sequencer: "run
  every tick up to `upTo`, applying these commands just before their tick". Commands sent while the
  game is paused get `tick = current tick` and run without advancing the clock.
- **Every SimHost becomes a follower**, the host's own included. It no longer paces itself by wall
  clock. It runs ticks only up to the last confirmed `upTo`. Pacing moves from `SimHost.loop()` into
  the sequencer, which issues `upTo` from the chosen speed (`SPEEDS` in `core/tick/clock.ts`).
- **Sim-triggered pauses keep working.** The budget recall and disasters call `SetSpeed { speed: 0 }`
  from inside a tick. Every client does this at the same tick. The host's sequencer sees its own
  speed drop to 0 and stops issuing `upTo`, so all clients stop at the same tick.
- **Checksums:** every 24 ticks (one month), each client sends `{ tick, hash }` (`SimCore.hash()`,
  already a full-state FNV-1a). On a mismatch the sequencer sends that client a fresh snapshot.

### Where today's code changes

| Today | Change |
|---|---|
| `SimHost.receive()` executes a `cmd` as soon as it arrives (`core/worker/host.ts`) | A new `frame` message is queued, and its commands run just before their tick |
| `SimHost.loop()` paces ticks with `setTimeout` and `SPEEDS` | Follower mode runs up to `upTo` only. The wall-clock loop moves to the sequencer. Single player uses a loopback sequencer |
| `ToSim` = `hello \| cmd` (`core/worker/protocol.ts`) | Add `frame`, `snapshotReq`, `loadSnapshot` and `hashAt`. `cmd` stays for commands that run locally only |
| `CommandSource = 'player' \| 'sim'` (`core/bus/commands.ts`) | Add an `actor` player id (index into the session roster) so commands can be attributed, and per-player undo |
| `defineCommand(name, { undoable, when })` | Add `net: 'replicated' \| 'local' \| 'host'`. `Inspect`, `Hash` and `Save` are `local`. `NewGame`, `Load` and `Step` are `host` |
| One global `undoRecord` in `SimCore` | Store the actor with the record. `Undo` from player P works only if the record is P's |
| `bootWorker` seeds new games with `Date.now()` (`core/worker/bootstrap.ts`) | Guests never generate a map. They start from the host's snapshot |

---

## Phase 0: Determinism audit and cross-browser test

Lockstep breaks on any difference of even one bit, so this phase comes first. Today's determinism
tests only run in Node (V8).

| # | Step | Files | Status |
|---|---|---|---|
| 0.1 | Replace transcendental `Math` calls in simulation code. The spec only approximates these, and Firefox uses the platform's math library. Use squared-distance comparisons in place of `Math.hypot(…) <= r`. For headings, use an integer angle plus a 256-entry sin/cos lookup table (computed in code with exact rational values, or hard-coded constants), or a fixed-point `atan2`. | `features/disasters/sim/engine.ts` (lines 338, 372, 447, 495, 499, 547, 599–664), `features/land-value/sim/register.ts:129` | verified (`core/sim/detMath.ts`: 256-step table, `angleOf`, `dist2`; headings are integer angles, disasters save v2 migrates radians) |
| 0.2 | Terrain generation uses `Math.sin/cos` (`features/terrain/sim/generate.ts:184,262`). Guests always receive a snapshot rather than generating, so this is acceptable for now. Use the same lookup table anyway, so "same seed gives the same map" holds in every browser. | `features/terrain/sim/generate.ts` | verified (`sinTurns`/`cosTurns`, linear interpolation of the same table) |
| 0.3 | Add a lint rule to `scripts/check-architecture.mjs` that rejects `Math.(sin\|cos\|tan\|exp\|log\|pow\|atan2\|hypot\|cbrt\|sinh…)`, `Math.random`, `Date`, `performance.now` (allowed only in `scheduler.ts` profiling), `Intl` and `toLocaleString` in `*/sim/**` and `core/{sim,tick,grid,persistence}`. | `scripts/check-architecture.mjs` | verified (rule 5 in `scripts/check-architecture.mjs`; also bans `**` and covers `features/*/config.ts`, which found `Math.exp` in `population/config.ts`) |
| 0.4 | Move `toLocaleString('en-US')` out of simulation text. Newspaper, advisor and notice strings depend on the browser's ICU data. Use a small deterministic `formatInt()` in `core/sim`. Inspector rows run locally only and are not affected, but move them too for consistency. | `features/newspaper/sim/issue.ts`, `features/budget/sim/*`, `features/arcologies/sim/register.ts`, `features/services/sim/register.ts` | verified (`formatInt`/`formatMoney` in `core/sim/detMath.ts`, all sim text and inspector rows) |
| 0.5 | Audit `Array.prototype.sort` comparators in simulation code for total ordering. If a comparator isn't a total order, engines can sort the same input differently. Bare `.sort()` on string keys, as in `budget/sim/register.ts`, is fine. | `*/sim/**` | verified (all comparators are consistent; ES2019 requires a stable sort, so ties are safe) |
| 0.6 | Add a cross-browser determinism e2e test. In Playwright, run the same seed and command script in Chromium, Firefox and WebKit, call `core.hash` every 12 months for 50 years, and compare all hashes against a golden file produced by the Node soak run. | `tests/e2e/determinism.spec.ts`, `playwright.config.ts` (add `firefox` and `webkit` projects) | verified (Chromium, Firefox, WebKit: 51 yearly hashes equal to the golden file; runs on `sim.html` because headless Firefox has no WebGL here) |
| 0.7 | Add a "load continuity under play" test. Client A runs 600 ticks. Client B loads A's save at tick 300 and runs the next 300 ticks with the same commands. Hashes must match at every month. This extends the existing test at `city.test.ts:86` with commands issued after the load. | `tests/integration/net.test.ts` | verified |

**Acceptance:** Chromium, Firefox and WebKit produce the same hash sequence over 50 years with
disasters on. The lint rule blocks regressions.

**Risk:** subtle float drift in `f32` layers. Basic IEEE arithmetic gives the same results in every
engine, so this risk comes only from the functions in 0.1. If 0.6 still fails, bisect by hashing each
slice per month (add `SimCore.hashBySlice()`).

---

## Phase 1: Tick-stamped commands with a loopback sequencer

Restructure the game for lockstep while it is still single-player. Afterwards nothing looks
different, but every player command goes through intents and frames.

| # | Step | Files | Status |
|---|---|---|---|
| 1.1 | Add `net` to `CommandDef` (default `replicated`) and set `local` or `host` on the core commands listed above. Do the same for slice commands that only read state, such as query or graph fetches. | `core/bus/commands.ts`, `core/sim/contracts.ts`, slice `contracts.ts` files | done (`CommandNet` in `core/bus/commands.ts`; routing by name through `commandNet()`, so a hand-made def cannot bypass the sequencer; `graphs.history` local, `demo.load` host; `Step` is replicated and host-only, see DECISIONS) |
| 1.2 | Add an `actor` to command execution and `LoggedCommand`, and change `logCommand` to log `{ tick, actor, name, payload }`. | `core/bus/commands.ts`, `core/sim/simCore.ts` | done |
| 1.3 | Add `core/net/protocol.ts` with the `Intent`, `Frame`, `HashReport`, `Hello/Welcome` and `Snapshot` message types, a version field, and a JSON codec that encodes typed arrays with the existing RLE base64 (`core/persistence/codec.ts`). | `core/net/` | done (`core/net/protocol.ts`) |
| 1.4 | Add `core/net/sequencer.ts`. Its `submit(intent)` assigns the tick (`currentTick` if paused, otherwise `currentTick + inputDelay`), then the class issues frames. It owns wall-clock pacing, reusing the warp/accumulator logic that is now in `SimHost.loop()`. | `core/net/sequencer.ts` | done (`core/net/sequencer.ts`; stamps at the frame limit or later, so no command can arrive late) |
| 1.5 | Add a follower mode to `SimHost`. It queues frames, applies each command right before its tick, runs ticks up to `upTo`, and posts `result` messages keyed by `(actor, seq)`. Keep flushes rate-limited exactly as now. | `core/worker/host.ts`, `core/worker/protocol.ts` | done (paused followers apply queued commands at once; results flushed after the diff) |
| 1.6 | Route `SimClient.exec()` by `def.net`. `local` commands go straight to the worker as today. `replicated` commands become intents to the session. The promise resolves when the local worker runs the command. | `core/client/simClient.ts` | done |
| 1.7 | Add a `LoopbackSession`: a sequencer in the main thread and a transport that delivers intents and frames directly. It becomes the default in `app/main.ts`. | `core/net/session.ts`, `app/main.ts` | done (`LoopbackSession`, started in `app/main.ts`) |
| 1.8 | Make undo per player: `UndoRecord.actor`, and `Undo` fails with "Nothing of yours to undo" when the record belongs to someone else. | `core/sim/simCore.ts` | done |
| 1.9 | Add tests. Replaying a recorded intent stream through the sequencer must give the same hash as executing it directly. Rapid commands while paused must keep their order. A sim-triggered pause must stop the sequencer on the same tick. | `tests/integration/net.test.ts` | done (`tests/integration/net.test.ts`, plus two-follower tests for commands at speed and Step) |

**Acceptance:** the game feels the same (`inputDelay = 0` in loopback). The e2e suite passes
unchanged. The command log now holds enough to replay a whole session.

---

## Phase 2: Peer-to-peer transport (Trystero, host as sequencer)

The first playable version with friends. No server of our own.

| # | Step | Files | Status |
|---|---|---|---|
| 2.1 | Add a `Transport` interface (`send(to \| 'all', msg)`, `onMessage`, `onPeerJoin/Leave`) with a loopback implementation and a Trystero implementation. Use reliable, ordered data channels. | `core/net/transport.ts`, `core/net/trysteroTransport.ts`, `package.json` | done (`core/net/transport.ts`, `trysteroTransport.ts`; Trystero 0.26.0 pinned; a second ordered channel for cursors) |
| 2.2 | Add a `HostSession`: the sequencer, the roster (player id, name, colour) and a transport. Its own client is just another follower over loopback. | `core/net/session.ts` | done (takes over the single-player sequencer, so hosting continues the city being played) |
| 2.3 | Add a `GuestSession`: it sends `hello { name, protocolVersion, buildHash }`, receives `welcome { playerId, roster, snapshot, frameTick }`, loads the snapshot (`CoreCommands.Load` path, applied as a `loadSnapshot` worker message), and then applies frames buffered after `frameTick`. | `core/net/session.ts` | done |
| 2.4 | Invite links: `/?join=<roomId>#<password>`. The password stays in the URL fragment so it is never sent to a server. Use Trystero's room password, which encrypts the connection offers. Add a "Copy invite link" button. | `features/multiplayer/` | done (`features/multiplayer/connect.ts`, invite dialog with Copy button) |
| 2.5 | Set `inputDelay` from measured round-trip time (ping in the `welcome` handshake): `ceil(rtt / tickMs) + 1` ticks, capped. At Stroll (3 ticks/s) that is one tick. At Warp, the sequencer sends `upTo` in chunks of about 200 ms, so guests run at most 200 ms behind. | `core/net/sequencer.ts` | done (`inputDelayFor` in `core/net/rules.ts`; Warp lead about 0.1 s, see DECISIONS) |
| 2.6 | Guard against version mismatch. If the build hash or protocol version differs, the guest gets a clear "Your friend is on a different version, reload" message, not a desync. | `core/net/session.ts` | done (build id = hash of the sources, `vite.config.ts`) |
| 2.7 | Add a TURN fallback setting. Trystero accepts ICE servers. Ship with STUN only and document how to add a TURN server, such as a self-hosted coturn (the owner wants no Cloudflare services), through build-time TURN variables (removed) environment variables. | `core/net/trysteroTransport.ts`, `docs/` | done (STUN only; the build-time TURN variables (since removed); docs/SELF_HOSTING.md). A real TURN server needs the owner: see "Left for the owner" |
| 2.8 | Add the minimal UI: Host / Join in the main menu, a player list with colours, and a connection status badge. | `features/multiplayer/client.ts` | done (Multiplayer menu, Players window, badge in the status bar) |
| 2.9 | Add a two-browser e2e test. Two Playwright pages share a room through a local Trystero strategy, or a loopback transport across a `BroadcastChannel` for CI. Each page builds roads. Hashes must match after 24 months. | `tests/e2e/multiplayer.spec.ts` | verified (`tests/e2e/multiplayer.spec.ts`, BroadcastChannel) |

**Acceptance:** two friends on different networks open a link and build together. Both see each
other's buildings within about 200 ms, and the hashes match.

**Risks:** Trystero's public signalling relays have no uptime guarantee, so the transport stays
swappable and phase 4 covers this. Strict NAT needs TURN.

---

## Phase 3: Late join, reconnect and desync recovery

| # | Step | Files | Status |
|---|---|---|---|
| 3.1 | Add hash checks. At each month start, a follower posts `hashAt { tick, hash }` to its session, and guests forward it to the host. The host compares against its own hash for that tick (keep the last 12). | `core/worker/host.ts`, `core/net/session.ts` | done |
| 3.2 | Automatic resync. On a mismatch the host sends a fresh snapshot and the guest reloads it in place, keeping camera and tool. Show a small "Resynced" toast. Log the failing per-slice hashes (from 0.6) to the console to help debugging. | `core/net/session.ts`, `features/multiplayer/` | verified (forced divergence with `core.debugDesync` is found at the next month start; slices that differ are logged) |
| 3.3 | Late join while the game is running. The host takes a snapshot at a frame boundary, keeps sending frames, and the joiner buffers them until the snapshot is loaded. The host never pauses for a join. | `core/net/session.ts` | verified (Node and two-page tests; the host keeps running) |
| 3.4 | Reconnect. A guest who drops rejoins with the same `playerId`, kept in `sessionStorage` and keyed by room, so their colour and undo slot survive. | `core/net/session.ts` | verified (localStorage per room instead of sessionStorage, see DECISIONS; rejoin under 5 s in the e2e test) |
| 3.5 | Measure snapshot size and time. Measure `save()` → RLE JSON size and load time for the 256×256 demo city. If it is over about 2 MB or slower than 1 s, compress with `CompressionStream('gzip')` and split it into data-channel-sized chunks (16 KB). | `core/net/codec.ts`, `docs/` | verified (measured below; no compression or chunking needed: Trystero splits large messages itself) |
| 3.6 | Shared saves. Only the host saves, to their own IndexedDB slots. Guests can "Save a copy" with a local `Save` command, which then becomes a single-player save. The host can load a slot into the running session, which resyncs every guest. | `features/multiplayer/`, persistence UI | verified (host save and load into the live session; guests keep a copy with File ▸ Save) |
| 3.7 | Handle a slow guest. If a guest has not confirmed frames for 10 s, the host keeps going and the guest catches up. A guest more than 30 s behind gets a snapshot. The host never waits for the slowest player. | `core/net/sequencer.ts` | done (`tests/integration/multiplayer.test.ts`: a guest that stops reading frames gets a snapshot after 30 s; the host never waits) |

**Measured (step 3.5, 2026-11-14, `npx vite-node scripts/measure-snapshot.ts`, Node 24 on the build
machine).** A join or resync sends the save plus the follower state as one message:

| City | Residents | Snapshot JSON | gzip | Take snapshot | Encode | Decode | Load on the guest |
|---|---|---|---|---|---|---|---|
| Demo city (128×128) | 40,308 | 0.32 MB | 0.06 MB | 2 ms | 15 ms | 13 ms | 12 ms |
| 256×256 after 25 years of the scripted mayor | 31,024 | 0.28 MB | 0.06 MB | 2 ms | 6 ms | 9 ms | 26 ms |

Both are far below the 2 MB / 1 s thresholds, so snapshots are sent as plain JSON (typed arrays
run-length encoded as in save files). The round trip gives the same state hash.

**Acceptance:** killing a guest's tab and reopening the link restores them in under 5 s. Forcing a
fake divergence (a test-only command that alters a guest's funds) is detected within one month and
fixed automatically.

---

## Phase 4 (optional): self-hosted relay and sequencer

Add this when phase 2 feels fragile: the host leaving ends the session, or signalling or NAT fails.

**Changed on 2026-11-14 at the owner's request: the relay is self-hosted, no Cloudflare.** The first
version of this phase used a Cloudflare Durable Object. The relay is now a small Node.js WebSocket
server that the owner runs on their own machine (a home server, a VPS, a Raspberry Pi), started with
`node`, Docker or systemd. It keeps the same design: it runs the **sequencer only**, never the
simulation, and it is idle (no timers) while nobody plays.

| # | Step | Files | Status |
|---|---|---|---|
| 4.1 | A Node.js WebSocket server (`ws` package) with one in-memory room object per room id. It runs the **sequencer only**: it stamps intents with ticks, forwards frames, relays presence and chat, and forwards hash reports to the clock client. It does not run the simulation. | `server/src/room.ts`, `server/src/server.ts`, `server/package.json` | done (`server/src/room.ts`, `server.ts`; `server/test/room.test.ts`, and `server/test/relay.e2e.test.ts` with real game clients) |
| 4.2 | The room stores the command log since the last snapshot plus the latest snapshot, on disk (one JSON file per room in a data directory, written atomically). Any client can upload one each in-game year. This makes the shared save outlive the host and allows join with no host online. | `server/src/store.ts` | done (`server/src/store.ts`: atomic, debounced; the clock is asked once a game year, for joins and for resyncs; a restart test joins from the stored snapshot and log) |
| 4.3 | Pacing without server timers. The room advances `upTo` when a designated "clock" client (the first player present) sends `tickRequest`. The server only orders and stamps it. | `server/src/room.ts`, `core/net/sequencer.ts` | done (`RelaySession` paces with a local `Sequencer`; `Sequencer.extendTo`, `observe`, `continueFrom`, `resume`) |
| 4.4 | Add a `WebSocketTransport` behind the same `Transport` interface. The relay is chosen at build time with a build-time relay URL (removed); the room setting (peer-to-peer or relay) only appears when it is set. | `core/net/wsTransport.ts` | done (`core/net/wsTransport.ts`, transport kind `relay` in `features/multiplayer/connect.ts`) |
| 4.5 | Room access: a random 128-bit room id plus the password from the fragment, proved with an HMAC challenge as the first message. Limit message rate and size per connection. | `server/src/room.ts` | done (verifier `SHA-256(SHA-256(password))`, HMAC challenge, token bucket 300/s burst 600, `maxPayload`, `MAX_ROOMS`, 8 players) |
| 4.6 | Self-hosting: `Dockerfile`, a systemd unit example, TLS behind a reverse proxy (Caddy example), environment variables (`PORT`, `DATA_DIR`, `MAX_ROOMS`), and local tests that start the real server on a free port. | `server/`, `docs/SELF_HOSTING.md` | done (`docs/SELF_HOSTING.md`, `server/Dockerfile`, `server/isopolis-relay.service`; `npm run test:server`) |

Expected cost for a friends group: whatever the owner's machine costs; the server is a few hundred
lines with one dependency and uses little CPU, because it never simulates.

## Phase 5: Co-op features

These choices are engineering judgment, not sourced findings (see the research caveats).

| # | Step | Decision | Status |
|---|---|---|---|
| 5.1 | Budget | **One shared treasury.** Every player spends from the city funds. Show who spent what in the budget window's transactions list (uses `actor`). | done (one treasury; `CoreModels.Spending` in the Budget window) |
| 5.2 | Edit conflicts | **The sequencer's order wins.** Two players placing on the same tile: the second command fails with the existing "tile occupied" result. No locking, no merging. | verified (two players on one tile: the second gets "The site is occupied") |
| 5.3 | Speed and pause | **The host decides by default.** Room option: "anyone can change speed" or "majority vote". Sim-triggered pauses (budget recall, disasters) apply to everyone, as they do today. | done (room option host / anyone / vote; sim pauses apply to everyone) |
| 5.4 | Permissions | Roles **host / builder / viewer**. Viewers send no intents. Host-only commands: `NewGame`, `Load`, speed (unless opened up), bonds and ordinances (room option). The sequencer enforces roles. | done (`core/net/rules.ts`, enforced by the host before sequencing) |
| 5.5 | Presence | Other players' cursors and the tool they hold, sent as unsequenced, unreliable messages at 10 Hz, outside the simulation. Draw a coloured tile marker with the player's name. | done (`features/multiplayer/ui/cursors.ts`) |
| 5.6 | Chat | Simple text chat in the side panel, outside the simulation and not saved. | done |
| 5.7 | Attribution | Notices and the newspaper can name the actor ("Mira opened the Larkspur Metro"). This uses `actor`, so it stays deterministic. | done (`by` on notices; "Mira opened the …" for buildings of ¤400 or more) |
| 5.8 | Disasters | Room option: the host chooses whether guests may start disasters by hand. Emergency crew dispatch is a normal replicated command. | done (room option; dispatch is a normal replicated command) |

---

## Not doing (for now)

- **Host or server sending state diffs.** It would replace the deterministic design, which is the
  project's main asset, with heavy traffic. The Cities: Skylines co-op mod shows the outcome: its
  economy drifts ("money sync still buggy").
- **CRDTs (Y.js, Liveblocks).** The city is the output of a tick function, not a document you can
  merge. Using CRDTs would mean simulating on one machine anyway.
- **Running the simulation in the relay.** It would mean porting the worker to the server and paying
  for its CPU around the clock; the relay only orders commands.
- **Peer-to-peer lockstep where everyone waits for everyone.** The game would run at the speed of the
  slowest player. Always use one sequencer.
- **Matchmaking, accounts, public lobbies.** Invite links are enough for friends.

## Open questions

1. Snapshot size and load time for a large city: answered in 3.5 (0.3 MB, under 30 ms to load; no
   compression or chunking needed).
2. What share of friend groups need TURN. Gather data with a connection-type badge during phase 2.
3. Host migration in pure peer-to-peer (promote the guest with the newest snapshot) versus going
   straight to the phase 4 relay. Phase 4 is the simpler of the two.
4. The research table below mentions Durable Objects; they are no longer used (phase 4 is
   self-hosted). The findings about lockstep, hashing and late join still apply.

---

## Research basis (2026-11-14)

Verified by 3-vote adversarial checking. Votes shown.

| Finding | Confidence | Sources |
|---|---|---|
| Lockstep with a server or host ordering commands is the proven model for big simulation games: Factorio and OpenTTD send only commands, stamped with the frame or tick they run on | high, 3-0 | [Factorio FFF-76](https://factorio.com/blog/post/fff-76), [FFF-302](https://factorio.com/blog/post/fff-302), [OpenTTD desync.md](https://raw.githubusercontent.com/OpenTTD/OpenTTD/master/docs/desync.md) |
| Any divergence builds up and is never corrected, so the simulation must be exactly identical on every client | high, 3-0 | FFF-76, FFF-302 |
| Pure peer-to-peer lockstep runs at the slowest peer's speed. A single sequencer can let slow clients fall behind | medium, 3-0 | FFF-76 |
| Late join means a snapshot at a known frame plus the commands after it. Cached state that is not saved, and save ordering, cause desyncs | high, 3-0 | OpenTTD desync.md, [Factorio forum](https://forums.factorio.com/viewtopic.php?p=487821), [FFF-340](https://factorio.com/blog/post/fff-340) |
| Hash checks are cheap. Shipped games recover poorly: OpenTTD disconnects, and CSM only has a manual `/sync` | medium, 3-0 / 2-1 | OpenTTD, [CSM](https://github.com/CitiesSkylinesMultiplayer/CSM), [Rapier determinism](https://rapier.rs/docs/user_guides/javascript/determinism) |
| The CSM mod copies player actions without determinism, and its money sync drifts. It syncs speed and pause as shared state | medium, 3-0 | [CSM wiki](https://github.com/CitiesSkylinesMultiplayer/CSM/wiki/Supported-Features) |
| Transcendental `Math` functions can differ between engines and operating systems. Firefox uses the system library for sin, cos and tan | high, 3-0 | Rapier docs, [mozilla dev-platform](https://groups.google.com/a/mozilla.org/g/dev-platform/c/0dxAO-JsoXI) |
| Trystero: peer-to-peer WebRTC through public signalling relays, with encrypted offers and room passwords. TURN may be needed on strict NAT | medium, 3-0 / 2-1 (README only) | [Trystero](https://github.com/dmotz/trystero) |
| A Durable Object per room with hibernation is a cheap relay or sequencer and runs on the free plan (SQLite backend) | high, 3-0 | [DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing) |
| Hosted PartyKit shut down on 23 October 2026 | medium, 3-0 | [PartyKit docs](https://docs.partykit.io/how-partykit-works/) |

Not supported by verified sources (judgment only): co-op design (phase 5), CRDT suitability, TURN
costs, and Satisfactory, Anno, Timberborn and Workers & Resources practice. Cloudflare pricing was
checked on 2026-11-14 and can change.
