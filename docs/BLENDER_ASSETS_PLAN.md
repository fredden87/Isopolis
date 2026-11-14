# Blender asset plan

How to raise the look of Isopolis from "boxes with window grids" to a hand-crafted diorama, by using
Blender as an offline model compiler. This continues `docs/GRAPHICS_PLAN.md`: that plan improved how
the scene is lit and post-processed; this one improves what is in the scene.

Status values follow `docs/PLAN.md`: `todo`, `in-progress`, `done`, `verified`. The work log with the
evidence for each step is in `docs/PROGRESS.md` ("Blender assets"); decisions taken on the way are in
`docs/DECISIONS.md`. The owner's answers to the four open decisions are recorded at the end of this file.

## Contents

1. [Where we are](#where-we-are-measured-2026-11-13)
2. [The idea](#the-idea)
3. [Design decisions](#design-decisions)
4. [Asset contract](#asset-contract)
5. [Repository layout](#repository-layout)
6. [Budgets](#budgets)
7. Phases: [1 Pipeline](#phase-1-pipeline-and-one-building-end-to-end) ·
   [2 Landmarks](#phase-2-landmarks) · [3 Zone buildings](#phase-3-zone-buildings) ·
   [4 World dressing](#phase-4-world-dressing) · [5 Level of detail and profiling](#phase-5-level-of-detail-and-profiling) ·
   [6 Experiments](#phase-6-experiments) · [7 Cleanup](#phase-7-cleanup)
8. [How each phase is verified](#how-each-phase-is-verified)
9. [Risks](#risks)
10. [Not doing](#not-doing)
11. [Decisions needed from the owner](#decisions-needed-from-the-owner)

---

## Where we are (measured 2026-11-13)

**Tooling.** Blender 4.3.2 is installed on the devbox and runs headless (`blender -b -P script.py`).
A proof of concept built a small house from a Python script, baked ambient occlusion with Cycles on the
CPU, exported a `.glb` with vertex colours and an `_OCCLUSION` attribute, and rendered a preview.
Building, baking and exporting took about one second. Two limits of this Blender build showed up: it has no Draco
compression and no denoiser. Neither is needed by this plan.

**Current scene cost.** Demo city (`?demo&quality=high`, 1366×768, 128×128 map):

| Measure                                                                     | Value                                                 |
| --------------------------------------------------------------------------- | ----------------------------------------------------- |
| Zone buildings                                                              | 843 instances, 53 distinct models, 151 instance pools |
| Triangles in zone buildings                                                 | 199,027 (average 236 per building)                    |
| Triangles in all other structures                                           | about 24,700 (80 instances)                           |
| Triangles in instanced models, total                                        | 223,723                                               |
| Triangles in terrain, roads and trees (surface chunks built at that moment) | 88,028                                                |
| Triangles drawn per frame, all passes                                       | 880,000 near zoom to 1,380,000 far zoom               |
| Draw calls per frame, all passes                                            | 707 near zoom to 994 far zoom                         |

Buildings are already most of the scene's triangles, and every scene triangle is drawn about four
times per frame on `high` (shadow map, ambient occlusion, outline ids, main pass). So a triangle added
to a building costs roughly four triangles per frame. This is why the plan has strict budgets.

**Current model sizes** (triangles per distinct model in the demo city):

| Family                          | Smallest | Largest | Average |
| ------------------------------- | -------- | ------- | ------- |
| Residential, stage 1–2 (1 tile) | 54       | 250     |         |
| Residential, stage 3 (2×2)      | 383      | 696     |         |
| Residential, stage 4 (2×2)      | 609      | 1,256   |         |
| Residential, all                | 54       | 1,256   | 378     |
| Commercial, all                 | 88       | 826     | 387     |
| Industrial, all                 | 66       | 418     | 188     |
| Services                        | 372      | 1,141   | 657     |

The demo city has no stage 5 buildings and no arcologies; step 1.12 measured them in the gallery scene
(`?gallery&models=classic`), which shows all 180 zone buildings of the middle tier and every landmark:

| Procedural model (all eras and shapes)       | Smallest | Largest | Average |
| -------------------------------------------- | -------- | ------- | ------- |
| Residential stage 1 / 2 / 3 / 4 / 5          |          |         | 105 / 177 / 529 / 807 / 1,757 |
| Commercial stage 1 / 2 / 3 / 4 / 5           |          |         | 119 / 181 / 462 / 736 / 1,543 |
| Industrial stage 1 / 2 / 3 / 4 / 5           |          |         | 95 / 165 / 230 / 292 / 396    |
| Stage 5, all classes                         | 360      | 3,492   | 1,232   |
| Services (8)                                 | 372      | 1,141   | 697     |
| Power plants (9; the wind turbine is 68 + a 28-triangle rotor) | 68 | 1,218 | 570 |
| Water (4)                                    | 122      | 486     | 352     |
| Stations (4)                                 | 116      | 278     | 193     |
| Recreation (6)                               | 235      | 1,269   | 683     |
| Ports (4)                                    | 794      | 980     | 892     |
| Rewards (5)                                  | 134      | 982     | 581     |
| Arcologies (4)                               | 1,518    | 3,000   | 2,038   |
| Trees (pine 29, fir 25, oak 54, birch 32, poplar 27) | 25 | 54    | 33      |
| Car / bus / locomotive / carriage            |          |         | 70 / 30 / 74 / 44 |
| Ship / aircraft / park boat                  |          |         | 132 / 80 / 44 |

The demo city is built between 1950 and 1997, so every zone building in it is of the concrete era:
that era decides the before/after scenes and the scene budgets below.

**What the screenshots show.** Lighting, shadows, ambient occlusion and outlines are good. The weak
point is the models: most buildings are a box with a window grid and a flat or simple roof, the
silhouettes within a zone class are close to each other, and lots are bare. Because zone buildings fill
about 90% of a typical view, they are where the biggest gain is.

## The idea

Blender becomes an offline compiler for models. Python scripts generate each model with Blender's
modelling tools (bevels, insets, booleans, proper roofs), Cycles bakes the ambient occlusion, and an
exporter writes a small `.glb`. At run time one new `GeoBuilder` call appends such a model to the
geometry being built. Everything after `GeoBuilder` stays as it is: instancing, the city material,
night glow, baked and screen-space ambient occlusion, outlines, shadows, overlays, picking.

```
tools/blender/assets/<slice>/*.py      Python generators (source of truth, reviewed as code)
        │  blender -b  (npm run assets:build, only when art changes)
        ▼
src/features/<slice>/render/models/*.glb   built files, committed
        │  fetched at start-up, decoded by core/render/assets.ts
        ▼
GeoBuilder.asset(mesh, { at, turn, colours })   → the same BufferGeometry as today
        ▼
InstancePools / chunk layers / city material / post-processing   (unchanged)
```

## Design decisions

1. **Models are scripted, not modelled by hand.** Every asset is a Python generator. That keeps the art
   reproducible, reviewable in a diff and tunable in bulk (change one cornice function and 60 buildings
   change). No binary `.blend` files are committed.
2. **One entry point: `GeoBuilder.asset()`.** Imported meshes are appended into a `GeoBuilder`, next to
   procedural parts. A model can therefore mix both (a Blender building with procedural rubble around
   it), and the migration can go one model at a time.
3. **Assets store colour roles, not colours.** Each vertex carries a role number. The role table of the
   asset maps numbers to names such as `MATERIAL.brick` or `slot.wall`. The loader resolves them
   against `core/render/palette.ts` when the geometry is built. This keeps the palette as the single
   place where colours are tuned and respects the "no hex colours outside the palette" rule. It also
   means wealth tier, the abandoned look and the on/off state are recolours of one mesh, not extra
   meshes.
4. **Zone buildings are generated whole, offline.** An earlier suggestion was a kit of parts assembled at
   run time. Whole buildings are better: ambient occlusion between parts can only be baked on the
   finished building, and Blender's tools work on the complete shape. With roles doing the recolouring,
   the count stays manageable: 3 classes × 5 stages × 4 shapes × 3 eras = 180 buildings.
5. **Plain `.glb`, read by a small reader of our own.** The files follow a narrow profile (one mesh
   primitive per level of detail, fixed attribute set), so about 100 lines of TypeScript can decode
   them. That reader runs in the browser and in the Node test environment, needs no DOM and adds no
   dependency. The files stay standard, so any glTF viewer opens them. If the profile ever becomes too
   narrow, switch to three's `GLTFLoader`.
6. **Built files are committed.** `npm run build`, `npm run check` and CI never need Blender. Blender is
   only needed to change art. A lint step checks that every built file matches its source (step 1.10).
7. **Procedural models stay as the fallback until a family is approved.** A setting switches between
   `crafted` and `classic` models, so before/after screenshots come from the same city. A missing or
   failed asset falls back to the procedural model, never to a hole in the city.
8. **Budgets are enforced by a script, not by intent.** See [Budgets](#budgets).
9. **Original designs.** Isopolis is an original game (`docs/DECISIONS.md`). Building designs come from
   written briefs about real-world architecture types, not from another game's art.

## Asset contract

One `.glb` file per model. Model space matches `GeoBuilder`: one unit is one tile, the footprint is
centred on the origin, the ground is at Y = 0, Y is up. The side a view turns toward a road, the
tracks or the water is **+Z**, the convention of the procedural models the assets replace (so every
rotation a view computes applies unchanged); `tests/integration/facing.test.ts` checks per rotating
family that the geometry has its front on +Z and that the view's rotation takes +Z there. (The first
draft of this contract said −Z; +Z was chosen in phase 2, see `docs/DECISIONS.md`.)

| Item                 | Form                      | Meaning                                                                                                                               |
| -------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `POSITION`, `NORMAL` | quantised (16-bit, 8-bit) | Flat-shaded triangle lists (not indexed: an index buffer compressed worse). Faces point outward; no reliance on double-sided drawing. Positions snap to 1/1024 tile. |
| `_ROLE`              | unsigned byte per vertex  | Index into the role table (colour and night glow).                                                                                    |
| `_OCCLUSION`         | unsigned byte per vertex  | Baked ambient occlusion, 0 = open, 255 = fully occluded, calibrated to `GeoBuilder`'s scale.                                          |
| `_SURFACE`           | unsigned byte per vertex  | Local outline surface number, 0 = none. Remapped to fresh global ids on import.                                                       |
| `_VAR`               | unsigned byte per vertex  | A random value per mesh island. Decides which windows are lit and allows small colour variation.                                      |
| `extras.roles`       | list of names             | For example `["slot.wall", "slot.roof", "MATERIAL.stone", "slot.win"]`.                                                               |
| `extras.anchors`     | name → position           | Points for effects: chimney tops for smoke, fountains for spray, rotor hubs. Replaces hand-typed tables such as `IRONREACH_CHIMNEYS`. |
| `extras.footprint`   | `[w, d]` in tiles         | Checked against the structure definition.                                                                                             |
| `extras.overhang`, `extras.below` | tiles        | How far the model may reach past its footprint (crane booms, piers) and below the ground (piles in water); 0 unless declared.         |
| `extras.solids`      | list of boxes             | The main masses, recorded as occluders so procedural parts beside the model get contact shading.                                      |
| `extras.kind`, `extras.hash` | strings           | Budget class, and the hash of the sources the file was built from (staleness check).                                                  |
| Levels of detail     | primitives `lod0`, `lod1` | Made by the generator with detail switched off, not by automatic decimation.                                                          |
| Extra nodes          | named meshes              | Moving parts such as a wind turbine rotor, exported as separate nodes.                                                                |

Rules the checker enforces: no faces below Y = 0, no bottom faces (models are open at the bottom, as
the shadow pass expects), nothing outside the footprint by more than the allowed overhang, every role
name exists in the palette or is a known slot, triangle counts within budget.

**Slots** are the role names a view fills in at build time. Zone buildings use the fields of the
existing `Style` (`wall`, `wall2`, `roof`, `flat`, `trim`, `accent`, `win`, `glow`, `lot`, `sign`).
Landmarks mostly use fixed palette roles, plus an `on` flag that switches their glow roles.

## Repository layout

```
tools/blender/
  isokit/                 shared Python library
    parts.py              boxes, gable/hip/mansard roofs, inset windows, bays, cornices, bevels
    paint.py              roles from material names, surface numbers, the per-island random value
    bake.py               Cycles ambient occlusion into a vertex attribute, with the calibration curve
    export.py             merge, triangulate, drop bottom faces, quantise, write extras and LODs
    preview.py            contact sheets (4 rotations, day and night) rendered on the CPU
  assets/<slice>/*.py     one generator per model or per building family
scripts/
  export-palette.ts       palette.ts → tools/blender/palette.json (previews use the real colours)
  build-assets.mjs        npm run assets:build [-- --only services]
  check-assets.mjs        npm run assets:check, part of npm run lint; no Blender needed
src/core/render/
  assets.ts               glb reader, MeshAsset type, cache, preloading (+ assets.test.ts)
  geo.ts                  new GeoBuilder.asset()
src/features/<slice>/render/models/
  *.glb                   built assets of that slice, imported with ?url
docs/screenshots/assets/  contact sheets and before/after scenes
```

Assets live inside their slice, so the architecture rule "a slice owns its rendering" still holds.

## Budgets

Limits per model, confirmed in step 1.12 and enforced by `npm run assets:check` (the table is
`src/core/render/assetBudgets.ts`). Frame times cannot be measured on the devbox (software WebGL), so
triangles, draw calls and file sizes are the working measures until a profiling pass on real hardware
(phase 5). Changes from the first proposal: the car limit went from 60 / 24 to 100 / 40 (today's car has
70 triangles, so 60 would have meant a plainer car than now), and the kinds the proposal did not list
got limits: other vehicles 140 / 56, ships and aircraft 320 / 130, street furniture pieces 90 / 36, lot
dressing 170 / 60 per tile of the lot, disaster actors 700 / 280.

| Model                             | Today        | `lod0` limit | `lod1` limit |
| --------------------------------- | ------------ | ------------ | ------------ |
| Zone building, stage 1–2 (1 tile) | 54–250       | 450          | 150          |
| Zone building, stage 3–4 (2×2)    | 176–1,256    | 1,400        | 500          |
| Zone building, stage 5 (3×3)      | 360–3,492    | 2,500        | 900          |
| Service, plant, station, park     | 372–1,141    | 2,500        | 900          |
| Arcology, stadium, airport        | 816–3,000    | 5,000        | 1,800        |
| Tree                              | 25–54        | 40           | 16           |
| Car                               | 70           | 100          | 40           |

| Scene measure (demo city)                | Today   | Limit                                                  | Measured with crafted models (2026-11-13)                 |
| ---------------------------------------- | ------- | ------------------------------------------------------ | --------------------------------------------------------- |
| Triangles in instanced models, `high`    | 223,723 | 450,000 (2×)                                           | 119,086 far zoom; 344,811–360,263 normal and close zoom   |
| Same, `medium`                           | 223,723 | 300,000                                                | 119,284 far zoom; 141,788–144,854 normal and close zoom   |
| Same, `low` (always `lod1`)              | 223,723 | 225,000 (no growth)                                    | 119,422 at every zoom (procedural models: 226,523)        |
| Draw calls                               | 707–994 | no growth: one primitive per model, same keys as today | 707–994, equal to the procedural set at every zoom        |
| Model files, total download (compressed) | 0       | 2.5 MB; at most 1 MB before the first frame            | 1.78 MB for 291 models; 0.42 MB before the first frame    |

The download figures are what the browser fetches: the production build ships each model as a gzip
file that the game unpacks itself, so they do not depend on the web server compressing `.glb` files
(`docs/DECISIONS.md`). `tests/e2e/models.spec.ts` sums the bytes on the wire against both limits.

All limits hold. The measured column was taken with `scripts/asset-measure.js` in the demo city at the
far, normal and close zoom and in the forest and downtown scenes; `tests/e2e/models.spec.ts` asserts the
three triangle limits, the pool count and "low draws no more than the procedural city" on every run.
The full table:

| Preset   | Model set | Instanced triangles (far / normal / close) | Triangles per frame, all passes (far / normal / close) | Draw calls (far / normal / close) |
| -------- | --------- | ------------------------------------------ | ------------------------------------------------------ | --------------------------------- |
| `low`    | classic   | 225,403 / 226,523 / 226,523                | 382,349 / 303,060 / 259,814                            | 356 / 272 / 236                   |
| `low`    | crafted   | 119,422 / 119,422 / 119,422                | 236,297 / 189,576 / 152,713                            | 356 / 272 / 236                   |
| `medium` | classic   | 225,403 / 226,663 / 229,603                | 919,194 / 744,130 / 597,086                            | 641 / 540 / 474                   |
| `medium` | crafted   | 119,284 / 141,788 / 142,610                | 510,867 / 474,936 / 398,943                            | 641 / 540 / 474                   |
| `high`   | classic   | 224,563 / 225,823 / 227,923                | 1,354,926 / 1,070,815 / 868,229                        | 989 / 809 / 707                   |
| `high`   | crafted   | 119,086 / 344,811 / 346,413                | 980,327 / 1,412,786 / 1,236,151                        | 994 / 809 / 707                   |

(Counts move by a few hundred with the traffic on screen; 360,263 on `high` and 144,854 on `medium` are
the largest seen in any scene.) What the table says:

- `low` draws 47% fewer instanced triangles than the procedural city and 37–41% fewer triangles per frame.
- `medium`, the default preset, draws near landmarks and far zone buildings: 33–44% fewer triangles per
  frame than before. Near zone buildings on `medium` would come to 349,659 instanced triangles, over
  its limit, so they are held back until step 5.4 (see `src/core/render/lod.ts`).
- `high` pays for the detail at the normal and close zoom (+32% and +42% triangles per frame) and draws
  28% fewer at the far zoom, where every preset uses the far models.
- Forest scene (coast), `high`: 1,453,413 triangles per frame (procedural 1,162,359); `medium` 473,209
  (796,072); `low` 183,312 (316,868). Traffic scene (downtown), `high`: 1,299,806 (942,125); `medium`
  428,491 (652,570); `low` 165,931 (273,032). Instanced triangles in both scenes stay under the limits
  above.
- Rebuilding a chunk layer for the whole 128×128 map: trees 10–90 ms with crafted models against
  54–133 ms procedural (fewer triangles per far tree), networks 30–61 ms against 35–55 ms: no
  measurable growth.

The download figure is an estimate. A 600-triangle building is roughly 20–25 KB before compression, so
about 250 models come to 5–6 MB raw. Step 1.12 replaces the estimate with a measurement.

---

## Phase 1: Pipeline and one building end to end

Build the whole path once, with one real model, before producing any volume. Everything later depends
on this phase.

| #    | Step                                                                                                                                                                                                                                                                                                                                                                                                                                | Files                                                                     | Status |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------ |
| 1.1  | Palette export: a script that writes every palette group as JSON for Blender. Generated on each asset build, not committed.                                                                                                                                                                                                                                                                                                         | `scripts/export-palette.ts`                                               | done   |
| 1.2  | `isokit` library: part helpers, painting by material name (the material name is the role name), one outline surface per part, the per-island random value. Keep every helper deterministic (seeded).                                                                                                                                                                                                                                | `tools/blender/isokit/`                                                   | done   |
| 1.3  | Ambient occlusion bake and calibration. Bake a reference set (a box on the ground, an inside corner, an overhang) in Blender and build the same shapes with `GeoBuilder`. Fit a gain and curve so the two agree within 0.05 at matching points. Without this, crafted and procedural models side by side look like two different games.                                                                                             | `isokit/bake.py`, `assets.test.ts`                                        | done   |
| 1.4  | Exporter to the [asset contract](#asset-contract): merge parts, triangulate, remove bottom faces, quantise, write roles, anchors, footprint and both levels of detail.                                                                                                                                                                                                                                                              | `isokit/export.py`                                                        | done   |
| 1.5  | Reader and cache: decode the glb profile from an `ArrayBuffer` into a `MeshAsset` (typed arrays plus role table and anchors). Preload a slice's assets before its views are registered. Unit tests run in Node against the committed files.                                                                                                                                                                                         | `src/core/render/assets.ts`, `assets.test.ts`                             | done   |
| 1.6  | `GeoBuilder.asset(mesh, opts)`: position, quarter turns, optional mirror, a colour resolver for slots, a glow resolver (role, random value, lit fraction, seed), occlusion passed through, surface numbers remapped with `nextSurfaceId()`. The asset is also recorded as a solid, so procedural parts placed on or beside it still get their contact shading. Appending must be a typed-array copy, cheap enough for chunk layers. | `src/core/render/geo.ts`, `geo.test.ts`                                   | done   |
| 1.7  | `InstancePools.invalidate(prefix)`: also drop the cached geometry, not only the pools. Today `clear()` keeps geometries, so a model could never be rebuilt when its asset arrives or the setting flips.                                                                                                                                                                                                                             | `src/core/render/instances.ts`                                            | done   |
| 1.8  | Setting `models: 'crafted' \| 'classic'` in the Options menu, plus `?models=classic`. Flipping it invalidates the pools and chunk layers that use assets.                                                                                                                                                                                                                                                                           | `src/core/client/settings.ts`, settings UI                                | done   |
| 1.9  | Gallery scene (`?gallery`): every registered model on a grid on flat ground, grouped by family, with both model sets selectable. This is the main review tool, together with `npm run shot`.                                                                                                                                                                                                                                        | `src/app/main.ts`, small gallery module                                   | done   |
| 1.10 | `assets:build` and `assets:check`. The check validates the contract and the budgets, and compares a hash of each generator and of `isokit` with the hash stored in the built file, so a stale file fails lint.                                                                                                                                                                                                                      | `scripts/`, `package.json`                                                | done   |
| 1.11 | First real model: the proof-of-concept house, done properly (closed roof, glow on windows, chimney anchor), as residential stage 1, shape 0, brick era. Wire it into `buildModel` behind the setting.                                                                                                                                                                                                                               | `tools/blender/assets/zoning/`, `src/features/zoning/render/buildings.ts` | done   |
| 1.12 | Baselines: record triangle counts for stage 5, arcologies, trees and vehicles; measure real file sizes; confirm or correct the [budgets](#budgets).                                                                                                                                                                                                                                                                                 | this file                                                                 | done   |
| 1.13 | Documentation: "How to add a crafted model" in `docs/ARCHITECTURE.md`, the decisions above in `docs/DECISIONS.md`.                                                                                                                                                                                                                                                                                                                  | `docs/`                                                                   | done   |

**Acceptance:** the house appears in a played city next to procedural buildings and is indistinguishable
in treatment: same shadow, same contact shading strength, outline on `high`, lit windows at night, tinted
by data overlays, faded in the underground view, recoloured by wealth tier and when abandoned.
`npm run check` is green without Blender installed. Deleting the `.glb` makes the game fall back to the
procedural house with a console warning, not an error.

## Phase 2: Landmarks

About 45 unique buildings. They are few, each is built once, and they have the most to gain from a
distinct silhouette. Their views already exist; each `build` function becomes one `g.asset()` call
plus whatever stays procedural.

| #   | Step                                                                                                                                                     | Models | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| 2.1 | Services: police, fire station, hospital, school, college, library, museum, prison. On/off state by glow roles.                                          | 8      | done   |
| 2.2 | Power: coal, hydro, oil, gas, nuclear, wind (tower plus separate rotor node), solar, orbital receiver, fusion. Smoke and steam emitters move to anchors. | 9      | done   |
| 2.3 | Water: pump, tower, treatment plant, desalination plant.                                                                                                 | 4      | done   |
| 2.4 | Transport: bus depot, rail station, subway station, junction.                                                                                            | 4      | done   |
| 2.5 | Recreation: small park, fountain, big park, zoo, stadium, marina.                                                                                        | 6      | done   |
| 2.6 | Ports: seaport (both orientations), airport, naval yard, army base.                                                                                      | 5      | done   |
| 2.7 | Rewards: the five reward buildings.                                                                                                                      | 5      | done   |
| 2.8 | Arcologies: the four megastructures. These are the hero pieces; give them the largest budget and the most design time.                                   | 4      | done   |
| 2.9 | Shared construction site: a better scaffold and site kit used by all families.                                                                           | 1 kit  | done   |

For every model: a three-line design brief (what it is, what makes its silhouette unique, its identity
colour from the palette), a contact sheet, then the in-game gallery screenshot.

**Acceptance:** each landmark is recognisable at the far zoom from its silhouette and accent colour
alone; effects (smoke, spray, beacons) sit exactly on the modelled chimneys and nozzles; no model is
over budget.

## Phase 3: Zone buildings

The largest visual gain and the largest amount of work: 180 buildings from one parametric generator
per class.

**How variety is produced.** A structure's model depends on class, stage, lot size, shape (4), wealth
tier (3), era (3) and condition. Class, stage, shape and era change the geometry. Tier and condition
change colours (through slots) and the lot dressing. So:

- 180 building meshes: class × stage × shape × era.
- About 27 lot-dressing sets: class × lot size × tier (gardens, pools, fences, parking, yard clutter),
  added with a second `g.asset()` call.
- Abandoned: slot colours from the existing `styleOf`, window role resolved to a boarded-up colour, the
  procedural `debris` kept.
- Lots larger than the building (a decayed building on a big lot) keep today's logic: several
  `g.asset()` calls at tile offsets.

**Architecture by class and era** (original designs, written as briefs before modelling):

|             | Brick era (before 1950)                                                                                   | Concrete era (1950–1999)                                | Glass era (2000 and later)                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Residential | Gabled cottages, row houses with stoops and bay windows, walk-up tenements with cornices and fire escapes | Bungalows, slab blocks with balconies, point towers     | Flat-roof villas with terraces, glazed towers with setbacks and roof gardens |
| Commercial  | Corner shops with awnings, arcaded department stores, stepped office blocks with a crown                  | Strip malls, curtain-wall offices, hotels with a podium | Glass pavilions, tapered towers, sky lobbies                                 |
| Industrial  | Saw-tooth mills with brick stacks                                                                         | Sheds with loading docks, tank farms, pipe racks        | Clean-room boxes, logistics halls with solar roofs                           |

| #   | Step                                                                                                                                                                                                                                                                               | Status |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 3.1 | Facade grammar in `isokit`: window bays (inset, with frame and sill), doors, shopfronts, balconies, cornices, parapets, roof types, a rooftop kit (tanks, vents, stair heads, antennas). Windows are small islands with their own random value, so the lit pattern works as today. | done   |
| 3.2 | Vertical slice: residential, all five stages, brick era, all four shapes (20 buildings). Review against the current look before making anything else. This is the go/no-go point for the art direction.                                                                            | done   |
| 3.3 | Residential, concrete and glass eras (40 buildings).                                                                                                                                                                                                                               | done   |
| 3.4 | Commercial, all eras (60 buildings). Signs keep their glow and take colours from the palette's sign roles.                                                                                                                                                                         | done   |
| 3.5 | Industrial, all eras (60 buildings). Chimney tops become anchors, replacing the dry run that `chimneyTops()` does today.                                                                                                                                                           | done   |
| 3.6 | Lot dressing by tier and lot size.                                                                                                                                                                                                                                                 | done   |
| 3.7 | Wire into `buildModel`: asset lookup by key, slot resolver from `styleOf`, fallback to the procedural builder per key.                                                                                                                                                             | done   |
| 3.8 | Optional: extra variety without touching the simulation. Pick between two or three alternative meshes per shape from a hash of the tile position. Only if the draw-call budget allows it, because every extra mesh is another instance pool per region.                            | not done |

**Acceptance:** in the downtown, industry and coast scenes of `docs/screenshots/graphics/`, no two
neighbouring buildings of different shape read as "the same box"; the three classes are still told
apart at a glance by hue, and tiers by value, as the palette intends; scene triangles within budget.

**Result.** 180 buildings (`zoning/<class><stage>_<shape>_<era>`) and 27 lot-dressing sets
(`zoning/lot_<class>_<span>_<tier>`), all with briefs, from `tools/blender/assets/zoning/`. The art
direction gate of step 3.2 was held twice by a reviewer that had not seen the work: no-go on the first
twenty houses, a qualified go after the facade grammar was reworked (`docs/DECISIONS.md`). Step 3.8 was
not done: an alternative mesh per shape is another instance pool per map region, and the draw-call
budget is "no growth". Before/after pairs: `docs/screenshots/assets/before-*.jpg` and `after-*.jpg`.

## Phase 4: World dressing

Everything between the buildings. These are drawn in large numbers, so the budgets are small and the
`lod1` versions matter more than anywhere else.

| #   | Step                                                                                                                    | Notes                                                                                  | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| 4.1 | Trees: five species, two or three shapes each, foliage tone still mixed per tree from the `TREES` palette.              | Chunk layer; uses `g.asset()` in the `local` bake mode with the asset's own occlusion. | done   |
| 4.2 | Road vehicles and trains: car bodies (several), bus, locomotive, carriage.                                              | Instance tint stays the per-car colour.                                                | done   |
| 4.3 | Ships and aircraft; emergency vehicles of the disaster slice.                                                           |                                                                                        | done   |
| 4.4 | Street furniture drawn by the network layers: street lights, bridge piers and railings, tunnel portals, crossing gates. | Chunk layers; check the rebuild time budget.                                           | done   |
| 4.5 | Disaster actors (tornado, cyclone, the creature).                                                                       | Lowest priority; they are rare and animated in code.                                   | done   |

**Acceptance:** chunk rebuild time does not grow measurably (asset append is a memory copy); forest and
traffic scenes stay within the scene triangle limits at every quality preset.

**Result.** 11 trees (`terrain/tree_*`), three car bodies, bus, locomotive and carriage
(`transport/`), ship and aircraft (`ports/`), three park boats (`recreation/boat_*`), seven pieces of
street furniture (street light, highway mast, crossing gate, bridge pier and parapet, road and rail
tunnel portal), the fire engine, the police car and Mossback (`disasters/`). Girder trusses, suspension
cables, the tornado funnel and the cyclone's cloud bands stay procedural (`docs/DECISIONS.md`). Measured
numbers are in the [budgets](#budgets) section.

## Phase 5: Level of detail and profiling

| #   | Step                                                                                                                                                                                                                                                                             | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 5.1 | Quality mapping: `low` always uses `lod1`; `medium` and `high` use `lod0` near and `lod1` far.                                                                                                                                                                                   | done   |
| 5.2 | Zoom switch: when the camera zoom crosses a threshold, swap the geometry of each instance pool between `lod0` and `lod1`. An `InstancedMesh` can change geometry without touching its instances, so the switch is cheap. Add hysteresis so it does not flicker at the threshold. | done   |
| 5.3 | Loading: split assets into a start-up pack (what a new city needs in its first years) and packs fetched in the background (late eras, arcologies). A model whose pack has not arrived shows its procedural version and is rebuilt when the pack lands (step 1.7).                | done   |
| 5.4 | Profiling on real hardware: frame times of the demo city at all presets, `crafted` against `classic`, on an integrated GPU at 1080p. Adjust budgets and the zoom threshold from the result.                                                                                      | todo   |

**Acceptance:** the far zoom draws no more triangles than today; the first frame is not delayed by more
than the start-up pack; measured frame times on the test machine are recorded in this file.

**Result of 5.1–5.3.** The policy is `src/core/render/lod.ts` (a table in its header), applied every
frame by `InstancePools.setLod()` with 8% hysteresis; chunk layers bake one level (near on `high`
only). The far zoom draws 980,327 triangles per frame on `high` against 1,354,926 with procedural
models. Packs: 0.42 MB is fetched before the first frame (site kit, trees, street furniture, vehicles,
zone buildings of stages 1–2 with their lots, the first services, plants and parks); 1.36 MB follows in
the background, and a model whose pack has not arrived is drawn procedurally and rebuilt in place.

### Step 5.4: how to measure on real hardware

This step is open: the build machine has no GPU (software WebGL), so frame times measured there mean
nothing. Whoever has the hardware can close it in about an hour.

**Machine.** A laptop with an integrated GPU (Intel Iris Xe or UHD, AMD Radeon integrated, or Apple
M1), on mains power, browser window at 1920×1080, one tab, hardware acceleration on (check
`chrome://gpu`: "WebGL: Hardware accelerated").

**Build.** `npm run build && npm run preview`, then open the pages below. Do not measure the dev server.

**Scenes.** The demo city, paused, at noon, in three views. Paste this in the console once per page:

```js
const c = window.__iso.client;
await c.sim.exec({ name: 'core.setSpeed', undoable: false, when: 'any' }, { speed: 0 });
c.render.lighting.timeOfDay = 0.42;
const view = async (x, z, zoom) => {
  c.render.camera.setZoom(zoom, true);
  c.render.camera.focus(x, z, c.render.heightAt(x, z), true);
  await new Promise((r) => setTimeout(r, 2000));
  let frames = 0, long = 0, last = performance.now();
  const start = last;
  await new Promise((done) => {
    const tick = (t) => {
      frames++;
      if (t - last > 50) long++;
      last = t;
      if (t - start < 10000) requestAnimationFrame(tick);
      else done();
    };
    requestAnimationFrame(tick);
  });
  const s = c.render.stats;
  return { zoom, frameMs: +((last - start) / frames).toFixed(2), longFrames: long, triangles: s.triangles, drawCalls: s.drawCalls };
};
console.table([await view(64, 64, 14), await view(67, 61, 28), await view(67, 61, 56), await view(108, 68, 28)]);
```

The four rows are: whole city at the far zoom, downtown at the normal zoom, downtown at the close zoom,
the forest on the coast. `frameMs` is the average frame time over ten seconds, `longFrames` the number
of frames over 50 ms. The browser caps frames at the display's refresh rate, so 16.67 on a 60 Hz
screen means "60 frames per second or better": to see the headroom, start Chrome with
`--disable-frame-rate-limit` or compare the `high` rows, which are the ones at risk.

**Matrix.** Six pages: `?demo&quality=low|medium|high` each with `&models=classic` and
`&models=crafted`. Fill in:

| Preset   | Model set | Far zoom (ms) | Normal zoom (ms) | Close zoom (ms) | Forest (ms) | Long frames |
| -------- | --------- | ------------- | ---------------- | --------------- | ----------- | ----------- |
| `low`    | classic   |               |                  |                 |             |             |
| `low`    | crafted   |               |                  |                 |             |             |
| `medium` | classic   |               |                  |                 |             |             |
| `medium` | crafted   |               |                  |                 |             |             |
| `high`   | classic   |               |                  |                 |             |             |
| `high`   | crafted   |               |                  |                 |             |             |

Also time the first frame: reload `?demo&quality=medium&models=crafted` with the cache disabled and a
"Fast 4G" throttle in the network panel, and note the time to the first city frame against
`&models=classic` (the difference should be the 0.42 MB start-up pack).

**What to decide from it.**

1. `low` and `medium` crafted must not be slower than classic in any column (they draw fewer
   triangles; if they are slower, something other than triangle count is wrong: report it).
2. `high` crafted at the normal and close zoom draws 32–42% more triangles per frame. If its frame time
   stays under 16.7 ms, keep the budgets. If not, either raise `LOD_ZOOM_NORMAL` in
   `src/core/render/lod.ts` so near models start closer in, or lower the `lod0` limits in
   `src/core/render/assetBudgets.ts` and thin the generators.
3. Near zone buildings on `medium`: in `lodThresholds()` return `[LOD_ZOOM_CLOSE, LOD_ZOOM_NORMAL]` for
   `medium` and measure the close zoom again. That draws 349,659 instanced triangles (limit 300,000).
   If the close-zoom frame time stays under 16.7 ms, raise the `medium` limit to 350,000 here and in
   `tests/e2e/models.spec.ts` and keep the change; the unit test in `assetGeo.test.ts` states the
   policy and needs the same edit.
4. Switch the three experiments on one at a time on `high` (`&experiments=detail`, `bevels`) and note
   the frame-time difference next to the keep-or-drop decision of [phase 6](#phase-6-experiments).

Record the filled table and the decisions in this section and set step 5.4 to `done`.

## Phase 6: Experiments

Each one is independent and kept only if screenshots and profiling justify it, the same rule as step
3.4 of the graphics plan.

| #   | Experiment                                                                                                                                                 | What it could give                                                                            | Main cost or risk                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | Detail atlas: one small greyscale texture baked in Blender (brick courses, roof tiles, window mullions, asphalt grain), multiplied onto the vertex colour. | A lot of surface detail for zero triangles. Windows could become texture instead of geometry. | The game has no textures today; needs texture coordinates in the assets, mipmapping, and may shimmer at far zoom. Changes the art direction. |
| 6.2 | Smooth normals on bevelled hero edges.                                                                                                                     | Edges catch the sun as thin highlights.                                                       | More triangles; must not fight the outline pass.                                                                                             |
| 6.3 | Building portraits rendered in Blender.                                                                                                                    | Thumbnails in the toolbar and query window; a hero image for the README.                      | Small; mostly tooling that the contact sheets already provide.                                                                               |
| 6.4 | Animated site kit: cranes that turn, scaffolds that rise with construction progress.                                                                       | Livelier construction.                                                                        | Needs per-instance animation, which pools do not have today.                                                                                 |

**Result.** Three experiments are built and ship switched off; each has a setting, an entry in the
Options menu marked "experimental" and a URL switch (`&experiments=detail,bevels,portraits`). The
fourth was dropped. Keeping or dropping each is the owner's call after step 5.4.

| #   | Status                | Switch                              | What was built                                                                                                                                                                                                                                                                                                                     | What is known                                                                                                                                                             |
| --- | --------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | built, off by default | `detailTexture` / `detail`          | A 128×128 texture made by `tools/blender/detail_texture.py` (masonry courses, roof tiles, ground grain, one per channel; 14 KB, fetched when first switched on). The shader projects it from the world position, so the assets need no texture coordinates; `GeoBuilder.asset()` marks which pattern each face shows from its role. | Visible from the normal zoom in; blurs to nothing at the far zoom, no shimmer seen in software rendering. One texture read per pixel of crafted walls, roofs and paving. |
| 6.2 | built, off by default | `smoothBevels` / `bevels`           | Bevel strips of near hero models take the normals of the faces they join when the geometry is built. No extra triangles, no change to the files or the outline pass.                                                                                                                                                              | Subtle: a soft highlight along bevelled edges of arcologies and the stadium. Costs nothing per frame.                                                                    |
| 6.3 | built, off by default | `portraits` / `portraits`           | `npm run assets:build -- --portraits` writes a 128-pixel portrait of each of the 45 landmarks from its contact-sheet render (`src/core/render/portraits`, 188 KB in total, each fetched only when shown). The query window shows the portrait of the inspected landmark.                                                       | Works; the toolbar does not use them yet.                                                                                                                                 |
| 6.4 | dropped               | none                                | Nothing.                                                                                                                                                                                                                                                                                                                           | A site is baked into one shared geometry per footprint and the simulation publishes construction as a flag, not as progress; see `docs/DECISIONS.md`.                    |

## Phase 7: Cleanup

| #   | Step                                                                                                                                              | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 7.1 | Per family, once approved: delete the procedural builders that the assets replaced. Shared primitives and anything still used as a fallback stay. | waiting for approval |
| 7.2 | Remove or keep the `models` setting ([owner decision](#decisions-needed-from-the-owner)).                                                         | waiting for approval |
| 7.3 | README gallery with before/after pairs; update `docs/PROGRESS.md` and `KNOWN_DIFFERENCES.md` where they describe procedural models.               | done   |

Steps 7.1 and 7.2 are untouched on purpose: the owner decided to keep both model sets for now. The
procedural builders are the fallback of every crafted model and the `classic` set of the `models`
setting; deleting them, and then the setting, waits for the owner's approval per family.

---

## How each phase is verified

- **Contact sheets.** `isokit/preview.py` renders every asset from the four camera rotations, by day and
  with glow, on the CPU. One image per family goes to `docs/screenshots/assets/`.
- **Gallery scene.** `?gallery&models=classic` against `?gallery&models=crafted`, same camera.
- **City scenes.** The existing downtown, industry and coast scenes at day, dusk and night, for every
  quality preset, taken with `npm run shot`.
- **Counters.** Triangles, draw calls and instance counts from `render.stats`, recorded per phase in
  this file. These are exact on the devbox.
- **Tests.** Reader round trip, `GeoBuilder.asset()` (transform, colour and glow resolution, surface
  remap), occlusion calibration, one facing test per rotating family, and `assets:check` in lint.
- **Not verifiable on the devbox:** frame times. They wait for phase 5 on real hardware.

## Risks

| Risk                                                                            | Mitigation                                                                                                                                                                   |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The city looks inconsistent while crafted and procedural models are mixed.      | Switch whole families, never single models (after step 1.11). The setting gives a clean `classic` at any time.                                                               |
| Baked occlusion from Cycles is stronger or softer than `GeoBuilder`'s.          | Calibration in step 1.3, guarded by a test.                                                                                                                                  |
| Triangle growth hurts frame rate on weak GPUs.                                  | Budgets enforced in lint; `lod1` on `low`; zoom switch; profiling before defaults change.                                                                                    |
| Download size.                                                                  | Quantised attributes, measured in step 1.12, background packs in step 5.3.                                                                                                   |
| More outline surfaces per model use up the 65,535 surface ids faster; ids wrap. | Ids are hashed with a per-instance salt, so wrapping should only cause rare missed edges. Verify in step 1.6 and merge tiny parts into their parent surface in the exporter. |
| Bakes differ slightly between machines, so rebuilt files change for no reason.  | Staleness is judged by a hash of the sources, not of the output; Blender version pinned to 4.3.                                                                              |
| A model's front does not match the rotation its view applies.                   | The −Z convention, the checker, and one facing test per rotating family.                                                                                                     |
| 180 generated buildings look generated: varied, but with no character.          | The vertical slice in step 3.2 is an explicit go/no-go; each era and class has a written brief; hand-tuned parameters per building where the generator is bland.             |
| The author of the models cannot orbit them in a viewport.                       | Contact sheets from four sides and in-game screenshots for every model; the owner reviews those.                                                                             |

## Not doing

- **Pre-rendered sprites.** The camera has four fixed rotations, so classic isometric sprites would be
  possible, but they would bypass the sun, shadows, ambient occlusion and outlines that the graphics
  plan just built.
- **Assembling buildings from parts at run time.** See design decision 4.
- **Hand-modelled `.blend` files.** Not reviewable, not reproducible, and not something an agent can
  maintain reliably.
- **Normal maps, PBR texture sets, skeletal animation.** Out of style for this game and out of budget
  for an integrated GPU.
- **Draco or Meshopt compression.** Quantisation plus the web server's compression is expected to be
  enough; revisit only if step 1.12 says otherwise.

## Decisions needed from the owner

1. **Art direction.** Keep the flat-colour, low-poly look and add shape detail (this plan's default), or
   also go for surface textures (experiment 6.1 moved forward)?
2. **End state.** Remove the procedural builders once a family is approved (default), or keep both model
   sets permanently as an option?
3. **Download size.** Is about 2.5 MB of extra model data acceptable for the web build?
4. **Order.** The plan does landmarks before zone buildings, because they prove the pipeline on few
   models. Zone buildings give the bigger visible change; they can go first if that matters more.
