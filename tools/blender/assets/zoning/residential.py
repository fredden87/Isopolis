"""Residential zone buildings: stage 1 to 5, four shapes, three eras (60 models).

Names are zoning/r<stage>_<shape>_<era>. Shape changes the massing, era the architecture
(grammar.py): brick cottages, row houses, tenements and apartment towers with cornices and water
tanks; concrete bungalows, slab blocks with balconies and point towers; glass villas with terraces
and glazed towers with roof gardens. Colours are slots filled from `styleOf`, so wealth tier and
the abandoned look are recolours.
"""
from isokit import facade, kit, register

from .grammar import (BRICK, CONCRETE, FLAT, FLOOR, FRAME, GLASS, ROOF, STEP, STONE, TIMBER, TRIM, WALL, WALL2, WIN,
                      balconies, bay, bay_stack, body, entrance, fire_escape, hat, low_hip, mansard, pitched, podium, roofscape, shed,
                      stair_tower, stoop, timber)
from .style import slots

ERA_NAME = ('brick', 'concrete', 'glass')


# ------------------------------------------------------------------ stage 1: houses (one tile)

def house(m, shape, era):
    wh = 0.27 if era == BRICK else 0.21 if era == CONCRETE else 0.25
    frame = FRAME if era == BRICK else None
    wk = dict(rows=1, role=WIN, frame=frame, fill=0.5 if era == BRICK else 0.6, tall=0.44 if era != GLASS else 0.5, base=0.34 if era != GLASS else 0.28)
    if shape == 0:
        # A single house, ridge along the street.
        b = (-0.29, 0, -0.26, 0.58, wh, 0.42)
        m.box(*b, WALL, covered=True)
        pitched(m, b, era, 'x', steep=(0.14 if era == GLASS else None))
        facade.windows(m, b, 'ns', cols=3, skip=lambda s, r, c: s == 's' and c == 1, **wk)
        facade.windows(m, b, 'ew', cols=2, **wk)
        stoop(m, b, 's', 0.29, era)
        if era == BRICK:
            facade.chimney(m, 0.17, wh, -0.12, 0.3, TRIM, cap=STEP, anchor='chimney')
            m.gable(0, 0.17, 0.2, 0.16, 0.06, 0.1, ROOF, 'z', overhang=0.012, wall=WALL, thick=0.01, detail=True)
            for sx in (-0.07, 0.07):
                m.box(sx - 0.008, 0, 0.235, 0.016, 0.17, 0.016, FRAME, detail=True, surface=False)
            facade.dormer(m, -0.12, 0.33, 0.07, 0.11, 0.07, 0.14, WALL, ROOF, 's')
            for side in 'ew':
                facade.panel(m, (b[0], wh, b[2], b[3], 0.2, b[5]), side, 0.17, 0.25, wh + 0.03, wh + 0.1, WIN, detail=True)
        elif era == CONCRETE:
            # Carport: a flat roof on posts beside the house.
            m.box(0.29, 0.17, -0.2, 0.09, 0.02, 0.36, ROOF, band=False, keep=True)
            m.box(0.36, 0, 0.13, 0.016, 0.17, 0.016, TRIM, band=False, detail=True)
            m.box(0.36, 0, -0.19, 0.016, 0.17, 0.016, TRIM, band=False, detail=True)
            facade.chimney(m, -0.16, wh + 0.03, -0.1, 0.14, TRIM, w=0.07, d=0.07)
        else:
            # Timber cladding on the street side and a terrace deck.
            timber(m, b, 's', 0.0, 0.19)
            m.box(-0.29, 0, 0.16, 0.3, 0.02, 0.1, 'MATERIAL.deck', band=False, detail=True)
    elif shape == 1:
        # An L: the main range with a wing stepping forward.
        a = (-0.33, 0, -0.3, 0.5, wh, 0.3)
        w2 = (0.0, 0, -0.02, 0.26, wh - 0.02, 0.26)
        m.box(*a, WALL, covered=True)
        m.box(*w2, WALL2 if era != GLASS else TIMBER, covered=(era != GLASS), top=FLAT)
        pitched(m, a, era, 'x', flip=True)
        if era != GLASS:
            pitched(m, w2, era, 'z', wall=WALL2)
        else:
            m.box(w2[0] - 0.02, w2[4], w2[2] - 0.02, w2[3] + 0.04, 0.02, w2[5] + 0.04, ROOF, band=False, keep=True)
        facade.windows(m, a, 'nw', cols={'n': 3, 'w': 1}, **wk)
        facade.windows(m, a, 's', cols=3, skip=lambda s, r, c: c == 2, **wk)
        facade.windows(m, w2, 'se', cols=1, **wk)
        stoop(m, a, 's', 0.25, era)
        if era == BRICK:
            facade.chimney(m, -0.22, wh, -0.22, 0.28, TRIM, cap=STEP, anchor='chimney')
            bay(m, a, 's', 0.1, era, width=0.12)
        elif era == CONCRETE:
            m.box(-0.33, 0, 0.0, 0.3, 0.012, 0.2, STEP, band=False, detail=True)
        else:
            kit.solar_rows(m, -0.28, wh + 0.07, -0.26, 0.4, 0.14, rows=1)
    elif shape == 2:
        # A square house under a pyramid roof (a butterfly of two sheds in the glass era).
        s = 0.46
        b = (-s / 2, 0, -s / 2 - 0.04, s, wh + 0.02, s)
        m.box(*b, WALL, covered=True)
        if era == GLASS:
            shed(m, (b[0], 0, b[2], s / 2, wh + 0.02, s), 0.1, axis='z', flip=True)
            shed(m, (b[0] + s / 2, 0, b[2], s / 2, wh + 0.02, s), 0.1, axis='z', wall=TIMBER)
            timber(m, b, 'e')
        else:
            pitched(m, b, era, hip=True, steep=(0.22 if era == BRICK else 0.12))
        facade.windows(m, b, 'nesw', cols=2, skip=lambda sd, r, c: sd == 's' and c == 0, **wk)
        stoop(m, b, 's', 0.13, era)
        if era == BRICK:
            facade.dormer(m, 0.0, wh + 0.08, 0.02, 0.12, 0.07, 0.16, WALL, ROOF, 's')
            facade.chimney(m, 0.14, wh + 0.02, -0.18, 0.24, TRIM, cap=STEP, anchor='chimney')
            bay(m, b, 'e', 0.23, era, width=0.14)
        elif era == CONCRETE:
            m.box(-0.23, 0, 0.19, 0.46, 0.012, 0.08, STEP, band=False, detail=True)
            facade.chimney(m, 0.1, wh + 0.06, -0.14, 0.12, TRIM, w=0.07, d=0.07)
    else:
        # A semi-detached pair, each half with its own gable to the street.
        for k, (x, wall) in enumerate(((-0.255, WALL), (0.005, WALL2))):
            b = (x, 0, -0.26, 0.25, wh + 0.03, 0.42)
            m.box(*b, wall, covered=True)
            if era == GLASS:
                shed(m, (b[0], 0, b[2], b[3], b[4] + (0.05 if k else 0.0), b[5]), 0.1, axis='x', wall=wall, overhang=0.03)
            else:
                pitched(m, b, era, 'z', wall=wall)
            facade.windows(m, b, 'ns', cols=2, skip=lambda sd, r, c, k=k: sd == 's' and c == (1 if k == 0 else 0), **wk)
            facade.windows(m, b, 'w' if k == 0 else 'e', cols=2, **wk)
            stoop(m, b, 's', 0.19 if k == 0 else 0.06, era, width=0.07)
            if era == BRICK:
                facade.panel(m, (b[0], wh + 0.03, b[2], b[3], 0.2, b[5]), 's', 0.085, 0.165, wh + 0.06, wh + 0.14, WIN, detail=True)
        if era == BRICK:
            facade.chimney(m, 0.0, wh + 0.03, -0.1, 0.34, TRIM, cap=STEP, w=0.09, anchor='chimney')
        elif era == CONCRETE:
            m.box(-0.012, 0, 0.16, 0.024, 0.14, 0.1, TRIM, band=False, detail=True)


