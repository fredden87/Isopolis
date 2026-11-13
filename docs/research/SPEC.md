# Isopolis — gameplay specification

Isopolis is an **original** isometric city builder. It belongs to the classic city-builder genre
(zoning, utilities, budget, disasters) but every number, name, formula and layout in this document is
our own design. Nothing here is copied from another game; where a mechanic is a genre convention it
is noted as such. This file is the single source of truth for rules and constants: each slice's
`config.ts` transcribes its section and cites it (`// SPEC 9.2`).

Currency is the credit, written `¤`. All money is integer.

## 1. Architecture contract (read first)

- `src/core/` is the shared kernel. Slices live in `src/features/<name>/` and may import only
  `@core/*` and other slices' `contracts.ts`. `npm run lint` enforces this.
- Every slice has `sim/register.ts` (`registerSim(sim: SimCore)`) and `client.ts`
  (`registerClient(client: ClientCore)`); `index.ts` re-exports both. Code under `sim/` never imports
  Three.js or touches the DOM. Shared constants go in `config.ts`.
- **Truth lives in three places only:** tile layers (`sim.world`), structures (`sim.structures`) and
  the slice's serialized state (`sim.persistence.register`). Everything else is a derived cache that
  must be rebuilt on `CoreEvents.Rebuild` (new game, load, undo) and cleared on `CoreEvents.Reset`.
- Command handlers mutate layers with `layer.set(i, v)` (journaled for undo, mirrored to the client).
  Bulk scans may write `layer.data[...]` directly and then call `layer.touchAll()`.
  Never cache `layer.data` across ticks: it is reallocated on a reset.
- Randomness comes from `sim.rng` only (never `Math.random` in sim code). Iterate in a fixed order.
- Money goes through `sim.treasury` (`canAfford`, `spend(amount, category)`, `earn`).
- Cross-slice reads go through queries resolved lazily at use time:
  `sim.queries.get(PowerQ).isPowered(i)`. Use `tryGet` where a slice is optional in tests.
- Player messages: `sim.notify({ text, kind, tile?, tag?, cooldown? })`.
- Query-tool rows: `sim.inspect.add((i, rows) => rows.push({ group, label, value }))`.
- Client: render through `client.render` (chunk layers, structure views, instance pools, overlays,
  particles, `onFrame`), UI through `client.ui` (toolbar, menu, windows, status, dialogs, tools) and
  the tool factories `client.structureTool / dragTool / brushTool / pointTool / addStructureTool`.
  Commands with feedback: `client.run(Command, payload, { sound })`.
- Tests: `createTestSim({ register })` gives a flat founded 64×64 world; provide fakes for other
  slices' queries with `sim.queries.provide(XQ, {...})`.

### 1.1 Time

24 ticks = 1 month, 12 months = 1 year (`TICKS_PER_MONTH`). Speeds: Paused, Stroll (3 ticks/s),
Jog (8), Sprint (24), Warp (as fast as possible). Monthly systems use `every: 'month'`.

### 1.2 Tick phases

`Phase.Terrain → Transport → Power → Water → Services → Environment → Demand → Growth → Population →
Budget → Disasters → Events`. Slice → phase:

| Phase | Systems |
|---|---|
| Transport | traffic trips (staggered every 6 ticks), network upkeep (month) |
| Power | flow (every 12 ticks and when dirty), plant ageing (year) |
| Water | flow (every 12 ticks and when dirty) |
| Services | coverage maps (month) |
| Environment | pollution (month, order 0), crime (month, order 1), land value (month, order 2) |
| Demand | RCI demand (month) |
| Growth | zone growth/decay (every 2 ticks, a slice of the map each time), arcology fill (month), recreation amenity (month) |
| Population | population, ages, LE, EQ (month); industry mix (month, order 1) |
| Budget | taxes, upkeep, ordinances, bonds (month); year close (year) |
| Disasters | disaster stepping (every 2 ticks), random triggers (month) |
| Events | neighbors (month), ports (month), rewards (month), newspaper (month), graphs sampling (month) |

Performance budget: the average tick must stay under 4 ms on a 128×128 city of 50,000 residents.
Whole-map scans run monthly at most; spread heavy work over ticks.

## 2. Shared ids

### 2.1 Surface kinds (`world.surface`)

| id | key | owner | bulldoze ¤ | crossable | conductive | flammability |
|---|---|---|---|---|---|---|
| 0 | core.none | core | 0 | | | |
| 1 | core.structure | core | (3 × footprint tiles) | | per def | per def |
| 2 | core.rubble | core | 1 | | | 0 |
| 10 | transport.road | transport | 2 | yes | | 0 |
| 11 | transport.highway | transport | 6 | yes | | 0 |
| 12 | transport.rail | transport | 4 | yes | | 0 |
| 13 | transport.crossing | transport | 4 | | | 0 |
| 14 | transport.ramp | transport | 5 | | | 0 |
| 20 | power.line | power | 1 | yes | yes | 20 |

Each owner registers its kinds with `world.surfaces.define(...)` in both `registerSim` and
`registerClient`. A power line over a road/rail keeps the transport surface kind and sets the
`power.lines` layer; a road built across a lone power line replaces surface 20 with the road kind and
keeps `power.lines` set. When a road tile carrying a line is bulldozed (`CoreEvents.TileCleared`),
the power slice re-claims the tile as surface 20.

### 2.2 Synced layers

`heights` (corners), `water`, `waterLevel`, `trees`, `surface`, `structure` (core);
`transport.traffic`, `transport.subway`, `transport.deck`; `power.lines`, `power.powered`;
`water.pipes`, `water.watered`; `zoning.zone`; `landValue.value`; `pollution.air`; `crime.rate`;
`services.police|fire|health|education`; `disasters.fire|flood|radiation|riot`.
All are `u8`. Layer ids are exported from the owning slice's contracts.

### 2.3 Structure conventions

