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
  worker/        protocol, SimHost, bootWorker, connections
  persistence/   SaveData, serializers, migrations, JSON codec, IndexedDB slots
  render/        RenderCore, IsoCamera, ChunkManager, InstancePools, StructureViews, overlays, particles, GeoBuilder
  ui/            UiCore, toolbar, menu bar, windows, status bar, dialogs, tools + tool kit, widgets, h()
  audio/         AudioCore, tone(), noise()
  client/        ClientCore, SimClient, ClientWorld, Settings
src/features/<slice>/
  config.ts      constants and StructureDefs (imported by both sim and client), each citing its SPEC section
  contracts.ts   the ONLY file other slices may import
  sim/           register.ts (registerSim) + systems, state, command handlers — no Three.js, no DOM
  render/        chunk layers, structure models, overlays, animations
  ui/            tools, windows, dialogs
  persistence.ts serializer + migrations for the slice state (registered from sim/register.ts)
  client.ts      registerClient
  index.ts       re-exports registerSim, registerClient and the contracts
  *.test.ts      colocated Vitest tests
src/app/         composition roots: simSlices.ts, clientSlices.ts, main.ts, sim.worker.ts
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

## Trying your slice in the browser

```
npx vite --port <your port> --strictPort            # dev server (keep it in the background)
npm run shot -- --url "http://127.0.0.1:<port>/?autostart&size=64&seed=7" --out tmp/<you>/shot.png \
    --eval "await iso.client.sim.exec({name:'core.placeStructure'}, {key:'power.coal', x:20, y:20}); return iso.client.sim.state"
```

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