# ------------------------------------------------------------------ stage 2: row houses and small blocks (one tile)

def townhouse(m, shape, era):
    if shape == 0:
        # Three narrow row houses, the middle one in the second wall colour; every house has its
        # own roof: gables to the street, or mono-pitch roofs leaning alternate ways.
        for k in range(3):
            b = (-0.39 + k * 0.26, 0, -0.3, 0.26, 0.46 + (0.03 if k == 1 else 0), 0.5)
            wall = WALL2 if k == 1 else WALL
            m.box(*b, wall, covered=True)
            if era == BRICK:
                pitched(m, b, era, 'z', wall=wall, steep=0.16)
                facade.windows(m, b, 'ns', rows=3, cols=2, role=WIN, frame=FRAME, fill=0.42, tall=0.56, base=0.24, skip=lambda s, r, c: s == 's' and r == 0)
                bay(m, b, 's', 0.08, era, wall=wall, width=0.1)
            else:
                if era == CONCRETE:
                    pitched(m, b, era, 'x', wall=wall, steep=0.1)
                else:
                    shed(m, b, 0.12, axis='x', wall=wall, overhang=0.025)
                facade.windows(m, b, 'ns', rows=3, cols=2, role=WIN, fill=0.56, tall=0.5, base=0.26, skip=lambda s, r, c: s == 's' and r == 0 and c == 1)
                balconies(m, b, era, 's', [0.5], rows=3, width=0.2)
            stoop(m, b, 's', 0.19, era, width=0.07)
        facade.windows(m, (-0.39, 0, -0.3, 0.78, 0.46, 0.5), 'ew', rows=3, cols=2, role=WIN, fill=0.4, tall=0.5)
    elif shape == 1:
        # Two taller houses: ridge along the street with dormers, or low hipped roofs.
        for k in range(2):
            b = (-0.37 + k * 0.37, 0, -0.3, 0.37, 0.56, 0.5)
            wall = WALL2 if k else WALL
            m.box(*b, wall, covered=True)
            if era == BRICK:
                pitched(m, b, era, 'x', wall=wall, steep=0.17)
                facade.windows(m, b, 'ns', rows=3, cols=2, role=WIN, frame=FRAME, fill=0.44, tall=0.56, base=0.24, skip=lambda s, r, c, k=k: s == 's' and r == 0 and c == k)
                facade.dormer(m, b[0] + 0.185, 0.61, 0.02, 0.11, 0.07, 0.14, wall, ROOF, 's')
                facade.band(m, b, FLOOR + 0.01, 0.025, STONE, out=0.012, sides='s', detail=True)
            else:
                if era == CONCRETE:
                    low_hip(m, b, rise=0.12)
                else:
                    shed(m, b, 0.13, axis='z', flip=(k == 0), wall=wall)
                facade.windows(m, b, 'ns', rows=3, cols=2, role=WIN, fill=0.56, tall=0.5, base=0.26, skip=lambda s, r, c, k=k: s == 's' and r == 0 and c == k)
                balconies(m, b, era, 's', [0.3 if k else 0.7], rows=3, width=0.2)
            stoop(m, b, 's', 0.1 if k == 0 else 0.27, era, width=0.07)
            facade.windows(m, b, 'w' if k == 0 else 'e', rows=3, cols=2, role=WIN, fill=0.42, tall=0.52)
        if era == BRICK:
            facade.chimney(m, 0.0, 0.56, -0.2, 0.3, TRIM, cap=STEP, w=0.09)
    elif shape == 2:
        # A small walk-up block: the one flat roof of the group, with something on it.
        b = (-0.36, 0, -0.34, 0.72, 0.62, 0.58)
        top = body(m, b, era, skip=lambda s, r, c: s == 's' and r == 0 and c == 1)
        stoop(m, b, 's', 0.27, era, width=0.09)
        if era == BRICK:
            fire_escape(m, b, 'e', 0.3, 3)
            kit.water_tank(m, 0.18, top - 0.03, -0.14, 0.9)
            kit.stair_head(m, -0.26, top - 0.03, -0.1, WALL + '*0.9', top=FLAT, w=0.1, d=0.12, h=0.09)
        elif era == CONCRETE:
            balconies(m, b, era, 's', [0.14, 0.86], width=0.18)
            stair_tower(m, (-0.36, 0.62, -0.34, 0.2, 0.14, 0.24), era)
            kit.roof_units(m, 0.0, top - 0.035, -0.28, 0.3, 0.45, 2, n=2)
        else:
            roofscape(m, era, -0.33, top, -0.31, 0.66, 0.52, 3)
            balconies(m, b, era, 's', [0.14, 0.86], width=0.2)
            timber(m, b, 'w')
    else:
        # A broad two-storey house with a hipped roof and a porch across the front.
        b = (-0.37, 0, -0.33, 0.74, 0.42, 0.5)
        m.box(*b, WALL, covered=True)
        if era == GLASS:
            shed(m, b, 0.16, axis='x', flip=True)
            timber(m, b, 's', 0.0, 0.26)
        else:
            pitched(m, b, era, hip=True, steep=(0.24 if era == BRICK else 0.13))
        facade.windows(m, b, 'nesw', rows=2, role=WIN, frame=(FRAME if era == BRICK else None), fill=0.46 if era == BRICK else 0.58, tall=0.5, base=0.28, pitch=0.24,
                       skip=lambda s, r, c: s == 's' and r == 0)
        # Porch: a lean-to on posts.
        m.box(-0.22, 0, 0.17, 0.44, 0.02, 0.07, STEP, band=False, detail=True)
        m.slab((-0.24, 0.15, 0.25), (0.24, 0.15, 0.25), (0.24, 0.19, 0.17), (-0.24, 0.19, 0.17), ROOF if era != GLASS else TIMBER, 0.014, keep=True)
        for sx in (-0.21, 0.0, 0.2):
            m.box(sx, 0.02, 0.225, 0.014, 0.13, 0.014, FRAME, band=False, detail=True, surface=False)
        if era == BRICK:
            facade.chimney(m, 0.22, 0.42, -0.14, 0.32, TRIM, cap=STEP)
        stoop(m, b, 's', 0.37, era)