`StructureDef.category`: `plant`, `utility`, `service`, `zone`, `park`, `transit`, `port`,
`arcology`, `reward`, `military`. `StructureDef.budget`: `power`, `water`, `transit`, `police`,
`fire`, `health`, `education`, `parks`. State flags: `S_CONSTRUCTING`, `S_ABANDONED`, `S_NO_POWER`
(set by power), `S_NO_WATER` (set by water), `S_NO_ACCESS` (set by zoning on its buildings),
`S_BURNING` (set by disasters), `S_DISABLED` (set by the owner: worn out, unfunded, flooded).
A structure "works" when `(state & (S_NO_POWER | S_DISABLED | S_CONSTRUCTING | S_BURNING)) === 0`.
Structures with `powerUse > 0` need power; the power slice sets `S_NO_POWER` on every structure.
Jobs by sector: `zoning.com` → commercial, `zoning.ind` → industrial, any other structure → public.

## 3. New city (core + terrain)

Map sizes 64, 128 (default), 256. Start years 1900, 1950, 2000, 2050. Difficulty:

| id | name | starting funds | starting loan |
|---|---|---|---|
| 0 | Breezy | ¤20,000 | — |
| 1 | Steady | ¤10,000 | — |
| 2 | Gritty | ¤10,000 | a ¤10,000 bond at 8% issued on founding (budget slice) |

Flow: the app boots into an unfounded city (terrain-edit mode: terrain tools are free, the sea level
can change, nothing else can be built, the clock stands still). The **New City** dialog
(File ▸ New City, and on first start unless `client.boot.skipIntro`) sets name, size, start year,
difficulty, seed and the generator sliders (hills, water, trees 0..1; coast and river toggles);
**Regenerate** issues `CoreCommands.NewGame` so the real map appears behind the dialog;
**Found city** issues `CoreCommands.Found`.

## 4. UI registry

### 4.1 Toolbar groups (`client.ui.toolbar.addGroup`; idempotent, so co-owners may both call it)

| order | id | label | owner | tools |
|---|---|---|---|---|
| 100 | bulldozer | Demolition | bulldozer | Bulldozer (B), Demolition charge |
| 110 | terrain | Landscape | terrain | Raise, Lower, Level, Water, Plant trees |
| 120 | emergency | Emergency | disasters | Send fire crew, Send police |
| 200 | roads | Roads | transport | Road (R), Highway (H), On-ramp, Bus depot |
| 210 | rail | Rail & subway | transport | Rail (T), Rail station, Subway, Subway station, Rail–subway junction |
| 220 | ports | Ports | ports | Seaport, Airport |
| 300 | power | Power | power | Power line (L), every plant |
| 310 | water | Water | water | Pipe (P), Pump, Water tower, Treatment plant, Desalination plant |
| 400 | res | Residential | zoning | Light (Z), Dense |
| 410 | com | Commercial | zoning | Light (X), Dense |
| 420 | ind | Industrial | zoning | Light (C), Dense |
| 500 | safety | Safety | services | Police station, Fire station, Prison |
| 510 | civic | Health & education | services | Hospital, School, College, Library, Museum |
| 520 | parks | Recreation | recreation | Small park, Big park, Fountain, Zoo, Stadium, Marina |
| 530 | landmarks | Landmarks | rewards + arcologies | reward buildings, arcologies |
| 600 | query | Inspect | query | Inspect (I) |
| 700 | info | City info | budget (creates), others add | Budget, Graphs, Population, Industry, Neighbours, Map, Newspaper (actions) |
| 900 / 910 | views / camera | | core | overlays, underground, rotate, zoom |

Icons are inner SVG markup for a 24×24 viewBox drawn with `stroke="currentColor"` lines.
Reserved keys (core): W A S D, arrows, Q E, Space, Esc, 1–4, + −, U, Ctrl+Z, Ctrl+S.

### 4.2 Status bar slots (`client.ui.status.addSlot(id, order, el)`)

`city` 10, `date` 20, `funds` 30 (time-controls); `pop` 40 (population); `demand` 50 (demand: an RCI
meter with three bars, green/blue/yellow, centre line = 0). Speed buttons go in
`client.ui.menu.right` (time-controls).

### 4.3 Windows (`client.ui.windows.register`)

`budget` (budget), `graphs`, `map` (graphs), `population` (population), `industry` (industry),
`neighbors` (neighbors), `newspaper` (newspaper), `query` (query).

### 4.4 Menus

`file`: New City… (terrain, order 10), Load / Save / Save As / Export / Import (core, 20–60),
Load demo city (demo-city, 70). `options`: core toggles; "Random disasters" (disasters, 70).
`disasters`: one item per kind to trigger it, plus per-kind enable toggles (disasters).
`windows`: filled automatically. `speed`: core.

### 4.5 Overlays (`client.render.overlays.register`)

| id | owner | shows |
|---|---|---|
| power | power | energised / wants power but has none / lines |
| water | water | watered / dry / pipes |
| traffic | transport | congestion ramp on network tiles |
| pollution | pollution | smog ramp |
| crime | crime | heat ramp |
| landValue | land-value | good ramp |
| density | zoning | residents + jobs per tile |
| zones | zoning | zone colours (R green, C blue, I yellow; dense darker) |
| police, fire, health, education | services | coverage |

## 5. Time controls (time-controls slice)

Status slots city (click to rename via `CoreCommands.Rename`), date (`Mar 2004`), funds (red when
negative, flashes on change). Speed buttons ⏸ ▶ ▶▶ ▶▶▶ ⏩ in the menu bar's right side, highlighting
the active speed; tooltips show the speed name and key. Founding sets speed 2 (Jog).

## 6. Terrain (terrain slice)

### 6.1 Generation

