"""The four transport stations (plan step 2.4). The +Z side faces the road or the tracks: the
view turns the model there (`facing` in src/features/transport/render/stations.ts).
"""
from isokit import facade, kit, model

Y = kit.PAD
WIN = 'MATERIAL.glassDark|GLOW.lamp?'
T = 'TRANSPORT.'


def _bus(m, x, z, along='x'):
    with m.group():
        if along == 'x':
            m.box(x, Y + 0.012, z, 0.5, 0.15, 0.17, 'VEHICLES.bus', top='MATERIAL.white', band=False, keep=True, bevel=0.012)
            m.box(x + 0.03, Y + 0.085, z - 0.003, 0.44, 0.05, 0.176, 'MATERIAL.glassDark|GLOW.warm', band=False, detail=True)
        else:
            m.box(x, Y + 0.012, z, 0.17, 0.15, 0.5, 'VEHICLES.bus', top='MATERIAL.white', band=False, keep=True, bevel=0.012)
            m.box(x - 0.003, Y + 0.085, z + 0.03, 0.176, 0.05, 0.44, 'MATERIAL.glassDark|GLOW.warm', band=False, detail=True)


@model('transport/busDepot', footprint=(2, 2), kind='landmark', brief='''
    A bus depot: a garage hall with three tall bays facing the street (+Z) and buses on the apron.
    Silhouette: a broad low hall with a curved roof, yellow buses in front and a green sign on a post.
    Identity: orange-brown wall (TRANSPORT.busDepot.wall) and bus yellow (VEHICLES.bus).''')
def bus_depot(m):
    B = T + 'busDepot.'
    kit.pad(m, 2, 2, 'MATERIAL.concreteDark', inset=0.03)
    hall = (-0.92, Y, -0.92, 1.84, 0.5, 0.9)
    m.box(*hall, B + 'wall', covered=True)
    facade.band(m, hall, Y + 0.44, 0.06, B + 'parapet', out=0.015)
    # A shallow three-facet roof over the bays.
    m.prism([(hall[2] - 0.03, Y + 0.5), (hall[2] + hall[5] + 0.03, Y + 0.5), (hall[2] + hall[5] * 0.75, Y + 0.64), (hall[2] + hall[5] * 0.25, Y + 0.64)], hall[0] - 0.03, hall[0] + hall[3] + 0.03, B + 'roof', 'x', cap=B + 'wall', keep=True)
    for k, bx in enumerate((0.1, 0.68, 1.26)):
        facade.panel(m, hall, 's', bx, bx + 0.46, Y, Y + 0.36, B + 'door')
        facade.panel(m, hall, 's', bx + 0.03, bx + 0.43, Y + 0.37, Y + 0.43, B + 'sign|GLOW.lamp', lift=0.02)
        if k < 2:
            facade.relief(m, hall, 's', bx + 0.5, bx + 0.54, Y, Y + 0.44, 0.02, B + 'parapet', detail=True, surface=False, band=False)
    facade.windows(m, hall, 'new', rows=1, cols={'n': 8, 'e': 3, 'w': 3}, role=WIN, tall=0.3, base=0.5)
    for k in range(3):
        kit.skylight(m, -0.7 + k * 0.56, Y + 0.64, -0.6, 0.3, 0.2)
    # Apron with two buses, a fuel island and the sign.
    m.flat(-0.94, Y, 0.0, 1.88, 0.92, 'MATERIAL.asphalt')
    _bus(m, -0.62, 0.42)
    _bus(m, 0.08, 0.2)
    m.box(-0.86, Y, 0.1, 0.16, 0.03, 0.3, 'MATERIAL.concreteLight', band=False, detail=True)
    for k in range(2):
        m.box(-0.82, Y + 0.03, 0.14 + k * 0.14, 0.08, 0.12, 0.06, 'SIGNAL.red', band=False, detail=True)
    m.box(0.78, Y, 0.72, 0.03, 0.5, 0.03, 'MATERIAL.steelDark', band=False, keep=True)
    m.box(0.67, Y + 0.46, 0.7, 0.25, 0.14, 0.05, B + 'signBoard|TRANSPORT.busDepot.signGlow', band=False, keep=True)
    kit.lamp(m, -0.88, 0.88, h=0.38)


