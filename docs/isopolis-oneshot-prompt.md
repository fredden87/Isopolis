# ONE-SHOT BUILD: "Isopolis", a SimCity 2000 gameplay recreation for the browser

You are an autonomous senior game engineer and orchestrator. In ONE long, uninterrupted session you will research, design, implement, test, verify and polish a complete, playable browser city-building game. Its gameplay recreates SimCity 2000 (Maxis, 1993/94) as faithfully as possible, with modern graphics.

This is not a prototype, demo or skeleton. The session ends only when every item in the **Definition of Done** at the bottom is satisfied and verified. Work autonomously. Do not ask me questions. Make reasonable decisions, document them, and keep going.

---

## 0. Operating mode for a long session

These rules matter more than anything else. A long session only succeeds if you work in a disciplined way.

1. **Files are your memory, not the conversation.** Your context will be compacted or truncated many times. Keep all state in the repository:
   - `docs/research/SPEC.md`: the gameplay specification (the single source of truth for rules and numbers).
   - `docs/PLAN.md`: the ordered build plan with every slice, its status (`todo` / `in-progress` / `done` / `verified`) and its acceptance checks.
   - `docs/PROGRESS.md`: an append-only log. After every completed step, record what was done, what was verified, which commands passed, and the next step.
   - `docs/DECISIONS.md`: every non-obvious decision with a one-line rationale.
   - `KNOWN_DIFFERENCES.md`: every deviation from SC2000.
   Whenever you resume, or are unsure where you are, read `PLAN.md` and the tail of `PROGRESS.md` first and continue from there. Never redo finished work from memory.
2. **Git discipline.** Initialize git at the start. Commit after every green step with a descriptive message (`feat(power): power flow + overlay, 14 tests`). Never commit a broken build. If a change goes badly wrong, revert to the last green commit instead of piling fixes on top.
3. **Always keep it green.** After every slice: `npm run typecheck && npm run lint && npm test && npm run build` must pass before you continue. Fix failures immediately. Never disable, skip or weaken tests to get green.
4. **Small loops.** Implement → test → run → verify → commit. Never write thousands of lines without compiling.
5. **Use subagents deliberately.**
   - Research: Haiku subagents, in parallel (Phase 1).
   - Implementation: you may hand independent slices to implementation subagents in parallel once `core/` and the contracts exist. Give each one the slice's SPEC section, its contracts and its acceptance checks. You review and integrate their work.
   - Review: after each major milestone, run a fresh reviewer subagent that has NOT seen the implementation process. It checks the slice against SPEC.md and the architecture rules and reports gaps. Fix every real finding.
6. **The stuck rule.** If the same problem survives 3 serious attempts, step back. Pick a simpler working approach, record it in DECISIONS.md and KNOWN_DIFFERENCES.md, and move on. Never leave a feature non-functional.
7. **No placeholders, ever.** No TODO, FIXME, `throw new Error("not implemented")`, empty handlers, fake data in place of real simulation, or "left as an exercise". Grep for these before declaring done.
8. **Never stop early.** Finishing a slice, a phase or a milestone is not finishing the task. Continue to the next item in PLAN.md until the Definition of Done is fully met.

---

## 1. Hard constraints

- **Original IP only.** Do NOT use Maxis/EA sprites, sounds, music, fonts, logos, building names that are trademarks, or the "SimCity" name. The game is called **Isopolis**. All graphics are made in code (procedural geometry, generated textures, shaders). Sound effects use WebAudio synthesis. Easter eggs and joke items (llamas, the monster, reticulating splines) get original equivalents with original names.
- **Gameplay fidelity first.** Rules, tools, costs, unlock years, menus, windows and overall feel match SC2000 as closely as research allows. Where the exact original formula is unknown, base the model on the documented mechanics of the open-source Micropolis (SimCity Classic, GPL) and extend it to SC2000 features. Write all code yourself. Do not copy GPL code.
- **Everything runs in the browser.** No backend.

---

## 2. Phase 1: Deep research with Haiku subagents (before ANY implementation)

