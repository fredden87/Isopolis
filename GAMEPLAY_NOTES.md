# Gameplay notes

How the rules in `docs/research/SPEC.md` behave in practice, with the constants as shipped. Each
slice's `config.ts` holds the numbers; this file explains how they fit together and what was tuned
during integration.

## The growth loop

1. **Demand** (monthly, −100..100 per class, smoothed 35% per month).
   - Residential rises with the jobs-to-workforce ratio (`110 × (J/W − 0.92)`), a pioneer bonus for
     towns under 2,000, a constant **regional pull of +12**, amenity (up to +12), and falls with
     taxes (6 per point above 7%), pollution and crime.
   - Commercial chases a target of 14–24% of residents in jobs; industry chases the remaining
     workforce **plus 6% for exports**. The pull and the export share are what keep a balanced city
     growing instead of settling at zero demand.
   - Caps cut positive demand to a quarter: industry above 7,000 jobs needs a seaport or a rail or
     highway link to a neighbour; commerce above 9,000 jobs needs an airport; housing above 25,000
     residents needs amenity ≥ 0.35 and above 60,000 a stadium.
2. **Zoning growth** visits the whole map once a month. A powered, road-served zoned tile starts a
   stage-1 building with probability `demand/100 × 0.6` (demand > 5). A full building upgrades with
   probability `demand/100 × 0.35` when demand > 6 and its desirability allows:

   | to stage | desirability | also needs |
   |---|---|---|
   | 2 | 55 | — |
   | 3 | 80 | dense zone, water, a free 2×2 |
   | 4 | 105 | water; land value ≥ 70 for housing and commerce |
   | 5 | 130 | water; land value ≥ 95; a free 3×3 |

   Residents per tile by stage: 8, 24, 60, 120, 220 (commerce 6–170 jobs, industry 8–110).
3. **Decay**: three months without power or road access, six dry months at stage 3+, demand below
   −30 or desirability below 20 knock a building down a stage or abandon it; 18 abandoned months
   end in rubble.

A city that only zones light land tops out near 24 residents per tile. Water is what unlocks stage 3,
and parks, coast, services and low pollution are what unlock stages 4 and 5.

## Money

- Yearly property tax at 7%: `residents × 0.35`, `commercial jobs × 0.63`, `industrial jobs × 0.56`
  credits, each multiplied by `0.7 + average land value / 300`. Collected monthly.
- Upkeep: every structure's `maintenance × funding` of its department; road, rail and subway tiles
  cost ¤0.10–0.40 a month. Under 80% transit funding roads crumble.
- A 50,000-resident city earns roughly ¤30,000 a year against ¤15,000–20,000 of upkeep, so the late
  game is comfortable; the first decade is tight (a coal plant is a quarter of the Steady budget).
- Bonds are ¤10,000 each at 4–15% depending on debt over yearly income. Twelve months below zero
  recalls the mayor; one bailout of ¤15,000 is available.

## Utilities

- Power draw: 2 kW per resident, 3 per commercial job, 4 per industrial job. A 50,000-resident city
  needs about 200 MW. Zoned land and buildings conduct; roads do not, so cross them with a line.
- Water draw: 0.15 kL per resident a month, 0.12 per commercial job, 0.25 per industrial job. A pump
  gives 600 kL (1,800 beside fresh water), so about 20 pumps (7 by a river) serve 50,000 residents.
- Plants lose output after 80% of their life and shut down at the end; the ticker warns five years ahead.

## Maps of the city

Land value, pollution and crime are recomputed monthly for every tile. Land value starts at 45 and
gains from elevation, water within 6 tiles, trees, parks and landmarks, service coverage and a
city-centre bonus; pollution, crime and traffic pull it down. Pollution comes from industry (scaled
by stage and the industry mix), plants, ports and traffic, is blurred three times and absorbed by
trees. Crime follows density, unemployment and poor land, and is cut by up to 75% by police coverage.

## Tuning done during integration

| Change | Before | After | Why |
|---|---|---|---|
| Regional pull, export share | none | +12, +6% | demand settled at zero around 12,000 residents |
| Upgrade demand threshold / chance | 15 / 0.25 | 6 / 0.35 | cities sprawled at stage 1 instead of densifying |
| Upgrade desirability | 60 / 90 / 120 / 150 | 55 / 80 / 105 / 130 | stage 4–5 were unreachable (industry's desirability tops out at 135) |
| Land value for stages 4 / 5 | 90 / 140 | 70 / 95 | typical city land value is 50–70 |
| Tax yield factors (R / C / I) | 0.035 / 0.07 / 0.06 | 0.05 / 0.09 / 0.08 | a 10,000-resident city could not afford transit |
| Water draw per resident / C job / I job | 1.0 / 0.8 / 1.5 | 0.15 / 0.12 / 0.25 | 50,000 residents would have needed 130 pumps |

Reference run (`npm run soak`, flat 128×128 map, scripted mayor, no disasters): 35,700 residents
after 10 years, 89,500 after 25, 109,400 after 55; the demo city reaches 40,000 in 12 years.

## Disasters

Random disasters roll monthly per enabled kind (none in the first three years or below 1,500
residents; the difficulty scales the odds by 0.5 / 1 / 1.5). Fire spreads to each neighbour with
`0.12 × flammability × (1 − 0.85 × fire coverage)`; a fire station's coverage usually stops a fire
within a block, and a dispatched crew puts out everything within two tiles. Meltdowns leave
radiation that blocks growth for decades. Every kind can be triggered from the Disasters menu.
