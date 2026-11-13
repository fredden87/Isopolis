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