Corner heights 0..31, sea level 4 by default, neighbouring corners differ by at most 1 after
generation (so every tile is flat, a ramp, or a corner slope). Water tiles: `water` = 1 salt (connected
to the open sea edge) or 2 fresh (lakes, rivers); `waterLevel` = surface height level. Rivers may
step down (waterfalls) where the terrain falls: neighbouring fresh tiles with different `waterLevel`.
Trees 0..3 per tile from a forest noise field. `terrain.flat` produces flat dry land at height
`flatHeight` (default 4) with sea level `flatHeight − 2` and no trees (tests rely on it).
A starter generator exists in `sim/generate.ts`; extend it (lakes, waterfalls, better coasts).

### 6.2 Rendering

Chunk layers `terrain.surface`, `terrain.water`, `terrain.trees` exist as a starting point. Target:
grass/sand/rock by height and slope with subtle slope shading, cliffs where slope ≥ 2, animated water
(vertex or shader wave using `render.uniforms.uTime`) with shoreline foam, waterfalls as animated
vertical quads plus spray particles, trees as instanced or chunk-merged low-poly conifers and
broadleaves. Rubble (surface 2) is drawn here as scattered debris.

### 6.3 Tools (`TerrainCommands.Sculpt`)

| tool | effect | cost after founding |
|---|---|---|
| raise / lower | moves the 4 corners of the tile by 1, then relaxes neighbours so no step exceeds 1 | ¤25 per corner moved |
| level | moves the tile's corners one step toward `level` (the height where the drag started) | ¤25 per corner moved |
| water | makes the tile a fresh-water tile at its lowest corner height (lowers the other corners) | ¤100 |
| trees | +1 tree density (max 3) | ¤3 |
| clearTrees | density → 0 | ¤1 |

Corners under structures, networks, pipes or subways never move (the command skips them and fails
with "Something is built here" when nothing could change). After any height change re-derive water:
a dry tile whose corners all drop to or below sea level and that touches sea becomes salt water.
Emit `CoreEvents.TerrainChanged`. `SetSeaLevel` (0..12) re-classifies water; pre-founding only.

## 7. Bulldozer (bulldozer slice)

`Clear {tiles}`: per tile — structure → remove the whole structure once (¤3 × footprint tiles;
`protected` defs refuse); surface kind ≥ 10 → `sim.clearSurface(i, 'bulldoze')` (¤ = kind.bulldozeCost);
rubble → cleared (¤1); trees → cleared (¤2); else if zoned and empty → `ZoningCommands.Dezone` (free).
Water tiles are skipped. Fails with "Not enough funds" before doing anything if the total is too high.
The tool is a rectangle drag with a red preview and live cost. In underground view the same drag
issues `WaterCommands.RemovePipes` and `TransportCommands.RemoveSubway` instead.
**Demolition charge** (`Blast`, ¤50): every structure touching the 3×3 around the tile is destroyed
(`remove(id, 'disaster')`), network tiles become rubble, and with 35% chance a fire starts
(`DisastersCommands.Trigger {kind: 'fire', tile}`); explosion particles and sound on the client.

## 8. Transport (transport slice)

### 8.1 Networks

| kind | surface | cost / tile | upkeep / tile / month | capacity | notes |
|---|---|---|---|---|---|
| road | 10 | ¤10 | ¤0.10 | 100 | |
| highway | 11 | ¤40 | ¤0.30 | 300 | joins roads only through on-ramps |
| ramp | 14 | ¤25 | ¤0.20 | 150 | must touch a highway and a road |
| rail | 12 | ¤25 | ¤0.20 | — | trips need stations |
| subway | layer `transport.subway` | ¤100 | ¤0.40 | — | underground; trips need stations |

Upkeep is charged monthly as `treasury.spend(x, 'transit')`, scaled by `BudgetQ.funding('transit')`.
Below 80% funding each month 0.5% of road tiles (random) crumble to rubble with a notice.
Slopes: a network tile must be flat or a straight ramp (two adjacent corners one level higher).
Road and rail may cross at a right angle (surface 13). Building over a lone power line is allowed.

### 8.2 Bridges and tunnels (automatic)

Dragging a straight line across water builds a bridge (`transport.deck` = 1) when both ends land on
shore. Type by span: ≤ 5 tiles causeway (¤50/tile), 6–12 truss (¤90), 13–24 suspension (¤150);
longer spans are refused. Highway bridges cost ×2, rail bridges ¤80/tile (max 24).
Dragging a straight line into a hillside whose face is steeper than a ramp bores a tunnel
(`transport.deck` = 2, ¤150/tile, max 16 tiles) if the far end emerges at the same level.
Tunnel tiles keep their terrain and surface free (only the portals are surface tiles).

### 8.3 Stations (structures, category `transit`, budget `transit`)

| key | name | size | cost | upkeep | notes |
|---|---|---|---|---|---|
| transport.busDepot | Bus Depot | 2×2 | ¤250 | 12 | −25% car trips starting within 10 tiles |
| transport.railStation | Rail Station | 2×2 | ¤500 | 15 | must touch rail |
| transport.subwayStation | Subway Station | 1×1 | ¤250 | 10 | must sit on a subway tube |
| transport.junction | Rail–Subway Junction | 1×1 | ¤250 | 8 | joins a rail end to a subway tube |

Subway unlocks in 1910, bus depots in 1920, highways in 1930.

### 8.4 Traffic

Every 6 ticks a batch of residential buildings (round robin, ~1/20 of them) each sends one commuter
trip: breadth-first search over the road network from the nearest road tile (within 3) to the nearest
tile adjacent to a commercial or industrial building with free jobs, at most 48 road steps. A trip may
ride transit when both ends are within 4 tiles of stations of one connected rail/subway network
(cost 1/3 per step and no road load). Each road tile on a successful trip gains load; load decays 12%
per month. `trafficAt` = `min(255, load × 255 / (capacity × k))`. Bus depots and
`BudgetQ.modifier('traffic')` scale car load. `commuteScore(i)` is the smoothed success ratio of trips
starting within 8 tiles. Cars are drawn in proportion to tile traffic (instanced, capped by quality),
trains run on rail between stations, buses near depots.

