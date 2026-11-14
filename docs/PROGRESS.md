# Progress log

## Step 1 — scaffold and tooling
TypeScript (strict, `noUncheckedIndexedAccess`), Vite, Vitest, Playwright, ESLint, Prettier, Three.js.
Scripts: dev, build, preview, typecheck, lint (ESLint + architecture + placeholder checks), test,
test:e2e, soak, check. Verified: `npm run typecheck`, `npm run lint`, `npm run build` pass.

## Step 2 — core kernel
grid (layers, surface kinds, structures, placement), tick (RNG, clock, scheduler), bus (events,
commands, queries, read models), sim (SimCore, structure store, treasury, undo, inspect, hash),
worker (protocol, host, connections), persistence (versioned saves, migrations, JSON codec, IndexedDB
slots), render (iso camera, chunk layers, instance pools, structure views, overlays, particles,
lighting with day/night, picking, highlights, bloom), ui (shell, toolbar, menus, windows, status bar,
dialogs, tools, hotkeys, widgets), audio (WebAudio synth), client (ClientCore, settings).
Verified: 31 unit tests pass (`npm test`); headless browser smoke test renders terrain, water, trees
and the UI shell with no console errors.

## Step 3 — contracts and spec
`contracts.ts` for all 25 slices; `docs/research/SPEC.md`; `docs/PLAN.md`.

## Step 4 — feature slices (five parallel workers)
terrain, bulldozer, disasters, time-controls · transport, neighbors, ports · power, water, recreation,
arcologies, rewards, query · zoning, demand, land-value, pollution, crime · services, population,
industry, budget, newspaper, graphs. The workers could only typecheck and lint; the coordinator ran
everything afterwards. First run of the integrated tree: typecheck and lint clean, 264 of 265 unit
tests passing (the one failure was a test that asserted the wrong error message).

## Step 5 — integration
- Ownership check: every worker stayed inside its own files.
- Scripted mayor and demo-city slice; pre-built demo save (40,308 residents, rail, subway, highway,
  airport, ordinances, bonds).
- Balance tuning (see GAMEPLAY_NOTES.md): regional pull and export share in demand, easier building
  upgrades, higher tax yields, lower water draw.
- Core fixes found during integration: slice locks now reset on new game / load and publish while
  paused; the tick loop stops a batch when the speed changes; an unfounded save stays in free
  terrain-edit mode after loading; shadows (front-face shadow pass, sun direction); quiet "no water"
  icon for small houses. Slice fixes: ports re-lock the military bases on reset; the date slot
  refreshes when the city is founded while paused.
- Integration tests (`tests/integration`): command-log determinism over 120 months, save / load
  mid-disaster through JSON with identical continuation, the demo save, road-over-power-line and
  bulldozer interplay, lock handling, unfounded saves.

## Step 6 — verification (evidence for the Definition of Done)
- `npm run check` passes end to end: typecheck; lint with architecture and placeholder checks;
  275 unit and integration tests in 30 files; production build; soak; 9 end-to-end tests.
- Soak (`npm run soak`): 128×128, 55 years, 109,436 residents (35,718 after 10 years, 89,468 after
  25), average tick 0.93 ms, slowest year 1.16 ms, heap 50 MB at year 20 and 83 MB at year 55,
  bookkeeping exact every year, no refused commands. 256×256, 25 years: 31,024 residents, 1.43 ms per tick.
- End to end (`npm run test:e2e`, production build, headless Chromium): New City dialog and founding;
  building roads, a plant, lines and zones with the mouse, undo, growth, Inspect; Budget window;
  fire from the Disasters menu; save, page reload, load with identical hash, export and import,
  refusal of a broken file; autosave; demo city with rotation, zoom, all twelve overlays,
  underground, night and every window; every toolbar tool used and every disaster triggered; ten
  years of the demo city at Warp speed. No console errors in any test.
- Screenshots reviewed by eye (`docs/screenshots/`): day, night with lit windows and bloom,
  shadows, building variety (houses, slabs, towers, shops, offices, factories with smoke),
  landmarks, overlays with legends, underground pipes and subway, fire, tornado, beam misfire.
- Performance: initial load 0.38 s to ready on the production build (411 KB transferred); demo city
  at Warp speed 0.35–0.39 ms per tick in the browser. Frame rate under software WebGL is 3–7 fps
  (690,000 triangles including the shadow pass); the 60 / 30 fps targets are not verifiable on this
  machine.
- Not done: an interactive ten-minute play session by a person; the automated runs above stand in for it.

# Blender assets (docs/BLENDER_ASSETS_PLAN.md)

Work log of the crafted-model plan. Each entry says what was done, how it was verified and what comes
next. Read this and the status columns of the plan first when resuming.

Ground rules of this run: no commits (the implement-review workflow forbids them; see DECISIONS.md),
`npm run typecheck && npm run lint && npm run test && npm run build` after every step, `npm run check`
at the end of every phase. Frame rates are never reported (software WebGL).

Baseline, measured again before starting, the same way as the plan (`?demo&quality=high`, summing
triangles x instances over the instance pools): 223,723 triangles in instanced models (zone buildings
199,027 in 843 instances, 53 models, 151 pools; other structures 24,696 in 80 instances); one frame at
the default zoom drew 1,066,615 triangles in 797 draw calls. The numbers match the plan exactly.

