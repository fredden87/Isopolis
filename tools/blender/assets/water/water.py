"""The four water structures (plan step 2.3). The water side of the pump and of the desalination
plant is +Z; the view turns them to the shore. The treatment plant's rotating scraper bridge is the
node `scraper`, placed by the view on the `scraper` anchors (the clarifier centres).
"""
import math

from isokit import facade, kit, model

Y = kit.PAD
LAMP = 'MATERIAL.glassDark|GLOW.lamp?'
COOL = 'MATERIAL.glassDark|GLOW.cool?'
STEEL = 'MATERIAL.steel'
W = 'WATERWORKS.'


@model('water/pump', footprint=(1, 1), kind='landmark', brief='''
    A small brick pump house with a hipped roof, an intake pipe and a wellhead on the water side (+Z).
    Silhouette: a tiny house with a fat blue pipe leaving it and a vent pipe beside it.
    Identity: warm brick (WATERWORKS.pump.wall) and the blue pipe (WATERWORKS.pump.pipe).''')
def pump(m):
    P = W + 'pump.'
    kit.pad(m, 1, 1, 'MATERIAL.concrete', inset=0.04)
    house = (-0.37, Y, -0.38, 0.56, 0.4, 0.5)
    m.box(*house, P + 'wall', covered=True)
    facade.band(m, house, Y + 0.34, 0.03, P + 'wallTop', out=0.012)
    facade.windows(m, house, 'new', rows=1, cols={'n': 2, 'e': 2, 'w': 2}, role=LAMP, frame='MATERIAL.whiteWarm', fill=0.6, tall=0.5, base=0.26)
    facade.windows(m, house, 's', rows=1, cols=2, role=LAMP, frame='MATERIAL.whiteWarm', fill=0.6, tall=0.5, base=0.26, skip=lambda s, r, c: c == 0)
    facade.door(m, house, 's', 0.16, 'MATERIAL.woodDark', width=0.1, height=0.18)
    m.hip(-0.09, Y + 0.4, -0.13, 0.66, 0.22, 0.6, P + 'roof', ridge=0.1, keep=True)
    m.cyl(-0.26, Y + 0.5, -0.24, 0.025, 0.2, STEEL, segs=5, detail=True)
    # Intake pipe to the water, with a valve wheel, and the wellhead.
    m.tube([(0.2, Y + 0.1, -0.05), (0.2, Y + 0.1, 0.45)], 0.07, P + 'pipe', segs=6, keep=True)
    m.cyl(0.2, Y, 0.28, 0.1, 0.22, P + 'head', segs=8, keep=True)
    m.cyl(0.2, Y + 0.22, 0.28, 0.06, 0.03, 'SIGNAL.red', segs=6, detail=True)
    m.torus(0.2, Y + 0.1, 0.36, 0.075, 0.012, P + 'head', segs=8, sides=4, detail=True)
    m.cyl(0.34, Y, -0.32, 0.04, 0.34, STEEL, segs=6, keep=True)
    m.boxc(0.34, Y + 0.34, -0.32, 0.12, 0.03, 0.03, STEEL, band=False, detail=True)
    m.cyl(-0.3, Y, 0.3, 0.09, 0.2, P + 'head', segs=8, keep=True)
    m.dome(-0.3, Y + 0.2, 0.3, 0.09, 0.05, P + 'head', segs=8, rings=2, detail=True)
    kit.fence_ring(m, -0.45, -0.45, 0.9, 0.9)


@model('water/tower', footprint=(2, 2), kind='landmark', brief='''
    A water tower: a round blue tank on four splayed legs with cross bracing.
    Silhouette: the tank high above everything around it, with a white band and a red top light.
    Identity: sky blue tank (WATERWORKS.tower.tank) with a white band.''')
