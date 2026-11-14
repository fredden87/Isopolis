"""Lot dressing (plan step 3.6): what stands on the lot around a zone building.

Names are zoning/lot_<class>_<span>_<tier>: 3 classes x 3 building spans (1, 2 or 3 tiles) x 3
wealth tiers = 27 sets. The view adds one beside every crafted building, so the same building
mesh looks poor, ordinary or rich. A set only uses the strip of the lot that every building of
its class and span leaves free on the street side (+Z), plus the two front corners; `STRIP` holds
the measured limits (the deepest building front per class and span, plus a margin).
Homes get fences, hedges, paths, trees and flower beds; shops get paving, planters, lamps and
parked cars; industry gets fences, crates, drums and lorries.
"""
from isokit import kit, register

#: Where the free street-side strip begins (z), by class and span.
STRIP = {
    'r': {1: 0.33, 2: 0.84, 3: 1.23},
    'c': {1: 0.4, 2: 0.85, 3: 1.15},
    'i': {1: 0.45, 2: 0.91, 3: 1.36},
}
EDGE = 0.03
CARS = ('VEHICLES.cars.1', 'VEHICLES.cars.2', 'VEHICLES.cars.3', 'VEHICLES.cars.0', 'VEHICLES.cars.5', 'VEHICLES.cars.4')


def _row(x0, x1, step):
    n = max(1, round((x1 - x0) / step))
    return [x0 + (k + 0.5) * (x1 - x0) / n for k in range(n)]


def residential(m, span, tier):
    half = span / 2 - EDGE
    z0 = STRIP['r'][span]
    z1 = half
    mid = (z0 + z1) / 2
    gate = 0.0 if span == 1 else -span * 0.12
    # The front boundary: a board fence (poor), a clipped hedge (ordinary and rich), with a gate gap.
    if tier == 0:
        for (xa, xb) in ((-half, gate - 0.07), (gate + 0.07, half)):
            kit.fence(m, xa, z1 - 0.012, xb, z1 - 0.012, 'MATERIAL.wood', h=0.05, t=0.012, y=0, keep=True)
        m.flat(gate - 0.05, 0, z0, 0.1, z1 - z0, 'NATURE.dirt')
        m.box(half - 0.1, 0, z0 + 0.01, 0.045, 0.06, 0.045, 'MATERIAL.steelDark', band=False, detail=True)
        # Poor is not bare: a scrubby tree or two and a worn patch.
        for k, x in enumerate(_row(-half + 0.08, half - 0.08, 0.7)):
            if abs(x - gate) < 0.14:
                x += 0.22
            size = 0.6 + (0.2 if span > 1 else 0.0)
            kit.tree(m, max(-half + 0.15 * size, min(half - 0.15 * size, x)), min(mid, z1 - 0.15 * size), size, 'round' if k % 2 == 0 else 'cone', leaf='NATURE.hedge', y=0, seed=span * 7 + k)
        m.flat(-half + 0.04, 0, z0 + 0.01, 0.24, z1 - z0 - 0.05, 'NATURE.dirt', detail=True)
    else:
        for (xa, xb) in ((-half, gate - 0.08), (gate + 0.08, half)):
            m.box(xa, 0, z1 - 0.05, xb - xa, 0.05 + 0.01 * tier, 0.05, 'NATURE.hedge', band=False, keep=True, surface='none')
        m.flat(gate - 0.05, 0, z0, 0.1, z1 - z0, 'NATURE.path')
    if tier >= 1:
        xs = _row(-half + 0.06, half - 0.06, 0.5 if tier == 1 else 0.34)
        for k, x in enumerate(xs):
            if abs(x - gate) < 0.12:
                continue
            kind = 'round' if (k + span) % 3 else 'cone'
            size = 0.62 + 0.14 * tier + (0.25 if span > 1 else 0.0)
            # The crown must stay inside the lot: keep the trunk a crown radius from the edge.
            kit.tree(m, max(-half + 0.15 * size, min(half - 0.15 * size, x)), min(z0 + (z1 - z0) * 0.42, z1 - 0.15 * size), size, kind,
                     leaf=('NATURE.leafLight' if k % 2 else 'NATURE.leaf'), y=0, seed=span * 10 + tier * 3 + k)
    if tier == 2:
        beds = _row(-half + 0.1, half - 0.1, 0.42)
        for k, x in enumerate(beds):
            if abs(x - gate) < 0.14:
                continue
            kit.flowerbed(m, x - 0.07, z0 + 0.01, 0.14, 0.05, colours=(f'NATURE.flowers.{k % 4}', f'NATURE.flowers.{(k + 2) % 4}'), y=0)
        kit.lamp(m, gate + 0.11, z1 - 0.09, h=0.22, y=0)
        if span >= 2:
            kit.bench(m, half - 0.24, z0 + 0.06, 'x', y=0)
            # A small pool in the corner.
            m.box(-half + 0.02, 0, z0 + 0.01, 0.3, 0.012, z1 - z0 - 0.09, 'ZONES.poolEdge', band=False, detail=True)
            m.flat(-half + 0.04, 0.012, z0 + 0.03, 0.26, z1 - z0 - 0.13, 'ZONES.pool')
    if span >= 2:
        m.flat(half - 0.5, 0, z0, 0.44, z1 - z0 - 0.06, 'MATERIAL.asphaltWorn' if tier else 'NATURE.dirt')
        kit.car(m, half - 0.28, mid - 0.03, CARS[(span + tier) % 6] if tier else 'VEHICLES.parked.2', 'x', y=0)
        if span == 3 and tier:
            kit.car(m, half - 0.28 - 0.62, mid - 0.03, CARS[(span + tier + 2) % 6], 'x', y=0)