## Phase 1 - pipeline and one building end to end (done)

- 1.1 `scripts/export-palette.ts` writes every palette group to `tools/blender/palette.json` (not
  committed, generated by every asset build).
- 1.2 `tools/blender/isokit`: `parts.py` (Model, box, cyl, lathe, dome, prism, gable, hip, frustum, slab,
  tube, blob, ring, solid, decal, transform stack, detail and group blocks, moving-part nodes, anchors),
  `paint.py` (role grammar, seeded random source, preview colours), `facade.py` (windows, doors,
  shopfronts, awnings, bands, cornices, parapets, pilasters, balconies, dormers, chimneys, stairs).
  Everything is seeded from the model name.
- 1.3 Occlusion: Cycles vertex bake on a sample mesh, then `bake.calibrate()`. Reference shapes
  (`tools/blender/assets/core/occlusion_reference.py`) against the same shapes in GeoBuilder: worst
  difference 0.033 over 116 matching corners (limit 0.05), tested in `assets.test.ts`.
- 1.4 `isokit/export.py` writes the contract as hand-made glb (indexed, quantised, extras with roles,
  anchors, footprint, solids, hash); hidden faces removed.
- 1.5 `src/core/render/assets.ts`: reader, role parser, `AssetStore` (packs, start-up and background
  loading, fallback with a warning). No Three.js import, so scripts use it too.
- 1.6 `GeoBuilder.asset()`: position, quarter or free turns, mirror, scale, slots, glow modes, lit
  windows by random value and seed, occlusion passed through, fresh outline surfaces, solids recorded.
- 1.7 `InstancePools.invalidate(prefix)` rebuilds geometry in place; `setLod()` swaps levels of detail.
- 1.8 Setting `models` (`crafted` | `classic`), two entries in the Options menu, `?models=`.
- 1.9 `?gallery`: 180 zone buildings (9 rows by class and era), every landmark by slice, and a shelf
  for assets that are not structures; `&tier=`, `&state=aband|build|off`; `iso.gallery.focus(name)`.
- 1.10 `npm run assets:build` (parallel Blender processes, `--only`, `--force`, `--sheets`, `--list`) and
  `npm run assets:check` (in lint): decode, roles, source hash, ground / bottom faces / footprint,
  triangle budgets, manifest against files, download budgets.
- 1.11 First model `zoning/r1_0_0` (brick cottage, 167 triangles near, 34 far, 3.5 KB compressed),
  wired into `buildModel` with the procedural house as the fallback.
- 1.12 Baselines for stage 5, arcologies, trees and vehicles measured and written into the plan; the
  budgets were confirmed with one correction (car 100 / 40).
- 1.13 `docs/ARCHITECTURE.md` "Crafted models" and "How to add a crafted model"; decisions recorded.

Verified:
- Unit tests: `assets.test.ts` (reader, roles, calibration, store: 10 tests), `assetGeo.test.ts`
  (asset(), pools, LOD policy: 12 tests). 356 tests pass in all.
- In a played city (`?autostart&year=1900`, roads, plant and zones built by commands, four years
  simulated) the cottage stands between procedural tenements with the same shadow, contact shading and
  outline; it is tinted by the Zones overlay and fades in the underground view. In the gallery: poor and
  rich tier, abandoned, construction site, `low` quality (far model) and night with lit windows.
- `tests/e2e/models.spec.ts`: switching the model set from the Options menu while playing, every `.glb`
  answered with 404 (warnings, no errors, the city equals the classic city), LOD by preset and zoom,
  the gallery in both sets.

Found on the way: the first contact sheet rendered black (a Cycles bake leaves the session in a state
that renders the world black; previews now start from a clean scene); window decals were culled as
hidden (the probe pointed into the wall); low walls under eaves baked uniformly dark (fixed by sampling
inside the face); adaptive sampling made the bake noisy.

Next: phase 2, landmarks.

`npm run check` at the end of phase 1: typecheck, lint (with `assets:check`), 356 unit tests, build, soak
(2 tests) and the 9 existing end-to-end tests passed. Two of the four new model tests failed on the
first run because they asserted "crafted differs from classic" in the demo city, which is entirely of
the concrete era and so contains no brick cottage yet; they now make that assertion in the gallery
scene, which holds every model, and all 4 pass. The demo-city form of the assertion comes back when
the demo has crafted models (end of phase 2).

## Phase 2 - landmarks (done)

45 landmark models and the shared site kit, each with a three-line brief in its generator
(`npm run assets:build -- --list` prints them; `assets:check` refuses a model without one):
- 2.1 services (8), 2.2 power (9; the wind rotor is a node of `power/wind`), 2.3 water (4; the
  clarifier scraper is a node of `water/treatment`), 2.4 transport stations (4), 2.5 recreation (6),
  2.6 ports (seaport in both orientations, airport, naval yard, army base), 2.7 rewards (5),
  2.8 arcologies (4; the Aurora halo is a node).
- 2.9 `core/site_*`: scaffold bay, frame level, crane, hut, clutter, hoarding, assembled for any
  footprint by `core/render/siteKit.ts` and used by zoning, services, transport and ports.
