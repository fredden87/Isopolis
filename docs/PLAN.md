# Isopolis build plan

Status values: `todo`, `in-progress`, `done` (implemented and unit tested), `verified` (checked in the
integrated build: `npm run check`, soak, end-to-end tests, screenshots).

| # | Slice / step | Owner | Status | Acceptance checks |
|---|---|---|---|---|
| 0 | Gameplay spec (`docs/research/SPEC.md`) | coordinator | verified | every slice section has rules and constants |
| 1 | Scaffold, tooling, architecture + placeholder lint | coordinator | verified | `npm run typecheck`, `npm run lint`, `npm run build` |
| 2 | `core/` kernel: grid, tick, bus, sim, worker, persistence, render, ui, audio, client | coordinator | verified | 31 core unit tests; browser smoke screenshot |
| 3 | Slice contracts (`contracts.ts`) for all 25 slices | coordinator | verified | typecheck |
| 4 | terrain, bulldozer, disasters, time-controls | worker 1 | verified | SPEC 3, 5, 6, 7, 23 |
| 5 | transport, neighbors, ports | worker 2 | verified | SPEC 8, 20, 21 |
| 6 | power, water, recreation, arcologies, rewards, query | worker 3 | verified | SPEC 9, 10, 17, 24, 25, 28 |
| 7 | zoning, demand, land-value, pollution, crime | worker 4 | verified | SPEC 11–15 |
| 8 | services, population, industry, budget, newspaper, graphs | worker 5 | verified | SPEC 16, 18, 19, 22, 26, 27 |
| 9 | Integration: all slices together, contract fixes | coordinator | verified | `npm run typecheck && npm run lint && npm test && npm run build` |
| 10 | demo-city slice | coordinator | verified | SPEC 29 |
| 11 | Soak test (50+ years, > 50k residents), determinism test, balancing | coordinator | verified | `npm run soak` |
| 12 | End-to-end tests and screenshots | coordinator | verified | `npm run test:e2e`, `docs/screenshots/` |
| 13 | Performance pass | coordinator | done | simulation and load targets verified; frame-rate targets need real GPU hardware (see KNOWN_DIFFERENCES.md) |
| 14 | Docs: README, GAMEPLAY_NOTES, DECISIONS, KNOWN_DIFFERENCES | coordinator | verified | accurate and complete |
| 15 | Independent review and fixes | reviewer + coordinator | in-progress | reviewer verdict |
