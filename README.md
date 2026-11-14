<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Isopolis icon">

# Isopolis

**An isometric city builder that runs entirely in the browser.**

Zone land, lay roads, rails and subways, power and water your city, balance the budget, and keep it
standing through fires, floods and a visiting giant tortoise.

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-r170-000000?logo=threedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-unit%20%2B%20soak-6E9F18?logo=vitest&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-e2e-2EAD33?logo=playwright&logoColor=white)
![No backend](https://img.shields.io/badge/backend-none-14b8a6)

[Quick start](#quick-start) · [Gallery](#gallery) · [Features](#features) · [How to play](#how-to-play) ·
[Controls](#controls) · [Architecture](#architecture) · [Development](#development)

<br>

<img src="docs/readme/day.png" alt="Larkspur Bay, the demo city of about 40,000 residents, by day" width="100%">

<sub><i>Larkspur Bay, the built-in demo city (about 40,000 residents), on the High graphics preset</i></sub>

</div>

---

## Highlights

- 🏙️ **A full city simulation.** RCI demand, land value, pollution, crime, traffic, power and water
  networks, ageing population, eight industries, budgets, bonds and ordinances.
- 🎨 **A hand-built miniature, made by scripts.** Buildings, trees, vehicles and street furniture are
  low-poly models that Python scripts build in Blender: 291 models in 1.78 MB, flat colours from one
  palette, shading baked in. Terrain, water, roads and effects are generated in the browser, and all
  sound is synthesised with WebAudio. The older procedural models are one menu click away.
- ⚙️ **Deterministic simulation in a Web Worker.** It uses fixed ticks and a single seeded RNG, so the
  same seed and command log always give the same state hash. Average tick time is about 1 ms.
- 🌗 **Day and night, four rotations, twelve overlays and an underground view.** Lights come on at
  night, and every data map has a legend.
- 🌪️ **Ten disasters** with emergency crews you dispatch yourself. Each one can be switched off or
  started by hand.
- 💾 **Saves stay in your browser.** Named slots live in IndexedDB, with yearly autosave, JSON
  export and import, and versioned save migrations.

## Quick start

```bash
npm install
npm run dev            # → http://127.0.0.1:5173
```

To skip setup:

| URL | Opens |
|---|---|
| `/?demo` | the finished demo city right away |
| `/?autostart&size=64&seed=7&flat` | a new 64×64 flat map with no New City dialog |
| `/?demo&models=classic` | the demo city with the procedural models instead of the crafted ones |
| `/?gallery` | every model on one map, grouped by family |

`src/app/main.ts` lists every URL parameter.

## Gallery

<table>
  <tr>
    <td width="50%"><img src="docs/readme/night.png" alt="The demo city at night"></td>
    <td width="50%"><img src="docs/screenshots/07-demo-city-close.png" alt="Downtown up close"></td>
  </tr>
  <tr>
    <td align="center"><b>Night</b>: lit windows, street lights, glowing industry</td>
    <td align="center"><b>Downtown</b>: towers, shops, parks and services, each a model of its own</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/01-new-city-dialog.png" alt="New City dialog"></td>
    <td><img src="docs/screenshots/05-demo-city-overview.png" alt="Demo city overview"></td>
  </tr>
  <tr>
    <td align="center"><b>New City</b>: live map preview while you tune hills, water and trees</td>
    <td align="center"><b>Overview</b>: zoomed out over coast, rail and the city grid</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/11-overlay-traffic.png" alt="Traffic overlay"></td>
    <td><img src="docs/readme/overlay-pollution.png" alt="Pollution overlay"></td>
  </tr>
  <tr>
    <td align="center"><b>Traffic overlay</b>: congestion shown street by street</td>
    <td align="center"><b>Pollution overlay</b>: smog spreading from the industrial district</td>
  </tr>
  <tr>
    <td><img src="docs/readme/underground.png" alt="Underground view"></td>
    <td><img src="docs/screenshots/04-budget-window.png" alt="Budget window"></td>
  </tr>
  <tr>
    <td align="center"><b>Underground</b>: water pipes and subway, with the surface faded out</td>
    <td align="center"><b>Budget</b>: taxes, department funding, bonds and ordinances</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/16-disaster-tornado.png" alt="Tornado disaster"></td>
    <td><img src="docs/screenshots/13-windows.png" alt="Newspaper and other windows"></td>
  </tr>
  <tr>
    <td align="center"><b>Disasters</b>: a tornado tearing through a young town</td>
    <td align="center"><b>Windows</b>: newspaper, graphs, population, industry, neighbours, map</td>
  </tr>
</table>

<details>
<summary><b>More screenshots</b></summary>
<br>

| | |
|---|---|
| ![Night, close up](docs/readme/night-close.png) | ![Rotated view](docs/readme/rotated.png) |
| Night, close up | The same city rotated 90° |
| ![Fire](docs/screenshots/10-disaster-fire.png) | ![Mossback](docs/screenshots/17-disaster-mossback.png) |
| A fire breaks out downtown | Mossback, the giant tortoise, after a visit |
| ![First town](docs/screenshots/02-first-town-built.png) | ![Town grown](docs/screenshots/03-town-grown.png) |
| A first town: road, power and zones | The same town a few years later |

The end-to-end tests regenerate `docs/screenshots/` on every run.

</details>

<details>
<summary><b>Crafted models: before and after</b></summary>
<br>

The box buildings, trees, vehicles and street furniture were replaced by models built in Blender from
Python scripts (`docs/BLENDER_ASSETS_PLAN.md`): 180 zone buildings in three eras with dressed lots, 45
landmarks, and the world between them. The same views with the procedural models (before) and the
crafted ones (after), on the `high` preset unless noted:

| Before | After |
|---|---|
| ![Downtown by day, procedural models](docs/screenshots/assets/before-downtown-day.jpg) | ![Downtown by day, crafted models](docs/screenshots/assets/after-downtown-day.jpg) |
| ![Downtown at night, procedural models](docs/screenshots/assets/before-downtown-night.jpg) | ![Downtown at night, crafted models](docs/screenshots/assets/after-downtown-night.jpg) |
| ![Industry by day, procedural models](docs/screenshots/assets/before-industry-day.jpg) | ![Industry by day, crafted models](docs/screenshots/assets/after-industry-day.jpg) |
| ![Industry at night, procedural models](docs/screenshots/assets/before-industry-night.jpg) | ![Industry at night, crafted models](docs/screenshots/assets/after-industry-night.jpg) |
| ![Coast by day, procedural models](docs/screenshots/assets/before-coast-day.jpg) | ![Coast by day, crafted models](docs/screenshots/assets/after-coast-day.jpg) |
| ![Coast at night, procedural models](docs/screenshots/assets/before-coast-night.jpg) | ![Coast at night, crafted models](docs/screenshots/assets/after-coast-night.jpg) |
| ![Downtown on the medium preset, procedural models](docs/screenshots/assets/before-downtown-day-medium.jpg) | ![Downtown on the medium preset, crafted models](docs/screenshots/assets/after-downtown-day-medium.jpg) |

Every model family has a contact sheet in `docs/screenshots/assets/` (four views by day, four at
night). Two of them:

| Landmarks: power plants | Homes of the brick era |
|---|---|
| ![Contact sheet of the power plants](docs/screenshots/assets/sheet-power.jpg) | ![Contact sheet of brick-era homes](docs/screenshots/assets/sheet-zoning-r-era0-low.jpg) |

The crafted set draws fewer triangles than the procedural one on the `low` and `medium` presets and at
the far zoom on `high`, and the same number of draw calls everywhere; the measured table is in the plan.
Options → *Models: Classic* switches back while playing.

</details>

<details>
<summary><b>Graphics upgrade: before and after</b></summary>
<br>

Ambient occlusion, baked shading and roof rims, building outlines, a tuned palette, a time-of-day colour
grade, stable shadows and new water (`docs/GRAPHICS_PLAN.md`). The same views before and after, on the
`high` preset unless noted:

| Before | After |
|---|---|
| ![Downtown by day, before](docs/screenshots/graphics/before-downtown-day-high.jpg) | ![Downtown by day, after](docs/screenshots/graphics/after-downtown-day-high.jpg) |
| ![Downtown at night, before](docs/screenshots/graphics/before-downtown-night-high.jpg) | ![Downtown at night, after](docs/screenshots/graphics/after-downtown-night-high.jpg) |
| ![Industry, before](docs/screenshots/graphics/before-industry-day-high.jpg) | ![Industry, after](docs/screenshots/graphics/after-industry-day-high.jpg) |
| ![Coast, before](docs/screenshots/graphics/before-coast-day-high.jpg) | ![Coast, after](docs/screenshots/graphics/after-coast-day-high.jpg) |
| ![Downtown on the low preset, before](docs/screenshots/graphics/before-downtown-day-low.jpg) | ![Downtown on the low preset, after](docs/screenshots/graphics/after-downtown-day-low.jpg) |

`docs/screenshots/graphics/` has every preset by day, dusk and night.

</details>

## Features

| Area | What's in it |
|---|---|
| **Terrain** | Generated hills, coastlines, rivers with waterfalls, lakes and forests. Raise, lower, level, water and tree tools. Maps of 64², 128² and 256². |
| **Zoning and growth** | Light and dense residential, commercial and industrial zones. Buildings grow through five stages and 1×1, 2×2 and 3×3 footprints. They can also decay, be abandoned and collapse. |
| **Transport** | Roads, highways with on-ramps, rail, subway, bus depots and stations. Bridges (three types) and tunnels are built automatically. Traffic is simulated with congestion, and cars, buses and trains are animated. |
| **Utilities** | Nine power plant types unlocked by year, with ageing and brownouts. Water pumps, towers, treatment, desalination and underground pipes. |
| **Services** | Police, fire, hospital, school, college, library, museum and prison. Parks, fountain, zoo, stadium and marina. |
| **Economy** | RCI demand, land value, pollution and crime. Population with age groups, life expectancy and education. Eight industries with their own tax rates, eighteen ordinances, bonds with credit ratings, advisors, a yearly review, and recall from office. |
| **The wider world** | Four neighbour cities, a seaport, an airport and a military base offer. |
| **Disasters** | Fire, flood, tornado, earthquake, cyclone, riot, reactor meltdown, beam misfire, air crash and Mossback, with emergency crews to dispatch. |
| **Landmarks** | Four arcologies and five milestone rewards. |
| **Interface** | Budget, Graphs, Population, Industry, Neighbours, Map, Newspaper and Inspect windows. Twelve overlays, an underground view, day and night, and four rotations. Undo works within the current month. |

## How to play

1. **Found a city.** Choose a name, map size, start year, difficulty and landscape. Terrain tools are
   free until you click *Found city*.
2. **Build the basics.** Place a power plant, connect it with power lines, lay roads, and zone
   residential, commercial and industrial land within three tiles of a road.
3. **Grow it.** Add water (pumps and pipes, laid in the underground view) so dense zones can grow
   tall. Then add services, parks, transit and ports as the RCI meter and the message ticker ask
   for them.
4. **Run the books.** Open **Budget** to set taxes, department funding, ordinances and bonds.

> [!TIP]
> To explore a finished city first, use **File ▸ Load demo city** or open `/?demo`.

## Play with friends

Up to sixteen friends can build **one shared city** together, in real time, on the **Isopolis city
server**: the game's own `vite preview` (or `vite dev`) process, which runs the city and keeps it
when everyone has gone. No account is needed.

1. Start the server where your friends can reach it: `npm run build && npx vite preview --host 0.0.0.0`
   (on a tailnet or a LAN; see [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md)).
2. Open the game from that server, open your city and choose **Multiplayer ▸ Play with friends…**.
   **Host this city on the server** puts the city you are playing on the server (you are its
   owner); **Join the shared city** opens the server's default city instead.
3. Press **Copy invite link** and send the link (`/?city=…`) to your friends. Whoever opens it joins
   the city where it is, even while the clock runs.
4. Build together. Everyone spends from the same treasury (the Budget window shows who spent what),
   sees the others' cursors and the tool they hold, and a placement shows at once in your colour
   while the server confirms it. Press <kbd>Enter</kbd> to chat (`/mute name` hides someone).

The owner sets the rules (**Multiplayer ▸ Players**): roles (builder or viewer), whether anyone may
change the speed or the players vote, who may take out bonds and pass ordinances, and whether
builders may start disasters. Only the owner can replace the city (File ▸ New, File ▸ Load); anyone
can keep a copy with **File ▸ Save**. A closed or reloaded tab comes back as the same player (with
its colour and its own undo). A full city lets newcomers watch and wait in a queue. The server saves
every city each in-game month and when it stops, and a city wakes up again on the next visit.

How it works: the server runs the only simulation, one worker thread per city. Browsers send only
commands and draw the state the server streams to them: over a WebRTC data channel (UDP) when it
can be opened, else over a WebSocket on the same port as the page. The badge in the status bar
shows which. A game opened from any plain static host has no server: single player works as always,
and the Multiplayer menu says the city server is unreachable.

> [!NOTE]
> `tailscale serve` (HTTPS) carries the page and the WebSocket; WebRTC's UDP goes straight to the
> machine's Tailscale or LAN address, so open the UDP port in the firewall (under WSL2 also in the
> Hyper-V firewall). Without UDP the game falls back to the WebSocket by itself within 7 seconds.

## Controls

| Input | Action |
|---|---|
| Left click / drag | Use the selected tool (drag for roads, rails, lines, pipes, zones, bulldozer) |
| Right drag, middle drag, or left drag with no tool | Pan |
| Right click, <kbd>Esc</kbd> | Cancel the drag, then put the tool away |
| <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>, arrow keys | Pan |
| <kbd>Q</kbd> / <kbd>E</kbd> | Rotate the view 90° |
| <kbd>+</kbd> / <kbd>−</kbd>, mouse wheel | Zoom (three levels; smooth zoom is an option) |
| <kbd>Space</kbd>, <kbd>1</kbd>–<kbd>4</kbd> | Pause; speeds *Stroll*, *Jog*, *Sprint*, *Warp* |
| <kbd>U</kbd> | Underground view |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo the last placement (within the same month) |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | Save |

**Tool hotkeys:** <kbd>B</kbd> bulldozer · <kbd>R</kbd> road · <kbd>H</kbd> highway · <kbd>T</kbd> rail ·
<kbd>L</kbd> power line · <kbd>P</kbd> pipe · <kbd>Z</kbd> residential · <kbd>X</kbd> commercial ·
<kbd>C</kbd> industrial · <kbd>I</kbd> inspect

## Architecture

The code is organised by **feature (vertical slices)**, not by technical layer. Each of the 25 slices
owns its simulation logic, commands, rendering, UI, persistence and tests.

```mermaid
flowchart TB
    subgraph app["src/app"]
        direction LR
        main["main.ts<br/>(browser)"]
        worker["sim.worker.ts<br/>(Web Worker)"]
    end

    subgraph features["src/features/*"]
        direction LR
        f1["terrain · transport · power · water · zoning"]
        f2["demand · land-value · pollution · crime · services"]
        f3["budget · population · industry · neighbors · ports"]
        f4["disasters · arcologies · rewards · newspaper · graphs · …"]
    end

    subgraph core["src/core"]
        direction LR
        kernel["grid · tick · bus · sim · persistence<br/>(no DOM, no Three.js)"]
        client["render · ui · audio · client<br/>(Three.js scene, DOM shell)"]
    end

    main -- "registerClient()" --> features
    worker -- "registerSim()" --> features
    features --> core
    worker -. "snapshots + incremental tile / read-model diffs" .-> main
```

**Rules that the linter enforces** (`npm run lint` fails if any is broken):

- `core/` never imports from `features/`.
- A slice imports only `core/` and other slices' `contracts.ts`, never their internals.
- Simulation code never touches Three.js or the DOM.
- `src/` contains no placeholders (`TODO`, `FIXME`, stubs).
- Every built model matches its generator, its triangle budget and the download budget.

**The simulation is deterministic.** It runs 24 fixed ticks per month with one seeded RNG. State
lives only in tile layers, structures and each slice's serializer, so the same seed and command log
always produce the same hash.

### Adding a slice

1. Create `src/features/<name>/` with `contracts.ts`, `config.ts`, `sim/register.ts`
   (`registerSim(sim)`), `client.ts` (`registerClient(client)`), `index.ts` and tests.
2. Add one line to `src/app/simSlices.ts` and one to `src/app/clientSlices.ts`.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the kernel APIs and gives worked examples.

## Development

| Script | What it does |
|---|---|
| `npm run dev` | Development server with HMR |
| `npm run build` / `npm run preview` | Production build / serve it on port 4173 |
| `npm run typecheck` | TypeScript (strict, `noUncheckedIndexedAccess`) |
| `npm run lint` | ESLint, the architecture rules, the placeholder check and `assets:check` |
| `npm run assets:check` | Validates every built model: contract, triangle budgets, download budget, stale files |
| `npm run assets:build` | Rebuilds the models with Blender 4.3 (`-- --only <prefix>`, `--sheets`, `--portraits`); only needed after changing a generator |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run soak` | Headless 55-year city, plus a 256×256 run |
| `npm run test:e2e` | Playwright tests against a fresh production build; writes `docs/screenshots/` |
| `npm run check` | All of the above, in sequence |
| `npm run demo:build` | Rebuild the pre-built demo city save |
| `npm run shot -- --url … --out …` | Scripted screenshot of a running server (see `scripts/shot.mjs`) |

### Performance

Measured by the soak test, headless:

| Scenario | Result |
|---|---|
| 128×128, 55 simulated years | average tick **0.93 ms**, slowest year 1.16 ms, heap 83 MB |
| 256×256, 25 simulated years | 31,024 residents, **1.43 ms** per tick |
| In browser, demo city at *Warp* speed | 0.35–0.39 ms per tick |

## Project docs

| Document | Contents |
|---|---|
| [`docs/research/SPEC.md`](docs/research/SPEC.md) | Gameplay specification, the source of truth for rules and constants |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Kernel APIs and how to write a slice |
| [`GAMEPLAY_NOTES.md`](GAMEPLAY_NOTES.md) | Formulas and constants as built, and how the balance was tuned |
| [`KNOWN_DIFFERENCES.md`](KNOWN_DIFFERENCES.md) | Deliberate deviations and simplifications |
| [`docs/PLAN.md`](docs/PLAN.md) · [`docs/PROGRESS.md`](docs/PROGRESS.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md) | Build plan, progress log and design decisions |
| [`docs/MULTIPLAYER_SERVER_PLAN.md`](docs/MULTIPLAYER_SERVER_PLAN.md) · [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) | Co-op multiplayer on the city server: design, wire format, measured budgets; running the server (tailnet, LAN, UDP, environment). [`docs/MULTIPLAYER_PLAN.md`](docs/MULTIPLAYER_PLAN.md) is the replaced lockstep design |
| [`docs/BLENDER_ASSETS_PLAN.md`](docs/BLENDER_ASSETS_PLAN.md) | The crafted models: pipeline, asset contract, budgets with measured numbers, how to profile on real hardware |

---

<div align="center">
<sub>Isopolis is an original game with no third-party art, audio or names. It was built in <a href="https://t3.codes">T3 Code</a>.</sub>
</div>
