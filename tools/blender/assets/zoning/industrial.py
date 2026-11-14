"""Industrial zone buildings: stage 1 to 5, four shapes, three eras (60 models).

Names are zoning/i<stage>_<shape>_<era>. Brick era: saw-tooth mills, gabled workshops and tall
brick chimneys. Concrete era: flat sheds with loading docks, tank farms and pipe racks. Glass era:
clean-room boxes with ribbon windows, logistics halls with solar roofs. Chimney tops are `smoke`
anchors: the view places the smoke there. Walls and roofs are the olive and khaki industrial slots;
the ochre and rust accent marks doors, tanks and trim.
"""
import math

from isokit import facade, kit, register

from .grammar import ACCENT, BRICK, CONCRETE, FLAT, GLASS, ROOF, STONE, TRIM, WALL, WALL2, WIN, body, low_hip, shed
from .style import slots

ERA_NAME = ('brick', 'concrete', 'glass')
Z = 'ZONES.industrial.'
STEEL = 'MATERIAL.steel'
SKY = Z + 'skylight|ZONES.industrial.skylightGlow'
DOOR = 'MATERIAL.iron'


def stack(m, x, z, r, h, era, y=0.0, role=None):
    """A chimney, the signature of the class. Three kinds, picked by where it stands so that a
    district is not a bed of identical pins: a fat tapering brick stack with a red band, a thin
    pale steel flue with hoops, and a short wide vent. The brick era uses mostly brick, the glass
    era mostly steel."""
    kind = int(abs(x * 7.3 + z * 12.7) * 10) % 3
    if era == BRICK and kind == 1:
        kind = 0
    if era == GLASS and kind == 0:
        kind = 1
    if kind == 0:
        m.cyl(x, y, z, r * 1.15, h, role or Z + ('stack' if era == BRICK else 'stackRust'), segs=6, rtop=r * 0.8, keep=True, cap='MATERIAL.soot')
        m.cyl(x, y + h * 0.84, z, r * 0.9, h * 0.06, 'ZONES.tankBand', segs=6, keep=True, surface=False)
        if era == CONCRETE:
            m.cyl(x, y + h * 0.74, z, r * 0.94, h * 0.06, 'MATERIAL.white', segs=6, detail=True, surface=False)
    elif kind == 1:
        h *= 0.86
        m.cyl(x, y, z, r * 0.6, h, role or 'MATERIAL.steelPale', segs=6, keep=True, cap='MATERIAL.soot')
        for k in range(2):
            m.torus(x, y + h * (0.45 + 0.4 * k), z, r * 0.62, 0.014, ACCENT, segs=6, sides=4, detail=True)
    else:
        h *= 0.62
        m.cyl(x, y, z, r * 1.5, h, role or Z + 'stackDark', segs=6, rtop=r * 1.2, keep=True, cap='MATERIAL.soot')
        m.cyl(x, y + h, z, r * 1.35, h * 0.06, STEEL, segs=6, detail=True, surface=False)
        h *= 1.06
    m.anchor('smoke', x, y + h, z)


def sawtooth(m, x0, x1, z0, z1, y, teeth, roof=ROOF):
    """A north-light roof: `teeth` ridges across z, glazed on their steep side."""
    tw = (z1 - z0) / teeth
    th = min(0.14, tw * 0.55)
    for k in range(teeth):
        za, zb = z0 + k * tw, z0 + (k + 1) * tw
        m.prism([(za, y), (zb, y), (zb, y + th)], x0, x1, roof, 'x', roles=[FLAT, SKY, roof], cap=WALL, keep=True, surface=(None if k == 0 else False))


