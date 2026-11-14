"""Commercial zone buildings: stage 1 to 5, four shapes, three eras (60 models).

Names are zoning/c<stage>_<shape>_<era>. Brick era: corner shops with striped awnings, arcaded
stores, stepped office blocks with a crown. Concrete era: strip malls and diners under flat
canopies, curtain-wall offices, hotels on a podium. Glass era: glass pavilions, tapered towers with
sky lobbies. Signs glow in the palette's sign colours (the `sign` slot); the cool wall slots keep
the class apart from the warm homes.
"""
import math

from isokit import facade, kit, register

from .grammar import (ACCENT, BRICK, CONCRETE, FLAT, FLOOR, FRAME, GLASS, SIGN, STONE, TRIM, WALL, WALL2, WIN,
                      blade_sign, body, crown, entrance, penthouse, podium, roof_sign, roofscape, shop_base)
from .style import slots

ERA_NAME = ('brick', 'concrete', 'glass')
RENDER = 'ZONES.commercial.render'


#: Roof colour of the building being generated: the accent on a share of them (see set_roof).
_roof = {'role': FLAT}


def set_roof(stage, shape):
    """Picks the roof plane colour. The saturated teal and blue roofs are what marked the
    commercial class from far away, so two shapes in four keep one, alternating by stage."""
    _roof['role'] = ACCENT if (stage + shape) % 2 == 0 else FLAT


def cbody(m, box, era, **kw):
    kw.setdefault('top', _roof['role'])
    return body(m, box, era, **kw)


def _top(era, t):
    """Height of the roof surface given the value body() returned."""
    return t if era == GLASS else t - 0.03


# ------------------------------------------------------------------ stage 1: small shops (one tile)

def shop(m, shape, era):
    set_roof(1, shape)
    if shape == 0:
        # A corner shop with a false front.
        b = (-0.31, 0, -0.3, 0.62, 0.3, 0.52)
        t = cbody(m, b, era, sides='new', rows=1, ground=0.17, glazing=0.9)
        shop_base(m, b, era, 's', door_at=1)
        if era == BRICK:
            m.prism([(-0.31, 0.3), (0.31, 0.3), (0.31, 0.37), (0.12, 0.44), (-0.12, 0.44), (-0.31, 0.37)], 0.18, 0.225, WALL, 'z', keep=True)
        kit.roof_units(m, -0.25, _top(era, t), -0.25, 0.5, 0.3, 1, n=2)
    elif shape == 1:
        # Two shops of different height sharing a wall.
        for k, (x, w, h, wall) in enumerate(((-0.37, 0.36, 0.26, WALL), (-0.01, 0.38, 0.36, WALL2))):
            b = (x, 0, -0.3, w, h, 0.5)
            t = cbody(m, b, era, wall=wall, sides='n' + ('w' if k == 0 else 'e'), rows=(1 if k == 0 else 2), ground=0.17, glazing=0.9)
            shop_base(m, b, era, 's', stripe=(k == 0), sign=True)
            if k == 1:
                facade.windows(m, (x, 0.19, -0.3, w, h - 0.19, 0.5), 's', rows=1, cols=2, role=WIN, fill=0.5 if era == BRICK else 0.8, tall=0.6)
                kit.roof_units(m, x + 0.05, _top(era, t), -0.25, 0.28, 0.3, 2, n=1)
    elif shape == 2:
        # A diner or kiosk under a big canopy, with a pylon sign.
        b = (-0.28, 0, -0.3, 0.5, 0.2, 0.36)
        m.box(*b, RENDER if era != GLASS else WALL, top=FLAT, band=False)
        facade.shopfront(m, b, 's', glass=WIN, frame=TRIM, height=0.15, margin=0.03, door_at=1)
        facade.windows(m, b, 'ew', rows=1, cols=2, role=WIN, fill=0.86, tall=0.55, base=0.25)
        if era == BRICK:
            m.gable(-0.03, 0.2, -0.12, 0.5, 0.14, 0.36, ACCENT, 'x', overhang=0.04, wall=RENDER)
        else:
            # The canopy sails over the forecourt on two posts.
            m.box(-0.36, 0.2, -0.34, 0.66, 0.03, 0.56, ACCENT if era == CONCRETE else FRAME, top=FLAT, band=False, keep=True)
            for sx in (-0.32, 0.26):
                m.box(sx, 0, 0.16, 0.02, 0.2, 0.02, TRIM, band=False, detail=True)
        m.box(0.3, 0, 0.1, 0.024, 0.42, 0.024, 'MATERIAL.steelDark', band=False, keep=True)
        m.box(0.24, 0.3, 0.09, 0.14, 0.12, 0.04, SIGN, band=False, keep=True)
    else:
        # A shop with a flat above and a gable (or a glazed box) to the street.
        b = (-0.28, 0, -0.3, 0.56, 0.4, 0.5)
        if era == BRICK:
            m.box(*b, WALL, covered=True)
            m.gable(0, 0.4, -0.05, 0.56, 0.2, 0.5, 'slot.roof', 'z', overhang=0.03, wall=WALL)
            facade.windows(m, (b[0], 0.19, b[2], b[3], 0.21, b[5]), 'nsew', rows=1, role=WIN, frame=STONE, fill=0.44, tall=0.6, pitch=0.2)
            facade.panel(m, (b[0], 0.4, b[2], b[3], 0.2, b[5]), 's', 0.23, 0.33, 0.43, 0.53, WIN, detail=True)
        else:
            t = cbody(m, b, era, sides='new', rows=2, glazing=0.88)
            facade.windows(m, (b[0], 0.19, b[2], b[3], 0.21, b[5]), 's', rows=1, role=WIN, fill=0.86, tall=0.62, pitch=0.2)
            roof_sign(m, -0.2, _top(era, t), 0.17, 0.4)
        shop_base(m, b, era, 's', door_at=0)