@model('transport/railStation', footprint=(2, 2), kind='landmark', brief='''
    A brick railway station: a gabled hall with a clock tower and a canopied platform on the track side (+Z).
    Silhouette: the clock tower and spire over a steep roof, a long flat canopy along the platform.
    Identity: red brick (TRANSPORT.railStation.hall) with a pale clock face.''')
def rail_station(m):
    R = T + 'railStation.'
    kit.pad(m, 2, 2, 'MATERIAL.gravel', inset=0.02, h=0.05)
    y = 0.05
    # Platform with a yellow edge line and a canopy on iron posts.
    m.box(-0.98, y, 0.44, 1.96, 0.08, 0.52, 'MATERIAL.concreteLight', band=False, keep=True)
    m.flat(-0.96, y + 0.08, 0.9, 1.92, 0.04, 'MATERIAL.safetyYellow')
    for px in (-0.85, -0.3, 0.25, 0.8):
        m.box(px, y + 0.08, 0.68, 0.035, 0.38, 0.035, 'MATERIAL.iron', band=False, detail=True, surface=False)
    m.slab((-0.98, y + 0.46, 0.94), (0.98, y + 0.46, 0.94), (0.98, y + 0.54, 0.4), (-0.98, y + 0.54, 0.4), R + 'canopyTop', 0.03, keep=True)
    m.box(-0.9, y + 0.44, 0.6, 1.8, 0.02, 0.05, 'GLOW.lens|GLOW.lamp', band=False, detail=True)
    for k in range(2):
        kit.bench(m, -0.5 + k * 1.0, 0.56, y=y + 0.08)
    # Hall with a steep roof and dormers.
    hall = (-0.86, y, -0.88, 1.72, 0.56, 1.2)
    m.box(*hall, R + 'hall', covered=True)
    facade.band(m, hall, y + 0.28, 0.03, R + 'clock*0.9', out=0.012, detail=True)
    facade.windows(m, hall, 'nsew', rows=2, cols={'n': 7, 's': 7, 'e': 4, 'w': 4}, role=WIN, frame=R + 'clock', fill=0.46, tall=0.56, base=0.24, skip=lambda s, r, c: s == 's' and r == 0 and c in (2, 4))
    for u in (0.61, 1.11):
        facade.door(m, hall, 's', u, 'MATERIAL.woodDark', width=0.14, height=0.2)
    m.gable(0, y + 0.56, -0.28, 1.72, 0.4, 1.2, R + 'roof', 'x', overhang=0.045, wall=R + 'hall')
    for k in range(3):
        facade.dormer(m, -0.56 + k * 0.56, y + 0.66, 0.1, 0.14, 0.09, 0.2, R + 'hall', R + 'roof', 's', win=WIN)
    # Clock tower astride the hall.
    tower = (-0.17, y, -0.94, 0.34, 1.32, 0.34)
    m.box(*tower, R + 'tower', covered=True)
    facade.band(m, tower, y + 1.05, 0.035, R + 'clock*0.9')
    for side in 'nesw':
        facade.panel(m, tower, side, 0.07, 0.27, y + 1.1, y + 1.28, R + 'clock|GLOW.pale')
    m.hip(0, y + 1.32, -0.77, 0.4, 0.34, 0.4, R + 'spire', ridge=0, keep=True)
    m.boxc(0, y + 1.66, -0.77, 0.02, 0.12, 0.02, 'MATERIAL.gold', band=False, detail=True)
    facade.chimney(m, 0.6, y + 0.6, -0.5, 0.42, R + 'tower', cap=R + 'clock')
    kit.lamp(m, -0.92, -0.9, h=0.36, y=y)
    kit.lamp(m, 0.92, -0.9, h=0.36, y=y)


@model('transport/subwayStation', footprint=(1, 1), kind='landmark', brief='''
    A subway entrance: a stair well under a glass canopy, with a round blue sign on a post.
    Silhouette: a small tilted glass roof over a dark opening, the lit ring sign beside it.
    Identity: pale blue glass (TRANSPORT.subwayStation.roof) and the blue sign.''')