### 8.5 Access rule

`hasAccess(i)`: a road/ramp/crossing tile, rail station, subway station or bus depot within 3 tiles
(Chebyshev). Zone buildings need it to grow.

## 9. Power (power slice)

### 9.1 Plants (category `plant`, budget `power`, placement on land unless noted)

| key | name | year | size | MW | cost | upkeep | pollution | life (years) | notes |
|---|---|---|---|---|---|---|---|---|---|
| power.coal | Coal Plant | 1900 | 4×4 | 220 | 4,500 | 45 | 220 | 50 | |
| power.hydro | Hydro Turbine | 1900 | 2×2 | 40 | 1,200 | 8 | 0 | ∞ | must touch fresh water |
| power.oil | Oil Plant | 1900 | 3×3 | 150 | 3,800 | 40 | 150 | 50 | |
| power.gas | Gas Plant | 1950 | 3×3 | 110 | 2,600 | 30 | 70 | 50 | |
| power.nuclear | Nuclear Plant | 1955 | 4×4 | 600 | 16,000 | 120 | 10 | 50 | meltdown risk; blocked by the `nuclearFree` ordinance |
| power.wind | Wind Turbine | 1980 | 1×1 | 6 | 350 | 2 | 0 | 30 | output × (1 + (height − sea level) / 16) |
| power.solar | Solar Farm | 1990 | 3×3 | 55 | 2,400 | 10 | 0 | 40 | output varies ±15% month to month |
| power.orbital | Orbital Beam Receiver | 2020 | 4×4 | 1,400 | 30,000 | 150 | 0 | 60 | beam-misfire risk |
| power.fusion | Fusion Plant | 2050 | 4×4 | 2,600 | 45,000 | 200 | 0 | 60 | |

Ageing: output is 100% until 80% of the lifespan, then falls linearly to 60% at the end of life,
when the plant shuts down (`S_DISABLED`, notice with its tile). A notice warns 5 years before.
Power line: surface 20, ¤5/tile, drag tool; may cross roads and rails at right angles.

### 9.2 Demand and flow

Draw in kW: residential building `pop × 2`, commercial `jobs × 3`, industrial `jobs × 4`
(set by zoning on its structures, × `BudgetQ.modifier('powerUse')`); other structures use their def.
Conductors: power-line tiles (`power.lines`), every structure tile (unless `conductive: false`),
and zoned tiles (`ZoningQ.zoneAt(i) > 0`). Flow per connected component: breadth-first from the
component's plants; consumers are served in BFS order until the component's capacity is used up; the
rest are unpowered (brownout). `power.powered` = 1 on every conductor tile reached while capacity
remained. Recompute every 12 ticks and immediately after any conductor or structure change.
Notices: "Brownouts" (tag) when demand exceeds 95% of capacity.

## 10. Water (water slice)

| key | name | year | size | cost | upkeep | output kL/month | notes |
|---|---|---|---|---|---|---|---|
| water.pump | Water Pump | 1900 | 1×1 | 150 | 4 | 600; × 3 when fresh water lies within 1 tile | needs power |
| water.tower | Water Tower | 1900 | 2×2 | 400 | 6 | stores 4,000 kL; releases up to 800/month when short | |
| water.treatment | Treatment Plant | 1935 | 2×2 | 900 | 20 | — | needs power; cleans its surroundings (`def.pollution` −40) and raises life expectancy: +1.5 years per plant per 20,000 residents, at most +4 (population slice reads the count through `sim.structures.ofKey`) |
| water.desalination | Desalination Plant | 1990 | 3×3 | 2,200 | 35 | 2,400 | must touch salt water; needs power |

Seasons: pump output × 1.2 in Mar–May, × 0.8 in Jun–Aug. Pipes: layer `water.pipes`, ¤4/tile,
underground (drawn in the underground view); structure tiles carry water without a pipe.
Draw in kL/month: residential `pop × 0.15`, commercial `jobs × 0.12`, industrial `jobs × 0.25`
(× `BudgetQ.modifier('waterUse')`). Flow mirrors power: BFS per connected component from pumps,
towers and desalination plants through pipe and structure tiles. `water.watered` marks reached tiles
while supply remained; `S_NO_WATER` is set on structures with `waterUse > 0` that are dry.
Zone buildings need water to reach stage 3 and above.

## 11. Zoning (zoning slice)

Zones cost ¤5/tile light, ¤10/tile dense (rectangle drag). Only free, dry, unzoned tiles are zoned.
Zone buildings are structures `zoning.res|com|ind` (category `zone`, cost 0, `needsFlat: true`),
footprints 1×1, 2×2, 3×3, `level` = stage 1..5.

### 11.1 Capacity per footprint tile

| stage | footprint | zone | R residents | C jobs | I jobs |
|---|---|---|---|---|---|
| 1 | 1×1 | light or dense | 8 | 6 | 8 |
| 2 | 1×1 | light or dense | 24 | 18 | 20 |
| 3 | 2×2 | dense | 60 | 45 | 40 |
| 4 | 2×2 | dense | 120 | 90 | 70 |
| 5 | 3×3 | dense | 220 | 170 | 110 |

A building's `pop` / `jobs` = capacity × footprint tiles × occupancy (occupancy climbs 25% per month
to 100% after construction, drops when abandoned).

### 11.2 Growth (each visit of a zoned tile; the whole map is visited once per month)

A tile may **start a stage-1 building** with probability `demand/100 × 0.6` when: the tile is zoned,
buildable and flat, powered (`PowerQ.isPowered`), has transport access (`TransportQ.hasAccess`),
its class demand > 5, `DisastersQ.radiationAt(i) = 0`, no flood/fire on it.
New buildings are `S_CONSTRUCTING` for 2 months (no residents, drawn with scaffolding).
A building may **upgrade one stage** with probability `demand/100 × 0.35` when demand > 6,
occupancy is 100%, it is powered and accessible, and:

