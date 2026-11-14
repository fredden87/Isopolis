"""Parks and recreation (plan step 2.5): small park, fountain, big park, zoo, stadium, marina.

The fountain's spray starts at its `spray` anchor. The marina's water side is +Z: its piers reach
over the water past the footprint and its piles stand in it, which the model declares
(`overhang`, `below`). The moored boats are separate models placed by the view.
"""
import math

from isokit import facade, kit, model

Y = 0.03
P = 'PARKS.'
PATH = 'NATURE.path'
WATER = 'NATURE.pool'
LAMP = 'MATERIAL.glassDark|GLOW.lamp?'


def _lamp(m, x, z, h=0.3, y=Y):
    kit.lamp(m, x, z, h=h, y=y)


@model('recreation/smallPark', footprint=(1, 1), kind='landmark', brief='''
    A pocket park: a lawn crossed by two paths, three trees, a flower bed and a bench under a lamp.
    Silhouette: a clump of round and pointed crowns over a green square.
    Identity: groomed lawn green (NATURE.lawn) with bright flower dots.''')
def small_park(m):
    kit.pad(m, 1, 1, 'NATURE.lawn', h=Y, inset=0.02)
    m.flat(-0.48, Y, -0.07, 0.96, 0.14, PATH)
    m.flat(-0.07, Y + 0.001, -0.48, 0.14, 0.96, PATH)
    m.cyl(0, Y, 0, 0.14, 0.02, 'MATERIAL.stoneGrey', segs=8, keep=True)
    m.boxc(0, Y + 0.02, 0, 0.08, 0.1, 0.08, P + 'stone', band=False, keep=True)
    m.lathe(0, Y + 0.12, 0, [(0.03, 0.0), (0.04, 0.06), (0.02, 0.12), (0.03, 0.16), (0, 0.2)], 'SERVICES.museum.statue', segs=6, keep=True)
    for sx in (0.14, 0.4):
        for sz in (-0.4, -0.16):
            m.box(sx, Y, sz, 0.02, 0.2, 0.02, P + 'gazeboPost', band=False, detail=True, surface=False)
    m.box(0.12, Y + 0.2, -0.42, 0.32, 0.02, 0.3, P + 'fence', band=False, keep=True)
    kit.tree(m, -0.28, -0.28, 1.5, 'round', y=Y, seed=1)
    kit.tree(m, -0.3, 0.02, 1.0, 'round', leaf='NATURE.leafLight', y=Y, seed=2)
    kit.tree(m, -0.27, 0.3, 1.3, 'cone', y=Y, seed=3)
    kit.flowerbed(m, 0.2, 0.22, 0.22, 0.08, y=Y)
    kit.flowerbed(m, 0.2, 0.34, 0.22, 0.08, colours=('NATURE.flowers.2', 'NATURE.flowers.3'), y=Y)
    kit.bench(m, 0.24, 0.13, 'x', y=Y)
    _lamp(m, 0.12, 0.13, 0.28)
    kit.hedge(m, -0.47, 0.42, 0.34, 0.05, h=0.05, y=Y)
    kit.hedge(m, 0.13, -0.47, 0.34, 0.05, h=0.05, y=Y)


@model('recreation/fountain', footprint=(1, 1), kind='landmark', brief='''
    A plaza fountain: a round basin with a two-tiered stone bowl in a paved square.
    Silhouette: the stepped bowls and the jet above them, four lamps at the corners.
    Identity: pool blue (NATURE.pool) in pale stone on checkered paving.''')
def fountain(m):
    kit.pad(m, 1, 1, P + 'plaza', h=0.04, inset=0.02)
    y = 0.04
    for k in range(4):
        x = -0.24 if k % 2 == 0 else 0.24
        z = -0.24 if k < 2 else 0.24
        m.flat(x - 0.22, y, z - 0.22, 0.44, 0.44, P + 'tile' if k % 3 == 0 else P + 'tileLight')
    m.shell(0, y, 0, [(0.3, 0.0), (0.4, 0.0), (0.4, 0.1), (0.33, 0.1), (0.3, 0.06)], 'MATERIAL.stoneGrey', segs=14, keep=True)
    m.cyl(0, y, 0, 0.32, 0.075, 'NATURE.poolDeep', segs=14, cap=WATER, keep=True, surface=False)
    m.lathe(0, y + 0.07, 0, [(0.07, 0.0), (0.05, 0.12), (0.06, 0.17), (0.18, 0.21), (0.18, 0.235)], P + 'stone', segs=10, keep=True, cap=WATER)
    m.lathe(0, y + 0.3, 0, [(0.035, 0.0), (0.03, 0.08), (0.085, 0.11), (0.085, 0.125)], P + 'stone', segs=8, keep=True, cap=WATER)
    m.cyl(0, y + 0.42, 0, 0.012, 0.06, 'NATURE.poolLight', segs=4, detail=True)
    m.anchor('spray', 0, 0.47, 0)
    for (x, z) in ((-0.42, -0.42), (0.42, -0.42), (-0.42, 0.42), (0.42, 0.42)):
        kit.lamp(m, x, z, h=0.3, y=y)
        kit.bench(m, x * 0.95, z * 0.3, 'z', y=y)