- Views: every slice registers its packs and draws `g.assetOr(asset, opts, proceduralFallback)`.
  Effects read their positions from anchors (`anchoredEffects`, `anchorPoints`): plant smoke and
  steam, the flare, the hydro spray, the wind hub, the orbital beam, desalination steam, clarifier
  scrapers, fountain and plaza jets, the lodge chimney, Ironreach's flues, the Aurora halo.
  Switched-off plants use the palette's `...Off` colours through the role table, with no second mesh.
- New in isokit: torus, shell (hollow revolved shapes, oval with `squash`), blob floor, parts without
  an outline (`surface='none'`), `kit.py` (trees, cars, lamps, stacks, tanks, cranes, ...).
- The file format became non-indexed triangle lists: 0.69 MB -> 0.51 MB compressed for the first 53
  models, because sequential indices hardly compress. Occlusion is stored in 32 steps.

Verified:
- `tests/integration/facing.test.ts` (5 tests): for hydro, pump, desalination, marina, seaport (both
  models), naval yard and the four stations the geometry has its front on +Z and the view's rotation
  takes +Z to the water, road or tracks on all four sides.
- `assets:check` found real contract violations while the models were made (heaps below the ground,
  parts past the footprint, a far model over budget); all were fixed in the generators. It now also
  refuses a landmark that uses a slot.
- In the gallery: every landmark in both sets by day; construction sites from the kit; switched-off
  plants and the arcologies at night (beacon, lit windows by occupancy, furnace bands, halo).
- Independent review of before/after pairs of all 44 landmarks (a reviewer that had not seen the
  work): 23 better, 19 same, 2 worse. Fixed from its findings: magenta dormer windows on three models
  (an unfilled slot), cooling towers capped by their rim, the hydro spillway water facing into the dam,
  city hall (bigger darker dome, full-width portico), museum (temple roof), hospital (red crosses on
  the ward walls), Ironreach (lighter stone, copper bands), Verdant Spire (taller, irregular),
  otter pavilion (a real otter statue), prison towers, stadium wall (ribs, arches, rim), heavy black
  fences (lighter, no outline), fountain colour, monument size, seaport stacks, airport aircraft,
  desalination pipe bank, and small upgrades to the wind turbine, pump house, small park and solar farm.

## Phase 3 - zone buildings (done; 3.8 not done)

- 3.1 Facade grammar: `isokit/facade.py` (windows as framed islands with their own random value,
  doors, shopfronts, balconies, awnings, cornices, parapets, pilasters, dormers, chimneys, stairs,
  signs) and `assets/zoning/grammar.py` (bodies per era, roofs, bays, entrances, crowns, podiums,
  fire escapes, roofscapes).
- 3.2 Gate. Twenty brick-era houses were shown to a reviewer that had not seen the work, next to the
  procedural ones. First verdict: no-go (flat roofs read as boxes, cold facades, lost doors). After
  the grammar was reworked: a qualified go; its remaining points were fixed before any other
  building was made. Both verdicts and the changes are in `docs/DECISIONS.md`.
- 3.3-3.5 The other 160 buildings: residential concrete and glass eras, commercial and industrial
  in all three eras. Signs glow in the palette's sign colours; industrial chimney tops are `smoke`
  anchors, which replaced the dry run of `chimneyTops()` for crafted models.
- 3.6 27 lot-dressing sets (`zoning/lot_<class>_<span>_<tier>`), added beside every crafted
  building that is not abandoned.
- 3.7 `buildModel` looks the model up by key (`zoning/<class><stage>_<shape>_<era>`), fills the
  slots from `styleOf`, greys abandoned buildings and falls back to the procedural builder per key.
- 3.8 Not done: an alternative mesh per shape is another instance pool per map region, against the
  "no growth" draw-call budget.
- Occlusion: wall corners buried in piers and cornices no longer darken the whole wall
  (`bake._unbury`); a tower wall went from 0.475 to 0.064 average occlusion.

Verified: before/after scenes of downtown, industry and coast by day and night on `high`, and
downtown on `medium` (`docs/screenshots/assets/before-*.jpg`, `after-*.jpg`). An independent review of
the first set said "not yet clearly better" (commercial had lost its cyan roofs, industry at night was
too dark, the chimneys were all alike, a blotchy tower bay, bright green roof bands, small shops);
all of it was fixed and the scenes retaken. The review of the final set is recorded under phase 7.

## Phase 4 - world dressing (done)

- 4.1 Trees: 11 models, five species; the terrain layer scales, turns and tints each tree as before.
- 4.2 Three car bodies (one mesh per body, the paint is a slot), bus, locomotive, carriage.
- 4.3 Ship, aircraft, three park boats; the fire engine and the police car of the disaster slice.
- 4.4 Street furniture in the network layer: street light, highway mast, crossing gate, bridge pier
  and parapet, road and rail tunnel portal. Piers and portals are stretched to the height they need
  (`GeoBuilder.asset({ stretch })`); the tunnel mouth is a node that keeps its size.
- 4.5 Mossback as a model with `head` and `leg` nodes, animated by the slice as before. The tornado
  and the cyclone stay procedural (transparent spinning shells).

