# Isopolis architecture and slice guide

Read this together with `docs/research/SPEC.md` (rules and numbers). The code is the reference:
every core API below has doc comments in `src/core/**`.

## Layout

```
src/core/        shared kernel (no feature logic)
  grid/          Grid, Layer, surface kinds, StructureDef / Structure, footprint rules
  tick/          Rng, hash01, Clock, TICKS_PER_MONTH, Phase, Scheduler
  bus/           defineEvent / defineCommand / defineQuery / defineModel, ok(), fail()
  sim/           SimCore, StructureStore, Treasury, CoreEvents / CoreCommands / CoreModels, createTestSim
  worker/        protocol, SimHost (a follower of sequenced frames), bootWorker, connections
  net/           multiplayer: Sequencer, sessions (loopback, host, guest, relay), transports, rules
  persistence/   SaveData, serializers, migrations, JSON codec, IndexedDB slots
  render/        RenderCore, IsoCamera, ChunkManager, InstancePools, StructureViews, overlays, particles, GeoBuilder,
                 AssetStore + the model reader (assets.ts), level-of-detail policy (lod.ts), asset budgets
  ui/            UiCore, toolbar, menu bar, windows, status bar, dialogs, tools + tool kit, widgets, h()
  audio/         AudioCore, tone(), noise()
  client/        ClientCore, SimClient, ClientWorld, Settings
src/features/<slice>/
  config.ts      constants and StructureDefs (imported by both sim and client), each citing its SPEC section
  contracts.ts   the ONLY file other slices may import
  sim/           register.ts (registerSim) + systems, state, command handlers — no Three.js, no DOM
  render/        chunk layers, structure models, overlays, animations
    models/*.glb crafted models of the slice, built by tools/blender (committed)
    packs.ts     which of them load before the first frame
  ui/            tools, windows, dialogs
  persistence.ts serializer + migrations for the slice state (registered from sim/register.ts)
  client.ts      registerClient
  index.ts       re-exports registerSim, registerClient and the contracts
  *.test.ts      colocated Vitest tests
src/app/         composition roots: simSlices.ts, clientSlices.ts, main.ts, sim.worker.ts, gallery.ts
tools/blender/   the model compiler (Blender 4.3, Python): isokit/ library, assets/<slice>/ generators, build.py
```

Import aliases: `@core/<folder>` and `@features/<slice>/contracts`.
`npm run lint` fails on: core importing features; a slice importing another slice's internals; sim code
importing Three.js / client code or touching the DOM; `utils/` or `common/` folders; placeholders
(the words in `scripts/check-placeholders.mjs`).

## Simulation side

```ts
// features/power/sim/register.ts
import { ok, fail } from '@core/bus';
import { CoreEvents, charge, type SimCore } from '@core/sim';
import { Phase } from '@core/tick';
import { ZoningQ } from '@features/zoning/contracts';
import { PLANT_DEFS } from '../config';
import { PowerCommands, PowerQ, POWER_LAYERS, SURFACE_POWER_LINE } from '../contracts';

export function registerSim(sim: SimCore): void {
  const world = sim.world;
  world.surfaces.define({ id: SURFACE_POWER_LINE, key: 'power.line', owner: 'power', name: 'Power line', bulldozeCost: 1, crossable: true, conductive: true });
  const lines = world.addLayer<Uint8Array>({ id: POWER_LAYERS.lines, type: 'u8', sync: true });
  sim.structures.define(PLANT_DEFS);

  let dirty = true;                                   // derived cache flag
  sim.events.on(CoreEvents.Reset, () => { /* clear slice state */ });
  sim.events.on(CoreEvents.Rebuild, () => { dirty = true; });   // new game, load, undo
  sim.events.on(CoreEvents.StructureAdded, () => { dirty = true; });
  sim.events.on(CoreEvents.StructureRemoved, () => { dirty = true; });

  sim.commands.handle(PowerCommands.Line, ({ tiles }) => {
    const cost = tiles.length * 5;
    return charge(sim, cost, 'power', () => {
      let built = 0;
      for (const i of tiles) { /* validate */ lines.set(i, 1); built++; }
      return built ? ok({ built }, cost) : fail('Nothing to build here');
    });
  });

  sim.queries.provide(PowerQ, { isPowered: (i) => /* ... */ true, capacity: () => 0, demand: () => 0, plantCount: () => 0 });

  sim.systems.add({ id: 'power.flow', phase: Phase.Power, every: 12, run: () => {
    const zoning = sim.queries.tryGet(ZoningQ);       // resolve other slices lazily, at use time
    /* ... */
  }});

  sim.persistence.register({ key: 'power', version: 1, save: () => ({ /* plain data */ }), load: (d) => { /* restore */ } });
  sim.inspect.add((i, rows) => { rows.push({ group: 'Power', label: 'Supply', value: 'Connected' }); });
}
```