# ------------------------------------------------------------------ stage 2: stores (one tile)

def store(m, shape, era):
    set_roof(2, shape)
    if shape == 0:
        # A row of three shops with flats above.
        for k in range(3):
            b = (-0.39 + k * 0.26, 0, -0.32, 0.26, 0.5 + (0.05 if k == 1 else 0.0), 0.54)
            cbody(m, b, era, wall=(WALL2 if k == 1 else WALL), sides='ns', rows=3, cols=2, ground=0.18, glazing=0.88)
            shop_base(m, b, era, 's', stripe=(k != 1), sign=(k == 1))
        facade.windows(m, (-0.39, 0.18, -0.32, 0.78, 0.32, 0.54), 'ew', rows=2, cols=2, role=WIN, fill=0.45, tall=0.55)
    elif shape == 1:
        # A small department store: arcade below, a blade sign on the corner.
        b = (-0.36, 0, -0.34, 0.72, 0.62, 0.62)
        t = cbody(m, b, era, rows=3, ground=0.2, glazing=0.9, frames=False)
        shop_base(m, b, era, 'se', height=0.16, sign=False)
        if era == BRICK:
            facade.pilasters(m, b, 's', 2, STONE, depth=0.014, width=0.04, y0=0.2)
        blade_sign(m, b, 's', 0.66, 0.24, 0.6)
        roofscape(m, era, -0.32, _top(era, t), -0.3, 0.64, 0.54, 21, cls='c')
    elif shape == 2:
        # A bank (brick), a strip mall (concrete) or a showroom (glass).
        if era == BRICK:
            b = (-0.34, 0, -0.34, 0.68, 0.46, 0.6)
            m.box(*b, WALL, top=FLAT)
            facade.windows(m, b, 'new', rows=2, role=WIN, frame=STONE, fill=0.4, tall=0.6, pitch=0.22)
            for k in range(4):
                m.cyl(-0.27 + k * 0.18, 0.03, 0.3, 0.028, 0.36, STONE, segs=6, keep=(k % 3 == 0))
            m.box(-0.34, 0, 0.26, 0.68, 0.03, 0.1, STONE, band=False, keep=True)
            m.box(-0.34, 0.39, 0.26, 0.68, 0.05, 0.1, STONE, band=False, keep=True)
            m.prism([(-0.36, 0.44), (0.36, 0.44), (0, 0.58)], 0.24, 0.36, STONE, 'z', keep=True)
            facade.door(m, b, 's', 0.34, TRIM, width=0.12, height=0.22)
            facade.cornice(m, b, STONE, out=0.02, t=0.03, top=FLAT)
        elif era == CONCRETE:
            a = (-0.38, 0, -0.36, 0.76, 0.24, 0.34)
            c = (-0.38, 0, -0.02, 0.3, 0.24, 0.26)
            for b in (a, c):
                m.box(*b, RENDER, top=FLAT, band=False)
            facade.shopfront(m, a, 's', glass=WIN, height=0.16, margin=0.03)
            facade.shopfront(m, c, 'e', glass=WIN, height=0.16, margin=0.03)
            m.box(-0.4, 0.24, -0.38, 0.8, 0.035, 0.44, ACCENT, top=FLAT, band=False, keep=True)
            m.box(-0.4, 0.24, 0.0, 0.4, 0.035, 0.3, ACCENT, top=FLAT, band=False, keep=True)
            roof_sign(m, -0.2, 0.275, -0.06, 0.5)
            kit.roof_units(m, -0.3, 0.275, -0.34, 0.6, 0.2, 22, n=2)
        else:
            b = (-0.34, 0, -0.34, 0.68, 0.34, 0.58)
            m.box(*b, WALL, top=FLAT)
            facade.windows(m, b, 'nesw', rows=1, role=WIN, fill=0.92, tall=0.8, base=0.08, pitch=0.22)
            m.box(-0.38, 0.34, -0.38, 0.76, 0.025, 0.7, FRAME, top=FLAT, band=False, keep=True)
            roof_sign(m, -0.25, 0.365, 0.2, 0.5)
            kit.solar_rows(m, -0.3, 0.365, -0.3, 0.6, 0.4)
    else:
        # A cinema: a tall blank front with a marquee and a blade sign.
        b = (-0.33, 0, -0.36, 0.66, 0.56, 0.62)
        t = cbody(m, b, era, sides='new', rows=3, cols={'n': 2, 'e': 3, 'w': 3}, glazing=0.7)
        front = (-0.36, 0, 0.2, 0.72, 0.66, 0.08)
        m.box(*front, WALL2, top=FLAT, band=False, keep=True)
        facade.relief(m, front, 's', 0.02, 0.7, 0.17, 0.21, 0.1, ACCENT, keep=True, band=False)
        facade.panel(m, front, 's', 0.06, 0.66, 0.215, 0.3, SIGN, lift=0.006)
        facade.shopfront(m, front, 's', glass=WIN, height=0.15, margin=0.06, door_at=1)
        blade_sign(m, front, 's', 0.36, 0.34, 0.78, out=0.06)
        kit.roof_units(m, -0.25, _top(era, t), -0.3, 0.5, 0.4, 23, n=2)