@model('recreation/bigPark', footprint=(3, 3), kind='landmark', brief='''
    A city park: a looping path around a pond with an island, a red-roofed bandstand, a playground and many trees.
    Silhouette: a grove of mixed crowns with the pointed bandstand roof and the blue pond showing between them.
    Identity: lawn green (NATURE.lawn), pool blue and the red bandstand roof (PARKS.gazeboRoof).''')
def big_park(m):
    kit.pad(m, 3, 3, 'NATURE.lawn', h=Y, inset=0.02)
    # Looping gravel path with two spurs to the street.
    m.shell(0, Y, 0, [(0.98 * 1.05, 0.0), (1.14 * 1.05, 0.0), (1.14 * 1.05, 0.004), (0.98 * 1.05, 0.004)], PATH, segs=18, keep=True, squash=1 / 1.05)
    m.flat(-0.08, Y, 1.1, 0.16, 0.38, PATH)
    m.flat(1.1, Y, -0.08, 0.38, 0.16, PATH)
    # Pond with a sandy rim, an island and a small footbridge.
    m.cyl(0.32, Y, 0.3, 0.62, 0.008, PATH, segs=14, keep=True)
    m.cyl(0.32, Y + 0.008, 0.3, 0.55, 0.004, WATER, segs=14, cap='NATURE.poolLight', keep=True, surface=False)
    m.cyl(0.42, Y + 0.01, 0.42, 0.13, 0.03, 'NATURE.lawnLight', segs=8, keep=True)
    kit.tree(m, 0.42, 0.42, 1.0, 'round', y=Y + 0.04, seed=9)
    m.prism([(-0.16, Y + 0.012), (0.16, Y + 0.012), (0.1, Y + 0.06), (-0.1, Y + 0.06)], 0.36, 0.48, 'PARKS.fence', 'x', detail=True)
    # Bandstand.
    m.cyl(-0.45, Y, -0.45, 0.3, 0.07, P + 'stone', segs=6, cap=P + 'gazeboFloor', keep=True)
    for k in range(6):
        a = k / 6 * math.tau
        m.cyl(-0.45 + math.cos(a) * 0.24, Y + 0.07, -0.45 - math.sin(a) * 0.24, 0.014, 0.22, P + 'gazeboPost', segs=4, detail=True)
    m.cyl(-0.45, Y + 0.29, -0.45, 0.35, 0.03, P + 'gazeboPost', segs=6, keep=True)
    m.cyl(-0.45, Y + 0.32, -0.45, 0.33, 0.2, P + 'gazeboRoof', segs=6, rtop=0, keep=True)
    m.boxc(-0.45, Y + 0.52, -0.45, 0.03, 0.06, 0.03, 'MATERIAL.gold', band=False, detail=True)
    m.boxc(-0.45, Y + 0.25, -0.45, 0.06, 0.03, 0.06, 'GLOW.lens|GLOW.lamp', band=False, detail=True)
    # Playground on a sand patch.
    m.flat(0.55, Y, -0.78, 0.5, 0.4, 'NATURE.sandPit')
    m.slab((0.62, Y + 0.02, -0.46), (0.72, Y + 0.02, -0.46), (0.72, Y + 0.15, -0.7), (0.62, Y + 0.15, -0.7), 'SERVICES.school.slide', 0.012, detail=True)
    m.box(0.62, Y, -0.76, 0.1, 0.15, 0.06, 'SERVICES.school.blue', band=False, detail=True)
    m.box(0.84, Y, -0.72, 0.014, 0.16, 0.014, 'MATERIAL.iron', band=False, detail=True)
    m.box(0.98, Y, -0.72, 0.014, 0.16, 0.014, 'MATERIAL.iron', band=False, detail=True)
    m.box(0.84, Y + 0.16, -0.72, 0.154, 0.014, 0.014, 'MATERIAL.iron', band=False, detail=True)
    kinds = ['round', 'cone', 'round', 'poplar', 'round', 'cone', 'round', 'round', 'poplar', 'round', 'round', 'cone', 'round', 'round']
    trees = [(-1.3, -1.25, 1.6), (-0.95, -1.3, 1.3), (-1.3, -0.7, 1.4), (0.6, -1.3, 1.5), (1.25, -1.2, 1.7), (1.3, -0.55, 1.3), (-1.3, 0.55, 1.5), (-1.25, 1.25, 1.7),
             (-0.6, 1.32, 1.3), (1.3, 1.3, 1.6), (0.65, 1.32, 1.4), (-0.35, 0.35, 1.3), (0.2, -0.55, 1.2), (-0.75, 0.0, 1.25)]
    for k, (x, z, s) in enumerate(trees):
        kit.tree(m, x * 0.9, z * 0.9, s * 1.3, kinds[k], leaf=('NATURE.leafLight' if k % 3 == 0 else 'NATURE.leaf'), y=Y, seed=20 + k)
    kit.flowerbed(m, -0.2, 1.2, 0.08, 0.26, y=Y)
    kit.flowerbed(m, 0.12, 1.2, 0.08, 0.26, colours=('NATURE.flowers.2', 'NATURE.flowers.3'), y=Y)
    for (x, z, ax) in ((0.0, 1.0, 'x'), (1.0, 0.0, 'z'), (-0.75, -0.75, 'x'), (0.95, 0.95, 'x')):
        kit.bench(m, x, z, ax, y=Y)
    for (x, z) in ((0.75, 0.75), (-0.75, 0.75), (0.75, -0.75), (-1.05, -0.05)):
        _lamp(m, x, z, 0.32)
    m.ring(-1.47, Y, -1.47, 2.94, 0.04, 2.94, 0.03, 'NATURE.lawnLight', detail=True, surface='none')


