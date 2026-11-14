# One-run prompt: carry out the Blender asset plan

You are going to carry out `docs/BLENDER_ASSETS_PLAN.md` from start to finish in one long session, without
stopping to ask me questions. Isopolis is a browser city builder (Three.js, TypeScript, Vite). Its lighting
and post-processing are good, but almost every building is a box with a window grid. The plan replaces
those procedural models with models that Python scripts build in Blender, so the city looks like a
hand-crafted miniature instead of a block diagram. I want to open the game afterwards and see a city that
is clearly better looking than today, with nothing broken and nothing slower on the `low` preset.

Make reasonable decisions yourself, write them down, and keep going. The session is finished only when
the Definition of Done at the bottom is met.

## Read first

1. `docs/BLENDER_ASSETS_PLAN.md`: the plan. It is the source of truth for scope, the asset contract, the
   repository layout, the budgets and the acceptance checks of each phase. This prompt only adds how to
   work and what I have decided.
2. `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`: the slice architecture and the rules that lint enforces.
3. `docs/GRAPHICS_PLAN.md`: what the renderer already does (baked occlusion, outlines, night glow).
4. The code the plan touches: `src/core/render/geo.ts`, `instances.ts`, `structureViews.ts`,
   `materials.ts`, `palette.ts`, and the `render/` folder of each feature slice.

## Decisions I have made

The plan ends with four open decisions. Use these answers:

1. **Art direction:** keep the flat-colour, low-poly look and add shape detail. No surface textures in the
   main work (the detail atlas stays an experiment, see below).
2. **End state:** keep both model sets. Do not delete any procedural builder in this run; they stay as the
   `classic` option and as the fallback. So skip steps 7.1 and 7.2 and do 7.3.
3. **Download size:** up to 2.5 MB of compressed model data is fine, with at most 1 MB before the first
   frame. If the real numbers come out higher, reduce them (simpler `lod1`, background packs) and tell me.
4. **Order:** as the plan has it, phases 1 to 7 in order, landmarks before zone buildings.

Further decisions for this run:

- When everything is done, the `models` setting defaults to `crafted`. `low` quality always uses `lod1`
  and must not draw more triangles than today.
- Phase 6: build all four experiments, each behind its own switch that is off by default, following the
  rule in `docs/DECISIONS.md` that experiments ship switched off until they are profiled. If experiment 6.4
  (animated site kit) cannot be done cleanly with the current instance pools, drop it and record why.
- Step 5.4 (frame times on real hardware) cannot be done on this machine. Leave it `todo`, and write down
  exactly what I should measure and how.

## How to work in a long session

- **The repository is your memory.** Your context will be summarised several times. After every finished
  step, update the status column in `docs/BLENDER_ASSETS_PLAN.md` and append to `docs/PROGRESS.md` what you
  did, what you verified and what comes next. When you resume or are unsure, read those two first. Record
  non-obvious decisions in `docs/DECISIONS.md`.
- **Keep it green.** After every step `npm run typecheck && npm run lint && npm run test && npm run build`
  must pass, and `npm run check` (which adds the soak and end-to-end tests) at the end of every phase.
  Never weaken or skip a test to get there.
- **Git.** Work on a new branch `blender-assets`. Commit after every green step with a clear message. Do
  not push and do not open a pull request; I will do that after looking at the result.
- **Build the pipeline before the volume.** Phase 1 ends with one real house that passes every acceptance
  check in the game. Do not start phase 2 until it does, because every later model inherits its flaws.
- **Subagents.** Once phase 1 is done and the asset contract and the `isokit` library are frozen, the
  model families are independent, so you may hand them to subagents in parallel. Give each one the
  contract, the `isokit` documentation, the design briefs, the budgets and the review loop below. You
  integrate their work and you look at every contact sheet yourself before accepting it. After each phase,
  have a fresh reviewer that has not seen the work compare before and after screenshots and report what
  looks worse, wrong or unfinished. Fix every real finding.
- **The stuck rule.** If the same problem survives three serious attempts, take the simpler approach that
  works, record it in `docs/DECISIONS.md`, and move on. A model that cannot be made to work falls back to
  its procedural version; it never leaves a hole in the city.
- **Do not stop early.** Finishing a phase is not finishing the task.

## The quality bar for the art

This is where the run succeeds or fails. The code is the easy part; the risk is 250 models that are
technically valid and visually dull.

- **Write the brief before the model.** Three lines per model or building family: what it is, what makes
  its silhouette different from its neighbours, and which palette colours carry its identity. Keep the
  briefs in the repository next to the generators.
- **Look at what you make.** For every model: render the contact sheet (four rotations, day and night),
  open the image, and judge it against the brief and against the procedural model it replaces. Then look
  at it in the game through the gallery scene and in a city, at the near and the far zoom. Iterate until
  it is clearly better. "Different" is not enough, and "more triangles" is not better.