# ------------------------------------------------------------------ stage 3: offices and big stores (2 x 2)

def offices(m, shape, era):
    set_roof(3, shape)
    if shape == 0:
        # A department store: arcade on every side, signs on the roof.
        b = (-0.8, 0, -0.82, 1.6, 0.8, 1.36)
        t = cbody(m, b, era, rows=4, ground=0.22, glazing=0.9, frames=False)
        shop_base(m, b, era, 'nsew', height=0.18, sign=False)
        if era == BRICK:
            for side in 'ns':
                facade.pilasters(m, b, side, 3, STONE, depth=0.02, width=0.06, y0=0.22)
        roof_sign(m, -0.5, _top(era, t), 0.5, 1.0, h=0.14)
        roofscape(m, era, -0.74, _top(era, t), -0.76, 1.48, 1.1, 31, cls='c', big=True)
    elif shape == 1:
        # An L-shaped office with a taller corner tower.
        a = (-0.82, 0, -0.82, 1.64, 0.68, 0.56)
        c = (-0.82, 0, -0.26, 0.56, 0.68, 0.86)
        tw = (-0.86, 0, -0.86, 0.66, 1.1, 0.66)
        t0 = cbody(m, a, era, rows=4, glazing=0.9)
        cbody(m, c, era, wall=WALL2, rows=4, glazing=0.9)
        t1 = cbody(m, tw, era, rows=6, glazing=0.9)
        crown(m, era, tw[0] + 0.33, _top(era, t1), tw[2] + 0.33, 0.6, 0.6, mast=0.25)
        m.flat(-0.24, 0, -0.24, 1.04, 0.84, 'MATERIAL.concreteLight')
        kit.tree(m, 0.2, 0.1, 1.0, 'round', y=0, seed=2)
        kit.tree(m, 0.55, 0.3, 0.9, 'round', y=0, seed=3)
        entrance(m, a, 's', 1.0, era)
        roofscape(m, era, -0.2, _top(era, t0), -0.78, 0.98, 0.48, 32, cls='c')
    elif shape == 2:
        # An office block with a lower retail wing and a forecourt.
        a = (-0.82, 0, -0.82, 0.9, 1.0, 1.3)
        c = (0.08, 0, -0.82, 0.76, 0.34, 1.0)
        t0 = cbody(m, a, era, rows=6, glazing=0.9)
        t1 = cbody(m, c, era, wall=WALL2, rows=1, ground=0.2, sides='n', glazing=0.9)
        shop_base(m, c, era, 'se', height=0.17)
        roof_sign(m, 0.14, _top(era, t1), 0.14, 0.6)
        kit.roof_units(m, 0.14, _top(era, t1), -0.76, 0.6, 0.7, 33, n=3)
        roofscape(m, era, -0.78, _top(era, t0), -0.78, 0.82, 1.2, 34, cls='c', big=True)
        entrance(m, a, 's', 0.45, era)
    else:
        # A stepped block: three receding stages.
        y = 0.0
        for k, (s, h) in enumerate(((1.6, 0.5), (1.24, 0.42), (0.86, 0.36))):
            b = (-s / 2, y, -s / 2 - 0.1, s, h, s)
            t = cbody(m, b, era, wall=(WALL if k != 1 else WALL2), rows=max(2, round(h / FLOOR)), ground=(0.2 if k == 0 else None), glazing=0.9)
            if k == 0:
                shop_base(m, b, era, 's', height=0.17, sign=False)
            y += h
        crown(m, era, 0, _top(era, t), -0.1, 0.7, 0.7, mast=0.3)