Rules that keep the game correct:

1. **State.** Persistent truth is in layers, structures and your serializer. Rebuild caches on
   `CoreEvents.Rebuild`; reset state on `CoreEvents.Reset`. `sim.hash()` covers persisted layers,
   structures and every serializer's `save()` — it must be identical for identical seeds and commands,
   so keep `save()` output canonical (no Maps with unstable order, no floats that depend on timing).
2. **Writes.** In command handlers use `layer.set()`, `sim.structures.place/remove/touch/setFlag`,
   `sim.treasury.spend/earn`. In bulk scans you may write `layer.data` then `layer.touchAll()`.
   After mutating a `Structure` field call `sim.structures.touch(s)` (or `setFlag`).
3. **Other slices.** Use `sim.queries.tryGet(XQ)` and treat a missing slice as "requirement
   satisfied / neutral value" (powered, watered, accessible, demand 0, modifiers 1). In production all
   slices are registered; in unit tests you provide fakes with `sim.queries.provide`.
   Never call another slice's query while registering — only inside systems and handlers.
4. **Events.** `CoreEvents.StructureRemoved` and `CoreEvents.TileCleared` tell you when something of
   yours was destroyed by the bulldozer, fire or a disaster. To destroy things use
   `sim.structures.remove(id, reason)` and `sim.clearSurface(i, reason)`.
5. **Structures.** Define them in `config.ts` (`StructureDef[]`), call `sim.structures.define(DEFS)`
   in registerSim and `client.world.defs.define(DEFS)` in registerClient. The generic
   `CoreCommands.PlaceStructure` handles cost, unlock year, locks (`sim.structures.setLock`) and
   placement rules; add special rules with `sim.structures.setValidator(key, fn)`.
6. **Commands** return `ok(data, cost)` or `fail('Readable reason')`. The reason is shown to the
   player as a toast: write it for them.
7. **Performance.** Monthly whole-map scans are fine (16k–65k tiles); anything per tick must be
   proportional to what changed. Reuse typed arrays; do not allocate per tile.

Testing:

```ts
import { createTestSim, runMonths } from '@core/sim';
const sim = createTestSim({ size: 64, funds: 50000, register: (s) => { registerSim(s); s.queries.provide(ZoningQ, fakeZoning); } });
const r = sim.commands.execute(PowerCommands.Line, { tiles: [sim.world.idx(3, 3)] });
runMonths(sim, 2);
```

## Client side