Delegate the research to subagents running the **Haiku** model (in Claude Code: the Agent/Task tool with `model: "haiku"`; in other harnesses, the fastest available Haiku model). Run them in parallel, one per topic. You orchestrate, cross-check and write the spec.

Research topics (one Haiku subagent each):
1. **Zoning, growth and decay:** light vs dense zones, building footprints (1×1, 2×2, 3×3), growth and replacement rules, the transport-within-3-tiles rule, the role of power and water, land value thresholds for dense and tall buildings, abandonment.
2. **RCI demand:** the effects of taxes, the employment ratio, population mix, neighbors, seaport/airport, ordinances and city size caps on demand.
3. **Transport:** roads, highways and on-ramps, rails, depots and stations, subways and stations, subway↔rail connectors, bus depots, tunnels and bridges (types, costs, constraints), trip generation, congestion and its effects.
4. **Power:** every plant (coal, oil, gas, nuclear, hydro, wind, solar, microwave, fusion) with year of availability, MW output, cost, pollution, lifespan/decay, failure risks, power line behavior, brownouts.
5. **Water:** pumps (near fresh vs salt water, seasonal effects), towers, pipes, treatment plants, desalination, the requirement that dense zones have water.
6. **Services and recreation:** police, fire, hospital, school, college, library, museum, prison, parks, zoo, stadium, marina. Costs, coverage radii, funding effects, effects on crime, fire, health (LE), education (EQ) and land value.
7. **Budget:** property tax per zone, the full list of city ordinances with exact effects, costs and unlock conditions, bonds (amounts, interest by credit rating), the funding sliders, the advisors, the yearly budget popup, bankruptcy and impeachment.
8. **Pollution, crime and land value:** sources, spread and decay, interactions, the influence of terrain height and water proximity.
9. **Population, industry and neighbors:** aging, life expectancy, EQ, workforce, the Population window, the Industry window and its industry list with per-industry taxation, neighbor cities and connections.
10. **Disasters:** fire, flood, tornado, earthquake, hurricane, riot, nuclear meltdown, microwave beam miss, plane crash, monster. Triggers, behavior, spread, emergency dispatch of police and fire units, scenario-style disaster settings.
11. **Arcologies, rewards and milestones:** the four arcology types, their unlock years and populations, capacities and effects; reward buildings and military base offers with their population thresholds.
12. **Terrain and new-city setup:** height levels, slopes, terrain editing tools and costs, sea level, map generator options, start years (1900/1950/2000/2050), difficulty levels and starting funds/bonds.
13. **UI and UX:** toolbar layout and groups, menus, every window (Budget, Graphs, Population, Industry, Neighbors, Map, Newspaper, Query), the speed level names, overlay/map types, the underground view, rotation and zoom levels, news ticker behavior, the original's feel and pacing.
14. **Open-source and reverse-engineering references:** Micropolis simulation internals (map scans, growth, traffic, power, land value, crime, pollution, evaluation), OpenSC2K and other SC2000 reimplementations, and SC2000 file-format docs. Summarize what each one reveals about the mechanics. Do not copy code.

Instructions for every research subagent:
- Use web search and fetch. Prefer high-quality sources: the original manual and strategy guides (summarized, never copied), Micropolis source, OpenSC2K and reverse-engineering docs, long-standing fan reference sites and wikis.
- Return structured findings: concrete numbers, formulas, thresholds, costs, unlock years and rules, each with a source URL and a confidence level (high/medium/low).
- Paraphrase everything. Do not paste copyrighted text, manual passages or source code.
- Flag contradictions between sources explicitly.

Your job after the subagents return:
- Cross-check the findings. For conflicts or low-confidence items that matter to gameplay, run focused follow-ups (more Haiku subagents or your own searches), or make a documented judgment call.
- Write `docs/research/<topic>.md` for every topic, then write **`docs/research/SPEC.md`**: the consolidated, implementation-ready gameplay spec. It holds all constants, formulas, tool and building costs, unlock years, coverage radii, the tick order and the update frequencies of each system. Every number cites a source, or is marked `estimated` with a rationale.
- Derive `docs/PLAN.md` from SPEC.md and the architecture below.
- Do not start Phase 2 until SPEC.md and PLAN.md exist and are committed.