# ------------------------------------------------------------------ stage 3: apartment houses (2 x 2)

def apartments(m, shape, era):
    if shape == 0:
        # A long slab under one big roof: a gable with a cross gable (brick), a low hip with a
        # stair tower (concrete), a mono-pitch roof with solar panels (glass).
        b = (-0.8, 0, -0.5, 1.6, 0.85, 0.72)
        body(m, b, era, covered=True, skip=lambda s, r, c: s == 's' and r == 0 and c in (3, 4))
        if era == BRICK:
            m.gable(0, 0.85, -0.14, 1.6, 0.3, 0.72, ROOF, 'x', overhang=0.05, wall=WALL)
            cb = (-0.26, 0, 0.22, 0.52, 0.85, 0.07)
            m.box(*cb, WALL2, covered=True, band=False)
            m.gable(0, 0.85, 0.02, 0.52, 0.22, 0.54, ROOF, 'z', overhang=0.03, wall=WALL2)
            facade.windows(m, cb, 's', rows=5, cols=2, role=WIN, frame=FRAME, fill=0.44, tall=0.56, base=0.24, first=1)
            stoop(m, cb, 's', 0.26, era, width=0.12)
            fire_escape(m, b, 'w', 0.36, 4)
            for cx in (-0.55, 0.55):
                facade.chimney(m, cx, 0.95, -0.2, 0.3, TRIM, cap=STEP, w=0.09, d=0.09)
        elif era == CONCRETE:
            low_hip(m, b, rise=0.18, ridge=0.9)
            stair_tower(m, (-0.14, 0, 0.16, 0.28, 1.1, 0.12), era)
            balconies(m, b, era, 's', [0.12, 0.3, 0.7, 0.88], width=0.2)
            stoop(m, (-0.14, 0, 0.16, 0.28, 1.1, 0.12), 's', 0.14, era, width=0.12)
        else:
            shed(m, b, 0.22, axis='x', flip=True, overhang=0.06)
            balconies(m, b, era, 's', [0.12, 0.37, 0.63, 0.88], width=0.22)
            timber(m, b, 'e')
            stoop(m, b, 's', 0.8, era, width=0.12)
    elif shape == 1:
        # A U around a courtyard open to the street.
        h = 0.72 if era != GLASS else 0.8
        bar = (-0.8, 0, -0.84, 1.6, h, 0.46)
        left = (-0.8, 0, -0.38, 0.46, h - (0.0 if era == BRICK else FLOOR), 0.96)
        right = (0.34, 0, -0.38, 0.46, h - (0.0 if era == BRICK else FLOOR), 0.96)
        for b, ax, wall in ((bar, 'x', WALL), (left, 'z', WALL if era == BRICK else WALL2), (right, 'z', WALL if era == BRICK else WALL2)):
            body(m, b, era, wall=wall, covered=True)
            if era == BRICK:
                m.gable(b[0] + b[3] / 2, b[4], b[2] + b[5] / 2, b[3], 0.22, b[5], ROOF, ax, overhang=0.04, wall=wall)
            elif era == CONCRETE:
                low_hip(m, b, rise=0.14)
            else:
                shed(m, b, 0.14, axis=('x' if ax == 'x' else 'z'), flip=(b is right), wall=wall)
            if b is not bar and era != BRICK:
                balconies(m, b, era, 's', [0.5], width=0.26)
        if era == BRICK:
            facade.chimney(m, -0.5, h + 0.04, -0.7, 0.3, TRIM, cap=STEP)
            facade.chimney(m, 0.5, h + 0.04, -0.7, 0.3, TRIM, cap=STEP)
        else:
            stair_tower(m, (-0.34, 0, -0.84, 0.3, h + 0.26, 0.3), era)
        m.flat(-0.32, 0, -0.36, 0.64, 0.92, 'NATURE.lawn')
        kit.tree(m, 0.0, 0.1, 1.2, 'round', y=0, seed=1)
        stoop(m, bar, 's', 0.8, era, width=0.12)
    elif shape == 2:
        # Two parallel bars of different height: the back one under a mansard or a big roof.
        back = (-0.8, 0, -0.84, 1.6, 0.85, 0.5)
        front = (-0.8, 0, 0.08, 1.6, 0.68, 0.5)
        body(m, back, era, covered=True)
        t1 = body(m, front, era, wall=WALL2, skip=lambda s, r, c: s == 's' and r == 0 and c == 3)
        m.box(-0.12, 0, -0.34, 0.24, 0.5, 0.42, TRIM, top=FLAT, band=False)
        stoop(m, front, 's', 0.8, era, width=0.13)
        if era == BRICK:
            mansard(m, back, rise=0.22)
            facade.chimney(m, 0.5, 1.05, -0.6, 0.2, TRIM, cap=STEP, w=0.09, d=0.09)
            fire_escape(m, front, 'e', 0.25, 3)
            roofscape(m, era, -0.76, t1 - 0.03, 0.12, 1.5, 0.42, 4)
        elif era == CONCRETE:
            low_hip(m, back, rise=0.16)
            balconies(m, front, era, 's', [0.14, 0.38, 0.62, 0.86], width=0.2)
            roofscape(m, era, -0.76, t1 - 0.035, 0.12, 1.52, 0.42, 6)
        else:
            shed(m, back, 0.2, axis='x', overhang=0.05)
            balconies(m, front, era, 's', [0.14, 0.38, 0.62, 0.86], width=0.22)
            roofscape(m, era, -0.76, t1, 0.12, 1.52, 0.42, 6)
    else:
        # A stepped block: a broad base, a smaller upper house under its own roof, a roof terrace.
        base = (-0.8, 0, -0.84, 1.5, 0.52, 1.4)
        up = (-0.8, 0.52, -0.84, 1.0, 0.46, 1.0)
        t0 = body(m, base, era, skip=lambda s, r, c: s == 's' and r == 0 and c == 3)
        body(m, up, era, wall=WALL2, covered=True, base=False)
        stoop(m, base, 's', 0.82, era, width=0.13)
        ty = t0 if era == GLASS else t0 - 0.03
        m.box(0.24, ty, -0.8, 0.42, 0.02, 1.3, 'ZONES.roofGarden', band=False, keep=True)
        for k in range(3):
            kit.tree(m, 0.44, -0.6 + k * 0.5, 0.7, 'round', y=ty + 0.02, seed=k)
        if era == BRICK:
            m.hip(-0.3, 0.98, -0.34, 1.08, 0.26, 1.08, ROOF, ridge=0, keep=True)
            facade.chimney(m, -0.3, 1.1, -0.34, 0.24, TRIM, cap=STEP, w=0.1, d=0.1)
            fire_escape(m, base, 'e', 0.5, 3)
        elif era == CONCRETE:
            low_hip(m, up, rise=0.15)
            balconies(m, up, era, 's', [0.3, 0.7], width=0.24, first=0)
        else:
            shed(m, up, 0.18, axis='z', overhang=0.05, wall=WALL2)
            balconies(m, up, era, 's', [0.3, 0.7], width=0.24, first=0)