```ts
// features/power/client.ts
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.surfaces.define({ ...same kind as on the sim... });
  world.defs.define(PLANT_DEFS);

  // 1. Tiles: a chunk layer rebuilt when its dependency layers change inside a chunk.
  render.chunks.register({
    id: 'power.lines', pass: 'surface', deps: [POWER_LAYERS.lines, 'heights'], castShadow: true,
    build: (ctx) => {
      const g = ctx.geo();
      const lines = ctx.world.layer(POWER_LAYERS.lines).data;
      for (let y = ctx.y0; y < ctx.y1; y++) for (let x = ctx.x0; x < ctx.x1; x++) {
        if (!lines[ctx.world.idx(x, y)]) continue;
        const gy = ctx.tileY(x, y);
        g.box(x + 0.46, gy, y + 0.46, 0.08, 0.7, 0.08, 0x6b5a45);      // world coordinates
      }
      return g.isEmpty ? null : g.build();
    },
  });

  // 2. Structures: a view maps a structure to a procedural model. Equal keys share one InstancedMesh.
  render.structures.register('power.', (s, def) => ({
    key: `${s.key}:${s.state & S_DISABLED ? 'off' : 'on'}`,
    build: (g) => { g.boxC(0, 0, 0, def.w * 0.9, 0.8, def.h * 0.9, 0x8a8f98); /* model space: footprint centred, y up */ },
  }));

  // 3. Overlay (heatmap) with legend.
  render.overlays.register({ id: 'power', label: 'Power', order: 10, deps: [POWER_LAYERS.powered], structures: true,
    color: (i, w) => (w.layer(POWER_LAYERS.powered).data[i] ? 0x68d391d0 : 0), legend: [{ label: 'Powered', color: '#68d391' }] });

  // 4. Toolbar: a group, a drag tool and one line per building.
  ui.toolbar.addGroup({ id: 'power', label: 'Power', icon: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', order: 300 });
  const lineTool = client.dragTool({ id: 'power.line', shape: 'path',
    valid: (i, w) => w.isBuildable(i), cost: (tiles) => tiles.length * 5,
    commit: (tiles) => void client.run(PowerCommands.Line, { tiles }, { sound: 'place' }) });
  ui.toolbar.addTool({ id: 'power.line', group: 'power', label: 'Power line', cost: '¤5 / tile', hotkey: 'KeyL', order: 0, select: () => ui.tools.set(lineTool) });
  client.addStructureTool('power', 'power.coal', { order: 10 });

  // 5. A window fed by a read model.
  ui.windows.register({ id: 'power', title: 'Power', width: 320, render: (body) => {
    const off = client.sim.models.on(PowerModels.Stats, (s) => { body.textContent = `${s.demandMW} / ${s.capacityMW} MW`; });
    return off;                                           // cleanup when the window closes
  }});

  // 6. Animation and effects.
  render.onFrame((dt, time) => { /* move vehicles, pulse lights */ });
  const smoke = render.particles.addEmitter({ x: 10.5, y: 2, z: 12.5, kind: 'darkSmoke', rate: 3 });
}
```

Client notes:

- World space: tile (x, y) covers X ∈ [x, x+1], Z ∈ [y, y+1]; a height level is `HEIGHT_STEP` (0.35)
  up. Structure models are built in model space (footprint centred on the origin, ground at Y = 0)
  and placed by core at the footprint's lowest corner height.
- `GeoBuilder`: `box`, `boxC`, `gable`, `pyramid`, `cylinder`, `windows`, `scaffold`, `quad`, `tri`,
  `append`; colours are sRGB hex; `glow` colours light up at night. `shade()` and `mixColor()` help.
  Keep models low-poly (tens to a few hundred triangles) and give every landmark a distinct silhouette.
- Draw on the terrain with `ctx.tileQuad(g, x, y, color, lift, inset)` (it follows slopes) and
  `ctx.cornerY`, `ctx.tileY`. Use `terrainDiagonal` if you triangulate tiles yourself.
- Use `render.makeMaterial({...})` for custom-looking surfaces (transparent, double-sided); it keeps
  night glow, overlay tinting and the underground fade working. Underground content uses
  `pass: 'underground'` chunk layers or `render.undergroundGroup`.
- Movable objects: `render.pools.get(key, buildGeometry)` gives an `InstancePool`
  (`add(matrix)`, `setMatrix`, `remove`); or add your own `Object3D` to `render.surfaceGroup`.
- `client.world` is a read-only mirror: `world.layer(id).data`, `world.structures`, `world.defs`,
  `world.onLayer`, `world.onStructures`, `world.onReset`. Read models: `client.sim.models.on(Model, fn)`.
  Forwarded sim events (declared with `{ client: true }`): `client.sim.events.on(Event, fn)`.
  State header: `client.sim.state` and `client.sim.onState(fn)`.
- UI: `h('div', { class, onclick }, ...children)`; shared CSS classes are in `core/ui/styles.css`
  (`iso-btn`, `iso-row`, `iso-table`, `iso-input`, `iso-select`, `iso-tabs`, `iso-h`, `iso-muted`,
  `iso-good|warn|bad`, `iso-num`); slice CSS via `ui.addStyles(id, css)`. Widgets: `row`, `button`,
  `slider`, `checkbox`, `select`, `tabs`, `lineChart`, `barChart`. Money: `money(n)` → `¤1,234`.
  Dialogs: `ui.dialogs.modal / confirm / prompt / alert`. Messages: `ui.toast(text, kind)`.
- Options: `client.settings.get/set/on`; slices may `settings.define(key, default)`.
- Sound: `client.audio.play('place' | 'zone' | 'bulldoze' | 'error' | 'notify' | 'coin' | 'alarm' |
  'rumble' | 'explosion' | 'click')`; register more with `client.audio.register(name, recipe)`.