| to stage | needs |
|---|---|
| 2 | desirability ≥ 55 |
| 3 | dense zone, water, desirability ≥ 80, a free 2×2 of same-zone tiles holding only stage ≤ 2 buildings of the same class (they are replaced) |
| 4 | water, desirability ≥ 105, R/C: land value ≥ 70 |
| 5 | water, desirability ≥ 130, R/C: land value ≥ 95, a free 3×3 as above |

Desirability (0..255), per class, from the queries:
- R: `40 + 0.9·LV − 0.8·pollution − 0.6·crime − 0.25·traffic + 30·commute`
- C: `50 + 0.6·LV + 0.35·traffic(capped at 120) − 0.5·crime − 0.3·pollution`
- I: `110 − 0.25·LV − 0.2·crime + 25·(rail or highway or seaport within 8 tiles)`

### 11.3 Decay

Each visit, a building **loses a stage or is abandoned** (stage 1 → `S_ABANDONED`, pop/jobs 0) with
probability 0.2 when any holds for the current month: unpowered for 3+ months; no access for 3+
months; its class demand < −30; desirability < 20; (stage ≥ 3) dry for 6+ months.
Abandoned buildings recover when the cause is gone and demand > 10; after 18 months abandoned they
collapse (`remove(id, 'decay')` → rubble; rubble on zoned tiles clears itself after 6 months).
The zoning slice sets `S_NO_ACCESS` on its buildings.

### 11.4 Buildings on screen

Procedural low-poly models by class, stage, variant (≥ 4 per stage), wealth (land value tier low /
mid / high) and era (pre-1950 brick, 1950–1999 concrete, 2000+ glass): R = pitched-roof houses →
terraces → apartment slabs → towers (warm walls, green accents); C = shops with awnings → offices →
glass towers (blue/teal glass, signage glow); I = sheds and workshops → factories with chimneys and
tanks (yellow/grey/rust). Lit windows at night (`glow`), scaffolding while constructing, boarded-up
dark look when abandoned. Industrial stage ≥ 2 emits smoke particles. Empty zoned tiles get a faint
zone tint and border (chunk layer). R, C and I must read apart at a glance.

## 12. Demand (demand slice)

Monthly, with P = residents, W = workforce, Jc/Ji/Jp = commercial/industrial/public jobs,
J = Jc + Ji + Jp, taxes tR/tC/tI in percent:

- `R = clamp(55·(J/max(1,W) − 0.92)·2 + pioneer + 12 (regional pull) − 6·(tR − 7) − 0.12·avgPollution − 0.10·avgCrime + 12·amenity + mods)`
  where `pioneer = 60` while P < 600 (falling linearly to 0 at P = 2,000).
- Commercial target `Tc = P × (0.14 + 0.10·min(1, P/60,000)) + neighbour.c × 40`;
  `C = clamp(90·(Tc − Jc)/max(120, Tc) − 6·(tC − 7) + mods)`.
- Industrial target `Ti = 1.06 × (W − Tc − Jp)` (at least `0.25·W`; the 6% is the export market), plus `neighbour.i × 60`;
  `I = clamp(90·(Ti − Ji)/max(120, Ti) − 6·(tI − 7) + IndustryQ.demandModifier() + mods)`.
- `mods` = `BudgetQ.modifier('demandR|C|I')` + `NeighborsQ.demandBonus()`.
- Caps (positive demand × 0.25, with an explanatory note in the read model):
  R when P > 25,000 and `RecreationQ.amenity() < 0.35`, or P > 60,000 without a stadium;
  C when Jc > 9,000 without an airport (`PortsQ.airportCapacity()` raises the cap by its value);
  I when Ji > 7,000 without a seaport or any rail/highway neighbour link (`PortsQ.seaportCapacity()`
  raises the cap by its value).
- Values are smoothed: `new = old + (target − old) × 0.35`, clamped to −100..100.

## 13. Land value (land-value slice)

Monthly, per tile, 0..255: `45 + 2·min(12, height above sea) + water bonus (30 within 3 tiles, 15
within 6) + 4·(trees in radius 2, capped at 24) + Σ def.landValue falloff (linear to
def.landValueRadius) + 0.08·(police + fire + education + health coverage)/4 − 0.45·pollution −
0.35·crime − 0.12·traffic + centre bonus (up to 25 near the population centroid)`, then a 2-tile box
blur, × `BudgetQ.modifier('landValue')`. Radiation > 0 forces 0.

## 14. Pollution (pollution slice)

Monthly: sources per tile — structures `def.pollution` (zone buildings: `def.pollution × level/3 ×
IndustryQ.pollutionFactor()`; `zoning.ind` def.pollution = 150, others 0), negative `def.pollution`
cleans; traffic `0.35 × trafficAt`; then diffusion by three passes of a 3×3 blur keeping 92%,
minus `3 × trees` on the tile, × `BudgetQ.modifier('pollution')`, clamped 0..255.

## 15. Crime (crime slice)

Monthly per tile: `base = 0.25·density (residents + jobs within 2 tiles, scaled to 0..255) +
60·unemployment + 0.2·(140 − LV)⁺ + Σ def.crime falloff`; `crime = base × (1 − 0.75·police/255 ×
prisonFactor) × BudgetQ.modifier('crime')`, where `prisonFactor` = 1 when `ServicesQ.prisonLoad() ≤ 1`
else 0.7. Tiles with no residents or jobs within 3 tiles have crime 0.

## 16. Services (services slice)