def _fence(m, x0, z0, x1, z1, role=P + 'fence'):
    kit.fence(m, x0, z0, x1, z1, role, h=0.07, t=0.012, y=Y, keep=True)


def _giraffe(m, x, z, turn):
    Z = P + 'zoo.'
    with m.at(x, Y, z, turn=turn):
        with m.group():
            for (lx, lz) in ((-0.05, -0.03), (0.05, -0.03), (-0.05, 0.03), (0.05, 0.03)):
                m.box(lx - 0.012, 0, lz - 0.012, 0.024, 0.16, 0.024, Z + 'giraffe', band=False, detail=True)
            m.box(-0.08, 0.16, -0.04, 0.17, 0.08, 0.08, Z + 'giraffe', band=False, keep=True)
            m.prism([(0.04, 0.2), (0.1, 0.2), (0.15, 0.42), (0.11, 0.44)], -0.02, 0.02, Z + 'giraffe', 'z', keep=True)
            m.box(0.1, 0.4, -0.02, 0.08, 0.04, 0.04, Z + 'giraffe', band=False, detail=True)
            m.flat(-0.06, 0.24, -0.03, 0.05, 0.05, Z + 'giraffeSpot', detail=True)
            m.flat(0.02, 0.24, -0.02, 0.04, 0.04, Z + 'giraffeSpot', detail=True)


def _elephant(m, x, z, turn):
    Z = P + 'zoo.'
    with m.at(x, Y, z, turn=turn):
        with m.group():
            for (lx, lz) in ((-0.07, -0.05), (0.07, -0.05), (-0.07, 0.05), (0.07, 0.05)):
                m.box(lx - 0.022, 0, lz - 0.022, 0.044, 0.09, 0.044, Z + 'elephant', band=False, detail=True)
            m.box(-0.11, 0.07, -0.075, 0.22, 0.13, 0.15, Z + 'elephant', band=False, keep=True, bevel=0.02)
            m.box(0.1, 0.1, -0.05, 0.08, 0.1, 0.1, Z + 'elephant', band=False, detail=True)
            m.box(0.17, 0.02, -0.014, 0.028, 0.12, 0.028, Z + 'elephant', band=False, detail=True)
            m.box(0.1, 0.11, -0.085, 0.012, 0.08, 0.17, Z + 'elephant*0.9', band=False, detail=True)


