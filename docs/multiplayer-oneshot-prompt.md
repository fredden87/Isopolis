# One-run prompt: carry out the multiplayer plan

You are going to carry out `docs/MULTIPLAYER_PLAN.md` from start to finish in one long session, without
stopping to ask me questions. Isopolis is a browser city builder (Three.js, TypeScript, Vite) with a
deterministic simulation in a Web Worker and no backend. The plan adds co-op multiplayer: 2–8 friends
open an invite link and build **one shared city** together in real time, using deterministic lockstep
(every browser simulates, only commands travel, one sequencer stamps each command with a tick). I want to
open the game afterwards in two browsers, send a link to the second one, and build together, with the
single-player game exactly as good as today.

Make reasonable decisions yourself, write them down, and keep going. The session is finished only when
the Definition of Done at the bottom is met.

## Read first

1. `docs/MULTIPLAYER_PLAN.md`: the plan. It is the source of truth for the architecture, the protocol,
   the phases, the file list and the acceptance checks. This prompt only adds how to work and what I have
   decided.
2. `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`: the slice architecture and the rules that lint enforces.
3. The code the plan touches: `src/core/worker/{host,protocol,connection,bootstrap}.ts`,
   `src/core/sim/{simCore,contracts,hash}.ts`, `src/core/bus/commands.ts`, `src/core/client/simClient.ts`,
   `src/core/tick/{clock,scheduler}.ts`, `src/app/main.ts`, and `tests/integration/city.test.ts` (the
   existing determinism and save/load hash tests).

## Decisions I have made

1. **Scope:** all phases, 0 to 5, in order. Phase 0 is a hard gate: do not start phase 2 until the
   cross-browser hash test (0.6) passes in Chromium, Firefox and WebKit.
2. **Phase 4 (Durable Object relay):** build it, with its tests running locally (Wrangler / Miniflare or
   `@cloudflare/vitest-pool-workers`), but **do not deploy** and do not create any Cloudflare account or
   resource. Put it in a top-level `server/` folder with its own `package.json` so the static game build
   does not depend on it. Peer-to-peer (Trystero) stays the default transport; the relay is chosen with a
   a build-time relay URL (since removed) build variable, and the room setting only appears when that variable is set.
3. **TURN:** ship STUN only. Read TURN servers from build-time TURN variables (since removed) variables and document how to add one.
   Do not hard-code any third-party credentials.
4. **Phase 5 decisions:** use the ones in the plan's table as they stand (shared treasury, sequencer order
   wins conflicts, host controls speed by default with room options, roles host / builder / viewer,
   cursors at 10 Hz outside the simulation, chat not saved, actor attribution).
5. **Disaster headings (0.1):** use an integer angle with a lookup table of exact constants, not a ported
   `fdlibm`. Gameplay may change very slightly; re-tune nothing unless a test or the soak run shows a real
   balance change, and record it.
6. **Golden hashes:** when phase 0 changes simulation maths, the existing determinism tests will need new
   expected values where they are hard-coded. Update them once, in the commit that changes the maths, and
   say so in the commit message. Never change a hash expectation anywhere else.

## How to work in a long session

- **The repository is your memory.** Your context will be summarised several times. After every finished
  step, update the status column in `docs/MULTIPLAYER_PLAN.md` and append to `docs/PROGRESS.md` what you
  did, what you verified and what comes next. When you resume or are unsure, read those two first. Record
  non-obvious decisions in `docs/DECISIONS.md`.
- **Keep it green.** After every step `npm run typecheck && npm run lint && npm run test && npm run build`
  must pass, and `npm run check` at the end of every phase. Never weaken or skip a test to get there.
- **Git.** Work on a new branch `multiplayer`. Commit after every green step with a clear message. Do not
  push and do not open a pull request; I will do that after looking at the result.
- **Single player first, always.** Phase 1 must leave the game looking and feeling the same: the e2e suite
  passes unchanged, Warp still runs as fast, undo still works, and commands while paused still apply at
  once. Every later phase re-checks this.
- **Determinism is the product.** Any simulation code you touch must stay free of the things the 0.3 lint
  rule bans. When a multiplayer test shows a hash mismatch, find the cause (per-slice hashes, step 0.6);
  never paper over it with a resync.