| key | name | size | cost | upkeep | dept | radius | capacity | notes |
|---|---|---|---|---|---|---|---|---|
| services.police | Police Station | 2×2 | 500 | 20 | police | 14 | — | |
| services.fire | Fire Station | 2×2 | 500 | 20 | fire | 14 | — | |
| services.prison | Prison | 4×4 | 3,000 | 50 | police | — | 800 inmates | land value −25 r8 |
| services.hospital | Hospital | 3×3 | 1,200 | 35 | health | 20 | 12,000 residents | |
| services.school | School | 3×2 | 600 | 18 | education | 14 | 4,000 residents | |
| services.college | College | 4×4 | 3,500 | 70 | education | 30 | 15,000 residents | unlock 1920 |
| services.library | Library | 2×2 | 700 | 10 | education | — | 10,000 residents | culture |
| services.museum | Museum | 3×3 | 2,500 | 25 | education | — | 25,000 residents | culture, land value +15 r8 |

Coverage layers (0..255), monthly: each working station adds `255 × strength × (1 − d/radius)` within
its radius (Euclidean), max-combined, where `strength = funding(dept) clamped to 0..1.2 ×
BudgetQ.modifier(kind where defined)`, halved without road access within 3 tiles, zero when unpowered.
Health and education are also scaled by `min(1, capacity / residents)`.
`prisonLoad = (residents × avgCrime/255 × 0.012) / prison capacity`.
`culture = min(1, (library + museum capacity) / residents)`.
Inmates: prisons hold `pop` = current inmates (not counted as residents: set `jobs` for staff only).

## 17. Recreation (recreation slice; category `park`, budget `parks`)

| key | name | size | cost | upkeep | land value (radius) | amenity points | notes |
|---|---|---|---|---|---|---|---|
| recreation.smallPark | Small Park | 1×1 | 20 | 0.5 | +8 (3) | 150 | |
| recreation.fountain | Fountain | 1×1 | 60 | 1 | +12 (4) | 200 | animated spray |
| recreation.bigPark | Big Park | 3×3 | 150 | 3 | +18 (6) | 1,800 | |
| recreation.marina | Marina | 3×3 | 1,500 | 12 | +20 (8) | 5,000 | coast placement; boats |
| recreation.zoo | Zoo | 4×4 | 3,000 | 30 | +15 (10) | 12,000 | unlock 1920; +3 commercial demand |
| recreation.stadium | Stadium | 4×4 | 5,000 | 50 | +5 (10) | 20,000 | unlock 1930 |

`amenity = min(1, Σ points / max(1, residents))`. Parks pollute −10.

## 18. Population (population slice)

Residents = Σ `Structure.pop` (all structures except prisons). 18 five-year age groups. Monthly:
the group totals are rescaled toward the structure total — growth arrives as migrants (60% aged
20–39, 25% children, 15% older); shrinkage leaves proportionally. Yearly: everyone ages one year
(1/5 of each group moves up), births = `0.012 × residents aged 20–39 × (LE/75)`, deaths in the oldest
groups set by LE. Workforce = residents aged 20–64 × 0.74. Unemployment = `max(0, 1 − jobs/workforce)`.
Life expectancy (45..92): `58 + 22·health coverage − 10·avgPollution/255 + 4·culture + ordinance
health modifier`, approached at 5% per month. Education (EQ 0..150): `40 + 70·education coverage +
20·culture`, approached at 2% per month (education moves slowly). EQ ≥ 100 shifts industry to
high-tech (industry slice). Population window: totals, workforce, unemployment, LE, EQ, yearly change
and an age histogram. Status slot `pop`.

## 19. Industry (industry slice)

Eight sectors: Farming & Food, Quarrying & Materials, Heavy Manufacturing, Textiles & Goods,
Petrochemicals, Construction, Electronics, Biotech & Aerospace. Each has a base share, a pollution
weight (0.2..1.6), an EQ affinity and a first year. Monthly the shares drift toward
`base × (1 + affinity × (EQ − 70)/100) × (1 − 0.08 × taxAdjust)` (normalised; sectors before their
first year are 0). `pollutionFactor` = Σ share × weight (≈ 1.2 for an uneducated 1900 city, ≈ 0.5 for
a high-EQ modern one). Per-sector tax adjustment −5..+5 points (`IndustryCommands.SetTax`):
`taxMultiplier = Σ share × (1 + adjust/7)`, `demandModifier = −4 × Σ share × adjust`.
Industry window: a table with name, share bar, jobs, trend arrow and a tax adjustment stepper.

## 20. Neighbours (neighbors slice)

Four neighbours (north, east, south, west) with generated names (two-part original names seeded by
the map seed) and populations starting at 2,000–40,000 and growing 1–3% per year. An edge that is
open sea is "overseas" (linked by a seaport). Links are counted from `TransportQ.edgeLinks()`;
a new link produces a notice naming the neighbour. Demand bonus: `c = min(25, 2·roads + 5·highways +
3·rails)`, `i = min(25, 2·roads + 4·highways + 6·rails + 8 if overseas and a seaport exists)`,
`r = min(10, links)`. Neighbours window: name, population, links per kind, trade bonus.

## 21. Ports (ports slice; category `port`, budget `transit`)

| key | name | year | size | cost | upkeep | pollution | effect |
|---|---|---|---|---|---|---|---|
| ports.seaport | Seaport | 1900 | 4×3 | 3,500 | 40 | 60 | coast placement on salt or fresh water; +6,000 industrial job cap each; 120 jobs; ships |
| ports.airport | Airport | 1930 | 6×4 | 8,000 | 80 | 80 | +8,000 commercial job cap each; 200 jobs; planes; enables air-crash disaster |

Both need power and road access to work. Ships and planes are animated (instanced meshes following
simple paths: ships to the map edge over water, planes taking off along the runway and circling).
**Military base offer**: once residents ≥ 25,000 (and again never) the city is offered a base
(`PortsModels.State.baseOfferPending`, modal with Accept / Decline → `AnswerBaseOffer`). Accepting
places `ports.navalYard` (6×6, coast) if a site exists, else `ports.armyBase` (6×6) on the largest
free flat area: 600 jobs, +6 commercial demand (via a `demandC`-like bonus exposed as
`PortsQ.hasMilitaryBase()`; demand slice adds +6), crime +25 r10, protected from bulldozing.