- **What better means here.** Silhouettes that are readable at the far zoom. Details at human scale that
  tell the eye how big things are: doors, steps, sills, awnings, railings, rooftop equipment. Roofs with
  real shapes and overhangs. Lots with something on them. Variety between neighbours. The three zone
  classes still told apart by hue and the wealth tiers by value, as `palette.ts` describes.
- **Step 3.2 is a real gate.** The plan makes the first 20 residential buildings a go/no-go point for me.
  In this run you hold that gate yourself: put the same city view side by side in `classic` and `crafted`,
  and have the fresh reviewer judge it. If the crafted version is not clearly better, improve the facade
  grammar before generating the other 160 buildings.
- **Original designs only.** Base buildings on real-world architecture types. Do not imitate the art of
  any existing game.
- **Colours come from the palette.** Assets store role names, never colour values. If a model needs a
  colour that does not exist, add a named role to `src/core/render/palette.ts`.

## Facts about this machine and this codebase

These were found while writing the plan. They will save you time.

- Blender 4.3.2 is at `/usr/bin/blender` and runs headless with `blender -b -P script.py -- args`. This
  build has no denoiser (set `scene.cycles.use_denoising = False` or rendering fails) and no Draco
  compression. Render and bake with Cycles on the CPU; do not rely on EEVEE or Workbench without a GPU.
- Baking ambient occlusion straight into a colour attribute works (`scene.render.bake.target =
'VERTEX_COLORS'`, with the target attribute set as the active colour). A ground plane under the model
  gives the contact shading.
- The glTF exporter writes custom mesh attributes whose names start with an underscore when
  `export_attributes=True`. It exports only the active colour attribute, so do not carry data in a second
  colour attribute.
- Every face must be closed and point outward. A single-sided roof rendered black on one gable end in the
  proof of concept.
- This machine has no GPU; headless Chromium renders WebGL in software. Screenshots, triangle counts and
  draw-call counts are valid. Frame rates are not, so never report one as a result.
- A fresh worktree has no `node_modules`; run `npm ci` first.
- Screenshots: start `npx vite --port <port> --strictPort` in the background, then use `npm run shot`
  (see `docs/ARCHITECTURE.md`). `?demo` loads the demo city, `?quality=high` sets the preset, and
  `iso.client.render.stats` holds triangles and draw calls. Stop the server when you are done.
- Unit tests run in Node without a DOM, so the asset reader must decode from an `ArrayBuffer` read from
  disk.
- `npm run lint` rejects words such as "placeholder", "stub" and "TODO" anywhere under `src/`, and it
  enforces the slice import rules. Assets belong to their slice.
- Baselines for the demo city on `high` are in the plan: 223,723 triangles in instanced models, 707 to 994
  draw calls per frame. Measure again before you start, in the same way, so your comparison is like for
  like.

## Definition of Done

Check every item and record the evidence in `docs/PROGRESS.md`.

1. Every step of phases 1 to 5 in the plan is `done` or `verified`, except 5.4, which is `todo` with a
   written measuring guide for me.
2. Phase 6: each experiment is built behind an off-by-default switch, or dropped with a recorded reason.
3. Phase 7: step 7.3 is done; 7.1 and 7.2 are untouched and marked as waiting for my approval.
4. All models in the plan exist as generators and as built `.glb` files: the landmarks of phase 2, the
   180 zone buildings and the lot dressing of phase 3, and the trees, vehicles, craft and street furniture
   of phase 4.
5. `npm run check` passes without Blender installed. `npm run assets:check` passes: every built file
   matches its source, follows the asset contract and is within its triangle budget.
6. Scene budgets hold in the demo city at every preset, with the measured numbers written into the plan
   next to the limits. `low` draws no more triangles than before.
7. The game works with `models` set to `crafted` and to `classic`, and flipping the setting while playing
   rebuilds the city without errors. Removing any `.glb` falls back to the procedural model.
8. In `crafted` mode everything that worked before still works on the new models: shadows, baked and
   screen-space occlusion, outlines, night glow, data overlays, the underground view, the on/off and
   abandoned looks, construction sites, and effects sitting on their anchors.
9. `docs/screenshots/assets/` holds a contact sheet per family and before/after pairs of the downtown,
   industry and coast scenes by day and by night. The README gallery shows the new look.
10. `docs/ARCHITECTURE.md` explains how to add a crafted model, and `docs/DECISIONS.md` records the
    decisions taken.

## Final report

End with a short report: what was built, the measured numbers against the budgets, what you verified and
how, what you dropped or simplified and why, and what is left for me (the hardware profiling, the
keep-or-drop calls on the experiments, and whether to delete the procedural builders). Say plainly if any
family did not reach the quality bar, and show me the screenshot.
