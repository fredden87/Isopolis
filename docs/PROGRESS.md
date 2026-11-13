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