# ------------------------------------------------------------------ stage 4: mid-rise towers (2 x 2)

def tower_top(m, era, box, seed, big=True):
    """The top of a residential tower: a mansard with chimneys (brick), a floating roof slab over a
    plant floor (concrete), a mono-pitch crown with a roof garden under it (glass)."""
    x, y, z, w, h, d = box
    top = y + h
    if era == BRICK:
        facade.cornice(m, (x, y, z, w, h, d), STONE, out=0.05, t=0.05, top=FLAT)
        t = mansard(m, (x, y + 0.05, z, w, h, d), rise=0.36, inset=min(w, d) * 0.2)
        facade.chimney(m, x + w * 0.25, t, z + d * 0.5, 0.16, TRIM, cap=STEP, w=0.09, d=0.09)
        kit.water_tank(m, x + w * 0.68, t, z + d * 0.5, 1.1 if big else 0.9)
        return t
    if era == CONCRETE:
        t = hat(m, x + w / 2, top, z + d / 2, w * 0.9, d * 0.9, lift=0.1)
        kit.antenna(m, x + w * 0.7, t, z + d * 0.6, 0.4)
        return t
    return shed(m, (x + w * 0.1, y, z + d * 0.1, w * 0.8, h + 0.06, d * 0.8), 0.24, axis='x', flip=(seed % 2 == 0), overhang=0.05, wall=TIMBER)


