"""Road vehicles and trains (plan step 4.2). A vehicle is built around its own origin, standing on
y = 0 and pointing along +X; the transport slice instances it along the roads and tracks.
Car bodies take the `body` slot: one mesh per body shape serves every paint colour.
"""
from isokit import model, register

BODY = 'slot.body'
GLASS = 'MATERIAL.glassDark'
HEAD = 'VEHICLES.headlight|GLOW.pale!'
TAIL = 'VEHICLES.tailLight|GLOW.red!'
TYRE = 'MATERIAL.tyre'


def _lights(m, x_front, x_back, y, half, w=0.02):
    for z in (-half, half - w):
        m.box(x_front, y, z, 0.006, 0.02, w, HEAD, band=False, keep=True, surface=False)
        m.box(x_back - 0.006, y, z, 0.006, 0.02, w, TAIL, band=False, detail=True, surface=False)


def _wheels(m, xs, half, r=0.022):
    for x in xs:
        for z in (-half - 0.004, half - 0.012):
            m.box(x - r, 0, z, 2 * r, 2 * r, 0.016, TYRE, band=False, detail=True, surface=False)


def car(m, k):
    """0: a saloon, 1: a van, 2: a pick-up."""
    with m.group():
        if k == 0:
            m.box(-0.13, 0.016, -0.06, 0.26, 0.055, 0.12, BODY, band=False, keep=True)
            m.frustum(-0.01, 0.071, 0, 0.16, 0.108, 0.1, 0.096, 0.045, GLASS, top=BODY, keep=True)
        elif k == 1:
            m.box(-0.13, 0.016, -0.062, 0.26, 0.1, 0.124, BODY, band=False, keep=True)
            m.box(0.03, 0.075, -0.064, 0.085, 0.034, 0.128, GLASS, band=False, keep=True)
        else:
            m.box(-0.14, 0.016, -0.06, 0.28, 0.05, 0.12, BODY, band=False, keep=True)
            m.box(0.0, 0.066, -0.056, 0.1, 0.05, 0.112, GLASS, top=BODY, band=False, keep=True)
        _lights(m, 0.13 if k < 2 else 0.14, -0.13 if k < 2 else -0.14, 0.035, 0.052)
        _wheels(m, (-0.08, 0.08), 0.06)


for _k, _what in enumerate(('A saloon car: a low body with a tapered cabin.', 'A delivery van: a tall box with a windscreen band.', 'A pick-up: a cab and an open bed.')):
    register(f'transport/car_{_k}', (1, 1), 'car', car, brief=f'{_what} Silhouette: a small wedge with head and tail lights. Identity: the body slot, one of the six car paints.',
             args={'k': _k}, source=__file__, slots={'body': 'VEHICLES.cars.1'})


@model('transport/bus', footprint=(1, 1), kind='vehicle', brief='''
    A city bus: a long box with a band of lit windows, a white roof and a destination sign.
    Silhouette: twice as long as a car and taller.
    Identity: bus yellow (VEHICLES.bus).''')
def bus(m):
    with m.group():
        m.box(-0.22, 0.02, -0.07, 0.44, 0.15, 0.14, 'VEHICLES.bus', top='MATERIAL.white', band=False, keep=True, bevel=0.012)
        m.box(-0.19, 0.09, -0.073, 0.36, 0.05, 0.146, 'MATERIAL.glassDark|GLOW.warm!', band=False, keep=True)
        m.box(0.19, 0.075, -0.06, 0.032, 0.065, 0.12, 'MATERIAL.glassDark|GLOW.warm!', band=False, detail=True)
        m.box(0.14, 0.15, -0.04, 0.08, 0.022, 0.08, 'GLOW.lens|GLOW.amber!', band=False, detail=True)
        m.box(0.218, 0.04, -0.055, 0.006, 0.025, 0.11, HEAD, band=False, keep=True)
        m.box(-0.224, 0.04, -0.055, 0.006, 0.025, 0.11, TAIL, band=False, detail=True)
        _wheels(m, (-0.13, 0.13), 0.07, r=0.026)
        for k in range(2):
            m.box(-0.1 + k * 0.16, 0.17, -0.03, 0.08, 0.016, 0.06, 'MATERIAL.steelLight', band=False, detail=True)


@model('transport/trainCab', footprint=(1, 1), kind='vehicle', brief='''
    A locomotive: a blue engine with a sloped nose at both ends, lit cab windows and a roof pantograph.
    Silhouette: a long body with wedge ends on a dark underframe.
    Identity: engine blue (VEHICLES.trainCab) with a pale stripe.''')
def train_cab(m):
    C = 'VEHICLES.trainCab'
    with m.group():
        m.box(-0.2, 0.02, -0.06, 0.4, 0.035, 0.12, 'MATERIAL.black', band=False, keep=True)
        m.prism([(-0.235, 0.055), (0.235, 0.055), (0.2, 0.22), (-0.2, 0.22)], -0.085, 0.085, C, 'z', cap=C, keep=True)
        m.box(-0.2, 0.22, -0.07, 0.4, 0.012, 0.14, 'VEHICLES.trainCab*0.8', band=False, detail=True)
        m.box(-0.19, 0.09, -0.087, 0.38, 0.022, 0.174, 'MATERIAL.whiteWarm', band=False, detail=True)
        m.box(-0.17, 0.14, -0.088, 0.34, 0.05, 0.176, 'MATERIAL.glassDark|GLOW.warm!', band=False, keep=True)
        for sx in (-1, 1):
            m.box(sx * 0.226 - 0.004, 0.08, -0.05, 0.008, 0.03, 0.1, HEAD, band=False, keep=True)
        m.box(-0.08, 0.232, -0.04, 0.16, 0.02, 0.08, 'MATERIAL.iron', band=False, detail=True)
        m.tube([(-0.05, 0.25, 0), (0.0, 0.3, 0), (0.05, 0.25, 0)], 0.006, 'MATERIAL.iron', detail=True)


@model('transport/trainWagon', footprint=(1, 1), kind='vehicle', brief='''
    A railway carriage: a red coach with a band of lit windows and a rounded grey roof.
    Silhouette: a long plain box on a dark underframe, the same height as the locomotive.
    Identity: carriage red (VEHICLES.trainCar).''')
def train_wagon(m):
    C = 'VEHICLES.trainCar'
    with m.group():
        m.box(-0.2, 0.02, -0.06, 0.4, 0.035, 0.12, 'MATERIAL.black', band=False, keep=True)
        m.box(-0.23, 0.055, -0.085, 0.46, 0.15, 0.17, C, band=False, keep=True)
        m.prism([(-0.085, 0.205), (0.085, 0.205), (0.06, 0.235), (-0.06, 0.235)], -0.23, 0.23, 'VEHICLES.trainCar*0.8', 'x', keep=True)
        m.box(-0.21, 0.13, -0.088, 0.42, 0.05, 0.176, 'MATERIAL.glassDark|GLOW.warm!', band=False, keep=True)
        for k in range(1, 6):
            m.box(-0.21 + k * 0.07 - 0.004, 0.13, -0.089, 0.008, 0.05, 0.178, C, band=False, detail=True)