def tower(m):
    T = W + 'tower.'
    kit.pad(m, 2, 2, 'MATERIAL.gravel', inset=0.05)
    legs = [(-0.48, -0.48), (0.48, -0.48), (0.48, 0.48), (-0.48, 0.48)]
    for (x, z) in legs:
        m.boxc(x * 1.35, Y, z * 1.35, 0.16, 0.06, 0.16, 'MATERIAL.concreteDark', band=False, detail=True)
        m.tube([(x * 1.35, Y, z * 1.35), (x, 1.35, z)], 0.045, T + 'leg', keep=True)
    for k in range(4):
        ax, az = legs[k]
        bx, bz = legs[(k + 1) % 4]
        for (h, f) in ((0.45, 1.24), (0.9, 1.12)):
            m.tube([(ax * f, h, az * f), (bx * f, h, bz * f)], 0.022, T + 'brace', keep=(h < 0.5))
        m.tube([(ax * 1.24, 0.45, az * 1.24), (bx * 1.12, 0.9, bz * 1.12)], 0.018, T + 'brace', detail=True)
        m.tube([(bx * 1.24, 0.45, bz * 1.24), (ax * 1.12, 0.9, az * 1.12)], 0.018, T + 'brace', detail=True)
    m.cyl(0, Y, 0, 0.08, 1.32, T + 'riser', segs=8, keep=True)
    # The tank: a bowl, a drum and a shallow cone.
    m.lathe(0, 0, 0, [(0.16, 1.25), (0.5, 1.33), (0.72, 1.48), (0.74, 2.05), (0.6, 2.24), (0.0, 2.4)], T + 'tank', segs=16, keep=True)
    m.cyl(0, 1.7, 0, 0.752, 0.07, T + 'band', segs=16, keep=True, surface=False)
    m.torus(0, 2.05, 0, 0.75, 0.02, T + 'leg', segs=16, sides=4, detail=True)
    m.torus(0, 1.42, 0, 0.82, 0.014, T + 'leg', segs=12, sides=4, detail=True)
    m.box(0.72, 1.3, -0.02, 0.025, 0.78, 0.04, T + 'brace', band=False, detail=True)
    m.cyl(0, 2.4, 0, 0.03, 0.12, STEEL, segs=5, detail=True)
    m.boxc(0, 2.52, 0, 0.06, 0.06, 0.06, 'SIGNAL.red|GLOW.red', band=False, keep=True)
    # Valve house at the foot.
    hut = (0.5, Y, 0.56, 0.3, 0.2, 0.26)
    m.box(*hut, 'WATERWORKS.treatment.hall', top='WATERWORKS.treatment.hallTop', band=False)
    facade.door(m, hut, 's', 0.15, T + 'riser', width=0.08, height=0.13)
    kit.fence_ring(m, -0.92, -0.92, 1.84, 1.84)


def _clarifier(m, x, z, r):
    m.cyl(x, Y, z, r, 0.24, W + 'clarifier', segs=16, cap=W + 'clarifierTop', keep=True)
    m.cyl(x, Y + 0.24, z, r - 0.05, 0.006, W + 'water', segs=16, keep=True, surface=False)
    m.cyl(x, Y + 0.24, z, 0.06, 0.1, STEEL, segs=6, detail=True)
    m.anchor('scraper', x, 0, z)


@model('water/treatment', footprint=(2, 2), kind='landmark', brief='''
    A water treatment works: two round clarifiers with turning scraper bridges, aeration basins and a control house.
    Silhouette: low and wide, two water-filled circles beside a long green basin.
    Identity: pale concrete tanks (WATERWORKS.clarifier) around blue water and green sludge.''')
def treatment(m):
    T = W + 'treatment.'
    kit.pad(m, 2, 2, T + 'ground', inset=0.03)
    _clarifier(m, -0.42, -0.42, 0.46)
    _clarifier(m, 0.45, -0.42, 0.42)
    # Aeration basins: three lanes divided by walkways.
    m.box(-0.92, Y, 0.1, 1.04, 0.2, 0.78, T + 'basin', band=False, keep=True)
    for k in range(3):
        m.flat(-0.88 + k * 0.335, Y + 0.2, 0.14, 0.3, 0.7, T + 'sludge' if k != 1 else W + 'water')
    m.box(-0.92, Y + 0.2, 0.46, 1.04, 0.025, 0.05, STEEL, band=False, detail=True)
    for k in range(5):
        m.box(-0.9 + k * 0.25, Y + 0.225, 0.47, 0.012, 0.05, 0.012, 'MATERIAL.steelDark', band=False, detail=True, surface=False)
    # Control building with a lamp mast, pipes between the tanks.
    hall = (0.26, Y, 0.2, 0.62, 0.4, 0.62)
    m.box(*hall, T + 'hall', top=T + 'hallTop')
    facade.windows(m, hall, 'nsew', rows=1, cols=3, role=LAMP, tall=0.5, base=0.3, skip=lambda s, r, c: s == 's' and c == 1)
    facade.door(m, hall, 's', 0.31, 'MATERIAL.steelDark', width=0.1, height=0.2)
    facade.parapet(m, hall, T + 'hall*0.9', h=0.03, top=T + 'hallTop')
    kit.roof_units(m, 0.3, Y + 0.4, 0.24, 0.5, 0.5, 2, n=2)
    kit.pipe(m, [(-0.42, Y + 0.08, 0.02), (-0.42, Y + 0.08, 0.12)], 0.035, 'WATERWORKS.pump.pipe')
    kit.pipe(m, [(0.45, Y + 0.08, -0.02), (0.45, Y + 0.08, 0.2)], 0.035, 'WATERWORKS.pump.pipe')
    m.cyl(0.78, Y, 0.88, 0.035, 0.5, STEEL, segs=6, keep=True)
    m.boxc(0.78, Y + 0.5, 0.88, 0.08, 0.05, 0.08, 'MATERIAL.glassDark|GLOW.pale', band=False, detail=True)
    # The scraper bridge of a clarifier, around the node's origin.
    s = m.node('scraper')
    s.boxc(0, 0.31, 0, 0.84, 0.03, 0.06, 'MATERIAL.caution', band=False, keep=True)
    s.boxc(0.38, 0.27, 0, 0.05, 0.07, 0.08, 'MATERIAL.steelDark', band=False, detail=True)
    for k in range(2):
        s.boxc(0, 0.34, -0.027 + k * 0.054, 0.84, 0.03, 0.006, 'MATERIAL.steelDark', band=False, detail=True)