def commercial(m, span, tier):
    half = span / 2 - EDGE
    z0 = STRIP['c'][span]
    z1 = half
    mid = (z0 + z1) / 2
    paving = ('MATERIAL.concrete', 'MATERIAL.concreteLight', 'PARKS.tileLight')[tier]
    m.flat(-half, 0, z0, 2 * half, z1 - z0, paving)
    if tier == 2:
        for k, x in enumerate(_row(-half, half, 0.24)):
            if k % 2 == 0:
                m.flat(x - 0.06, 0.001, z0, 0.12, z1 - z0, 'PARKS.tile', detail=True)
    # Kerb bollards (poor) or planters with shrubs and trees (ordinary and rich).
    for k, x in enumerate(_row(-half + 0.05, half - 0.05, 0.3 if span == 1 else 0.44)):
        if tier == 0:
            m.box(x - 0.012, 0, z1 - 0.04, 0.024, 0.05, 0.024, 'MATERIAL.iron', band=False, detail=True)
        elif k % 2 == 0:
            m.box(x - 0.05, 0, z1 - 0.1, 0.1, 0.035, 0.08, 'MATERIAL.stoneGrey', band=False, keep=(span > 1), surface='none')
            if tier == 2 and span > 1:
                kit.tree(m, x, z1 - 0.06, 0.6, 'round', leaf='NATURE.leafLight', y=0.03, seed=k)
            else:
                kit.shrub(m, x, z1 - 0.06, 0.9, y=0.045, seed=k)
    kit.lamp(m, half - 0.06, z0 + 0.03, h=0.26, y=0)
    if tier >= 1 and span > 1:
        kit.lamp(m, -half + 0.06, z0 + 0.03, h=0.26, y=0)
    m.box(-half + 0.1, 0, z0 + 0.01, 0.04, 0.055, 0.04, 'MATERIAL.steelDark', band=False, detail=True)
    if tier == 2:
        kit.bench(m, 0.0, z0 + 0.03, 'x', y=0)
    # Parked cars in front of the larger buildings.
    if span >= 2:
        n = (1, 2, 3)[tier] if span == 2 else (2, 3, 4)[tier]
        for k in range(n):
            kit.car(m, -half + 0.26 + k * 0.4, mid, CARS[(k + span + tier) % 6], 'x', y=0)
    elif tier >= 1 and z1 - z0 > 0.1:
        m.box(-half + 0.2, 0, z0 + 0.012, 0.012, 0.04, 0.05, 'MATERIAL.steelLight', band=False, detail=True)