@model('recreation/zoo', footprint=(4, 4), kind='hero', brief='''
    A zoo: fenced paddocks with giraffes and elephants, a penguin rock with a pool, a glass aviary and a gatehouse.
    Silhouette: the faceted aviary dome and the white ice rock among paddocks and trees, giraffe necks above the fences.
    Identity: paddock green (PARKS.zoo.lawn) with giraffe ochre and the yellow gate sign.''')
def zoo(m):
    Z = P + 'zoo.'
    kit.pad(m, 4, 4, Z + 'lawn', h=Y, inset=0.03)
    # Paths: a main avenue from the gate and a cross walk.
    m.flat(-0.14, Y, -1.9, 0.28, 3.8, PATH)
    m.flat(-1.9, Y + 0.001, -0.14, 3.8, 0.28, PATH)
    m.cyl(0, Y, 0, 0.36, 0.006, PATH, segs=10, keep=True)
    # Gatehouse on the street side (+Z) with a lit sign between two posts.
    for sx in (-1, 1):
        m.box(sx * 0.3 - 0.07, Y, 1.66, 0.14, 0.42, 0.14, Z + 'gatePost', band=False, keep=True)
        m.hip(sx * 0.3, Y + 0.42, 1.73, 0.2, 0.08, 0.2, Z + 'gate', ridge=0, detail=True)
    m.box(-0.3, Y + 0.3, 1.7, 0.6, 0.1, 0.05, Z + 'gateSign|PARKS.zoo.gateGlow', band=False, keep=True)
    kiosk = (0.5, Y, 1.5, 0.4, 0.22, 0.3)
    m.box(*kiosk, Z + 'gatePost', covered=True, band=False)
    m.hip(0.7, Y + 0.22, 1.65, 0.5, 0.12, 0.4, Z + 'gate', ridge=0.1, keep=True)
    facade.windows(m, kiosk, 'sw', rows=1, cols=2, role=LAMP, tall=0.5, base=0.3)
    # Giraffe paddock (north-west) with a feeding tower.
    _fence(m, -1.85, -1.85, -0.3, -1.85)
    _fence(m, -1.85, -1.85, -1.85, -0.3)
    _fence(m, -0.3, -1.85, -0.3, -0.3)
    _fence(m, -1.85, -0.3, -0.3, -0.3)
    m.flat(-1.8, Y, -1.8, 1.45, 1.45, 'NATURE.dirt')
    _giraffe(m, -1.3, -1.2, 0)
    _giraffe(m, -0.8, -0.8, 1.6)
    _giraffe(m, -1.4, -0.6, 3)
    m.box(-0.75, Y, -1.7, 0.3, 0.44, 0.26, 'MATERIAL.woodLight', top='MATERIAL.wood', band=False)
    kit.tree(m, -1.6, -1.6, 1.4, 'palm', y=Y, seed=4)
    # Elephant paddock (north-east) with a waterhole and a rock.
    _fence(m, 0.3, -1.85, 1.85, -1.85)
    _fence(m, 1.85, -1.85, 1.85, -0.3)
    _fence(m, 0.3, -1.85, 0.3, -0.3)
    _fence(m, 0.3, -0.3, 1.85, -0.3)
    m.flat(0.35, Y, -1.8, 1.45, 1.45, 'NATURE.dirt')
    m.cyl(1.4, Y, -0.8, 0.3, 0.008, WATER, segs=9, keep=True)
    _elephant(m, 0.9, -1.2, 0.3)
    _elephant(m, 1.35, -1.4, 2.2)
    m.blob(0.7, Y - 0.06, -0.7, 0.18, 0.12, 0.15, 'PARKS.stone', seed=5, keep=True, floor=Y)
    # Penguin rock (south-west): an ice hill beside a pool.
    m.ring(-1.86, Y, 0.34, 1.5, 0.08, 1.5, 0.04, 'MATERIAL.concreteLight', keep=True)
    m.flat(-1.82, Y + 0.02, 0.38, 1.42, 1.42, 'NATURE.poolLight')
    m.blob(-1.25, Y - 0.1, 0.95, 0.42, 0.26, 0.36, Z + 'ice', seed=6, jitter=0.2, keep=True, floor=Y)
    m.blob(-0.85, Y - 0.06, 1.4, 0.24, 0.14, 0.22, Z + 'iceTop', seed=7, jitter=0.2, keep=True, floor=Y)
    for (px, pz, py) in ((-1.35, 0.9, 0.36), (-1.1, 1.05, 0.33), (-0.85, 1.4, 0.2), (-1.5, 1.45, 0.02)):
        m.boxc(px, Y + py, pz, 0.04, 0.07, 0.04, Z + 'penguin', band=False, detail=True)
        m.boxc(px + 0.012, Y + py + 0.012, pz, 0.025, 0.045, 0.03, Z + 'penguinBelly', band=False, detail=True)
    # Aviary (south-east): a glass dome on a low wall.
    m.cyl(1.1, Y, 1.05, 0.62, 0.1, 'MATERIAL.concreteLight', segs=10, keep=True)
    m.dome(1.1, Y + 0.1, 1.05, 0.6, 0.52, Z + 'aviary|GLOW.lamp', segs=10, rings=3, keep=True)
    m.torus(1.1, Y + 0.1, 1.05, 0.61, 0.014, 'MATERIAL.steelDark', segs=10, sides=4, detail=True)
    m.cyl(1.1, Y + 0.62, 1.05, 0.03, 0.08, 'MATERIAL.steelDark', segs=5, detail=True)
    for (tx, tz, s, k) in ((0.35, 0.4, 1.3, 'round'), (1.8, 0.35, 1.2, 'palm'), (-0.4, 0.5, 1.2, 'round'), (-0.4, 1.8, 1.3, 'round'), (0.35, -0.2, 0.0, 'round'), (1.85, 1.85, 1.3, 'round')):
        if s:
            kit.tree(m, tx, tz, s, k, y=Y, seed=tx)
    for (lx, lz) in ((0.25, 0.25), (-0.25, 1.2), (0.25, -1.0), (-1.0, -0.2), (1.0, 0.25)):
        _lamp(m, lx, lz, 0.3)
    kit.bench(m, 0.3, 0.9, 'z', y=Y)
    kit.bench(m, -0.3, -0.9, 'z', y=Y)