Verified in the game: lights, masts, piers, parapets and portals on a test map with a bridge and a
tunnel; crossing gates on a flat map; highway masts, traffic and trains in the demo city; Mossback
and dispatched units in both model sets; no console errors. The network and tree layers of the whole
map rebuild in 30-61 ms and 10-90 ms (procedural: 35-55 ms and 54-133 ms).

## Phase 5 - level of detail and loading (5.1-5.3 done; 5.4 open)

- 5.1 / 5.2 `src/core/render/lod.ts`: `low` always far; `medium` near landmarks from the normal zoom,
  zone buildings always far; `high` near from the normal zoom; far zoom always far; 8% hysteresis.
  The first policy let `medium` draw near zone buildings at the close zoom; measured at 349,659
  instanced triangles (limit 300,000) it was withdrawn until 5.4.
- 5.3 Packs: 0.42 MB before the first frame, 1.36 MB in the background; a model whose pack has not
  arrived is drawn procedurally and rebuilt in place.
- 5.4 Open. The build machine has no GPU. `docs/BLENDER_ASSETS_PLAN.md` ("Step 5.4: how to measure on
  real hardware") has the scenes, a console snippet, the table to fill in and what to decide from it.

Measured in the demo city (triangles and draw calls are exact on any machine; the full table is in the
plan): instanced triangles `low` 119,422 (limit 225,000; procedural 226,523), `medium` at most 144,854
(limit 300,000), `high` at most 360,263 (limit 450,000); draw calls equal to the procedural set at
every zoom and preset (236-994); far zoom on `high` 980,327 triangles per frame against 1,354,926.

## Phase 6 - experiments (three built and switched off, one dropped)

- 6.1 Detail texture (`detailTexture`): a 14 KB greyscale texture from
  `tools/blender/detail_texture.py`, projected from the world position, so no texture coordinates were
  added to the assets. Off: the shader has no detail code.
- 6.2 Smooth bevels (`smoothBevels`): bevel strips of near hero models take the normals of the faces
  they join. No extra triangles.
- 6.3 Portraits (`portraits`): 45 landmark portraits from the contact-sheet renders
  (`npm run assets:build -- --portraits`); the query window shows them.
- 6.4 Animated site kit: dropped; the reason is in `docs/DECISIONS.md`.

Each has an Options entry marked experimental and `&experiments=detail,bevels,portraits`. Tests: unit
tests for the detail attribute, the shader define, bevel normals and the portrait set; an end-to-end
test switches all three on and off in the demo city and checks that the city is drawn as before.

## Phase 7 - cleanup (7.3 done; 7.1 and 7.2 wait for the owner)

- 7.3 README: new pictures with the crafted models, a before/after section, the asset scripts.
  `KNOWN_DIFFERENCES.md` and this file describe the crafted models.
- 7.1 / 7.2 Untouched: the owner keeps both model sets for now. The procedural builders are the
  fallback and the `classic` set.

Final independent review (a reviewer that had not seen the work; the seven before/after pairs and the
newest contact sheets): better by day in downtown and industry, also on the `medium` preset; the same
at night and on the coast; overall "somewhat better", with no magenta, holes, stripes or floating
parts. Fixed from its list: a glazed atrium that burned out to a white block at night (its roof now
carries a dim spill instead of a lamp glow), a stray tuft on the leaning birch, tree variants that were
smaller than the procedural trees (pine, oak and birch variants enlarged). Not changed, as matters of
taste or by design: tall residential towers have continuous dark glazing strips that are hard to read
on their shaded side; the tunnel portal's mouth and Mossback's head and legs are separate nodes and so
do not appear on their contact sheets; the police car's cabin glows as the procedural one did; smoke
puffs differ between shots because the scenes are taken at different moments.

**Where the result falls short of "clearly better".** At night and in the forest the crafted set is
not clearly better than the procedural one, only different: see
`docs/screenshots/assets/before-coast-day.jpg` / `after-coast-day.jpg` and
`before-industry-night.jpg` / `after-industry-night.jpg`. Trees and night lighting are where a next
pass would pay.

## Fixes from the code review (2026-11-14)

- Download: the budgets were met only if the web server compressed `.glb` files, which most do not.
  The build now ships every model gzip-compressed and the game unpacks it; an end-to-end test checks
  the bytes on the wire (1.78 MB in all, 0.42 MB before the first frame).
- Mossback's legs were missing in the crafted set: the exporter treated a moving part as standing on
  the ground and removed everything below its joint. Moving parts are now exported and baked in the
  open; the wind rotor and the Aurora halo were also baked too dark for the same reason.
- Far trees floated above the ground on `low` and `medium`; they now keep a three-sided trunk.
- The gallery shelf follows the model set.

## Definition of done - evidence (2026-11-14)

1. Phases 1-5: every step is `done` in `docs/BLENDER_ASSETS_PLAN.md` except 3.8 (`not done`, with the
   reason) and 5.4 (`todo`, with "Step 5.4: how to measure on real hardware" in the plan).
2. Phase 6: 6.1, 6.2 and 6.3 are built behind switches that are off by default (`detailTexture`,
   `smoothBevels`, `portraits`); 6.4 was dropped with its reason in `docs/DECISIONS.md`.
3. Phase 7: 7.3 done; 7.1 and 7.2 untouched and marked `waiting for approval`.
4. Models: 291 generators and 291 `.glb` files (`tools/blender/manifest.json`, checked against the
   files by `assets:check`): 45 landmarks, 180 zone buildings, 27 lot sets, 11 trees, 6 road and rail
   vehicles, ship, aircraft, 3 boats, 7 pieces of street furniture, 6 site pieces, fire engine, police
   car, Mossback, and the occlusion reference.
5. `npm run check` passes without Blender being called (typecheck, lint with `assets:check`, 367 unit
   and integration tests, production build, soak, 15 end-to-end tests): run on 2026-11-13, exit 0.
   `npm run assets:check`: "291 models, 16.71 MB, 1.78 MB compressed (start-up 0.42 MB)".
6. Scene budgets in the demo city, measured and written into the plan: `low` 119,422 instanced
   triangles (limit 225,000; procedural 226,523), `medium` at most 144,854 (limit 300,000), `high` at
   most 360,263 (limit 450,000); draw calls equal to the procedural set. Asserted by
   `tests/e2e/models.spec.ts` ("the demo city stays inside the scene budgets on every preset and zoom
   level"). Download: 1.78 MB in all and 0.42 MB before the first frame, as bytes on the
   wire in the production build ("the models are downloaded compressed, inside the download budget").
7. Both model sets work and the switch rebuilds in place without errors (`models.spec.ts`: Options
   menu switch in the gallery and in the running demo city); with every `.glb` request failing the
   city equals the classic city and logs warnings, not errors ("missing model files fall back").
8. In `crafted` mode: shadows, baked occlusion with and without screen-space AO, outlines, night
   glow, overlays and the underground view are exercised by the demo-city end-to-end test, which now
   runs with the crafted set (the default) and writes `docs/screenshots/05`-`12`; switched-off plants,
   abandoned buildings and construction sites were checked in the gallery
   (`?gallery&state=off|aband|build`); effects sit on anchors (`anchoredEffects`, facing tests).
9. `docs/screenshots/assets/`: 30 contact sheets (one per family; zone buildings per class, era and
   stage group) and the before/after pairs of downtown, industry and coast by day and night, plus
   downtown on `medium`. The README hero, gallery and a new before/after section show the crafted look.
10. `docs/ARCHITECTURE.md` has "Crafted models" and "How to add a crafted model"; `docs/DECISIONS.md`
    records the decisions, including the ones that differ from the plan.


# Multiplayer (docs/MULTIPLAYER_PLAN.md), branch `multiplayer`

Work log of the one-run multiplayer session (`docs/multiplayer-oneshot-prompt.md`). Read this and
the status column of the plan first when resuming.

## Owner decisions during the run

- 2026-11-14: **the relay server is self-hosted, no Cloudflare.** Phase 4 was rewritten: a Node.js
  WebSocket server in `server/` that the owner runs themselves (Docker / systemd), sequencer only,
  rooms persisted to disk. No Wrangler, Miniflare or Durable Object anywhere.

## Measurements before any change (baseline commit 3c61552)

- Warp, headless host loop on the demo city (`npx vite-node scripts/measure-warp-node.ts -- --seconds 10`,
  random disasters off): 2,021 / 2,122 / 2,070 ticks/s (median 2,070). The machine is shared (load
  average about 8), so the browser measurement (`scripts/measure-warp.mjs`, worker Perf model) swung
  between 950 and 5,150 ticks/s on the same build and is not used for the comparison.

## Phase 0: determinism audit (done)

- `core/sim/detMath.ts`: 256-step sine table (65 fixed decimal constants, the rest by symmetry),
  `sinA/cosA/angleOf/wrapAngle`, interpolated `sinTurns/cosTurns`, `expDet` (range reduction plus
  a Taylor polynomial, basic arithmetic only), `dist/dist2`, `formatInt/formatMoney`.
- Disasters: headings are integer angles; `Math.hypot <= r` became squared comparisons; the save
  version of the disasters slice is 2 and migrates radians from version 1. The read model still
  publishes radians to the renderer.
- Land value, terrain (river meander, lake rims) and population (`deathRate` used `Math.exp`, not in
  the plan's list) use the helpers; every `toLocaleString('en-US')` in sim code is `formatInt`.
- Lint rule 5 in `scripts/check-architecture.mjs` (verified by a throw-away file with seven
  violations: all seven reported).
- Sort audit: every comparator is consistent; ES2019 sorts are stable, so ties are deterministic.
- `SimCore.hashBySlice()` for bisecting divergences.
- Cross-browser test `tests/e2e/determinism.spec.ts` on the new `sim.html` (the production worker
  without the renderer: headless Firefox has no WebGL on this machine). The golden file
  `tests/e2e/determinism.golden.json` is produced by `tests/soak/determinism.soak.ts` (part of
  `npm run soak`): a 64×64 generated map with hills, coast, river and lakes, the scripted mayor for
  50 years (2,763 commands, 18,104 residents) and random disasters on, plus forced tornado, cyclone,
  Mossback, earthquake, flood and fire. **Chromium, Firefox and WebKit all give the 51 golden hashes.**
- `tests/integration/net.test.ts`: load at tick 300 + same commands = same hash every month to 600.
- No golden hash was hard-coded anywhere, so no expectation changed.
- Warp after phase 0 (same script): 1,994 / 2,020 / 1,989 ticks/s (median 1,994, within noise).

## Phase 1: tick-stamped commands with a loopback sequencer (done)

- Every command has a network mode (`replicated` default, `local`, `host`); `SimClient.exec` routes by
  the declared mode, looked up by name. Undo is one record per player.
- `SimHost` is a follower: frames `{seq, upTo, cmds}`; a command runs when the clock shows its tick;
  **a paused follower applies queued commands at once** (every follower pauses at the same tick, so
  the outcome is the same everywhere, and the sequencer never needs to stamp below its limit).
- `Sequencer` owns pacing (the old worker loop's accumulator at fixed speeds; at Warp the limit runs
  0.25–2 s of ticks ahead of the pacing follower, scaled to how often the main thread pumps).
- `LoopbackSession` in `app/main.ts`; tests and tools that make a `SimClient` without a session get
  an unpaced loopback (old `localConnection` semantics).
- Verified: 386 unit and integration tests; the unchanged Chromium e2e suite (17 tests, 8.7 min,
  "demo city at Warp speed: 0.32 ms per tick"); Warp headless, interleaved with the baseline build
  on the same machine: baseline host loop 1,771 / 1,820 / 1,765 ticks/s, sequencer 2,371 / 2,396 /
  2,351 ticks/s (8 s windows, `scripts/measure-warp-node.ts`).
- Bug found and fixed on the way: a stale frame limit after a city was loaded outside the frame
  stream stamped a command below the clock (`late: 1`); the sequencer now raises its limit to any
  reported follower tick.

## Phase 2/3 groundwork (in progress)

- `core/net/transport.ts` (Transport, MemoryHub, BroadcastTransport), `trysteroTransport.ts`
  (Trystero 0.26.0, pinned, loaded on demand), `multiplayer.ts` (HostSession, GuestSession),
  `rules.ts` (roles, colours, input delay). Worker: `snapshotReq`, `loadSnapshot`, per-slice
  `hashAt` reports. SimCore: `saveVolatile/loadVolatile` (undo records, notice cooldowns),
  `players` (names for attribution; hashed only when non-empty, so single-player hashes are
  unchanged), `core.setPlayer`, `core.debugDesync` (local, test hook).
- `tests/integration/multiplayer.test.ts` (7 tests, in-process host and guests): join and build,
  late join while running at Warp, forced divergence found and resynced within a month, rejoin with
  the same id, version refusal, host load into a live session, roles.
- Bug found and fixed: in-process, posting a frame to the host's own simulation could emit the next
  frame before the first reached the guests, so a guest dropped a frame (a lost `Step` diverged the
  city). The host now sends to guests and the history first. Resynced guests now learn the results
  of their commands that the snapshot already contains.
- **Real Trystero, by hand (2026-11-14):** two Playwright Chromium contexts on this machine, the
  production build, `transport: 'p2p'`: the guest joined through the public Nostr relays in 5.2 s,
  built a road, the host stepped 240 ticks, both hashes `24c1f8ea`. Some public relays refused
  (HTTP 521/404, rate limits), which the browser logs as console errors; Trystero used the others.
  Two physical machines on different networks were not tested (needs the owner).

## Phases 2, 3 and 5 (done; phase 4 delegated to a worktree, see below)

- Full `npm run check` after the phase 2/3 commit: 23 of 24 end-to-end tests passed; the forced
  divergence test found the divergence 69 ticks late. Cause: guests throttled their hash reports to
  one per 500 ms, so the report for the first month start could be dropped. Fixed: a short digest
  every month, unthrottled; the host sends its per-slice hashes with the resync and the guest logs
  which parts differed. The test now reads the tick at which the resync snapshot was taken.
- Phase 5 in the game: Players window (colours, roles, room options), cursors with names and tools,
  chat (Enter), speed rules (host / anyone / vote), "Ola opened the Police Station." notices and the
  `by` field in the ticker, per-player spending in the Budget window. `tests/e2e/multiplayer.spec.ts`
  "co-op features in the game" drives all of it through the UI; screenshots
  `docs/screenshots/19-multiplayer-host.png` and `20-multiplayer-guest.png`.
- Step 3.5 measured: snapshot 0.32 MB (demo city), loads in 12 ms; numbers in the plan.
- Second fresh review (phases 2, 3, 5): 2 Major, 8 Minor, 3 nitpicks; single player confirmed
  unchanged. Fixed: guests can only send replicated commands (no new game, load or local commands);
  "Stop hosting" keeps playing the city alone instead of reloading; a second hello from a live peer is
  ignored and rejoining needs the token from the welcome; a dropped guest is told and keeps asking to
  rejoin; a joined guest ignores `refuse`; raw votes count only in vote rooms and not from viewers;
  the host re-pings every 2 s and the input delay follows speed changes; guest hashes that arrive
  before the host's are checked later; resyncs at most every 10 s per guest; guests do not autosave
  over their own slot; spending resets with the city; command numbers start at a random point; a
  damaged invite fragment no longer stops start-up; intent payloads are capped at 512 KB.
- Warp in the browser worker (demo city, `scripts/measure-warp.mjs`, disasters off, 12 s windows,
  interleaved): new build 4,009 / 4,053 / 4,077 ticks/s. The baseline build stalled at the city's
  budget recall in each browser run (1,148 / 1,196 / 1,264 ticks/s over the window), so the fair
  comparison is the headless one above (equal within 2 %).

## Phase 4 merged; final check (2026-11-14)

- Phase 4 (self-hosted relay) was built by a subagent in its own worktree against the frozen
  interfaces and merged fast-forward (commits 7fc0fbf..0113d26); details in the plan and
  docs/SELF_HOSTING.md. Manual run: relay on 127.0.0.1, game built with a build-time relay URL (since removed), two
  Chromium pages hosting and joining through it, both hashes `d111d235` at tick 746.
- `npm run check` (now including `test:server`): exit 0. 392 unit and integration tests, 25 relay
  tests, soak 3 tests (109,436 residents, as before multiplayer), 25 end-to-end tests (the 17
  pre-existing ones unchanged, 6 multiplayer, determinism in Chromium, Firefox and WebKit).

# Multiplayer v2 (docs/MULTIPLAYER_SERVER_PLAN.md), branch multiplayer-server

Run by `/implement-parallel-native` (one coordinator, four parallel workers, then an independent
review). Started 2026-11-14 from `main` at 557f1ae. Read this section and the plan's Status column
first when resuming.

## Baseline before any change (2026-11-14)

- Warp, headless (`npx vite-node scripts/measure-warp-node.ts -- --seconds 10`, demo city, the
  in-process SimHost paced by the loopback sequencer): 1,894 / 2,061 / 1,937 ticks/s.
- Warp in the browser worker (`node scripts/measure-warp.mjs --url "http://127.0.0.1:4199/?demo&quality=low" --seconds 15`,
  production build under `vite preview`): median 5,200 / 5,079 ticks/s (window rate 4,425 / 4,637).

## Phases 1-2 and the parallel parts (2026-11-14)

- Phase 1 by the coordinator: `core/net/wire.ts` (binary format, PROTOCOL_VERSION 2), `core/net/link.ts`
  (ServerLink, WebSocketLink), `core/net/serverSession.ts` (ServerSession + RemoteConnection),
  `server/` (simWorker, cityProtocol, diffMerge, city, cities, connection, limits, hosts, peer,
  validate, commandTable, store, plugin, vite shim, build.mjs), `scripts/buildId.mjs`,
  `SimHost.reportAll`, `SimClient.useConnection` and `onPending`, `?mp=server` / `?city=` in
  `app/main.ts`, the city server UI in `features/multiplayer/server.ts`. The old relay moved to
  `relay/` until phase 4.5 removes it.
- Phase 2 server rules by the coordinator: join/resume/hold, owner token, roles, `cityRefusal`,
  validators registry (`defineCommand({ validate })`, `core/bus/validate.ts`), votes, limits, queue,
  autosave and crash restart.
- Parallel workers (Sonnet 5.5, T3 delegate_task): (1) validators for every replicated/host command +
  `tests/integration/server-validators.test.ts` (coverage + fuzz through a real server); (2) WebRTC:
  `core/net/datagram.ts`, `geckosTransport.ts`, `serverTransport.ts`, `server/geckos.ts` and their
  tests; (3) the optimistic ghost `features/multiplayer/ui/ghosts.ts`; (4) `server-coop`,
  `server-persistence` and `tests/soak/server.soak.ts`.
- Integration fixes: vitest runs in the forks pool (node-datachannel aborts natively inside worker
  threads); a real node-datachannel client with its candidates cut aborts vitest's fork, so the
  blocked-UDP fallback test uses a geckos client that never opens, and abandoned real handshakes are
  tested in a plain Node child process (`tests/integration/fixtures/abandonedHandshakes.mjs`: 25
  survived). Server bugs found by worker 4 and fixed: two pages of the owner fought for the place
  for ever (new ERROR code REPLACED: the older page stops); a shutdown or idle save was skipped
  when an autosave was in flight (stop now waits for it and saves again).
- Bandwidth (step 4.4, measured): at continuous Warp on a 256x256 city one client got ~598 KB/s,
  almost all of it eight bulk layers recomputed whole every month. Now slices mark them in
  `LayerSpec.sync`: `slow` (traffic: everyone, at most 1/s) and `demand` (land value, pollution,
  crime, the four service coverages: only to pages that show that overlay, VIEW message, at most
  2/s); read models at most 2/s. Result: 27.6 KB/s at continuous Warp (10.0 KB/s after
  permessage-deflate), and in the soak 20.8 KB/s per client with 8 players. Single player is
  unchanged (the browser's worker still sends every synced layer).
- Verified: `npm run typecheck`, `npx eslint src server tests`, architecture and placeholder checks,
  `npx vitest run` 514 tests, `SOAK_SECONDS=60` server soak (3 tests) green.

Next: phase 3.7 docs, phase 4 (cities UI check, e2e, removal 4.5, docs 4.7), Warp after 4.5.
- (later, same day) `tests/e2e/server-multiplayer.spec.ts` passes in Chromium against `vite preview`:
  host from the Multiplayer menu, join with the invite link in a second browser context, build from
  both pages, chat, close and reopen the tab (same player, colour, own undo), over WebRTC and over
  `?mptransport=ws`; and a static host without the server says "unreachable". Screenshots 19 and
  20 updated (the badge shows "City server · 2 players · WebRTC"). Fixes found by it: over WebRTC a
  closed tab is noticed only when the connection times out, so the page closes its link on
  `pagehide` (CLOSE at once, place held), the server lets a RESUME take over a place whose
  connection has been silent for 5 s, and answers BUSY (the page asks again every 1.1 s, 7 times)
  while it is still live. playwright.config.ts takes `E2E_PORT` (4173 was taken by another
  project's preview on this machine) and keeps the e2e cities in `tmp/e2e-cities`.

## Phase 4 and the Definition of Done (2026-11-14)

- 4.5 removal: `core/net/{multiplayer,relay,trysteroTransport,wsTransport,transport,protocol}.ts`,
  the relay folder (`relay/`, formerly `server/`), `tests/integration/multiplayer.test.ts` (its
  scenarios are in `tests/integration/server-coop.test.ts`), the BroadcastChannel e2e spec (replaced
  by the city server spec, now `tests/e2e/multiplayer.spec.ts`), `SimHost` hash reports and follower
  snapshots, the sequencer's relay methods and input delay, `trystero`, `test:server`, `?join=` and
  `?mp=server` links. The build-time TURN and relay URL variables are gone from code and docs (only
  the one-shot prompt that asked for their removal still names them).
- Rule 6 in `scripts/check-architecture.mjs`: nothing the city server reaches may be client code,
  Three.js or touch the DOM (checked by adding a UI import to a server file: it fails).
- Shutdown: Vite's SIGTERM handler exited before the save; the plugin now saves inside Vite's
  awaited `server.close()` and handles SIGINT. Checked against a real `vite preview`: found a city,
  build, SIGTERM, start again, reload: founded city, road and owner back; SIGINT writes the files too.
- Docs: README "Play with friends", `docs/SELF_HOSTING.md` (rewritten), `docs/ARCHITECTURE.md` net
  layer, `docs/DECISIONS.md` ("Authoritative city server instead of lockstep" and the rest),
  `docs/MULTIPLAYER_PLAN.md` marked replaced, the plan's statuses and measured budgets.
- Optimistic ghost checked in the browser with `?mptransport=ws&mplatency=2500`: a 6x15 zone drag
  shows 90 marks in the player's colour while pending, none after the result.

Definition of Done, with evidence:

1. Plan status: every step of phases 1-4 is done or verified; 3.8 (tailnet check) and 4.8 (two
   machines, internet) stay `todo (owner)` with instructions in the plan and SELF_HOSTING.
2. Single player: `E2E_PORT=4197 npm run check` ran typecheck, lint, 503 unit/integration tests,
   build, soak (6 tests: city, determinism, server) and e2e: 20 passed, 2 failed while another
   project's tests held the machine at load 18 (a screenshot timeout in game.spec "demo city loads"
   and a model-count comparison in models.spec "missing model files"); both passed when run again.
   The determinism golden test passed in Chromium, Firefox and WebKit. Warp equal before and after
   (headless 1,894-2,061 vs 1,864-1,998; browser interleaved A/B 3,542-3,721 vs 3,565-3,713). A
   static host says "unreachable" (e2e).
3. One port: `vite preview` serves the page, `/mp/health`, `/mp` and `/.wrtc/v2` (e2e, real-server
   tests); wrong Host/Origin refused and an old build told to reload (server.test.ts, server-coop).
4. Two-page e2e over WebRTC and `?mptransport=ws` (tests/e2e/multiplayer.spec.ts).
5. Server rules, limits, queue, fuzzing: server-coop (34 tests), server-validators (fuzz of every
   command through a real server), server.test.ts.
6. WebRTC: real-server.test.ts (node-datachannel browser joins over WebRTC; equal state with a
   WebSocket client; 30 % loss with reordering delivers every frame in order in net-unordered;
   fallback within 5.5 s).
7. Persistence: server-persistence.test.ts (two cities, restart from Memory and File stores, crash
   restart, idle stop) and the manual SIGTERM/SIGINT check.
8. Removal: as above; `package.json` has no `trystero`.
9. Budgets: in the plan's "Measured budgets" table.
10. Docs: as above.

## Independent review, round 1 (GPT-6.1 Sol, high)

1 Major, 5 Minor, all confirmed and fixed, with regressions in `src/core/net/datagram.test.ts` and
`tests/integration/server-review.test.ts`: empty or tiny continuation chunks could grow a WebRTC
peer's reassembly without bound (now malformed / bounded parts); a worker dying during a save
left the save pending for ever (save waiters settle on a crash); concurrent uploads could pass
the running-city limit (an upload holds its place from the start); an uploaded city nobody joined
never stopped (idle timer whenever a city runs empty); queue promotion ignored the per-address
limit; autosave now at most once a second (every month at the fixed speeds). `npx vitest run`:
50 files, 509 tests.

## Independent review, round 2

Round-1 fixes confirmed. One Minor: a month change inside the 1 s autosave throttle was never
saved if no later diff retried it. Now the month stays due and a timer saves it as soon as
allowed (also when the city pauses right after). Regression in `server-review.test.ts`.
`npx vitest run`: 50 files, 510 tests.