- **Subagents.** Phases 0 and 1 change shared core code; do them yourself, in order. After phase 1 the
  protocol and the `Transport` interface are frozen, so you may hand independent parts to subagents in
  parallel (for example the Trystero transport, the Durable Object server, and the phase 5 UI). Give each
  the plan, the frozen interfaces and the test they must pass; you integrate. After each phase, have a
  fresh reviewer that has not seen the work review the diff for desync risks (non-deterministic code in
  the simulation, commands that bypass the sequencer, local-only state leaking into the hash) and for
  single-player regressions. Fix every real finding.
- **The stuck rule.** If the same problem survives three serious attempts, take the simpler approach that
  works, record it in `docs/DECISIONS.md`, and move on.
- **Do not stop early.** Finishing a phase is not finishing the task.

## Facts about this machine and this codebase

- A fresh worktree has no `node_modules`; run `npm ci` first. Playwright needs `npx playwright install
  firefox webkit` for step 0.6 (Chromium is already used).
- This machine has no GPU; headless Chromium renders WebGL in software. Screenshots are valid, frame rates
  are not. Tick timings from the worker are valid.
- The worker host executes a command the moment it arrives and paces ticks itself with `setTimeout`
  (`SimHost.loop`). Simulation code can pause the game from inside a tick (`budget/sim/register.ts:316`
  calls `SetSpeed { speed: 0 }`); the follower design in the plan relies on that happening on the same
  tick everywhere.
- `SimCore.hash()` already hashes the full persistent state (layers sorted by id, structures, every slice
  serializer). `tests/integration/city.test.ts` already proves same-seed + same-log = same hash, and that
  save → load → continue gives the same hash.
- Determinism hazards found while writing the plan: `Math.hypot/atan2/sin/cos` in
  `features/disasters/sim/engine.ts`, `Math.hypot` in `features/land-value/sim/register.ts:129`,
  `Math.sin/cos` in `features/terrain/sim/generate.ts`, and `toLocaleString('en-US')` in simulation text
  (newspaper, budget advisors, arcology and budget notices). Search again yourself; this list may not be
  complete.
- There is a single global undo record in `SimCore`, cleared by most other player commands; the plan
  makes it per player.
- `npm run lint` rejects words such as "placeholder", "stub" and "TODO" anywhere under `src/`, and it
  enforces the slice import rules (`core/` never imports `features/`).
- Two-browser tests in CI must not depend on the internet: use a `BroadcastChannel` (or in-memory)
  transport for the e2e suite. Test real Trystero once by hand between two Playwright pages if the network
  allows, and record the result; do not make `npm run check` depend on public relays.

## Definition of Done

Check every item and record the evidence in `docs/PROGRESS.md`.

1. Every step in phases 0 to 5 is `done` or `verified`, except anything that truly needs my hardware,
   network or accounts (a Cloudflare deploy, a real TURN server, two physical machines), which stays
   `todo` with exact instructions for me.
2. Chromium, Firefox and WebKit produce the same hash sequence over 50 game years with disasters on, and
   the lint rule from 0.3 blocks the banned functions in simulation code.
3. Single player is unchanged: `npm run check` passes, including the soak and the existing e2e tests,
   and Warp speed reaches the same ticks per second as before (measure before and after, in the worker).
4. A two-page e2e test hosts a room, joins it with an invite link, builds from both pages, and shows equal
   hashes after 24 months. A second test joins late into a running game, and a third forces a divergence
   and shows the automatic resync within one month.
5. Reconnect, version mismatch, slow guest, host save, and host loading a slot into a live session all
   work and are covered by tests.
6. The Durable Object server passes its local tests and the game can run a session through it with
   `wrangler dev`. It is not deployed.
7. Phase 5 features work in the game: player list with colours, cursors, chat, roles, speed rules, and
   actor names in notices and the newspaper.
8. `docs/ARCHITECTURE.md` explains the net layer (sequencer, frames, follower host, how a slice marks a
   command `local`, `host` or `replicated`), the README has a "Play with friends" section, and
   `docs/DECISIONS.md` records the decisions taken. Measured snapshot size and load time for the demo
   city (step 3.5) are written into the plan.

## Final report

End with a short report: what was built, what you verified and how, measured numbers (snapshot size and
load time, input delay, Warp ticks per second before and after), what you dropped or simplified and why,
and what is left for me (deploying the relay, adding TURN, a real two-machine test). Say plainly if any
desync source is still unexplained.