- The UI must stay readable at 1366×768 and never log console errors.

## Crafted models

Buildings, vehicles and props are drawn from models that Python scripts build in Blender
(`docs/BLENDER_ASSETS_PLAN.md`). Blender is an offline compiler: `npm run assets:build` writes small
`.glb` files into `src/features/<slice>/render/models/`, they are committed, and nothing else in the
project needs Blender. Every model keeps its procedural version as the fallback: `assets.get()` returns
null in `classic` mode, while a pack is still loading and when a file is missing or broken.

```
tools/blender/assets/<slice>/*.py   generators (the source of truth)
        |  npm run assets:build     Blender: build twice (lod0, lod1), bake occlusion with Cycles, export
        v
src/features/<slice>/render/models/<file>.glb
        |  AssetStore (core/render/assets.ts): fetched in packs, decoded by our own small reader
        v
g.asset(mesh, { at, turn, slots, on, lit, seed })   ->   the same BufferGeometry as procedural parts
```

A model stores no colours. Every vertex carries a role index, the baked occlusion, a local outline
surface number and a random value per part. A role is a name: a palette path (`MATERIAL.brick`,
`SERVICES.police.navy`) or a slot the view fills in (`slot.wall`, `slot.roof`, ...), optionally with a
factor and a night glow: `slot.wall*0.72`, `slot.win|slot.glow?` (a window, lit by its random value),
`GLOW.lens|GLOW.warm` (glows while the building is on), `SIGNAL.red|GLOW.red!` (always). So wealth
tier, the abandoned look and the on / off state are recolours of one mesh.

### How to add a crafted model

1. **Write the brief, then the generator.** In `tools/blender/assets/<slice>/<module>.py`:

   ```python
   from isokit import facade, model

   @model('services/police', footprint=(2, 2), kind='landmark', brief='''
       A two-storey precinct with a garage wing.
       Silhouette: flat block with a blue roof lamp and a radio mast.
       Identity: navy trim (SERVICES.police.navy) on a pale wall.''')
   def police(m):
       body = (-0.9, 0, -0.9, 1.25, 0.62, 1.05)          # x, y, z, w, h, d like GeoBuilder.box
       m.box(*body, 'SERVICES.police.wall', top='MATERIAL.roofGrey')
       facade.windows(m, body, 'nesw', rows=2, role='MATERIAL.glassDark|GLOW.warm?')
       with m.detail():                                   # only in lod0
           m.box(-0.78, 0.71, -0.8, 0.03, 0.55, 0.03, 'MATERIAL.steelLight')
       m.anchor('beacon', -0.77, 1.28, -0.79)             # a point for an effect
   ```

   Model space is the game's: one unit per tile, footprint centred on the origin, ground at Y = 0, Y up.
   The name is `<slice>/<file>`; `kind` picks the triangle budget (`core/render/assetBudgets.ts`).
   Helpers are in `tools/blender/isokit`: `parts.py` (box, cyl, lathe, prism, gable, hip, frustum, slab,
   tube, blob, ring, decal, `at()`, `detail()`, `group()`, `node()`, `anchor()`), `facade.py` (windows,
   doors, shopfronts, awnings, cornices, parapets, balconies, dormers, chimneys). Parts are closed
   solids; the exporter removes what nobody can see. Colours are role names only: if a colour is
   missing, add a named role to `core/render/palette.ts`.
2. **Build and look.** `npm run assets:build -- --only services/police --sheets` writes the `.glb` and a
   contact sheet (four rotations, day and night) to `docs/screenshots/assets/`. Open the sheet, then the
   model in the game: `?gallery&models=crafted` against `?gallery&models=classic`
   (`npm run shot`, `iso.gallery.focus('<slice>')`).
3. **Use it in the view**, next to the procedural model:

   ```ts
   const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });
   render.assets.register({ id: 'services', urls: assetUrls('services', MODEL_FILES), pools: ['services.'] });

   build: (g) => {
     const asset = render.assets.get('services/police');
     if (asset) g.asset(asset, { on, lit: 0.6, seed: 11 });
     else police(g, on);                                  // the procedural model stays as the fallback
   }
   ```

   The `?gz` query resolves to the model's URL: the plain file on the dev server, a gzip-compressed
   `x.glb-<hash>.gz` in the production build (`vite.config.ts`), which `AssetStore` inflates after
   the fetch. So the download budget does not depend on the web server compressing `.glb` files.
   `pools` are the instance-pool key prefixes to rebuild when the pack arrives or the player switches
   the model set (`layers` for chunk layers). Effects read their positions from the model:
   `anchorPoints(asset, 'smoke', rotation, [cx, baseY, cz])`. Say in the slice's `render/packs.ts`
   whether the model belongs to the start-up pack.
