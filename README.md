<img src="assets/icon.svg" width="64" height="64" alt="">

# Isopolis

An original isometric city builder for the browser. Zone land, lay roads, rails and subways, power and
water the city, balance the budget, and keep it standing through fires, floods and a visiting giant
tortoise. Everything is drawn in code (procedural low-poly geometry in Three.js), every sound is
synthesised, and the simulation runs deterministically in a Web Worker.

![The demo city by day](docs/screenshots/06-demo-city-day.png)
![The demo city at night](docs/screenshots/09-demo-city-night.png)

## Run it

```
npm install
npm run dev          # http://127.0.0.1:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | development server |
| `npm run build` / `npm run preview` | production build / serve it on port 4173 |
| `npm run typecheck` | TypeScript (strict, `noUncheckedIndexedAccess`) |
| `npm run lint` | ESLint, the architecture rules and the placeholder check |
| `npm test` | unit and integration tests (Vitest) |
| `npm run soak` | headless 55-year city, plus a 256×256 run |
| `npm run test:e2e` | Playwright tests against a fresh production build; writes `docs/screenshots/` |
| `npm run check` | all of the above, in sequence |
| `npm run demo:build` | rebuilds the pre-built demo city save |
| `npm run shot -- --url … --out …` | scripted screenshot of a running server (see `scripts/shot.mjs`) |

Useful URLs: `/?demo` loads the demo city at once; `/?autostart&size=64&seed=7&flat` skips the New City
dialog (see `src/app/main.ts` for every parameter).

## How to play

1. **New City**: choose a name, map size (64 / 128 / 256), start year, difficulty and landscape, then
   *Found city*. Before founding, the landscape tools are free.
2. Build a **power plant**, connect it with **power lines** (zoned land and buildings carry power
   too; lines may cross roads), lay **roads**, and **zone** residential, commercial and industrial land
   within three tiles of a road.
3. Add **water** (pumps, pipes in the underground view) so dense zones can grow tall, then services,
   parks, transit and ports as the city asks for them. Watch the RCI meter and the message ticker.
4. Open **Budget** to set taxes, department funding, ordinances and bonds. *File ▸ Load demo city*
   shows a finished city of about 40,000 residents.

### Controls

| Input | Action |
|---|---|
| Left click / drag | use the selected tool (drag for roads, rails, lines, pipes, zones, bulldozer) |
| Right drag, middle drag, or left drag with no tool | pan |
| Right click, `Esc` | cancel the drag, then put the tool away |
| `W A S D`, arrow keys | pan |
| `Q` / `E` | rotate the view 90° |
| `+` / `−`, mouse wheel | zoom (three levels; smooth zoom is an option) |
| `Space`, `1`–`4` | pause; speeds Stroll, Jog, Sprint, Warp |
| `U` | underground view |
| `Ctrl+Z` | undo the last placement (within the same month) |
| `Ctrl+S` | save |
| `B` `R` `H` `T` `L` `P` `Z` `X` `C` `I` | bulldozer, road, highway, rail, power line, pipe, residential, commercial, industrial, inspect |

## What is in the game

- **Terrain**: generated hills, sea, rivers with waterfalls, lakes and forests; raise, lower, level,
  water and tree tools; three map sizes.
- **Zoning and growth**: light and dense residential, commercial and industrial zones; buildings grow
  through five stages and 1×1, 2×2 and 3×3 footprints, decay, are abandoned and collapse.
- **Transport**: roads, highways with on-ramps, rail, subway, bus depots, stations, automatic bridges
  (three types) and tunnels, a traffic simulation with congestion, animated cars, buses and trains.
- **Power**: nine plant types unlocked by year, ageing, brownouts, power lines.
- **Water**: pumps, towers, treatment, desalination, underground pipes.
- **Services and recreation**: police, fire, hospital, school, college, library, museum, prison; parks,
  fountain, zoo, stadium, marina.
- **Economy**: RCI demand, land value, pollution, crime, population with ages, life expectancy and
  education, eight industries with their own tax rates, property taxes, eighteen ordinances, bonds
  with credit ratings, department funding, advisors, a yearly review, recall from office.
- **The world outside**: four neighbour cities, seaport, airport, a military base offer.
- **Disasters**: fire, flood, tornado, earthquake, cyclone, riot, reactor meltdown, beam misfire, air
  crash and Mossback, with emergency crews to dispatch; each can be switched off or started by hand.
- **Landmarks**: four arcologies and five milestone rewards.
- **Windows**: Budget, Graphs, Population, Industry, Neighbours, Map, Newspaper, Inspect.
- **Views**: twelve data overlays with legends, underground view, day and night, four rotations.
- **Saving**: named slots in IndexedDB, yearly autosave, JSON export and import, versioned saves.

## Architecture

The code is organised by feature (vertical slices), not by technical layer.

```
                      ┌─────────────────────── src/app ───────────────────────┐
                      │ main.ts (browser)                 sim.worker.ts (worker)│
                      │ clientSlices.ts                   simSlices.ts          │
                      └──────────┬───────────────────────────────┬─────────────┘
          registerClient(client) │                               │ registerSim(sim)
┌────────────────────────────────▼───────────────────────────────▼────────────────────────────────┐
│ src/features/<slice>/   contracts.ts · config.ts · sim/ · render/ · ui/ · persistence · tests     │
│                                                                                                   │
│ terrain   bulldozer   transport   power   water   zoning   demand   land-value   pollution  crime │
│ services  recreation  population  industry  budget  neighbors  ports  disasters  arcologies       │
│ rewards   newspaper   graphs   query   time-controls   demo-city                                  │
│                                                                                                   │
│ A slice imports only core/ and other slices' contracts.ts (queries, commands, events, models).    │
└────────────────────────────────┬───────────────────────────────┬────────────────────────────────┘
                                 │                               │
┌────────────────────────────────▼───────────────────────────────▼────────────────────────────────┐
│ src/core/   grid · tick · bus · sim · worker · persistence        render · ui · audio · client   │
│             (simulation kernel, no DOM, no Three.js)              (Three.js scene, DOM shell)     │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
        worker ── snapshots on new game / load; otherwise incremental tile, structure,
                  read-model and event diffs ──▶ client mirror ──▶ chunk meshes, instances, UI
```

- The simulation is deterministic: fixed ticks (24 per month), one seeded RNG, state only in tile
  layers, structures and each slice's serializer. The same seed and command log give the same hash.
- `npm run lint` fails when core imports a feature, a slice imports another slice's internals,
  simulation code touches Three.js or the DOM, or a placeholder is left in `src/`.
- Details and worked examples: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Rules and numbers:
  [docs/research/SPEC.md](docs/research/SPEC.md). Formulas as built: [GAMEPLAY_NOTES.md](GAMEPLAY_NOTES.md).

### Adding a slice

1. Create `src/features/<name>/` with `contracts.ts`, `config.ts`, `sim/register.ts`
   (`registerSim(sim)`), `client.ts` (`registerClient(client)`), `index.ts` and tests.
2. Add one line to `src/app/simSlices.ts` and one to `src/app/clientSlices.ts`.

## Documents

- `docs/research/SPEC.md` — gameplay specification (the source of truth for rules and constants)
- `docs/ARCHITECTURE.md` — kernel APIs and how to write a slice
- `GAMEPLAY_NOTES.md` — formulas and constants in practice, and how the balance was tuned
- `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/DECISIONS.md`, `KNOWN_DIFFERENCES.md`
- `docs/screenshots/` — written by the end-to-end tests

Isopolis is an original game. It was created in [T3 Code](https://t3.codes).