@model('water/desalination', footprint=(3, 3), kind='landmark', brief='''
    A desalination plant: a long hall with a saw-tooth roof of glowing membrane panels, racks of pressure vessels and pipes to the sea (+Z).
    Silhouette: the toothed roof line, a round brine tank and two pipes running out to the shore.
    Identity: clean white cladding (WATERWORKS.desal.hall) with blue membranes and blue pipes.''')
def desalination(m):
    D = W + 'desal.'
    kit.pad(m, 3, 3, 'MATERIAL.gravel', inset=0.03)
    hall = (-1.4, Y, -1.4, 2.8, 0.7, 1.15)
    m.box(*hall, D + 'hall', top=D + 'hallTop')
    facade.windows(m, (hall[0], Y + 0.1, hall[2], hall[3], 0.52, hall[5]), 'nsew', rows=2, cols={'n': 12, 's': 12, 'e': 5, 'w': 5}, role=COOL, fill=0.62, tall=0.6)
    # Saw-tooth roof: four teeth, the steep glazed faces looking north (-Z).
    for k in range(4):
        x0 = -1.4 + k * 0.7
        m.prism([(-1.38, Y + 0.7), (-0.28, Y + 0.7), (-1.3, Y + 0.98)], x0 + 0.01, x0 + 0.69, D + 'membrane', 'x', roles=[D + 'hallTop', D + 'membrane', D + 'membraneBack|WATERWORKS.desal.membraneGlow'], cap=D + 'hall', keep=True, surface=(None if k == 0 else False))
    # Reverse-osmosis racks: three rows of long pressure vessels.
    for row in range(3):
        z = 0.06 + row * 0.32
        for x in (-1.3, -0.4, 0.5):
            m.box(x, Y, z - 0.03, 0.05, 0.32, 0.06, STEEL, band=False, detail=True, surface=False)
        for k in range(2):
            m.tube([(-1.32, Y + 0.12 + k * 0.13, z), (0.56, Y + 0.12 + k * 0.13, z)], 0.05, D + 'pipe', segs=5, keep=(k == 1), detail=(k == 0))
    # Brine tank, and the intake and outfall running to the sea.
    kit.tank(m, 1.0, 0.35, 0.35, 0.56, D + 'tank', top=D + 'tankTop', ladder='MATERIAL.steelDark')
    m.anchor('steam', 1.0, 0.62 + Y, 0.35)
    m.tube([(0.9, Y + 0.1, 0.7), (0.9, Y + 0.05, 1.5)], 0.08, 'WATERWORKS.pump.pipe', segs=6, keep=True)
    m.tube([(1.25, Y + 0.1, 0.7), (1.25, Y + 0.05, 1.5)], 0.06, D + 'outfall', segs=6, keep=True)
    # Foam where the pipes reach the water: it lies on the slab edge, in sight.
    m.flat(0.8, Y, 1.37, 0.56, 0.1, D + 'spill')
    for (px, pz) in ((0.9, 0.95), (1.25, 0.95), (0.9, 1.3), (1.25, 1.3)):
        m.box(px - 0.1, Y, pz - 0.03, 0.2, 0.05, 0.06, 'MATERIAL.concreteDark', band=False, detail=True)
    # Pump house on the shore side and a small yard.
    ph = (-1.38, Y, 1.02, 0.7, 0.3, 0.38)
    m.box(*ph, D + 'hallTop', top=D + 'membraneBack', band=False)
    facade.windows(m, ph, 's', rows=1, cols=3, role=COOL, tall=0.5)
    kit.truck(m, -0.3, 1.24, 'VEHICLES.parked.0', D + 'tank', 'x')
    kit.lamp(m, 0.4, 1.4, h=0.4, glow='GLOW.lens|GLOW.cool')
    kit.lamp(m, -1.4, -0.1, h=0.4, glow='GLOW.lens|GLOW.cool')