# ------------------------------------------------------------------ stage 4: office towers (2 x 2)

def tower(m, shape, era):
    set_roof(4, shape)
    if shape == 0:
        # A hotel: a slab on a podium, its name in lights on the roof.
        py = podium(m, (-0.85, 0, -0.85, 1.7, 0.3, 1.46), era, shop=True)
        b = (-0.7, 0.3, -0.7, 1.4, 1.9, 0.66)
        t = cbody(m, b, era, tall=True, glazing=0.9)
        roof_sign(m, -0.5, _top(era, t), -0.1, 1.0, h=0.16)
        penthouse(m, era, -0.3, _top(era, t), -0.45, 0.5, 0.4, h=0.16)
        m.box(-0.5, _top(era, py), 0.0, 0.6, 0.02, 0.5, 'ZONES.pool', top='ZONES.poolTop', band=False, keep=True)
        m.ring(-0.54, _top(era, py), -0.04, 0.68, 0.025, 0.58, 0.04, 'ZONES.poolEdge', detail=True)
        kit.roof_units(m, 0.3, _top(era, py), 0.0, 0.5, 0.5, 41, n=3)
    elif shape == 1:
        # A tower with setbacks and a crown.
        a = (-0.7, 0, -0.76, 1.4, 1.0, 1.3)
        c = (-0.52, 1.0, -0.6, 1.04, 0.9, 0.98)
        e = (-0.36, 1.9, -0.46, 0.72, 0.6, 0.7)
        cbody(m, a, era, tall=True, ground=0.22, glazing=0.9)
        shop_base(m, a, era, 's', height=0.18, sign=False)
        cbody(m, c, era, tall=True, wall=WALL2, glazing=0.9)
        t = cbody(m, e, era, tall=True, glazing=0.9)
        crown(m, era, 0, _top(era, t), -0.11, 0.66, 0.64, mast=0.45)
    elif shape == 2:
        # Two slabs slipped past each other.
        a = (-0.8, 0, -0.8, 0.7, 2.3, 1.1)
        c = (-0.06, 0, -0.5, 0.7, 1.9, 1.1)
        t0 = cbody(m, a, era, tall=True, ground=0.22, glazing=0.9)
        t1 = cbody(m, c, era, tall=True, wall=WALL2, ground=0.22, glazing=0.9)
        m.box(-0.14, 0, -0.44, 0.2, 2.0, 0.6, TRIM if era != GLASS else FRAME, top=FLAT, band=False, keep=True)
        entrance(m, c, 's', 0.35, era, width=0.3, height=0.22)
        roofscape(m, era, -0.76, _top(era, t0), -0.76, 0.62, 1.0, 42, cls='c', big=True)
        roof_sign(m, 0.0, _top(era, t1), 0.56, 0.58, h=0.14)
    else:
        # A tower with a glazed atrium at its foot.
        b = (-0.62, 0, -0.8, 1.0, 2.5, 1.0)
        t = cbody(m, b, era, tall=True, glazing=0.9)
        at = (-0.2, 0, 0.2, 1.0, 0.36, 0.46)
        m.box(*at, WALL2, covered=True, band=False)
        # The glass roof carries only a dim spill of the light inside: lit like a lamp, the whole
        # atrium burned out to a white block at night.
        m.gable(at[0] + 0.5, 0.36, at[2] + 0.23, 1.0, 0.2, 0.46, 'MATERIAL.glassLight|GLOW.pool', 'x', overhang=0.0)
        facade.windows(m, at, 'sew', rows=1, role=WIN, fill=0.9, tall=0.7, base=0.15, pitch=0.2)
        crown(m, era, -0.12, _top(era, t), -0.3, 0.9, 0.9, mast=0.5)
        entrance(m, at, 's', 0.5, era, width=0.3, height=0.2)
        kit.tree(m, 0.6, -0.3, 1.1, 'round', y=0, seed=5)