def subway_station(m):
    S = T + 'subwayStation.'
    kit.pad(m, 1, 1, 'MATERIAL.sidewalk', inset=0.02)
    m.flat(-0.3, Y, -0.34, 0.6, 0.62, 'MATERIAL.pit')
    # Steps going down toward the back of the well.
    for k in range(4):
        m.flat(-0.28, Y + 0.002, 0.14 - k * 0.13, 0.56, 0.05, 'MATERIAL.concreteDark', detail=True)
    for (x, w, z, d) in ((-0.37, 0.07, -0.4, 0.7), (0.3, 0.07, -0.4, 0.7), (-0.37, 0.74, -0.42, 0.07)):
        m.box(x, Y, z, w, 0.17, d, 'MATERIAL.concreteDark', band=False, keep=True, surface=False)
    for px in (-0.35, 0.31):
        m.box(px, Y + 0.17, 0.24, 0.035, 0.3, 0.035, 'MATERIAL.iron', band=False, detail=True)
        m.box(px, Y + 0.17, -0.38, 0.035, 0.42, 0.035, 'MATERIAL.iron', band=False, detail=True)
    m.slab((-0.4, Y + 0.47, 0.32), (0.4, Y + 0.47, 0.32), (0.4, Y + 0.61, -0.42), (-0.4, Y + 0.61, -0.42), S + 'roofTop', 0.025, keep=True)
    m.box(-0.3, Y + 0.42, 0.26, 0.6, 0.03, 0.03, 'GLOW.lens|GLOW.lamp', band=False, detail=True)
    m.box(0.37, Y, 0.3, 0.03, 0.62, 0.03, 'MATERIAL.iron', band=False, keep=True)
    m.cyl(0.385, Y + 0.6, 0.315, 0.09, 0.035, S + 'sign|GLOW.blue', segs=10, keep=True)
    m.box(-0.44, Y, 0.3, 0.1, 0.1, 0.1, 'NATURE.hedge', band=False, detail=True)


@model('transport/junction', footprint=(1, 1), kind='landmark', brief='''
    A rail-to-subway junction: a ramp between retaining walls where the track dives underground.
    Silhouette: a dark portal under a heavy lintel with rails running into it.
    Identity: weathered stone walls (TRANSPORT.junction.wall) and an amber signal lamp.''')
def junction(m):
    J = T + 'junction.'
    kit.pad(m, 1, 1, 'MATERIAL.gravel', inset=0.02)
    m.flat(-0.3, Y, -0.44, 0.6, 0.86, 'MATERIAL.pit')
    for x in (-0.42, 0.3):
        m.prism([(-0.46, Y), (0.44, Y), (0.44, Y + 0.08), (-0.46, Y + 0.34)], x, x + 0.12, J + 'wall', 'x', keep=True)
    m.box(-0.42, Y + 0.3, -0.46, 0.84, 0.14, 0.14, J + 'lintel', band=False, keep=True)
    m.box(-0.3, Y, -0.47, 0.6, 0.3, 0.02, T + 'tunnel', band=False, keep=True)
    for pz in (-0.3, -0.1, 0.1, 0.3):
        m.box(-0.24, Y + 0.005, pz, 0.48, 0.02, 0.05, T + 'sleeper', band=False, detail=True, surface=False)
    for x in (-0.13, 0.1):
        m.box(x, Y + 0.025, -0.44, 0.03, 0.02, 0.86, T + 'rail', band=False, keep=True, surface=False)
    m.boxc(0, Y + 0.44, -0.39, 0.1, 0.07, 0.03, 'SIGNAL.amber|GLOW.amber', band=False, keep=True)
    m.box(0.36, Y, 0.3, 0.025, 0.36, 0.025, 'MATERIAL.iron', band=False, detail=True)
    m.box(0.345, Y + 0.36, 0.285, 0.055, 0.1, 0.055, 'SIGNAL.green|GLOW.green', band=False, detail=True)