def midrise(m, shape, era):
    if shape == 0:
        # A slab tower.
        b = (-0.65, 0, -0.5, 1.3, 2.2, 0.8)
        body(m, b, era, tall=True, ground=FLOOR * 1.4, crown=(era != BRICK), covered=(era == BRICK))
        facade.shopfront(m, (b[0], 0, b[2], b[3], FLOOR * 1.4, b[5]), 's', glass=WIN, height=0.17, margin=0.06, door_at=2)
        if era == BRICK:
            for u in (0.0, 1.3 - 0.06):
                facade.relief(m, b, 's', u, u + 0.06, 0, 2.2, 0.02, WALL2, detail=True, surface=False, band=False)
                facade.relief(m, b, 'n', u, u + 0.06, 0, 2.2, 0.02, WALL2, detail=True, surface=False, band=False)
            facade.band(m, b, 1.86, 0.035, STONE, out=0.016, detail=True)
        for side in 'ns':
            bay_stack(m, b, side, 0.36, era)
            bay_stack(m, b, side, 0.94, era)
        entrance(m, b, 's', 0.65, era)
        tower_top(m, era, b, 0)
    elif shape == 1:
        # Two towers of unequal height on a shared podium.
        py = podium(m, (-0.85, 0, -0.85, 1.7, 0.26, 1.48), era, shop=False)
        base = 0.26
        ta = (-0.74, base, -0.74, 0.64, 1.9, 0.64)
        tb = (0.1, base, -0.2, 0.64, 1.4, 0.64)
        body(m, ta, era, tall=True, crown=(era != BRICK), covered=(era == BRICK), base=False)
        body(m, tb, era, wall=WALL2, tall=True, crown=(era != BRICK), covered=(era == BRICK), base=False)
        bay_stack(m, ta, 's', 0.32, era, width=0.3, y0=base + 0.1)
        bay_stack(m, tb, 'e', 0.32, era, width=0.3, y0=base + 0.1)
        bay_stack(m, tb, 's', 0.32, era, width=0.3, y0=base + 0.1)
        y0 = py if era == GLASS else py - 0.03
        m.box(0.12, y0, -0.8, 0.6, 0.02, 0.5, 'ZONES.roofGarden', band=False, keep=True)
        for k in range(2):
            kit.tree(m, 0.26 + k * 0.3, -0.56, 0.75, 'round', y=y0 + 0.02, seed=k)
        if era == BRICK:
            m.hip(ta[0] + 0.32, base + 1.9, ta[2] + 0.32, 0.72, 0.4, 0.72, ROOF, ridge=0, top=0.16, keep=True)
            m.hip(tb[0] + 0.32, base + 1.4, tb[2] + 0.32, 0.72, 0.4, 0.72, ROOF, ridge=0, top=0.16, keep=True)
        else:
            tower_top(m, era, ta, 1, big=False)
            tower_top(m, era, tb, 2, big=False)
    elif shape == 2:
        # A tower rising from a podium of shops, with a set-back top.
        py = podium(m, (-0.85, 0, -0.85, 1.7, 0.32, 1.48), era, shop=True)
        tw = (-0.5, 0.32, -0.6, 1.0, 1.9, 1.0)
        up = (-0.36, 2.22, -0.46, 0.72, 0.5, 0.72)
        t = body(m, tw, era, tall=True, base=False)
        body(m, up, era, wall=WALL2, tall=True, crown=(era != BRICK), covered=(era == BRICK), base=False)
        ty = t if era == GLASS else t - 0.03
        if era == BRICK:
            for side in 'nesw':
                facade.pilasters(m, tw, side, 4, WALL2, depth=0.02, width=0.05, y1=tw[1] + tw[4] - 0.2, ends=True)
        else:
            m.ring(-0.46, ty, -0.56, 0.92, 0.02, 0.92, 0.06, 'NATURE.hedge', keep=True, surface='none')
        for side in 'nesw':
            bay_stack(m, tw, side, 0.5, era, width=0.36, y0=0.42)
        tower_top(m, era, up, 3, big=False)
        kit.roof_units(m, 0.55, py if era == GLASS else py - 0.03, -0.8, 0.26, 1.3, 12, n=3)
    else:
        # A cross plan: four wings around a taller core.
        h = 1.9
        a = (-0.75, 0, -0.38, 1.5, h, 0.56)
        b = (-0.28, 0, -0.85, 0.56, h, 1.5)
        core = (-0.3, 0, -0.4, 0.6, h + 0.4, 0.6)
        body(m, a, era, tall=True, skip=lambda s, r, c: s in 'ns' and c in (1, 2, 3))
        body(m, b, era, tall=True, wall=WALL2 if era != BRICK else WALL, skip=lambda s, r, c: s in 'ew' and c in (1, 2, 3), base=False)
        m.box(*core, WALL2 if era == BRICK else WALL, top=FLAT, band=False, keep=True)
        bay_stack(m, a, 'e', 0.28, era, width=0.3)
        bay_stack(m, a, 'w', 0.28, era, width=0.3)
        bay_stack(m, b, 'n', 0.28, era, width=0.3)
        entrance(m, b, 's', 0.28, era)
        if era == BRICK:
            m.hip(0, h + 0.4, -0.1, 0.7, 0.46, 0.7, ROOF, ridge=0, keep=True)
            kit.antenna(m, 0, h + 0.86, -0.1, 0.3)
        elif era == CONCRETE:
            hat(m, 0, h + 0.4, -0.1, 0.8, 0.8, lift=0.08)
            kit.antenna(m, 0.2, h + 0.51, -0.1, 0.4)
        else:
            shed(m, core, 0.22, axis='x', overhang=0.06, wall=TIMBER)
            for (gx, gz) in ((0.5, -0.1), (-0.5, -0.1)):
                m.box(gx - 0.18, h + 0.024, gz - 0.22, 0.36, 0.02, 0.44, 'ZONES.roofGarden', band=False, detail=True)


