# Known differences

Isopolis is an original city builder, so it does not aim to match any existing game. This file lists
where the build deviates from the build brief (`docs/isopolis-oneshot-prompt.md`) and from its own
specification.

## Against the brief

- **No recreation of an existing game.** The brief asked for a faithful recreation of a specific commercial game. Isopolis uses its own rules, numbers, names, UI layout and flavour (see `docs/research/SPEC.md`). The genre's systems are all present: zoning, utilities, transport, budget, ordinances, bonds, neighbours, disasters, newspaper, arcologies, rewards.
- **No research phase and no per-topic research files.** With no game to reproduce, `docs/research/` holds the design spec only.
- **No git history.** Nothing was committed during the build: the workflow it ran under forbids commits. The tree is ready to commit.
- **Frame-rate targets are not verified.** The build machine has no GPU; under software WebGL the demo city renders at 3–7 fps at 1366×768. The 60 fps (128×128) and 30 fps (256×256) targets need to be checked on real hardware. Simulation targets are verified: 0.93 ms per tick at 109,000 residents on 128×128, 1.43 ms on 256×256, initial load 0.4 s.
- **Seaport and airport are buildings, not zones**, and the military base arrives only through the offer.
- **Preact is not used**; the UI is plain DOM.

## Against the specification

- **Industry rarely reaches stage 5**: its desirability tops out at 135 (cheap land beside a rail line, highway or seaport) and stage 5 needs 130; without a freight link it stops at stage 4.
- **Tunnels and terrain**: lowering a hillside below a tunnel collapses the tunnel instead of being refused.
- **Subway stations are surface buildings** that must stand on a tube; the demo city's subway has no rail junction.
- **Only one disaster of each kind runs at a time**; a second fire or riot merges into the running one.
- **Flood, cyclone and Mossback need water on the map** and are refused on a landlocked map.
- **The economy is generous late in the game**: a scripted mayor ends the 55-year soak with over a million credits. Early years are tight.
- **Vehicles are decorative**: cars, trains, ships and planes are drawn from traffic and structure state; they are not individual simulated agents.
