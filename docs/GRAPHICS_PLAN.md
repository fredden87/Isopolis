# Graphics upgrade plan

Three phases, ordered by visual payoff per millisecond. Based on the deep-research report (2026-11-13)
summarised at the end of this file. Status values follow `docs/PLAN.md`: `todo`, `in-progress`, `done`,
`verified`.

The follow-up plan for the models themselves (Blender-built assets) is in `docs/BLENDER_ASSETS_PLAN.md`.

**Ground rules for every phase**

- Stay on `WebGLRenderer` (Three.js r170). The WebGPU decision is in [Not doing](#not-doing-for-now).
- Every effect sits behind the existing `Quality` presets (`low | medium | high`, `src/core/client/settings.ts`)
  and can be switched off. `low` must stay at least as fast as today.
- This devbox renders WebGL in software. Screenshots (`npm run shot`) are valid for checking the look;
  frame times are not. Each phase ends with a profiling pass on real integrated-GPU hardware.
- `npm run check` stays green after each phase. Add before/after screenshots to `docs/screenshots/`.

---

## Phase 1: Post-processing pipeline (ambient occlusion and antialiasing)

The biggest visual win. AO and AA are done together because adding AO forces the AA change.

| # | Step | Files | Status |
|---|---|---|---|
| 1.1 | Always render through the composer. Today `bloom` off falls back to `renderer.render` (`renderer.ts:313`), which would skip AO too. Run the composer whenever any pass is enabled and toggle passes individually. | `src/core/render/renderer.ts` | done |
| 1.2 | Create the renderer with `antialias: false`. Canvas MSAA does nothing once output goes through `EffectComposer` but still costs memory. | `renderer.ts` (`attach`) | done |
| 1.3 | Add `n8ao` and insert `N8AOPass` after `RenderPass`, before bloom. It detects the orthographic camera automatically. | `package.json`, `renderer.ts` | done |
| 1.4 | Map quality to AO settings **once** when quality changes, never per frame, because changing the mode recompiles every AO shader. `low`: AO off. `medium`: `halfRes = true`, `Performance`/`Low` mode, depth-aware upsampling on. `high`: full resolution, `Medium` mode. Tune radius and intensity to the tile scale (1 unit = 1 tile). | `renderer.ts` (`applyQuality`) | done |
| 1.5 | Antialiasing per preset. With AO on, add `SMAAPass` before `OutputPass`, because composer MSAA breaks depth-based AO. With AO off (`low`), use a multisampled composer render target (`samples: 4`) instead. | `renderer.ts` | done |
| 1.6 | Fade AO at night (scale intensity by `1 - uNight * k`) so lit windows aren't darkened, and fade it out in the underground view. | `renderer.ts`, `lighting.ts` | done |
| 1.7 | Optional: add an "Ambient occlusion" settings toggle next to `bloom`, following the same pattern. | `settings.ts`, settings UI | done |
| 1.8 | Verify: unit test that quality maps to the expected pass set; screenshots at day, dusk and night for each preset; iGPU profiling at 1080p with the preset device-pixel-ratio caps. | `render.test.ts`, `docs/screenshots/` | in-progress |

**Acceptance:** buildings visibly sit on the ground (contact shadows at bases and between buildings);
no jagged edges with AO on; `low` frame time unchanged; no shader recompile while playing.

**Risks:** AO halos around tall buildings at a steep isometric angle (tune radius and distance falloff);
SMAA softens thin details such as power lines (compare against MSAA on `low`).

**As built (2026-11-13).** `src/core/render/postfx.ts` holds the whole decision as a pure function
(`planPostFx`), unit tested in `postfx.test.ts`; `RenderCore` only applies the plan and exposes it as
`render.postFx`. Chain: `RenderPass` or `N8AOPass` (N8AO draws the scene itself, so `RenderPass` is switched
off while it runs) -> outlines -> bloom -> tilt-shift -> SMAA -> `GradeOutputPass`. N8AO: radius 1 tile,
falloff 0.45, intensity 2.6, faded by `1 - 0.7 * night` and off in the underground view. Options menu:
"Ambient occlusion" and "Building outlines". `n8ao` imports the pmndrs `postprocessing` package at module
level, so it is a declared dependency although none of its passes are used.
Still open for step 1.8: frame times on an integrated GPU at 1080p. Before and after screenshots of every
preset by day, dusk and night are in `docs/screenshots/graphics/`.

---

## Phase 2: Art direction baked into the geometry

The Dorfromantik approach: get the look from authored colour and baked shading rather than expensive
lighting. Costs nothing at runtime and improves `low` too.

| # | Step | Files | Status |
|---|---|---|---|
| 2.1 | Baked vertex AO in `GeoBuilder`: darken vertices near the ground (height gradient on walls), in inside corners, and under overhangs. Add an `ao` factor to the box and prism helpers so every model gets it automatically. | `src/core/render/geo.ts` | done |
| 2.2 | Edge darkening: a slightly darker roof rim and wall-top band on structures, so silhouettes read without outlines. | `geo.ts`, model builders in `src/features/*/render` | done |
| 2.3 | Baked terrain AO: darken ground at cliff bases and around building footprints, computed per chunk from neighbouring heights. | `src/features/terrain/render/surface.ts` | done |
| 2.4 | Palette pass: collect the hard-coded hex colours across the render folders into one palette module with named roles (roof, wall, road, grass...). Tune for "value first, then hue and saturation", so zones and services stay readable at a glance. | new `src/core/render/palette.ts`, model builders | done |
| 2.5 | Day/night by palette: add a time-of-day colour grade in `OutputPass` or the city material (warm dusk, cool desaturated night) instead of only dimming lights. This lets the sun stay simpler. | `materials.ts`, `lighting.ts` | done |
| 2.6 | Shadow stability: fit the sun shadow camera to the visible ground footprint (today it is a square of `viewRadius * 1.15`) and snap its centre to whole shadow-map texels, which stops shadows shimmering when panning. Re-tune `bias` and `normalBias` afterwards. | `src/core/render/lighting.ts` | done |
| 2.7 | Light, height-based fog or haze at the map edges for depth; very subtle, tinted per time of day. | `lighting.ts`, `materials.ts` | done |
| 2.8 | Verify: screenshots of a dense downtown, an industrial area and the coast at all presets; shadow shimmer check by recording a slow pan. | `docs/screenshots/` | in-progress |

**Acceptance:** `low` (no SSAO) looks clearly better than today; with Phase 1 AO on, baked and screen-space
AO add up without double-darkening (reduce the baked strength on `medium`/`high` if needed); no shadow
shimmer while panning.

**As built (2026-11-13).** Baked occlusion is a separate vertex attribute (`occlusion`), not part of the
colour: the city material darkens by `occlusion * uBakedAo`, and `uBakedAo` is 1 without screen-space AO
and 0.55 with it, which is how the two add up. Models bake against the ground and their own parts; chunk
layers only bake each part towards its own base, to stay inside the rebuild budget. Roof rims and wall-top
bands are extra vertex-colour geometry on structure-sized boxes. The palette lives in
`src/core/render/palette.ts`; the feature render folders hold no hex colours any more. The time-of-day
grade is applied in the final pass from three shared uniforms that `Lighting` writes. The sun shadow camera
is fitted to the on-screen ground footprint, its extents are quantised and its centre is snapped to texels
(`fitShadow`, tested in `lighting.test.ts`).
Still open for step 2.8: the recorded slow pan (the snapping is unit tested, but not judged by eye) and
integrated-GPU frame times.

---

## Phase 3: Stylised polish

Optional effects for `high` (and `medium` where cheap). Each one is independent and can ship on its own.

| # | Step | Files | Status |
|---|---|---|---|
| 3.1 | Outlines with surface IDs: give each building or part a surface ID while `GeoBuilder` generates it, render the IDs in an extra pass, and draw edges where neighbouring pixels differ. This catches coplanar faces that line up from the camera angle, which normal-based outlines miss. Mix in a depth term, weighted more heavily, to catch silhouettes. Keep IDs per-frame unique; the half-float target loses precision past about 2048 IDs, so hash IDs into range or use an 8-bit RGBA encoding. | `geo.ts`, new `src/core/render/outlines.ts`, `renderer.ts` | done |
| 3.2 | Water upgrade: replace the current water look with animated, thresholded noise bands that blend near and far colours (no textures). Make the existing shoreline foam follow the same wave function: every object touching the water paints a thin stripe at the current wave height in world Y. Inject this through the city material's `onBeforeCompile`. | `surface.ts`, `materials.ts` | done |
| 3.3 | Night bloom tuning: drive the `UnrealBloomPass` threshold and strength from `uNight`, so windows and street lights glow at night without daytime haze. | `renderer.ts` | done |
| 3.4 | Experiments, each kept only if it beats its cost in screenshots and profiling: (a) a colour-grading LUT pass; (b) tilt-shift blur (a screen-space vertical blur band, since an orthographic camera has no natural focal falloff); (c) `MeshStandardMaterial` plus a PMREM environment from the sky colour, compared against Lambert on vertex-coloured geometry. | spike branches | in-progress |
| 3.5 | Verify: before/after screenshot gallery for the README; final iGPU profiling of all three presets. | `docs/screenshots/`, `README.md` | in-progress |

**Acceptance:** outlines are stable while panning and zooming (no crawling); water reads as water at
every zoom level; every kept effect has a measured cost on iGPU hardware.

**As built (2026-11-13).** Outlines run on `high` only (they cost one more scene draw into an 8-bit id
buffer). Ids come from `GeoBuilder` (`surfaceId` attribute, one per building part), are salted per object
and per instance and hashed to 24 bits; the depth term is a second derivative, so flat ground stays clean.
Water and other transparent surfaces are left out of the id buffer. The sea paints its foam line through
the city material at `uSeaY` plus the shared wave function; lakes above sea level keep foam strips.
Step 3.4: the three experiments are built but **off by default**, because the keep-or-drop decision needs
the measurements this plan asks for: "Tilt-shift blur (experimental)" and "Film colour grade
(experimental)" in the Options menu, and `?shading=standard` for the PBR material with a PMREM sky.
Still open for steps 3.4 and 3.5: integrated-GPU profiling of all three presets and of each experiment,
then keeping or removing the experiments.

---

## Not doing (for now)

- **WebGPURenderer and TSL.** Still experimental, not always faster, and it would mean rewriting the
  `onBeforeCompile` material extensions (night glow, overlay tint) in TSL and replacing the whole
  `EffectComposer` chain. Revisit when it is out of experimental status.
- **Cascaded shadow maps.** They suit perspective cameras over large terrain; an orthographic view has
  nearly uniform depth, so the single fitted shadow map in step 2.6 is enough.
- **Switching to the pmndrs `postprocessing` library.** No verified benefit for this pipeline. Reconsider
  only if Phase 1 profiling shows the three/examples composer chain is too expensive.

## Research basis

From the deep-research run on 2026-11-13 (24 of 25 checked claims confirmed). Confidence noted per item.

- N8AO: orthographic support, half resolution about 2–4× faster, depth-aware upsampling about 1 ms,
  hardware AA conflicts with AO (high; [n8ao README](https://github.com/N8python/n8ao)).
- Renderer `antialias` is ignored with post-processing; composer MSAA breaks depth-based AO; use SMAA
  (high; [pmndrs antialiasing wiki](https://github.com/pmndrs/postprocessing/wiki/Antialiasing)).
- Screen-space AO is central to cozy city-builder looks (medium;
  [80.lv](https://80.lv/articles/screen-space-ambient-occlusion-test-for-upcoming-cozy-city-builder)).
- Dorfromantik: palette-driven vertex colours, baked outlines and AO, one sun, subtle fog (medium;
  [80.lv](https://80.lv/articles/how-dorfromantik-expands-its-cozy-world-through-minimalist-design)).
- Surface-ID outlines (medium; [Omar Shehata](https://omar-shehata.medium.com/better-outline-rendering-using-surface-ids-with-webgl-e13cdab1fd94),
  [Maxime Heckel](https://blog.maximeheckel.com/posts/moebius-style-post-processing)).
- Noise-band water with a world-Y foam stripe (low; [Codrops](https://tympanus.net/codrops/2025/03/04/creating-stylized-water-effects-with-react-three-fiber/)).
- WebGPU still experimental; `onBeforeCompile` and `EffectComposer` unsupported (high;
  [three.js manual](https://threejs.org/manual/en/webgpurenderer.html)).
- Not verified by the research: colour-grading LUTs, tilt-shift, PBR versus Lambert, sky models and
  integrated-GPU frame costs. That is why those are experiments in step 3.4 rather than commitments,
  and why every phase ends with real-hardware profiling.