## 22. Budget (budget slice)

### 22.1 Taxes (monthly, 1/12 of the yearly amount)

Rates 0..20% per class, default 7. Yearly yield: R `residents × rate × 0.05`, C `commercial jobs ×
rate × 0.09`, I `industrial jobs × rate × 0.08 × IndustryQ.taxMultiplier()`, each ×
`(0.7 + avgLandValue/300)`. Booked as `tax.r`, `tax.c`, `tax.i`.

### 22.2 Spending

Structure upkeep monthly: `def.maintenance × funding(def.budget)` for funded departments, 100% for
`power`, `water`, `parks`. Funding sliders 0..120% for police, fire, health, education, transit.
Transport network upkeep is charged by the transport slice.

### 22.3 Ordinances

| key | name | group | monthly ¤ | effect |
|---|---|---|---|---|
| salesLevy | Sales Levy | Finance | + 0.004 × commercial jobs | demandC −6 |
| incomeLevy | Income Levy | Finance | + 0.002 × residents | demandR −6 |
| parkingFees | Parking Fees | Finance | + 0.001 × residents | traffic × 0.95, demandC −2 |
| gamingLicence | Gaming Licence | Finance | + 0.003 × residents | crime × 1.08 |
| watchGroups | Neighbourhood Watch | Safety | − 0.001 × residents | crime × 0.90 |
| volunteerFire | Volunteer Fire Crews | Safety | − 0.0005 × residents | fire × 1.10 |
| freeClinics | Free Clinics | Health | − 0.002 × residents | health × 1.10 |
| healthCampaign | Public Health Campaign | Health | − 0.001 × residents | health × 1.05 |
| literacyDrive | Literacy Drive | Education | − 0.0015 × residents | education × 1.10 |
| youthSports | Youth Sports | Education | − 0.001 × residents | crime × 0.95 |
| tourismAds | Tourism Campaign | Promotion | − 0.002 × residents | demandC +8 |
| businessGrants | Business Grants | Promotion | − 0.002 × residents | demandI +8 |
| beautification | City Beautification | Promotion | − 0.0015 × residents | landValue × 1.05 |
| cleanAir | Clean Air Rules | Environment | − 0.001 × residents | pollution × 0.85, demandI −5 |
| energySaving | Energy Saving Programme | Environment | − 0.001 × residents | powerUse × 0.90 |
| waterSaving | Water Saving Programme | Environment | − 0.0005 × residents | waterUse × 0.90 |
| transitSubsidy | Transit Subsidy | Environment | − 0.002 × residents | traffic × 0.90 |
| nuclearFree | Nuclear-Free Zone | Environment | 0 | nuclear plants cannot be built; demandR +2 |

Modifiers multiply (or add, for demand) across enacted ordinances. Minimum ordinance cost ¤1/month.

### 22.4 Bonds

Each bond is ¤10,000; at most 8 outstanding. Interest (yearly %, charged monthly as `bond.interest`)
is fixed at issue by the credit rating: AAA 4, AA 5, A 6, BBB 8, BB 10, B 12, C 15. Rating from
`debt / max(1, yearly income)`: ≤0.3 AAA, ≤0.6 AA, ≤1 A, ≤1.6 BBB, ≤2.4 BB, ≤3.5 B, else C; a city in
its first two years is rated A. Repaying returns the principal.

### 22.5 Year close, advisors, recall

On the first tick of January the books close (`treasury.closeYear()`), `BudgetEvents.YearClosed`
fires and the client opens the Budget window as a year review unless the `autoBudget` setting is on.
The Budget window (non-blocking, live): tax sliders, funding sliders, ordinance checklist with monthly
effect, bonds (issue / repay), income and expense tables for this year and last year, estimated
monthly net, and one advisor line per department (finance, safety, health, education, transport,
utilities, environment) derived from state (good / ok / bad).
If funds stay below zero for 12 consecutive months the mayor is recalled: `BudgetEvents.Recalled`,
simulation speed set to 0, and a dialog offers Load, New City, or "Accept a bailout" (one-off
¤15,000 grant, `AcceptBailout`, available once per city). Warnings at 3 and 9 months in debt.

## 23. Disasters (disasters slice)

Random occurrence (monthly roll per enabled kind; chance per year × difficulty factor 0.5/1/1.5;
none in the first 3 years or under 1,500 residents):

| kind | name | yearly chance | needs | behaviour |
|---|---|---|---|---|
| fire | Fire | 6% (more when fire coverage is low) | a flammable building | starts on a random structure with low fire coverage |
| flood | Flood | 2% | coast or river | water rises 1–2 levels for 4–8 months over low tiles next to water, then recedes |
| tornado | Tornado | 2% | — | a funnel wanders 30–60 tiles destroying what it touches |
| earthquake | Earthquake | 1% | — | magnitude 5–8: destroys a share of buildings city-wide, starts fires, shakes the camera |
| cyclone | Cyclone | 1.5% | coast | crosses the map from the sea: flood near the coast plus tornado-like damage along its path |
| riot | Riot | 2% (0 unless avg crime > 110 or unemployment > 18%; ×2 in Jun–Aug) | residents | spreads between buildings; police units and coverage quell it |
| meltdown | Reactor Meltdown | 0.5% per nuclear plant | a nuclear plant | destroys the plant, fire, contamination radius 10 that decays over 40 years |
| beamMisfire | Beam Misfire | 0.8% per orbital receiver | an orbital receiver | scorches a line of 12 tiles next to the receiver and starts fires |
| airCrash | Air Crash | 1% | a working airport | a plane goes down on a random tile within 20 tiles of the airport: explosion, fire |
| mossback | Mossback | 0.6% | water on the map | a colossal moss-covered tortoise wades ashore, tramples a path of 20–40 tiles, and returns to the water |