# ------------------------------------------------------------------ stage 5: high-rises (3 x 3)

def highrise(m, shape, era):
    if shape == 0:
        # A stepped tower: three stages with terraces.
        y = 0.0
        for k, (s, h) in enumerate(((2.2, 1.6), (1.7, 1.6), (1.2, 1.4))):
            b = (-s / 2, y, -s / 2 - 0.1, s, h, s)
            last = k == 2
            top = body(m, b, era, tall=True, wall=(WALL if k != 1 else WALL2), ground=(FLOOR * 1.5 if k == 0 else None), pitch=0.34, base=(k == 0),
                       crown=not (last and era == BRICK), covered=(last and era == BRICK))
            if k == 0:
                for side in 'nesw':
                    facade.shopfront(m, (b[0], 0, b[2], b[3], FLOOR * 1.5, b[5]), side, glass=WIN, height=0.19, margin=0.08)
                entrance(m, b, 's', s / 2, era, width=0.34, height=0.24, depth=0.2)
            for side in 'nesw':
                bay_stack(m, b, side, s / 2, era, width=0.4, y0=(y + 0.3 if k == 0 else y + 0.05))
            if k < 2:
                ty = top if era == GLASS else top - 0.03
                edge = s / 2 - 0.14
                if era != BRICK:
                    m.ring(-edge, ty, -edge - 0.1, 2 * edge, 0.025, 2 * edge, 0.08, 'NATURE.hedge', keep=True, surface='none')
                    for (cx, cz) in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
                        kit.tree(m, cx * (edge - 0.1), cz * (edge - 0.1) - 0.1, 0.9, 'round', y=ty + 0.02, seed=k * 4 + cx + 2 * cz)
                else:
                    for (cx, cz) in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
                        m.boxc(cx * (edge + 0.02), ty, cz * (edge + 0.02) - 0.1, 0.14, 0.16, 0.14, STONE, band=False, keep=True)
            y += h
        if era == BRICK:
            m.hip(0, y, -0.1, 1.28, 0.6, 1.28, ROOF, ridge=0, top=0.3, keep=True)
            kit.antenna(m, 0, y + 0.6, -0.1, 0.5)
        elif era == CONCRETE:
            t = hat(m, 0, top - 0.035, -0.1, 1.1, 1.1, lift=0.12)
            kit.antenna(m, 0.2, t, -0.1, 0.6)
        else:
            shed(m, (-0.5, y - 0.02, -0.6, 1.0, 0.1, 1.0), 0.3, axis='x', overhang=0.06, wall=TIMBER)
    elif shape == 1:
        # A round tower on a podium (an octagonal one in brick).
        import math
        py = podium(m, (-1.2, 0, -1.3, 2.4, 0.35, 2.3), era, shop=True)
        segs = 8 if era == BRICK else 12
        h = 4.1
        r = 0.95
        m.cyl(0, 0.35, -0.15, r, h, WALL, segs=segs, cap=FLAT, keep=True)
        n = 12
        for f in range(n):
            y0 = 0.35 + (f + 0.3) * h / n
            y1 = y0 + (h / n) * 0.44
            for s in range(segs):
                if m.far and s % 2:
                    continue
                am = (s + 1.0) / segs * math.tau
                half = (0.3 if era == BRICK else 0.34) * (2 if m.far else 1) / segs * math.tau
                rr = r * math.cos(math.pi / segs) + 0.006
                p0 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(-half), -0.15 - math.sin(am) * rr - math.cos(am) * rr * math.tan(-half))
                p1 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(half), -0.15 - math.sin(am) * rr - math.cos(am) * rr * math.tan(half))
                m.decal((p0[0], y0, p0[1]), (p1[0], y0, p1[1]), (p1[0], y1, p1[1]), (p0[0], y1, p0[1]), WIN)
        # Warm vertical ribs between the window bays keep the tower residential.
        for s in range(0, segs, 2 if era != BRICK else 1):
            a = (s + 0.5) / segs * math.tau
            m.tube([(math.cos(a) * r, 0.35, -0.15 - math.sin(a) * r), (math.cos(a) * r, 0.35 + h, -0.15 - math.sin(a) * r)], 0.035, WALL2 if era != GLASS else TIMBER, keep=(s % 4 == 0), detail=(s % 4 != 0))
        ty = 0.35 + h
        if era == BRICK:
            # Cream bands every third floor, a cornice and a tall tiled cap.
            for bk in range(1, 4):
                m.cyl(0, 0.35 + bk * h / 4 - 0.03, -0.15, r + 0.02, 0.07, STONE, segs=segs, keep=True, surface=False)
            m.cyl(0, ty, -0.15, r + 0.06, 0.06, STONE, segs=segs, cap=FLAT, keep=True)
            m.cyl(0, ty + 0.06, -0.15, r * 0.86, 0.7, ROOF, segs=segs, rtop=r * 0.2, keep=True)
            kit.antenna(m, 0, ty + 0.76, -0.15, 0.5)
        elif era == CONCRETE:
            # A recessed plant floor under a wide roof disc, with a roof garden ring below it.
            m.cyl(0, ty, -0.15, r * 0.92, 0.03, 'ZONES.roofGarden', segs=segs, keep=True)
            m.cyl(0, ty + 0.03, -0.15, 0.6, 0.2, WALL2, segs=segs, cap=FLAT, keep=True)
            m.cyl(0, ty + 0.23, -0.15, r + 0.06, 0.05, ROOF, segs=segs, cap=ROOF, keep=True)
            kit.antenna(m, 0, ty + 0.28, -0.15, 0.7)
            for bk in range(1, 3):
                m.cyl(0, 0.35 + bk * h / 3 - 0.03, -0.15, r + 0.02, 0.06, ROOF, segs=segs, keep=True, surface=False)
        else:
            m.cyl(0, ty, -0.15, r * 0.9, 0.03, 'ZONES.roofGarden', segs=segs, keep=True)
            for k in range(5):
                a = k / 5 * math.tau
                kit.tree(m, math.cos(a) * 0.55, -0.15 + math.sin(a) * 0.55, 1.0, 'round', y=ty + 0.03, seed=k)
            m.cyl(0, ty, -0.15, 0.28, 0.2, TIMBER, segs=8, cap=ROOF, keep=True)
        kit.roof_units(m, -1.15, py if era == GLASS else py - 0.03, 0.55, 2.2, 0.4, 13, n=4)
    elif shape == 2:
        # Twin towers of unequal height on a podium, joined by a sky bridge.
        py = podium(m, (-1.3, 0, -1.3, 2.6, 0.3, 2.3), era, shop=True)
        ta = (-1.15, 0.3, -1.15, 1.0, 4.0, 1.0)
        tb = (0.15, 0.3, -0.15, 1.0, 3.3, 1.0)
        body(m, ta, era, tall=True, pitch=0.34, crown=(era != BRICK), covered=(era == BRICK), base=False)
        body(m, tb, era, tall=True, wall=WALL2, pitch=0.34, crown=(era != BRICK), covered=(era == BRICK), base=False)
        for side in 'sw':
            bay_stack(m, ta, side, 0.5, era, width=0.4, y0=0.4)
        for side in 'se':
            bay_stack(m, tb, side, 0.5, era, width=0.4, y0=0.4)
        m.box(-0.2, 2.6, -0.5, 0.5, 0.2, 0.3, TRIM if era != GLASS else TIMBER, band=False, keep=True)
        facade.windows(m, (-0.2, 2.6, -0.5, 0.5, 0.2, 0.3), 'ns', rows=1, cols=2, role=WIN, fill=0.8, tall=0.6, base=0.2)
        if era == BRICK:
            m.hip(-0.65, 4.3, -0.65, 1.1, 0.5, 1.1, ROOF, ridge=0, top=0.2, keep=True)
            m.hip(0.65, 3.6, 0.35, 1.1, 0.5, 1.1, ROOF, ridge=0, top=0.2, keep=True)
            kit.antenna(m, -0.65, 4.8, -0.65, 0.4)
        else:
            tower_top(m, era, ta, 4)
            tower_top(m, era, tb, 5)
        y0 = py if era == GLASS else py - 0.03
        m.box(0.2, y0, -1.25, 1.0, 0.02, 0.9, 'ZONES.roofGarden', band=False, keep=True)
        for k in range(3):
            kit.tree(m, 0.4 + k * 0.3, -0.85, 0.9, 'round', y=y0 + 0.02, seed=k)
    else:
        # A tall core with three lower wings.
        core = (-0.5, 0, -0.6, 1.0, 4.2, 1.0)
        wings = ((-1.3, 0, -0.5, 0.82, 2.4, 0.8), (0.48, 0, -0.5, 0.82, 2.0, 0.8), (-0.4, 0, -1.3, 0.8, 2.8, 0.72))
        for k, wb in enumerate(wings):
            body(m, wb, era, tall=True, wall=WALL2 if k != 2 else WALL, pitch=0.34, crown=(era != BRICK), covered=(era == BRICK))
            bay_stack(m, wb, 'w' if k == 0 else 'e' if k == 1 else 'n', (wb[5] if k < 2 else wb[3]) / 2, era, width=0.36)
            tower_top(m, era, wb, 6 + k, big=False)
        body(m, core, era, tall=True, pitch=0.34, ground=FLOOR * 1.5, crown=(era != BRICK), covered=(era == BRICK), base=False)
        entrance(m, core, 's', 0.5, era, width=0.34, height=0.24, depth=0.2)
        bay_stack(m, core, 's', 0.5, era, width=0.4, y0=2.5)
        if era == BRICK:
            m.hip(0, 4.2, -0.1, 1.1, 0.55, 1.1, ROOF, ridge=0, top=0.24, keep=True)
            kit.antenna(m, 0, 4.75, -0.1, 0.4)
        else:
            tower_top(m, era, core, 9)