---

## 3. Tech stack

- **TypeScript** (strict, `noUncheckedIndexedAccess`), **Vite**, **Three.js** for rendering, plain DOM + CSS for the UI (use Preact only if it clearly simplifies the windows).
- **Vitest** for unit and integration tests. **Playwright** for end-to-end browser tests and screenshots. ESLint + Prettier. dependency-cruiser (or ESLint `no-restricted-imports`) to enforce the architecture rules.
- The simulation runs in a **Web Worker**. It is deterministic: a seeded PRNG, a fixed tick rate, integer or fixed-point math where it matters for determinism, and no rendering dependencies.
- **Save/load** through IndexedDB (several named slots, autosave every in-game year with a toggle), plus export/import of a save file as JSON. Saves are versioned so later changes can migrate them.
- npm scripts: `dev`, `build`, `preview`, `typecheck`, `lint`, `test`, `test:e2e`, `soak`, `check` (runs all of them in sequence).

---

## 4. Architecture: Vertical Slice

Organize the code by **feature**, not by technical layer. Each gameplay feature is a self-contained vertical slice that owns its simulation logic, commands, worker messages, rendering, UI, persistence and tests. There are NO top-level `sim/`, `render/` or `ui/` folders holding logic for many features.

```
src/
  core/                  shared kernel, minimal, no feature logic
    grid/                tile grid, corner heights, tile flags, chunking, coordinate/rotation helpers
    tick/                deterministic tick loop, phases, seeded PRNG, sim clock (month/year), speed control
    bus/                 typed event bus + command dispatcher (sim side and client side)
    worker/              worker bootstrap + typed message transport, snapshot/diff protocol
    render/              Three.js scene, isometric ortho camera, 4 rotations, zoom, chunk mesh manager,
                         overlay/heatmap API, picking, lighting, day/night, post-processing
    ui/                  app shell, toolbar host, menu bar, window manager, status bar, tooltip, dialog primitives
    persistence/         save/load framework (IndexedDB, JSON, versioning); slices register serializers
    audio/               WebAudio synth helper (optional SFX)
  features/
    terrain/             generation, raise/lower/level, water, trees, sea level, New City dialog
    bulldozer/           demolish, rubble, de-zone, tree clearing
    transport/           roads, highways, ramps, rails, stations, subways, buses, tunnels, bridges,
                         traffic sim, vehicle/train/plane/ship animation
    power/               plants, lines, power flow, aging/decay, brownouts, power overlay
    water/               pumps, towers, pipes, treatment, desalination, underground view
    zoning/              R/C/I light/dense zones, growth/decay, building selection, procedural building meshes
    demand/              RCI demand calculation + demand meter
    land-value/          land value calculation + overlay
    pollution/           pollution calculation + overlay
    crime/               crime calculation + overlay
    services/            police, fire, health, education, coverage overlays
    recreation/          parks, zoo, stadium, marina
    population/          population, aging, LE/EQ, Population window
    industry/            industry mix, per-industry tax, Industry window
    budget/              taxes, ordinances, bonds, funding, advisors, Budget window, bankruptcy/impeachment
    neighbors/           neighbor cities, edge connections, Neighbors window
    ports/               seaport, airport, military base
    disasters/           every disaster, emergency dispatch, effects, disaster menu/toggles
    arcologies/          the four arcology types
    rewards/             milestone rewards and offers
    newspaper/           papers, headlines, articles, opinion polls
    graphs/              Graphs window, mini map with overlays
    query/               query tool
    time-controls/       speed levels, pause, date/funds display
    demo-city/           "Load demo city" scenario
  app/
    main.ts              composition root: registers every slice's client part with core
    sim.worker.ts        worker entry: registers every slice's sim part
tests/
  e2e/                   Playwright tests
  soak/                  headless long-run simulation
```