@model('recreation/stadium', footprint=(4, 4), kind='hero', brief='''
    A stadium: an oval bowl of three tiers of seats around a striped pitch, under a white ring roof with four floodlight masts.
    Silhouette: the big oval with its roof ring and the masts at the corners.
    Identity: home red and away blue seat blocks (PARKS.stadium.home / away) around turf green.''')
def stadium(m):
    S = P + 'stadium.'
    kit.pad(m, 4, 4, S + 'lot', h=0.04, inset=0.03)
    y = 0.04
    for k in range(8):
        m.flat(-1.0 + k * 0.25, y, -0.62, 0.25, 1.24, 'NATURE.turf' if k % 2 == 0 else 'NATURE.turfLight')
    m.flat(-0.006, y + 0.002, -0.62, 0.012, 1.24, 'MATERIAL.marking', detail=True)
    m.ring(-1.0, y + 0.002, -0.62, 2.0, 0.003, 1.24, 0.016, 'MATERIAL.marking', detail=True)
    m.cyl(0, y + 0.002, 0, 0.16, 0.002, 'MATERIAL.marking', segs=10, detail=True)
    m.cyl(0, y + 0.003, 0, 0.145, 0.002, 'NATURE.turf', segs=10, detail=True)
    for sx in (-1, 1):
        m.box(sx * 0.98 - 0.006, y, -0.09, 0.012, 0.07, 0.18, 'MATERIAL.white', band=False, detail=True)
    # The bowl: one closed profile swept around an oval. Edges 1, 3, 5 are the three tiers.
    prof = [(1.14, 0.0), (1.14, 0.06), (1.38, 0.28), (1.38, 0.32), (1.62, 0.52), (1.62, 0.56), (1.84, 0.76), (1.86, 0.88), (1.86, 0.0)]

    def role(edge, seg, n):
        if edge in (1, 3, 5):
            if edge == 3:
                return S + 'seat'
            return S + 'home' if ((seg * 28 // n + 3) // 7) % 2 == 0 else S + 'away'
        if edge == 7:
            return S + 'facade|PARKS.stadium.facadeGlow' if seg % 2 == 0 else S + 'facade'
        if edge == 0:
            return S + 'concourse'
        return S + 'stand'

    m.shell(0, y, 0, prof, S + 'stand', segs=28, squash=0.82, role_of=role, keep=True)
    # Roof ring over the upper tier, on raking struts.
    m.shell(0, y, 0, [(1.5, 0.96), (1.9, 0.9), (1.9, 0.93), (1.5, 0.99)], S + 'roof', segs=28, squash=0.82, keep=True)
    for k in range(14):
        a = (k + 0.5) / 14 * math.tau
        m.tube([(math.cos(a) * 1.86, y + 0.76, -math.sin(a) * 1.86 * 0.82), (math.cos(a) * 1.88, y + 0.92, -math.sin(a) * 1.88 * 0.82)], 0.016, S + 'mast', detail=True)
    # The outer wall: a rib at every bay, dark arches at the foot and a rim under the roof.
    for k in range(28):
        a = k / 28 * math.tau
        m.tube([(math.cos(a) * 1.875, y, -math.sin(a) * 1.875 * 0.82), (math.cos(a) * 1.875, y + 0.88, -math.sin(a) * 1.875 * 0.82)], 0.022, S + 'roofUnder', keep=(k % 2 == 0), detail=(k % 2 == 1))
    m.shell(0, y, 0, [(1.87, 0.5), (1.9, 0.5), (1.9, 0.56), (1.87, 0.56)], S + 'concourse', segs=28, squash=0.82, keep=True)
    if not m.far:
        for k in range(28):
            a0, a1 = (k + 0.22) / 28 * math.tau, (k + 0.78) / 28 * math.tau
            p0 = (math.cos(a0) * 1.868, -math.sin(a0) * 1.868 * 0.82)
            p1 = (math.cos(a1) * 1.868, -math.sin(a1) * 1.868 * 0.82)
            m.decal((p0[0], y, p0[1]), (p1[0], y, p1[1]), (p1[0], y + 0.26, p1[1]), (p0[0], y + 0.26, p0[1]), 'MATERIAL.pit')
    # Entrances: four gates through the facade with canopies.
    for (gx, gz, t) in ((0, 1.56, 0), (0, -1.56, 2), (1.76, 0, 1), (-1.76, 0, 3)):
        with m.at(gx, y, gz, turn=t):
            m.box(-0.2, 0, -0.06, 0.4, 0.26, 0.12, S + 'concourse', band=False, keep=True)
            m.box(-0.26, 0.26, -0.02, 0.52, 0.03, 0.2, S + 'home', band=False, keep=True)
    # Floodlight masts on the diagonals.
    for (x, z) in ((-1.75, -1.65), (1.75, -1.65), (-1.75, 1.65), (1.75, 1.65)):
        m.cyl(x, y, z, 0.045, 1.75, S + 'mast', segs=6, rtop=0.03, keep=True)
        fx, fz = -math.copysign(0.06, x), -math.copysign(0.06, z)
        m.boxc(x + fx, y + 1.68, z + fz, 0.3, 0.16, 0.3, S + 'lampBox', band=False, keep=True)
        m.boxc(x + fx * 1.6, y + 1.7, z + fz * 1.6, 0.26, 0.12, 0.26, S + 'floodlight|PARKS.stadium.floodlightGlow', band=False, keep=True, surface=False)
    # Forecourt: ticket booths, flags, parked coaches.
    for k in range(3):
        kit.flagpole(m, -0.6 + k * 0.6, 1.86, S + ('home' if k % 2 == 0 else 'away'), h=0.44, y=y)
    for sx in (-1, 1):
        m.box(sx * 1.2 - 0.12, y, 1.74, 0.24, 0.16, 0.16, S + 'facade', top=S + 'concourse', band=False, detail=True)


@model('recreation/marina', footprint=(3, 3), kind='landmark', overhang=1.15, below=0.5, brief='''
    A marina: a white clubhouse with a blue roof and a veranda, a boat shed with a slipway, a boardwalk and three finger piers into the water (+Z).
    Silhouette: two gabled sheds behind a long deck, with thin piers reaching out among the boats.
    Identity: white clubhouse with a blue roof (PARKS.marina.clubRoof), weathered timber decks and a red pennant.''')
def marina(m):
    M = P + 'marina.'
    m.box(-1.48, 0, -1.48, 2.96, 0.04, 2.06, M + 'ground', band=False, keep=True, solid=False)
    y = 0.04
    # Clubhouse with a veranda toward the water.
    club = (-1.44, y, -1.42, 1.2, 0.42, 0.8)
    m.box(*club, M + 'club', covered=True)
    facade.windows(m, club, 'nsew', rows=1, cols={'n': 5, 's': 5, 'e': 3, 'w': 3}, role=LAMP, frame=M + 'clubTop', fill=0.5, tall=0.5, base=0.3, skip=lambda s, r, c: s == 's' and c == 2)
    facade.door(m, club, 's', 0.6, M + 'clubRoof', width=0.12, height=0.2)
    m.gable(-0.84, y + 0.42, -1.02, 1.2, 0.26, 0.8, M + 'clubRoof', 'x', overhang=0.04, wall=M + 'club')
    m.slab((-1.46, y + 0.3, -0.34), (-0.22, y + 0.3, -0.34), (-0.22, y + 0.38, -0.62), (-1.46, y + 0.38, -0.62), M + 'clubRoof', 0.015, keep=True)
    for k in range(4):
        m.box(-1.43 + k * 0.4, y, -0.38, 0.025, 0.3, 0.025, 'MATERIAL.white', band=False, detail=True, surface=False)
    m.boxc(-0.84, y + 0.7, -1.02, 0.03, 0.3, 0.03, 'MATERIAL.white', band=False, keep=True)
    m.slab((-0.82, y + 1.0, -1.02), (-0.82, y + 0.88, -1.02), (-0.66, y + 0.94, -1.02), (-0.82, y + 1.0, -1.019), M + 'pennant', 0.006, under=M + 'pennant', keep=True)
    # Boat shed with a big door and a slipway.
    shed = (0.3, y, -1.42, 1.1, 0.48, 0.9)
    m.box(*shed, M + 'shed', covered=True)
    m.gable(0.85, y + 0.48, -0.97, 1.1, 0.22, 0.9, M + 'shedRoof', 'x', overhang=0.03, wall=M + 'shedTop')
    facade.panel(m, shed, 's', 0.22, 0.88, y, y + 0.38, M + 'shedDoor')
    facade.windows(m, shed, 'e', rows=1, cols=3, role=LAMP, tall=0.3, base=0.5)
    m.prism([(-0.5, y), (0.6, 0.0), (0.6, 0.0 - 0.02), (-0.5, y - 0.03)], 0.55, 1.15, 'MATERIAL.concreteDark', 'x', keep=True)
    with m.at(0.85, y + 0.02, -0.3, turn=0):
        m.box(-0.07, 0, -0.2, 0.14, 0.07, 0.36, 'PARKS.boat.hulls.2', band=False, detail=True, bevel=0.02)
    # Boardwalk along the shore with planks.
    m.box(-1.48, 0.0, 0.55, 2.96, 0.06, 0.95, 'MATERIAL.deck', top=M + 'deckTop', band=False, keep=True)
    for k in range(1, 12):
        m.flat(-1.48 + k * 0.247, 0.06, 0.56, 0.012, 0.93, M + 'plank', detail=True)
    # Finger piers on piles.
    for x in (-1.05, -0.05, 0.95):
        m.box(x - 0.07, -0.02, 1.5, 0.14, 0.07, 1.1, 'MATERIAL.deck', top=M + 'deckTop', band=False, keep=True)
        for z in (1.7, 2.1, 2.5):
            m.box(x - 0.09, -0.46, z - 0.02, 0.04, 0.6, 0.04, M + 'pile', band=False, keep=(z == 2.5), surface=False)
            m.box(x + 0.05, -0.46, z - 0.02, 0.04, 0.6, 0.04, M + 'pile', band=False, detail=True, surface=False)
    for x in (-1.3, -0.3, 0.7, 1.35):
        kit.lamp(m, x, 0.62, h=0.3, y=0.06)
    m.boxc(1.2, 0.06, 1.1, 0.12, 0.08, 0.12, 'MATERIAL.caution', band=False, detail=True)
    for k in range(3):
        m.box(-0.1 + k * 0.1, y, -1.3, 0.07, 0.035, 0.3, f'PARKS.boat.hulls.{k}', band=False, detail=True)
    kit.tree(m, -1.3, 0.2, 1.1, 'palm', y=y, seed=1)
    kit.tree(m, 1.36, 0.25, 1.0, 'palm', y=y, seed=2)