def hall(m, box, era, wall=WALL, roof='auto', rows=None, cols=None, sides='nesw', dock=None, teeth=3):
    """A production hall: walls with a band of high windows and the roof of its era.
    roof: 'gable', 'saw', 'flat', 'monitor' (gable with a raised vent strip) or 'auto' by era."""
    x, y, z, w, h, d = box
    kind = roof if roof != 'auto' else ('saw' if era == BRICK else 'flat')
    m.box(x, y, z, w, h, d, wall, top=FLAT, covered=(kind != 'flat'))
    if not m.far:
        facade.band(m, box, y, 0.045, wall + '*0.84', out=0.01, detail=True)
    n = rows if rows is not None else max(1, round(h / 0.22))
    if era == BRICK:
        facade.windows(m, box, sides, rows=n, cols=cols, role=WIN, fill=0.5, tall=0.5, base=0.34, pitch=0.24)
    elif era == CONCRETE:
        # Rows of warm shop-floor windows: at night they are what shows a factory is working.
        facade.windows(m, (x, y + min(0.14, h * 0.3), z, w, h - min(0.14, h * 0.3), d), sides, rows=n, cols=cols, role=WIN, fill=0.62, tall=0.5, base=0.25, pitch=0.24)
    else:
        facade.windows(m, (x, y + h * 0.5, z, w, h * 0.5, d), sides, rows=1, cols=cols, role=WIN, fill=0.9, tall=0.5, base=0.25, pitch=0.36)
        facade.band(m, box, y + h * 0.4, 0.04, ACCENT, out=0.012, keep=True, surface=False)
    top = y + h
    if kind == 'saw':
        sawtooth(m, x, x + w, z, z + d, top, teeth)
        top += 0.12
    elif kind in ('gable', 'monitor'):
        axis = 'x' if w >= d else 'z'
        m.gable(x + w / 2, top, z + d / 2, w, min(w, d) * 0.22, d, ROOF, axis, overhang=0.03, wall=wall)
        if kind == 'monitor':
            rise = min(w, d) * 0.22
            if axis == 'x':
                m.box(x + w * 0.12, top + rise * 0.72, z + d / 2 - 0.07, w * 0.76, 0.08, 0.14, wall + '*0.85', top=ROOF, band=False, keep=True)
            else:
                m.box(x + w / 2 - 0.07, top + rise * 0.72, z + d * 0.12, 0.14, 0.08, d * 0.76, wall + '*0.85', top=ROOF, band=False, keep=True)
        top += min(w, d) * 0.22
    else:
        top = facade.parapet(m, box, wall + '*0.86' if era != GLASS else STONE, h=0.03, t=0.03, top=FLAT, keep=(w * d > 0.4))
        if era == GLASS:
            kit.solar_rows(m, x + w * 0.08, top - 0.03, z + d * 0.1, w * 0.84, d * 0.6)
        else:
            kit.roof_units(m, x + w * 0.1, top - 0.03, z + d * 0.1, w * 0.8, d * 0.8, int(x * 10 + z * 7), n=2, role='ZONES.acUnit')
    if dock:
        side, doors = dock
        length = w if side in 'ns' else d
        step = length / doors
        for k in range(doors):
            u = (k + 0.5) * step
            facade.panel(m, box, side, u - step * 0.32, u + step * 0.32, y, y + min(0.2, h * 0.6), ACCENT)
            facade.panel(m, box, side, u - step * 0.32, u + step * 0.32, y + min(0.2, h * 0.6) * 0.45, y + min(0.2, h * 0.6) * 0.55, DOOR, lift=0.006, detail=True)
        facade.relief(m, box, side, 0.02, length - 0.02, y + min(0.2, h * 0.6) + 0.03, y + min(0.2, h * 0.6) + 0.05, 0.07, TRIM, detail=True, band=False)
    return top


def tank(m, x, z, r, h, role, y=0.0, dome=True):
    m.cyl(x, y, z, r, h, role, segs=8, keep=True)
    if dome:
        m.cyl(x, y + h, z, r * 0.94, r * 0.3, role + '*0.9', segs=8, rtop=r * 0.12, surface=False)


def pipes(m, x0, x1, z, y, role=STEEL):
    """A pipe rack along X at height y, on two trestles."""
    m.box(min(x0, x1), y, z - 0.03, abs(x1 - x0), 0.045, 0.06, role, band=False, keep=True)
    for x in (min(x0, x1) + 0.04, max(x0, x1) - 0.06):
        m.box(x, 0, z - 0.012, 0.024, y, 0.024, 'MATERIAL.steelDark', band=False, detail=True, surface=False)