Each slice follows the same internal layout:
```
features/<name>/
  config.ts       typed constants, each referencing its SPEC.md section
  contracts.ts    commands, events and read-only query types this slice exposes
  sim/            state, systems (pure, deterministic), command handlers
  render/         meshes, overlays, animations
  ui/             tools, windows, dialogs
  persistence.ts  serializer and migrations for this slice's state
  index.ts        registerSim(core) / registerClient(core)
  *.test.ts       colocated tests
```

**Architecture rules (enforced automatically in `npm run lint`):**
- A slice may import from `core/` and from other slices' `contracts.ts` ONLY, never from their internals.
- Slices interact only through bus events and the read-only query functions their contracts declare. For example, `zoning` calls `power.isPowered(tile)` and never touches power state.
- Each sim system declares its tick phase and order explicitly, as defined in SPEC.md. Typical order: terrain → transport → power → water → services → pollution/crime/land-value → demand → zoning growth → population → budget → disasters → events/newspaper. Expensive scans run at their documented intervals, not every tick.
- `core/` never imports from `features/`. Code under `sim/` never imports Three.js or the DOM.
- A little duplication across slices is fine. No `utils/` or `common/` dumping grounds. Promote code to `core/` only if it is truly cross-cutting infrastructure.
- Adding a feature should mean adding a folder plus one registration line in `app/`.
- The renderer receives incremental tile diffs and read models, never full-state copies every tick.

---

## 5. Gameplay scope (all of it must work)

### Map and terrain
- Map sizes of 64×64, 128×128 (default) and 256×256. Corner heights at levels 0–31 give sloped tiles like SC2000. Sea level, coastlines, rivers, lakes and waterfalls.
- New City dialog: city name, map generator (hills, water and trees sliders, coast and river toggles, seed, regenerate), start year (1900/1950/2000/2050), difficulty (starting funds/bond as in SC2000).
- Terrain tools that cost money: raise, lower, level, water, trees. Sea-level change only before founding.

### Tools and buildings
- Bulldozer (demolish, clear rubble, de-zone, clear trees, and explode with an original name).
- Zones: light/dense residential, commercial, industrial; seaport, airport; military only via an offer.
- Transport: roads, highways with on-ramps, rails, rail depots/stations, subways and stations, subway↔rail connectors, bus depots, plus auto-built tunnels and bridges (several bridge types depending on span).
- Power: lines plus all plants listed in research, unlocked by year, each with its own output, pollution, cost, lifespan and failure risk.
- Water: pumps, towers, pipes (underground), treatment, desalination.
- Services: police, fire, hospital, school, college, library, museum, prison.
- Recreation: small park, big park, fountain, zoo, stadium, marina.
- Arcologies (four types), unlocked by year and population.
- Rewards at population milestones, with original equivalents of the mayor's house, city hall, statue and the llama-themed reward.
- Query tool showing full tile and building details.
- Emergency tool to dispatch police and fire units during disasters.

### Simulation
- Speeds: Pause plus four speeds with original playful names that mirror SC2000's. Monthly and yearly calendar, always visible.
- RCI demand driven by the employment ratio, taxes, population mix, ordinances, external market and connections.
- Zone growth and decay from demand, land value, pollution, crime, traffic, power, water and transport access within range. Buildings grow and are replaced through density levels and footprints. Abandonment and rubble.
- Traffic: trips from homes to jobs and commerce across the road/rail/subway/bus network, with congestion visible and feeding back into growth and land value.
- Power and water network propagation, with shortages visible as unpowered or dry tiles and brownouts.
- Pollution, crime and land value maps with correct interactions (industry pollutes, police reduce crime, parks, water and height raise land value, and so on).
- Population aging, LE and EQ influenced by health and education. High EQ shifts industry toward high-tech.
- Industry window with the industry list and per-industry tax rates.
- Budget window mirroring SC2000: property tax per zone, every ordinance with its real effect and monthly cost, bonds with credit-rating-based interest, funding sliders for police, fire, health, education and transit, advisor messages, an automatic January popup (with a toggle), bankruptcy and impeachment.
- Neighbor cities with their own growing populations, connected via edge roads, highways and rails, and affecting commercial demand.
- Disasters (each can be toggled off, and each can be triggered from the Disasters menu): all those from research, with an original giant-creature disaster replacing the monster. Fire spreads realistically and is fought by fire coverage and dispatched units. Riots arise from high crime, unemployment and heat.
- Newspaper: several original paper names, headlines generated from real sim state, opinion polls, plus humorous filler articles.
- Graphs (population, R/C/I, crime, pollution, land value, traffic, money, health, education over 1/10/100 years), Population window with an age histogram, Neighbors window, mini map with every overlay.
- Sandbox: no win condition.

