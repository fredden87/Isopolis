# Decisions

One line per non-obvious decision, with its rationale.

- **Original game, not a recreation.** Isopolis is an original city builder in the classic genre. Its balance numbers, names, UI layout, flavour and megastructures are our own design; no other game's content is reproduced. The research phase of the brief (mining another game's values) was therefore replaced by an original design spec, `docs/research/SPEC.md`.
- **Currency symbol `¤`.** The generic currency sign: neutral and available in every font.
- **`core/sim` and `core/client` folders** hold the two composition objects (`SimCore`, `ClientCore`). The brief lists core sub-folders by concern; these two are the glue the slices register against.
- **Tile schema in core.** Heights, water, trees, the surface kind and the structure id per tile live in `core/grid` because every slice needs them; all *logic* stays in slices. Slices register their own surface kinds and layers.
- **Structures are a core concept.** Placement, removal, footprint rules, rendering hooks, upkeep and inspection are generic, so a simple building is one `StructureDef` plus one toolbar line.
- **Queries, events, commands and read models are typed tokens** declared in `contracts.ts` (`defineQuery`, `defineEvent`, `defineCommand`, `defineModel`). Slices never import each other's internals.
- **Incremental sync.** The worker sends dirty layer cells, structure changes, changed read models and forwarded events; a full snapshot only on new game / load.
- **Undo by journal.** Undoable player commands journal layer writes and structure placements; undo reverts only cells the simulation has not changed since, within the same month.
- **Two entry files per slice** (`sim/register.ts`, `client.ts`) so the worker bundle never contains Three.js or DOM code; `index.ts` re-exports both as the brief's layout asks.
- **Architecture rules are enforced by `scripts/check-architecture.mjs`** (run by `npm run lint`) in addition to ESLint `no-restricted-imports`, because the "only another slice's contracts.ts" rule needs path-aware checks.
- **Git commits are left to the user.** The build ran under a workflow that forbids committing, so the brief's "commit after every step" is not followed; the tree is left ready to commit.
- **Five parallel workers built the feature slices** against the frozen kernel and contracts; the coordinator wrote the kernel, the contracts, the spec, the demo-city slice, the integration, soak and end-to-end tests, and did all integration fixes.
- **Shadows draw front faces.** Models are open at the bottom, so `shadowSide = FrontSide` on the city material gives solid shadows; the sun sits to the side of the default view so shadows fall where they are visible.
- **Demo city is a pre-built save** (`src/features/demo-city/demo.save.json`, made by `npm run demo:build`) so it loads instantly; if it cannot be loaded the scripted mayor builds the city live in the worker.
- **One scripted mayor** (`demo-city/sim/mayor.ts`) drives the demo city, the soak test and the determinism test, using player commands only.
- **Balance tuning** (regional pull, export share, upgrade thresholds, tax yields, water draw): see the table in `GAMEPLAY_NOTES.md`. The first spec values made cities stall around 12,000 residents and made tall buildings unreachable.
- **`StructureDef.needsWaterFromLevel`** keeps the "no water" icon off small houses, which do not need water to function.
- **Slice locks are cleared by core on new game and load** and re-applied by their owners on `CoreEvents.Reset` / `Rebuild`, so a lock from one city never leaks into the next.
- **Tunnels keep their own layer** (`transport.tunnel`, added by the transport slice) because the surface above a tunnel stays free.
- **The bulldozer clears networks on water tiles** (bridges, power lines over water); only bare water is skipped.
- **Post-processing is planned by a pure function.** `core/render/postfx.ts` maps the quality preset and the options to a plan (passes, antialiasing mode, AO settings, baked-AO strength); `RenderCore` only applies it, and only when it changes, so nothing is recompiled or reallocated while playing. The plan is unit tested without WebGL.
- **Antialiasing follows ambient occlusion.** With screen-space AO the composer targets are not multisampled (MSAA breaks depth-based AO) and SMAA runs before the final pass; without AO (`low`, or the option off) the composer targets use 4x MSAA and SMAA is not created. The canvas itself is never antialiased.
- **`postprocessing` is a dependency only because `n8ao` imports it.** None of its passes are used; the pipeline stays on three's `EffectComposer` as `docs/GRAPHICS_PLAN.md` says.
- **Baked occlusion is an attribute, not a colour.** `GeoBuilder` writes `occlusion` per vertex and the city material scales it by `uBakedAo`, so `low` gets the full baked look and `medium` / `high` reduce it next to screen-space AO, without rebuilding geometry. Roof rims are colour, because they are art direction and must not fade with that strength.
- **Outline ids are per building part, salted per instance.** `GeoBuilder` numbers parts from one global counter; the outline pass hashes id, object and instance position into an 8-bit RGBA id buffer. Terrain, roads and other chunk layers stay at id 0 and only get depth edges.
- **Graphics experiments ship switched off.** Tilt-shift, the colour-grading LUT and PBR shading (`?shading=standard`) cannot be judged on the build machine, which renders WebGL in software; they stay opt-in until they are profiled on an integrated GPU.