4. **Check.** `npm run assets:check` (part of `npm run lint`, no Blender needed) validates the contract,
   the triangle and download budgets, and that every built file matches its sources: after changing a
   generator or `isokit`, rebuild, or lint fails with "stale".

Levels of detail: every model has a near and a far version, made by running the generator twice (the
helpers drop detail, thin parts and bevels and merge window grids into bands when `m.far`). `low`
quality always draws the far version; `high` draws the near version from the normal zoom; `medium`
does that for landmarks (pools registered with `hero: true`) and keeps zone buildings far
(`core/render/lod.ts` has the table and the measured reason). `InstancePools.setLod()` swaps geometry
without touching instances; `invalidate(prefix)` rebuilds models in place. Chunk layers (trees, street
furniture) bake one level into their geometry: near on `high` only.

Other things a view can do with a model:

- **Moving parts** are nodes: `r = m.node('rotor')` in the generator, `g.asset(asset, { node: 'rotor' })`
  into a geometry of its own in the view (wind rotor, clarifier scraper, Mossback's head and legs).
- **One model at any height:** `g.asset(asset, { stretch })` scales the height only (bridge piers,
  tunnel headwalls).
- **Many models in one geometry:** chunk layers call `g.asset()` once per tree or lamp; zone buildings
  add their lot dressing with a second call.

Experiments (all off by default; Options menu, or `&experiments=detail,bevels,portraits`):
`Renderer.setDetailTexture()` adds a `detail` attribute to asset geometry and a texture read to the
city shader (a define, so the shader is unchanged while it is off); `Renderer.setSmoothBevels()`
smooths the normals of bevel strips on near hero models when their geometry is built;
`portraitUrl(key)` (`core/render/portraits.ts`) gives the Blender portrait of a landmark, written by
`npm run assets:build -- --portraits`. `docs/BLENDER_ASSETS_PLAN.md` (phase 6) says what each costs.

## Net layer (multiplayer)

Co-op multiplayer is deterministic lockstep (`docs/MULTIPLAYER_PLAN.md`): every player's browser
runs the whole simulation, and only commands travel. Single player is a session of one, so it runs
the same code.

```
 UI ─ client.run(cmd) ─▶ SimClient.exec ──┬─ local ──────────────────────────▶ own worker (at once)
                                          ├─ replicated ─▶ session ─▶ Sequencer ─ frame ─▶ every worker
                                          └─ host ───────▶ session (hold) ─▶ own worker ─▶ resync guests
```

- **Command modes.** `defineCommand(name, { net })`: `replicated` (default) changes the city and goes
  through the sequencer; `local` only reads (`core.inspect`, `core.hash`, `core.save`,
  `graphs.history`) and runs in this player's simulation only, so it must not change hashed state;
  `host` replaces the city (`core.newGame`, `core.load`, `demo.load`) and only the host may send it.
  `SimClient` routes by the mode declared for the name (`commandNet(name)`), never by the def object a
  caller passes. A new slice command that only reads state should be `local`; everything else stays
  `replicated`. Who may send what is decided in `core/net/rules.ts` (roles host / builder / viewer and
  the room options).
- **Sequencer** (`core/net/sequencer.ts`). The only place that decides when a command runs and how far
  the simulations may run. It stamps each intent with a tick at or above its frame limit `upTo` and
  sends frames `{ seq, upTo, cmds: [{ tick, player, seq, name, payload }] }`. It owns pacing (the speed
  table in `core/tick/clock.ts`; at Warp it keeps about 0.1 s of work ahead of the host's own
  simulation). It learns the speed from that simulation's reports, which include pauses decided
  inside a tick (budget recall, disasters).
- **Followers** (`core/worker/host.ts`). Every `SimHost`, the host's included, follows frames: it runs a
  command when the clock shows its tick (before the next tick), never runs past `upTo`, and while
  paused (speed 0 or no city founded) applies queued commands at once. All followers pause on the
  same tick, so this is identical everywhere; it is also why building while paused is instant.
  `core.step` is replicated: every simulation steps at the same tick, and the sequencer moves `upTo`
  past the step. Results of a player's own commands come back from their own simulation, keyed by
  the command's number.
- **Sessions** (`core/net/session.ts`, `multiplayer.ts`). `LoopbackSession` (single player) delivers
  frames to the local worker. `HostSession` takes over that sequencer when the player hosts, keeps the
  roster and room options, sends frames to guests, welcomes joiners with a snapshot taken between
  frames plus the frames after it, and compares hashes. `GuestSession` sends intents and follows the
  host's frames; it never generates a map. Transports (`core/net/transport.ts`) only carry messages:
  Trystero (peer-to-peer WebRTC, the default), a WebSocket relay (`server/`, self-hosted), a
  BroadcastChannel (tabs of one browser, the end-to-end tests) and an in-memory hub (unit tests).
- **Snapshots and hashes.** A follower snapshot is the save plus what is not in saves but shapes the
  future (`SimCore.saveVolatile()`: undo records, notice cooldowns; the speed, the queue, `upTo`).
  With multiplayer on, every follower reports per-slice hashes (`SimCore.hashBySlice()`) at each
  month start; the host resyncs a guest whose hashes differ and logs which slices differed.
- **Relay** (`server/`, `core/net/relay.ts`, `core/net/wsTransport.ts`; `docs/SELF_HOSTING.md`). A
  self-hosted Node.js server that runs a `Sequencer` per room but no simulation, and speaks the host's
  messages, so a player in a relay room is a `GuestSession` (`RelaySession`) whose host is the peer
  `relay`. What the host's own simulation did for `HostSession`, the room asks of its **clock**, the
  first online player: its local `Sequencer` paces as a pacer only (its frames become `tick` requests,
  `Sequencer.extendTo` on the server, `observe` on the pacer), it answers snapshot requests, and its
  month digests are the reference for hash checks. The room keeps the latest snapshot and every frame
  since on disk, so a player can join with nobody online. New game and load: the host player `hold`s
  the room, runs the command in its own simulation and uploads the city (`replace`). The server
  imports `core/net/sequencer.ts`, `rules.ts` and `protocol.ts` by relative path, so those (and what
  they import) must stay free of the DOM.
- **Rules for slices.** Simulation code must stay deterministic (lint rule 5 in
  `scripts/check-architecture.mjs`, which also covers every file simulation code imports): no
  `Math.sin/cos/exp/pow/hypot/atan2`, `**`, `Math.random`, `Date`, `Intl` or `toLocaleString`; use
  `core/sim/detMath.ts` (`sinA`, `angleOf`, `expDet`, `dist2`, `formatInt`). State that affects later
  ticks belongs in layers, structures or a serializer, never in a module variable. To name the player
  behind a command in a notice, use `sim.actorName()` (null in single player); `sim.notify` already
  adds `by` to notices raised inside a player's command.

## Trying your slice in the browser

```
npx vite --port <your port> --strictPort            # dev server (keep it in the background)
npm run shot -- --url "http://127.0.0.1:<port>/?autostart&size=64&seed=7" --out tmp/<you>/shot.png \
    --eval "await iso.client.sim.exec({name:'core.placeStructure'}, {key:'power.coal', x:20, y:20}); return iso.client.sim.state"
```

`npm run shot` also takes `--scale 2` (twice the pixels) and `--clip x,y,w,h` for close-ups, and waits
for the model packs that load in the background. `?gallery` shows every model on a flat map
(`&tier=`, `&state=aband|build|off`), `&models=classic` the procedural models.

`?autostart` founds a city at once (`&flat` for a flat map, `&size=`, `&seed=`, `&year=`). In `--eval`
code `iso.client` is the `ClientCore`; commands can be issued by name with
`iso.client.sim.exec({ name: 'power.line' }, payload)`, time advanced with
`iso.client.sim.exec({ name: 'core.step' }, { ticks: 240 })`, the camera moved with
`iso.client.render.camera.focus(x, z)`, `.setZoom(56, true)`, `.rotate(1)`. The script fails when the
page logs console errors. Look at the PNG to check your visuals.

## Adding a slice

1. Create `src/features/<name>/` with `contracts.ts`, `config.ts`, `sim/register.ts`, `client.ts`,
   `index.ts` and tests.
2. Add one import line and one array entry to `src/app/simSlices.ts` and `src/app/clientSlices.ts`.