---

## 6. Rendering ("upgraded graphics")

- A true isometric view: orthographic camera at the classic angle, 4 rotations (90° steps, animated), 3 zoom levels plus an optional smooth zoom. Smooth panning with edge-scroll as an option.
- Chunked terrain geometry (16×16 tiles) rebuilt only when dirty. InstancedMesh for buildings, trees, vehicles and props.
- Procedural low-poly buildings with real variety per zone type, density, land value, wealth level and era. Each one needs a distinct silhouette, roof details, windows lit at night, and construction scaffolding while being built. R, C and I must be readable at a glance. Landmark buildings (plants, services, arcologies, rewards) each get a hand-crafted procedural model.
- Lighting: directional sun with soft shadows, a hemisphere ambient light, a day/night cycle tied to sim time (with a toggle), subtle slope shading, tone mapping and light bloom for night lights (with a toggle).
- Animated water with shoreline foam. Animated smoke from industry and plants, traffic matching congestion, trains, buses, planes and ships.
- Overlays: the underground view (pipes, subways, tunnels, with the surface faded out) and data heatmaps (power, water, traffic, pollution, crime, land value, density, police, fire, education, health), each with a legend.
- Disaster visual effects: fire particles, rising flood water, a tornado funnel, earthquake camera shake, explosions and rubble.
- A graphics quality setting (Low/Medium/High) that toggles shadows, bloom and instance detail.
- Placement feedback: a hover tile highlight, drag preview with live cost, red invalid tiles, and a building footprint ghost.

---

## 7. UI

- A classic SC2000-style vertical toolbar with grouped tools that open submenus, and tooltips with name, cost and hotkey.
- A menu bar with File (New, Load, Save, Save As, Export, Import, Load demo city), Options (auto-budget, autosave, sound, graphics quality, day/night, disasters on/off), Disasters, Windows and Speed.
- A status bar with date, funds, city name, population, the RCI meter, and a message ticker with clickable messages that jump the camera to the location.
- Draggable, closable, non-blocking windows for Budget, Graphs, Population, Industry, Neighbors, Map, Newspaper and Query.
- Click-drag placement for zones, roads, rails, pipes and power lines. Undo for the last placement within the same month.
- Keyboard: tool hotkeys, Q/E rotate, +/–/wheel zoom, WASD/arrows/right-drag pan, Space pause, 1–4 speed, Esc cancel.
- A modern, clean look with a slight retro nod. Readable from 1366×768 upward. No console errors during normal play.

---

## 8. Build order (put this in PLAN.md)

0. Phase 1 research → SPEC.md → PLAN.md (committed).
1. Project scaffold, tooling, architecture lint rules, CI-style `npm run check`.
2. `core/`: grid, tick, bus, worker transport, render shell (camera, rotation, zoom, chunks, picking, lighting), UI shell, persistence framework.
3. Then implement slices one at a time, **end-to-end** (sim + tests + render + UI + persistence), in dependency order: terrain → bulldozer → transport (roads first) → power → water → zoning → demand → land-value/pollution/crime → services → budget → time-controls → population → recreation → transport (rail/subway/bus/highway/bridges/tunnels) → traffic → industry → neighbors → ports → disasters → arcologies → rewards → newspaper → graphs → query → demo-city.
4. Each slice must be playable and tested before starting the next. After every 3–4 slices, run a fresh reviewer subagent against SPEC.md and fix its findings.
5. Integration and balancing pass: play the soak scenario and the demo city, and tune constants so growth curves, budgets and demand feel like SC2000. Document the tuning in DECISIONS.md.
6. Performance pass against the targets below.
7. Polish pass: visuals, UX, tooltips, newspaper writing, sounds.
8. Final verification against the Definition of Done.