def industrial(m, span, tier):
    half = span / 2 - EDGE
    z0 = STRIP['i'][span]
    z1 = half
    # A fence along the street with a gate opening; the rich yard has a painted steel fence.
    gate = span * 0.18
    fence = ('MATERIAL.steelDark', 'MATERIAL.steel', 'MATERIAL.steelLight')[tier]
    for (xa, xb) in ((-half, gate - 0.14), (gate + 0.14, half)):
        kit.fence(m, xa, z1 - 0.01, xb, z1 - 0.01, fence, h=0.06 + 0.01 * tier, t=0.01, y=0, keep=True)
    for sx in (-1, 1):
        m.box(gate + sx * 0.14 - 0.012, 0, z1 - 0.022, 0.024, 0.09, 0.024, 'MATERIAL.caution' if tier else 'MATERIAL.iron', band=False, detail=True)
    depth = z1 - z0 - 0.03
    if depth < 0.03:
        return
    # Yard goods in the strip: drums, crates and pallets.
    xs = _row(-half + 0.05, gate - 0.2, 0.16)
    for k, x in enumerate(xs[: 2 + span * 2]):
        if tier == 0 or k % 3 == 0:
            m.cyl(x, 0, z0 + depth * 0.5, 0.028, 0.06, 'ZONES.industrial.stackRust' if tier == 0 else 'ZONES.industrial.crateBlue', segs=5, detail=(k > 0), keep=(k == 0))
        else:
            m.box(x - 0.035, 0, z0 + 0.005, 0.07, 0.06, min(0.07, depth), 'ZONES.industrial.crate' if k % 2 else 'slot.accent', band=False, detail=(k > 1), keep=(k == 1))
    if tier == 2:
        kit.lamp(m, half - 0.05, z0 + 0.02, h=0.3, y=0, glow='GLOW.lens|GLOW.sodium')
        for k in range(span):
            kit.shrub(m, half - 0.12 - k * 0.14, z0 + depth * 0.5, 0.8, y=0.03, seed=k)
    elif tier == 0:
        m.blob(half - 0.14, -0.04, z0 + depth * 0.5, 0.09, 0.05, min(0.06, depth * 0.5), 'RUBBLE.beam', seed=span, keep=True, floor=0.0)


def _register(cls, fn, what, look):
    for span in (1, 2, 3):
        for tier in (0, 1, 2):
            register(
                f'zoning/lot_{cls}_{span}_{tier}', (span, span), 'lot', fn,
                brief=f'{what[tier]} for a {span}-tile {("home", "", "")[0] if cls == "r" else "shop" if cls == "c" else "works"} lot. '
                      f'Silhouette: low things along the street edge only, so every building fits behind them. {look}',
                args={'span': span, 'tier': tier}, source=__file__,
                slots={'accent': 'ZONES.industrial.accents.0'},
            )


_register('r', residential, ('A board fence, a dirt path, a bin and scrubby trees', 'A clipped hedge, a path and garden trees', 'A hedge with flower beds, trees, a lamp and a pool'),
          'Identity: garden greens (NATURE.hedge, NATURE.leaf) and flower colours for the rich tier.')
_register('c', commercial, ('Worn paving with kerb bollards', 'Light paving with planters, a lamp and parked cars', 'A tiled forecourt with trees in planters, lamps and a bench'),
          'Identity: forecourt greys (MATERIAL.concreteLight, PARKS.tile) with car colours.')
_register('i', industrial, ('A dark chain fence, rusty drums and scrap', 'A steel fence with a gate, crates and drums', 'A painted fence with gate posts, tidy pallets, a lamp and shrubs'),
          'Identity: yard steel (MATERIAL.steel) with crate brown and the accent slot.')