# ------------------------------------------------------------------ stage 5: skyscrapers (3 x 3)

def skyscraper(m, shape, era):
    set_roof(5, shape)
    if shape == 0:
        # A stepped skyscraper with a spire.
        y = 0.0
        t = 0.0
        for k, (s, h) in enumerate(((2.3, 1.3), (1.8, 1.5), (1.3, 1.3), (0.9, 0.9))):
            b = (-s / 2, y, -s / 2 - 0.12, s, h, s)
            t = cbody(m, b, era, tall=True, wall=(WALL if k % 2 == 0 else WALL2), ground=(0.24 if k == 0 else None), pitch=0.36, glazing=0.9)
            if k == 0:
                shop_base(m, b, era, 'nsew', height=0.2, sign=False, awning=(era != GLASS))
            y += h
        crown(m, era, 0, _top(era, t), -0.12, 0.86, 0.86, mast=0.9)
    elif shape == 1:
        # A tapered tower with a sky lobby band.
        py = podium(m, (-1.25, 0, -1.3, 2.5, 0.34, 2.3), era, shop=True)
        y = 0.34
        sizes = ((1.9, 1.7, 1.6), (1.7, 1.5, 1.5), (1.5, 1.2, 1.2))
        for k, (s0, s1, h) in enumerate(sizes):
            if era == BRICK:
                b = (-s1 / 2, y, -s1 / 2 - 0.15, s1, h, s1)
                t = cbody(m, b, era, tall=True, wall=(WALL if k % 2 == 0 else WALL2), pitch=0.36)
            else:
                m.frustum(0, y, -0.15, s0, s0, s1, s1, h, WALL if k % 2 == 0 else WALL2, top=FLAT, keep=True)
                rows = 4
                for t4 in range(4):
                    with m.at(0, 0, -0.15, turn=t4):
                        for r in range(rows):
                            f0, f1 = (r + 0.18) / rows, (r + 0.82) / rows
                            w0 = (s0 + (s1 - s0) * f0) / 2
                            w1 = (s0 + (s1 - s0) * f1) / 2
                            cols = 1 if m.far else 5
                            for c in range(cols):
                                a0, a1 = -1 + (c + 0.08) * 2 / cols, -1 + (c + 0.92) * 2 / cols
                                m.decal((a0 * (w0 - 0.06), y + f0 * h, w0 + 0.005), (a1 * (w0 - 0.06), y + f0 * h, w0 + 0.005),
                                        (a1 * (w1 - 0.06), y + f1 * h, w1 + 0.005), (a0 * (w1 - 0.06), y + f1 * h, w1 + 0.005), WIN)
                t = y + h
            y += h
            if k == 1:
                m.boxc(0, y, -0.15, s1 + 0.06, 0.1, s1 + 0.06, ACCENT, top=FLAT, band=False, keep=True)
                y += 0.1
        crown(m, era, 0, y if era != BRICK else _top(era, t), -0.15, 1.1, 1.1, mast=1.0)
        kit.roof_units(m, -1.2, _top(era, py), 0.6, 2.3, 0.3, 51, n=4)
    elif shape == 2:
        # A tower and a slab on a shared podium with a plaza.
        py = podium(m, (-1.3, 0, -1.3, 2.6, 0.3, 2.0), era, shop=True)
        a = (-1.15, 0.3, -1.15, 1.1, 4.3, 1.1)
        c = (0.15, 0.3, -1.1, 0.95, 2.9, 1.6)
        t0 = cbody(m, a, era, tall=True, pitch=0.36, glazing=0.9)
        t1 = cbody(m, c, era, tall=True, wall=WALL2, pitch=0.36, glazing=0.9)
        crown(m, era, -0.6, _top(era, t0), -0.6, 1.0, 1.0, mast=0.8)
        entrance(m, (-1.3, 0, -1.3, 2.6, 0.3, 2.0), 's', 1.3, era, width=0.4, height=0.24, depth=0.2)
        roof_sign(m, 0.25, _top(era, t1), 0.4, 0.75, h=0.18)
        roofscape(m, era, 0.2, _top(era, t1), -1.05, 0.85, 1.3, 52, cls='c', big=True)
        m.flat(-1.2, 0, 0.72, 2.4, 0.3, 'MATERIAL.concreteLight')
        for k in range(3):
            kit.tree(m, -0.9 + k * 0.9, 0.86, 1.0, 'round', y=0, seed=k)
    else:
        # A round tower with a crown ring and a helipad (octagonal in brick).
        py = podium(m, (-1.2, 0, -1.3, 2.4, 0.32, 2.3), era, shop=True)
        segs = 8 if era == BRICK else 12
        h, r = 4.4, 1.0
        cz = -0.15
        m.cyl(0, 0.32, cz, r, h, WALL, segs=segs, cap=FLAT, keep=True)
        n = 11
        for f in range(n):
            y0 = 0.32 + (f + 0.25) * h / n
            y1 = y0 + (h / n) * (0.46 if era == BRICK else 0.6 if era == CONCRETE else 0.68)
            for s in range(segs):
                if m.far and s % 2:
                    continue
                am = (s + 1.0) / segs * math.tau
                half = (0.34 if era == BRICK else 0.46) * (2 if m.far else 1) / segs * math.tau
                rr = r * math.cos(math.pi / segs) + 0.006
                p0 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(-half), cz - math.sin(am) * rr - math.cos(am) * rr * math.tan(-half))
                p1 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(half), cz - math.sin(am) * rr - math.cos(am) * rr * math.tan(half))
                m.decal((p0[0], y0, p0[1]), (p1[0], y0, p1[1]), (p1[0], y1, p1[1]), (p0[0], y1, p0[1]), WIN)
        ty = 0.32 + h
        m.cyl(0, ty, cz, r + 0.06, 0.08, ACCENT, segs=segs, keep=True)
        m.cyl(0, ty + 0.08, cz, r * 0.7, 0.16, TRIM if era != GLASS else FRAME, segs=segs, cap=FLAT, keep=True)
        kit.helipad(m, 0, ty + 0.24, cz, 0.5)
        kit.antenna(m, 0.56, ty + 0.24, cz - 0.3, 0.6)
        kit.roof_units(m, -1.15, _top(era, py), 0.55, 2.2, 0.36, 53, n=4)