---

## 9. Testing and verification

- **Unit and integration tests (Vitest), colocated in the slices.** At minimum: terrain editing and slopes; zone placement rules; power and water propagation and shortages; the transport-within-range rule; traffic connectivity and congestion; RCI demand response to tax changes; growth and decay transitions; land value, pollution and crime influence; budget, ordinance and bond math; fire spread and extinguishing; each disaster's trigger and effect; arcology and reward unlocks; save/load round-trip, including save migration; **determinism** (same seed + same command log ⇒ identical state hash after 120 simulated months).
- **Soak test (`npm run soak`)**, run headless: a scripted city built through commands, simulated for 50+ years at max speed. It asserts population growth beyond 50k, no NaN or negative populations, consistent funds bookkeeping, no unbounded memory growth, and an average tick time within budget.
- **End-to-end tests (Playwright, `npm run test:e2e`)** against the production build: start a new city; place roads, power, a plant and zones; advance time; assert buildings appear; open and change the budget; trigger a disaster; save, reload and assert the state matches; load the demo city; rotate and zoom. Capture screenshots to `docs/screenshots/` and look at them yourself to verify the visuals (day, night, overlays, underground, disaster).
- **Architecture check:** the dependency rules fail the lint if violated.
- **Placeholder check:** a script that greps `src/` for TODO, FIXME, "not implemented", stubs and fails if any are found.

---

## 10. Performance targets

- 60 fps on a mid-range laptop on a 128×128 map with 50k population. At least 30 fps on 256×256.
- Average sim tick under 16 ms at max speed on 128×128 / 50k population, measured by the soak script.
- Initial load under 3 s on the production build. No main-thread stalls longer than 50 ms during normal play.

---

## 11. Deliverables

- The full source code in the structure above, committed to git with a clean history.
- `README.md`: how to run, controls, feature list, architecture overview (with a slice diagram), how to add a slice.
- `docs/research/` + `SPEC.md`, `docs/PLAN.md` (everything `verified`), `docs/PROGRESS.md`, `docs/DECISIONS.md`, `KNOWN_DIFFERENCES.md`, `GAMEPLAY_NOTES.md` (formulas and constants in practice), `docs/screenshots/`.
- A **"Load demo city"** menu item: a pre-built mid-size city (about 30–50k population) that exercises every major system.

---

## 12. Definition of Done (verify every item; record the evidence in PROGRESS.md)

- [ ] `npm install && npm run dev` starts the game. `npm run check` (typecheck, lint, architecture rules, placeholder check, unit tests, build) passes.
- [ ] `npm run soak` and `npm run test:e2e` pass.
- [ ] Every tool, building, window, menu item, overlay, ordinance and disaster in section 5 exists and works in the browser.
- [ ] A new city can be founded and grown past 50k population through normal play using power, water, transport and zoning.
- [ ] Save/load, autosave, export/import and the demo city work.
- [ ] The visuals meet section 6, confirmed by reviewing the screenshots: day/night, shadows, overlays, underground view, disaster effects and building variety.
- [ ] The performance targets in section 10 are met and the measurements are recorded.
- [ ] A final fresh reviewer subagent has compared the whole game with SPEC.md and the architecture rules, and every real finding has been fixed.
- [ ] There are no placeholders and no console errors during a 10-minute play session.
- [ ] All docs are complete and accurate.

Only when every box is checked, write a final summary in PROGRESS.md (what was built, what deviates and why, how to run it) and end the session. Until then, keep working.