**Fire** (layer `disasters.fire`): a burning tile has intensity 1..255, rises 40/step while fuel
remains (`S_BURNING` on the structure, hp falls; at hp 0 the structure is removed with reason `fire`),
and spreads every step to each 4-neighbour with probability `0.12 × flammability/100 ×
(1 − fire coverage/255 × 0.85)`; trees burn (flammability 60, removed), roads and water stop it.
A dispatched fire unit sets intensity −80/step within 2 tiles; coverage above 200 puts fires out in
about 3 steps. **Riot** (layer `disasters.riot`) spreads like fire among occupied buildings, damages
hp slowly, and is suppressed by police units (radius 3) and police coverage.
**Flood** (layer `disasters.flood`): flooded structures get `S_DISABLED`; each month 15% of them are
destroyed. **Radiation** (layer `disasters.radiation`): nothing grows where it is > 0; land value 0.
**Dispatch** (`Dispatch {unit, tile}`): one unit per working station of that kind
(`ServicesQ.stationCount`); units are shown on the map and return when no disaster is active.
Every disaster notifies with its tile (`kind: 'alert'`), emits `DisastersEvents.Started/Ended`, and
drives client effects: fire and smoke particles, rising translucent water, a spinning funnel mesh,
camera shake (`render.camera.shake`), explosion bursts and sound, Mossback as a procedural model.
The Disasters menu triggers any kind at once (for a targeted kind the player then clicks a tile, or
it picks a sensible site), and toggles each kind and the master switch ("Random disasters").

## 24. Arcologies (arcologies slice; category `arcology`, 4×4, budget `build`)

| key | name | year | residents needed | capacity | cost | upkeep | notes |
|---|---|---|---|---|---|---|---|
| arcologies.beacon | Beacon Commons | 2000 | 30,000 | 8,000 | 60,000 | 150 | 1,500 jobs; a stepped glass ziggurat with a light mast |
| arcologies.verdant | Verdant Spire | 2030 | 50,000 | 12,000 | 90,000 | 180 | land value +25 r10, pollution −30; a terraced garden tower |
| arcologies.ironreach | Ironreach Bastion | 2060 | 80,000 | 18,000 | 120,000 | 220 | 6,000 jobs, pollution 90, crime +20 r8; a buttressed industrial keep |
| arcologies.aurora | Aurora Ring | 2090 | 120,000 | 24,000 | 180,000 | 260 | needs no water; a ring on pylons with a glowing core |

Locked (`structures.setLock`) with "Needs N residents" until the threshold is met (stays unlocked
afterwards). Residents fill toward capacity at up to 5% of capacity per month while residential
demand > 0 and the arcology is powered (and watered, except Aurora); they leave at 5% per month
while unpowered. Power draw `pop × 1.5` kW, water `pop × 0.12`.

## 25. Rewards (rewards slice; category `reward`, cost 0, one of each)

| key | name | residents | size | effect |
|---|---|---|---|---|
| rewards.lodge | Founder's Lodge | 2,000 | 2×2 | land value +20 r8 |
| rewards.hall | Civic Hall | 10,000 | 3×3 | land value +15 r10, crime −15 r10, 150 jobs |
| rewards.monument | Founders' Monument | 30,000 | 1×1 | land value +25 r6 |
| rewards.otterPavilion | Otter Pavilion | 60,000 | 3×3 | a whimsical water garden: land value +30 r10, +4 commercial demand via amenity (counts 15,000 amenity points) |
| rewards.medalPlaza | Skyline Medal Plaza | 100,000 | 2×2 | land value +35 r8 |

Reaching a threshold grants the building: a "good" notice, the lock lifts, and the tool appears
unlocked in Landmarks. Once built it locks again ("Already built"); if destroyed it may be rebuilt.

## 26. Newspaper (newspaper slice)

Three papers rotate monthly: *The Isopolis Ledger*, *Morning Parapet*, *The Daily Culvert*.
An issue (built monthly from simulation state and the month's notices) has 3–5 articles:
headline stories from real state (population milestones, disasters with tile links, budget trouble,
brownouts, traffic, crime, pollution, new neighbours links, unlocks), one opinion column, and one
humorous filler piece from a pool of at least 24 original templates (municipal absurdities: lost
weather vanes, pigeons unionising, a pothole with a fan club…). Opinion poll: shares of citizens
naming each issue their top concern — Taxes, Crime, Pollution, Traffic, Jobs, Housing, Health,
Education — computed from tax rates, average crime/pollution/traffic, unemployment, residential
demand, LE and EQ, normalised to 100%. Mayor approval 0..1 from the same inputs.
Newspaper window: masthead, date, articles (clicking a located story jumps the camera), poll bars.

## 27. Graphs and map (graphs slice)

Monthly samples (ring buffer of 1,200 months): population, residential/commercial/industrial
(residents, commercial jobs, industrial jobs), crime, pollution, land value, traffic (averages), funds,
health (LE), education (EQ). Graphs window: range tabs 1 / 10 / 100 years, a checkbox legend per
series, one line chart (each series normalised to its own range, with the latest value shown).
Map window: a top-down canvas mini map of terrain, water, zones, networks and structures, with a
drop-down for every registered overlay (`client.render.overlays.list()` colour functions), the camera
viewport outline, click or drag to move the camera.

## 28. Query (query slice)

Tool "Inspect" (I): click a tile → `CoreCommands.Inspect` → the `query` window shows title, blurb and
grouped rows; it refreshes monthly while open and highlights the inspected tile. Every slice adds its
own rows through `sim.inspect.add` (zone and stage, power/water state, land value, pollution, crime,
traffic, coverage, plant age and output, …).

## 29. Demo city (demo-city slice)

File ▸ Load demo city replaces the current city with a pre-built one (about 30,000–50,000 residents)
that uses every major system: several plant types, water network, road/highway/rail/subway/bus, all
zone types and densities, every service, parks, a seaport and an airport, a bridge, bonds and
ordinances. It is produced by replaying a build script through commands on a fixed seed and
fast-forwarding the simulation in the worker.