def crates(m, x, z, n, seed=0):
    roles = (Z + 'crate', Z + 'crateBlue', ACCENT)
    for k in range(n):
        m.box(x + (k % 2) * 0.09, (k // 2) * 0.07, z + (k % 3) * 0.02, 0.08, 0.07, 0.08, roles[(k + seed) % 3], band=False, detail=(k > 0), keep=(k == 0))


# ------------------------------------------------------------------ stage 1: workshops (one tile)

def workshop(m, shape, era):
    if shape == 0:
        # A gabled shed with a big door and a small chimney.
        b = (-0.31, 0, -0.3, 0.62, 0.24, 0.46)
        hall(m, b, era, roof=('gable' if era != GLASS else 'flat'), sides='new', dock=('s', 1))
        stack(m, 0.2, -0.2, 0.055, 0.6, era, y=0.2)
        crates(m, -0.3, 0.22, 3)
    elif shape == 1:
        # Two sheds side by side, one taller.
        a = (-0.37, 0, -0.32, 0.36, 0.3, 0.5)
        c = (0.01, 0, -0.32, 0.36, 0.2, 0.42)
        hall(m, a, era, roof=('saw' if era == BRICK else 'flat'), sides='nw', dock=('s', 1), teeth=2)
        hall(m, c, era, wall=WALL2, roof=('gable' if era != GLASS else 'flat'), sides='ne', dock=('s', 1))
    elif shape == 2:
        # A storage tank beside a pump house.
        b = (-0.36, 0, -0.32, 0.34, 0.22, 0.4)
        hall(m, b, era, roof=('gable' if era == BRICK else 'flat'), sides='nw', dock=('s', 1))
        tank(m, 0.17, -0.12, 0.17, 0.3, 'ZONES.industrial.accents.0' if era != GLASS else Z + 'tankWhite')
        pipes(m, -0.02, 0.17, -0.12, 0.2)
        if era == BRICK:
            stack(m, -0.2, -0.22, 0.045, 0.5, era, y=0.2)
    else:
        # A lean-to workshop with a yard of crates.
        b = (-0.35, 0, -0.34, 0.7, 0.22, 0.34)
        m.box(*b, WALL, covered=True)
        shed(m, b, 0.12, axis='x', flip=True, overhang=0.03)
        facade.windows(m, b, 'n', rows=1, cols=3, role=WIN, fill=0.6, tall=0.4, base=0.4)
        for k in range(2):
            facade.panel(m, b, 's', 0.06 + k * 0.33, 0.3 + k * 0.33, 0, 0.17, DOOR)
        crates(m, -0.3, 0.08, 4, seed=1)
        m.box(0.1, 0, 0.1, 0.22, 0.09, 0.12, Z + 'trailer', band=False, keep=True)
        if era != GLASS:
            stack(m, 0.27, -0.26, 0.045, 0.5, era, y=0.2)


# ------------------------------------------------------------------ stage 2: small works (one tile)

def works(m, shape, era):
    if shape == 0:
        # A small mill under a saw-tooth roof (a flat hall with roof lights later).
        b = (-0.38, 0, -0.34, 0.76, 0.3, 0.6)
        hall(m, b, era, roof=('saw' if era != GLASS else 'flat'), sides='nesw', dock=('s', 2), teeth=3)
        stack(m, 0.28, -0.26, 0.065, 0.95, era, y=0.3)
    elif shape == 1:
        # A warehouse with a loading dock and a canopy.
        b = (-0.38, 0, -0.36, 0.76, 0.34, 0.5)
        hall(m, b, era, roof=('gable' if era == BRICK else 'flat'), sides='new', dock=('s', 3))
        m.box(-0.38, 0, 0.14, 0.76, 0.05, 0.08, 'MATERIAL.concreteDark', band=False, keep=True)
        m.box(0.02, 0.05, 0.24, 0.3, 0.1, 0.14, Z + 'trailer', band=False, keep=True)
        crates(m, -0.34, 0.26, 3, seed=2)
    elif shape == 2:
        # Tanks, a pipe run and a pump house.
        for k, (x, z) in enumerate(((-0.2, -0.2), (0.16, -0.2))):
            tank(m, x, z, 0.16, 0.32 + k * 0.06, ('ZONES.industrial.accents.0' if k == 0 else Z + 'tankWhite'))
        pipes(m, -0.2, 0.3, 0.02, 0.26)
        b = (-0.36, 0, 0.1, 0.5, 0.2, 0.26)
        hall(m, b, era, wall=WALL2, roof='flat', sides='sw', dock=('s', 1))
        stack(m, 0.3, 0.2, 0.055, 0.95, era)
    else:
        # A boiler house with a tall chimney.
        b = (-0.36, 0, -0.34, 0.5, 0.44, 0.46)
        hall(m, b, era, roof=('monitor' if era != GLASS else 'flat'), sides='nesw', rows=2)
        m.box(0.14, 0, -0.3, 0.22, 0.2, 0.34, WALL2, top=FLAT, band=False)
        stack(m, 0.26, 0.2, 0.08, 1.3, era)
        m.blob(-0.2, -0.06, 0.26, 0.14, 0.09, 0.1, 'POWER.coal.heap', seed=3, keep=True, floor=0.0)


# ------------------------------------------------------------------ stage 3: factories (2 x 2)

def factory(m, shape, era):
    if shape == 0:
        # A saw-tooth mill with two chimneys.
        b = (-0.82, 0, -0.5, 1.64, 0.5, 1.1)
        hall(m, b, era, roof=('saw' if era != GLASS else 'flat'), sides='nesw', dock=('s', 4), teeth=5, rows=2)
        for k in range(2):
            stack(m, -0.6 + k * 0.5, -0.7, 0.09, 1.7 - k * 0.25, era)
        m.box(-0.2, 0, -0.84, 0.9, 0.3, 0.3, WALL2, top=FLAT, band=False)
    elif shape == 1:
        # A foundry: a tall gabled hall with a roof monitor, a lower wing and one big chimney.
        a = (-0.8, 0, -0.8, 0.9, 0.7, 1.4)
        c = (0.1, 0, -0.5, 0.72, 0.36, 1.0)
        hall(m, a, era, roof=('monitor' if era != GLASS else 'flat'), sides='nsw', rows=2, dock=('s', 2))
        hall(m, c, era, wall=WALL2, roof=('gable' if era == BRICK else 'flat'), sides='nse', dock=('s', 2))
        stack(m, 0.5, -0.72, 0.1, 1.8, era)
    elif shape == 2:
        # A tank farm with a pipe rack and a control house.
        for k in range(4):
            tank(m, -0.52 + (k % 2) * 0.56, -0.56 + (k // 2) * 0.56, 0.24, 0.36 + (k % 2) * 0.08, ('ZONES.industrial.accents.0' if k == 0 else ACCENT if k == 3 else Z + 'tankWhite'))
        pipes(m, -0.8, 0.8, 0.28, 0.42)
        pipes(m, -0.24, 0.3, -0.28, 0.3)
        b = (0.18, 0, 0.42, 0.62, 0.3, 0.4)
        hall(m, b, era, wall=WALL2, roof='flat', sides='sew', dock=('s', 1))
        stack(m, 0.7, -0.5, 0.07, 1.5, era)
        m.ring(-0.84, 0, -0.86, 1.2, 0.05, 1.2, 0.03, 'MATERIAL.concreteDark', keep=True, surface='none')
    else:
        # A warehouse with two silos and a conveyor.
        b = (-0.82, 0, 0.0, 1.64, 0.42, 0.6)
        hall(m, b, era, roof=('gable' if era != GLASS else 'flat'), sides='nsew', dock=('s', 4))
        for k in range(2):
            m.cyl(-0.5 + k * 0.5, 0, -0.52, 0.22, 0.86, Z + 'silo', segs=8, keep=True)
            m.cyl(-0.5 + k * 0.5, 0.86, -0.52, 0.22, 0.12, Z + 'silo*0.9', segs=8, rtop=0.06, surface=False)
        m.tube([(-0.25, 0.95, -0.52), (0.3, 0.5, 0.1)], 0.04, Z + 'conveyor', keep=True)
        stack(m, 0.62, -0.56, 0.08, 1.5, era)


# ------------------------------------------------------------------ stage 4: plants (2 x 2)

def plant(m, shape, era):
    if shape == 0:
        # A heavy plant: a big hall and three chimneys in a row.
        b = (-0.84, 0, -0.2, 1.68, 0.62, 1.0)
        hall(m, b, era, roof=('saw' if era == BRICK else 'flat'), sides='nesw', rows=2, dock=('s', 4), teeth=5)
        for k in range(3):
            stack(m, -0.6 + k * 0.6, -0.56, 0.09, 1.8 - k * 0.15, era)
        m.box(-0.84, 0, -0.84, 1.68, 0.3, 0.5, WALL2, top=FLAT, band=False)
        pipes(m, -0.8, 0.8, -0.3, 0.44)
    elif shape == 1:
        # A cooling tower beside a turbine hall.
        m.lathe(-0.45, 0, -0.4, [(0.42, 0), (0.34, 0.5), (0.28, 1.0), (0.3, 1.4)], Z + 'coolingTower', segs=10, keep=True, cap='MATERIAL.pit')
        m.torus(-0.45, 1.4, -0.4, 0.3, 0.02, Z + 'coolingTower*1.2', segs=10, sides=4, detail=True)
        m.anchor('smoke', -0.45, 1.45, -0.4)
        b = (0.0, 0, -0.2, 0.84, 0.6, 1.0)
        hall(m, b, era, roof=('monitor' if era != GLASS else 'flat'), sides='nsew', rows=2, dock=('s', 2))
        stack(m, 0.6, -0.6, 0.08, 1.6, era)
        pipes(m, -0.1, 0.4, -0.45, 0.5)
    elif shape == 2:
        # A chemical works: reactor columns, tanks and pipe racks.
        for k in range(5):
            m.cyl(-0.72 + k * 0.2, 0, -0.66, 0.08, 1.5 - (k % 3) * 0.3, 'MATERIAL.steelPale', segs=6, keep=(k % 2 == 0), detail=(k % 2 == 1))
        for k in range(4):
            tank(m, 0.3 + (k % 2) * 0.46, -0.6 + (k // 2) * 0.5, 0.2, 0.36, (ACCENT if k % 2 else Z + 'tankWhite'))
        pipes(m, -0.8, 0.8, 0.14, 0.5)
        pipes(m, -0.8, 0.1, -0.36, 0.36)
        b = (-0.8, 0, 0.36, 1.3, 0.34, 0.46)
        hall(m, b, era, wall=WALL2, roof='flat', sides='nsew', dock=('s', 3))
        stack(m, 0.72, 0.56, 0.06, 1.7, era, role=Z + 'stackRed')
    else:
        # Grain or cement: four silos, a head house and a long shed.
        for k in range(4):
            m.cyl(-0.6 + (k % 2) * 0.46, 0, -0.62 + (k // 2) * 0.46, 0.22, 1.2, Z + 'silo', segs=8, keep=True)
        m.box(-0.6, 1.2, -0.62, 0.46, 0.26, 0.46, WALL2, top=ROOF, band=False, keep=True)
        m.tube([(-0.14, 1.36, -0.4), (0.5, 0.56, 0.2)], 0.045, Z + 'conveyor', keep=True)
        b = (0.06, 0, 0.0, 0.78, 0.46, 0.8)
        hall(m, b, era, roof=('gable' if era != GLASS else 'flat'), sides='nse', dock=('s', 2))
        stack(m, 0.6, -0.6, 0.07, 1.5, era)


# ------------------------------------------------------------------ stage 5: complexes (3 x 3)

def complex_(m, shape, era):
    if shape == 0:
        # A mill complex: a great saw-tooth shed, three chimneys and a tank.
        b = (-1.26, 0, -0.2, 2.5, 0.7, 1.36)
        hall(m, b, era, roof=('saw' if era != GLASS else 'flat'), sides='nesw', rows=2, dock=('s', 6), teeth=6)
        for k in range(3):
            stack(m, -0.9 + k * 0.9, -0.86, 0.12, 2.4 - k * 0.2, era)
        m.box(-1.26, 0, -1.28, 1.6, 0.4, 0.6, WALL2, top=FLAT, band=False)
        tank(m, 0.95, -0.9, 0.3, 0.5, ACCENT)
        pipes(m, -1.2, 1.2, -0.4, 0.56)
    elif shape == 1:
        # A works with a great cooling tower, a hall and one tall chimney.
        m.lathe(-0.6, 0, -0.5, [(0.56, 0), (0.44, 0.7), (0.36, 1.4), (0.36, 1.8), (0.4, 2.1)], Z + 'coolingTower', segs=12, keep=True, cap='MATERIAL.pit')
        m.torus(-0.6, 2.1, -0.5, 0.4, 0.025, Z + 'coolingTower*1.2', segs=12, sides=4, detail=True)
        m.anchor('smoke', -0.6, 2.15, -0.5)
        b = (0.0, 0, -0.3, 1.26, 0.86, 1.5)
        hall(m, b, era, roof=('monitor' if era != GLASS else 'flat'), sides='nsew', rows=2, dock=('s', 3))
        stack(m, 1.0, -0.95, 0.11, 2.6, era)
        pipes(m, -0.2, 0.9, -0.55, 0.9)
        m.box(-1.26, 0, 0.5, 1.1, 0.34, 0.7, WALL2, top=FLAT, band=False)
    elif shape == 2:
        # A refinery: fractioning columns, a tank farm, pipe racks and a flare.
        for k in range(6):
            m.cyl(-1.0 + (k % 3) * 0.42, 0, -0.9 + (k // 3) * 0.46, 0.11, 2.2 - (k % 3) * 0.4, 'MATERIAL.steelPale', segs=6, keep=(k % 2 == 0), detail=(k % 2 == 1))
            if k % 2 == 0:
                m.torus(-1.0 + (k % 3) * 0.42, 1.2, -0.9 + (k // 3) * 0.46, 0.14, 0.015, STEEL, segs=6, sides=4, detail=True)
        for k in range(4):
            tank(m, 0.5 + (k % 2) * 0.6, -0.8 + (k // 2) * 0.72, 0.27, 0.5, (ACCENT if k % 2 else Z + 'tankWhite'))
        pipes(m, -1.2, 1.2, 0.2, 0.7)
        pipes(m, -1.2, 0.2, -0.2, 0.5)
        b = (-1.2, 0, 0.6, 1.7, 0.42, 0.62)
        hall(m, b, era, wall=WALL2, roof='flat', sides='nsew', dock=('s', 4))
        stack(m, 1.15, 0.95, 0.055, 2.6, era, role=Z + 'stackRed')
    else:
        # A cement works: two great silos, a head house, a long hall and two chimneys.
        for k in range(2):
            m.cyl(-0.7 + k * 1.3, 0, -0.62, 0.58, 1.5, Z + 'silo', segs=10, keep=True)
            m.cyl(-0.7 + k * 1.3, 1.5, -0.62, 0.58, 0.16, Z + 'silo*0.9', segs=10, rtop=0.2, surface=False)
        m.box(-0.34, 0, -0.9, 0.56, 1.8, 0.56, WALL2, top=ROOF, band=False, keep=True)
        facade.windows(m, (-0.34, 1.3, -0.9, 0.56, 0.5, 0.56), 'nesw', rows=2, cols=2, role=WIN, fill=0.5, tall=0.5)
        b = (-1.22, 0, 0.26, 2.44, 0.7, 1.0)
        hall(m, b, era, roof=('gable' if era != GLASS else 'flat'), sides='nsew', rows=2, dock=('s', 6))
        for sx in (-1, 1):
            stack(m, sx * 1.15, 0.0, 0.1, 2.1 if sx > 0 else 1.9, era)
        m.tube([(-0.06, 1.7, -0.4), (-0.06, 1.0, 0.5)], 0.05, Z + 'conveyor', keep=True)


# ------------------------------------------------------------------ registration

STAGES = {1: workshop, 2: works, 3: factory, 4: plant, 5: complex_}
KIND = {1: 'zone12', 2: 'zone12', 3: 'zone34', 4: 'zone34', 5: 'zone5'}
SIZE = {1: 1, 2: 1, 3: 2, 4: 2, 5: 3}
WHAT = {
    1: ('A workshop', ('a gabled shed with a big door and a chimney', 'two sheds side by side', 'a storage tank beside a pump house', 'a lean-to workshop with a yard of crates')),
    2: ('A small works', ('a small mill under a saw-tooth roof', 'a warehouse with a loading dock', 'tanks, a pipe run and a pump house', 'a boiler house with a tall chimney')),
    3: ('A factory', ('a saw-tooth mill with two chimneys', 'a foundry with a roof monitor and a lower wing', 'a tank farm with a pipe rack', 'a warehouse with two silos and a conveyor')),
    4: ('An industrial plant', ('a big hall with three chimneys in a row', 'a cooling tower beside a turbine hall', 'a chemical works of columns, tanks and pipes', 'four silos, a head house and a shed')),
    5: ('An industrial complex', ('a great saw-tooth shed with three chimneys and a tank', 'a works with a great cooling tower', 'a refinery of columns, tanks and pipe racks', 'a cement works with two great silos')),
}
LOOK = {
    BRICK: 'Brick era: saw-tooth and gabled roofs with glazed north lights, tall brick chimneys with a red band.',
    CONCRETE: 'Concrete era: flat sheds with high window bands and loading docks, slim striped flues, tanks and pipe racks.',
    GLASS: 'Glass era: clean boxes with ribbon windows and an accent stripe, solar roofs, short steel vents.',
}
HUE = 'Identity: the olive and khaki industrial wall slots under olive-grey roofs, with the ochre or rust accent on doors and tanks.'

for _stage, _fn in STAGES.items():
    for _shape in range(4):
        for _era in range(3):
            register(
                f'zoning/i{_stage}_{_shape}_{_era}', (SIZE[_stage], SIZE[_stage]), KIND[_stage], _fn,
                brief=f'{WHAT[_stage][0]} of the {ERA_NAME[_era]} era: {WHAT[_stage][1][_shape]}. Silhouette: {LOOK[_era]} {HUE}',
                slots=slots('i', _stage, _shape, _era), args={'shape': _shape, 'era': _era}, source=__file__,
            )