# ------------------------------------------------------------------ registration

STAGES = {1: shop, 2: store, 3: offices, 4: tower, 5: skyscraper}
KIND = {1: 'zone12', 2: 'zone12', 3: 'zone34', 4: 'zone34', 5: 'zone5'}
SIZE = {1: 1, 2: 1, 3: 2, 4: 2, 5: 3}
WHAT = {
    1: ('A small shop', ('a corner shop with a false front', 'two shops of different height', 'a diner under a canopy with a pylon sign', 'a shop with a flat above')),
    2: ('A store', ('a row of three shops with flats above', 'a small department store with a blade sign', 'a bank, strip mall or showroom', 'a cinema with a marquee')),
    3: ('An office or department store', ('a department store with an arcade', 'an L-shaped office with a corner tower', 'an office block with a retail wing', 'a three-stage stepped block')),
    4: ('An office tower', ('a hotel slab on a podium with a roof sign', 'a tower with setbacks and a crown', 'two slabs slipped past each other', 'a tower with a glazed atrium')),
    5: ('A skyscraper', ('a four-stage stepped skyscraper with a spire', 'a tapered tower with a sky lobby', 'a tower and a slab on a podium', 'a round tower with a crown ring and a helipad')),
}
LOOK = {
    BRICK: 'Brick era: stone trim and cornices, striped canvas awnings, stepped crowns with a spire.',
    CONCRETE: 'Concrete era: bands of glass, flat canopies in the accent colour, roof signs and antennas.',
    GLASS: 'Glass era: full glazing, tapered glass caps, thin white roof slabs and solar panels.',
}
HUE = 'Identity: the cool commercial wall slots (limestone, grey concrete, blue glass), a teal or blue accent and glowing signs.'

for _stage, _fn in STAGES.items():
    for _shape in range(4):
        for _era in range(3):
            register(
                f'zoning/c{_stage}_{_shape}_{_era}', (SIZE[_stage], SIZE[_stage]), KIND[_stage], _fn,
                brief=f'{WHAT[_stage][0]} of the {ERA_NAME[_era]} era: {WHAT[_stage][1][_shape]}. Silhouette: {LOOK[_era]} {HUE}',
                slots=slots('c', _stage, _shape, _era), args={'shape': _shape, 'era': _era}, source=__file__,
            )