def floors_safe(h):
    return max(2, min(16, round(h / (FLOOR * 1.2))))


# ------------------------------------------------------------------ registration

STAGES = {1: house, 2: townhouse, 3: apartments, 4: midrise, 5: highrise}
KIND = {1: 'zone12', 2: 'zone12', 3: 'zone34', 4: 'zone34', 5: 'zone5'}
SIZE = {1: 1, 2: 1, 3: 2, 4: 2, 5: 3}
WHAT = {
    1: ('A detached house', ('one house with its ridge along the street', 'an L-shaped house with a wing stepping forward', 'a square house under a pyramid roof', 'a semi-detached pair with twin gables')),
    2: ('Town houses', ('a row of three narrow houses', 'a pair of tall houses', 'a small walk-up block', 'a broad house with a porch')),
    3: ('An apartment house', ('a long slab', 'a U around a courtyard', 'two parallel bars', 'a stepped block with a roof terrace')),
    4: ('An apartment tower', ('a slab tower', 'two towers on a podium', 'a tower over a podium of shops', 'a cross-shaped tower')),
    5: ('A residential high-rise', ('a three-stage stepped tower', 'a round tower on a podium', 'twin towers joined by a bridge', 'a tall core with three lower wings')),
}
LOOK = {
    BRICK: 'Brick era: tall narrow windows in pale frames, deep stone cornices, steep gables, mansards and pyramid caps with chimneys and water tanks.',
    CONCRETE: 'Concrete era: punched windows, balconies in the roof colour, low hipped roofs with wide eaves, stair towers and floating roof slabs on the towers.',
    GLASS: 'Glass era: mono-pitch roofs leaning alternate ways, timber cladding and balconies, roof gardens and solar panels.',
}
HUE = 'Identity: the warm residential wall and roof slots (brick and cream walls, tiled roofs), with the green accent of planted roofs.'

for _stage, _fn in STAGES.items():
    for _shape in range(4):
        for _era in range(3):
            register(
                f'zoning/r{_stage}_{_shape}_{_era}', (SIZE[_stage], SIZE[_stage]), KIND[_stage], _fn,
                brief=f'{WHAT[_stage][0]} of the {ERA_NAME[_era]} era: {WHAT[_stage][1][_shape]}. Silhouette: {LOOK[_era]} {HUE}',
                slots=slots('r', _stage, _shape, _era), args={'shape': _shape, 'era': _era}, source=__file__,
            )
