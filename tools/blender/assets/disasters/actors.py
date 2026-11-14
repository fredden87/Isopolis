"""Disaster actors and the dispatched emergency units (plan steps 4.3 and 4.5).

Each is built around its own origin, standing on y = 0 and pointing along +X. Mossback is an
original creature of this game: a colossal moss-covered tortoise. Its head and its leg are
separate nodes, so the slice can swing them while it walks. The tornado funnel and the cyclone's
cloud bands stay procedural: they are transparent, spinning effect shapes, not models.
"""
import math

from isokit import model

TYRE = 'MATERIAL.tyre'
M = 'DISASTERS.mossback.'


def _wheels(m, xs, half, r=0.04):
    for x in xs:
        for z in (-half - 0.006, half - 0.03):
            m.box(x - r, 0, z, 2 * r, 2 * r, 0.036, TYRE, band=False, detail=True, surface=False)


@model('disasters/fireEngine', footprint=(1, 1), kind='vehicle', brief='''
    A fire engine: a long red truck with a crew cab, a silver ladder on the roof and hose lockers.
    Silhouette: a tall cab ahead of a long body, the ladder lying on top.
    Identity: fire red (SERVICES.fire.red) with a pale ladder.''')
def fire_engine(m):
    R = 'SERVICES.fire.red'
    with m.group():
        # Chassis, pump body and crew cab.
        m.box(-0.28, 0.04, -0.12, 0.56, 0.05, 0.24, 'MATERIAL.steelDark', band=False, keep=True)
        m.box(-0.28, 0.09, -0.13, 0.36, 0.15, 0.26, R, top='SERVICES.fire.redTop', band=False, keep=True)
        m.box(0.08, 0.09, -0.13, 0.2, 0.21, 0.26, R, top='SERVICES.fire.redTop', band=False, keep=True)
        m.box(0.2, 0.2, -0.122, 0.082, 0.07, 0.244, 'MATERIAL.glassDark|GLOW.warm!', band=False, keep=True)
        # Hose lockers along the body, and a white stripe.
        for k in range(2):
            m.box(-0.25 + k * 0.17, 0.11, -0.133, 0.13, 0.08, 0.266, 'MATERIAL.steelLight', band=False, detail=True)
        m.box(-0.28, 0.2, -0.132, 0.36, 0.014, 0.264, 'MATERIAL.white', band=False, detail=True)
        # The ladder: two rails and rungs.
        for z in (-0.04, 0.025):
            m.box(-0.3, 0.24, z, 0.42, 0.03, 0.015, 'DISASTERS.ladder', band=False, keep=(z < 0))
        for k in range(3):
            m.box(-0.25 + k * 0.14, 0.256, -0.03, 0.014, 0.01, 0.06, 'DISASTERS.ladder', band=False, detail=True)
        m.box(0.278, 0.07, -0.1, 0.006, 0.03, 0.2, 'VEHICLES.headlight|GLOW.pale!', band=False, keep=True, surface=False)
        m.box(-0.284, 0.07, -0.1, 0.006, 0.03, 0.2, 'VEHICLES.tailLight|GLOW.red!', band=False, detail=True, surface=False)
        _wheels(m, (-0.17, 0.16), 0.13)
    m.anchor('beacon', 0.18, 0.33, 0)


@model('disasters/policeCar', footprint=(1, 1), kind='vehicle', brief='''
    A police car: a low saloon with a dark stripe along its flanks, a pale cabin and a light bar.
    Silhouette: a long low wedge with a bar on the roof.
    Identity: police white and blue (SERVICES.police.car, SERVICES.police.carStripe).''')
def police_car(m):
    with m.group():
        m.box(-0.23, 0.04, -0.12, 0.46, 0.1, 0.24, 'SERVICES.police.car', band=False, keep=True, bevel=0.012)
        m.box(-0.232, 0.07, -0.123, 0.464, 0.04, 0.246, 'SERVICES.police.carStripe', band=False, keep=True)
        m.frustum(-0.02, 0.14, 0, 0.27, 0.22, 0.18, 0.2, 0.09, 'SERVICES.police.carCabin|DISASTERS.windscreenGlow!', top='SERVICES.police.car', keep=True)
        m.box(-0.04, 0.23, -0.08, 0.04, 0.02, 0.16, 'MATERIAL.steelDark', band=False, detail=True)
        m.box(0.228, 0.07, -0.1, 0.006, 0.03, 0.2, 'VEHICLES.headlight|GLOW.pale!', band=False, keep=True, surface=False)
        m.box(-0.234, 0.07, -0.1, 0.006, 0.03, 0.2, 'VEHICLES.tailLight|GLOW.red!', band=False, detail=True, surface=False)
        m.box(0.12, 0.14, -0.05, 0.06, 0.006, 0.1, 'SERVICES.police.carStripe', band=False, detail=True)
        _wheels(m, (-0.14, 0.14), 0.12)
    m.anchor('beacon', -0.02, 0.27, 0)


@model('disasters/mossback', footprint=(4, 4), kind='actor', brief='''
    Mossback, an original colossal tortoise: a domed shell of ringed scutes overgrown with moss cushions, ferns and one sapling; a blunt head with amber eyes; four pillar legs.
    Silhouette: a hill with a head, walking.
    Identity: olive shell (DISASTERS.mossback.shell) under bright moss greens (DISASTERS.mossback.moss).''')
def mossback(m):
    S = M + 'shell'
    dome = [(1.72, 0.0), (1.7, 0.12), (1.56, 0.44), (1.24, 0.76), (0.76, 1.02), (0.3, 1.14), (0, 1.17)]

    def surf(r):
        """Height of the carapace at distance r from its axis."""
        for (r0, y0), (r1, y1) in zip(dome, dome[1:]):
            if r1 <= r <= r0:
                return 0.5 + y0 + (y1 - y0) * (r0 - r) / max(r0 - r1, 1e-6)
        return 0.5
    # Plastron, rim and the domed carapace: rings of scutes, lighter toward the crown.
    m.cyl(0, 0.35, 0, 1.55, 0.16, M + 'belly', segs=12, keep=True)
    m.lathe(0, 0.5, 0, dome, S, segs=12,
            roles=[M + 'shellDark', S, S + '*1.06', S + '*1.12', S + '*1.18', S + '*1.22'], keep=True)
    # A ridge of scutes along the spine and a row down each flank.
    for k in range(-2, 3):
        x = k * 0.5
        m.frustum(x, surf(abs(x)) - 0.05, 0, 0.4, 0.34, 0.2, 0.16, 0.12, M + 'shellDark', top=S + '*1.2', keep=(k == 0), detail=(k != 0))
    for sz in (-1, 1):
        for k in range(-1, 2):
            m.frustum(k * 0.62, surf(math.hypot(k * 0.62, 0.86)) - 0.07, sz * 0.86, 0.36, 0.3, 0.18, 0.14, 0.12, M + 'shellDark', top=S + '*1.15', detail=True)
    # Moss cushions, ferns and a sapling growing on the shell.
    count = 14
    for k in range(count):
        th = (k * 0.618 + 0.11) * math.tau
        ph = 0.3 + ((k * 5) % count) / count * 0.95
        rr = math.sin(ph) * 1.5
        yy = surf(rr) - 0.04
        s = 0.2 + (k % 4) * 0.045
        role = f'{M}moss.{k % 4}'
        if k % 3 == 0:
            m.cyl(math.cos(th) * rr, yy, math.sin(th) * rr, s * 0.7, s * 1.5, role, segs=4, rtop=0, detail=(k % 6 != 0), keep=(k % 6 == 0))
        else:
            m.blob(math.cos(th) * rr, yy - s * 0.2, math.sin(th) * rr, s, s * 0.5, s, role, seed=k, detail=(k % 2 == 0), keep=(k % 2 == 1))
    m.cyl(0.24, 1.58, 0.2, 0.045, 0.45, M + 'trunk', segs=4, detail=True)
    m.blob(0.24, 1.95, 0.2, 0.3, 0.24, 0.3, M + 'leaf', seed=3, keep=True)
    m.blob(0.36, 2.2, 0.14, 0.2, 0.16, 0.2, M + 'leaf*1.12', seed=5, detail=True)
    # Tail.
    m.prism([(-1.66, 0.4), (-1.66, 0.62), (-1.96, 0.42)], -0.1, 0.1, M + 'skin', 'z', keep=True)

    # The head, around the neck joint (the slice places it at the front of the shell).
    h = m.node('head')
    h.box(0.0, -0.2, -0.25, 0.6, 0.42, 0.5, M + 'skin', band=False, keep=True, bevel=0.03)
    h.box(0.47, -0.22, -0.28, 0.5, 0.5, 0.56, M + 'skin*1.06', top=M + 'skin*1.15', band=False, keep=True, bevel=0.05)
    h.box(0.93, -0.18, -0.23, 0.18, 0.3, 0.46, M + 'skin*0.9', band=False, keep=True, bevel=0.03)
    for sz in (-1, 1):
        # Brow ridge and a glowing amber eye under it.
        h.boxc(0.84, 0.2, sz * 0.25, 0.2, 0.06, 0.12, M + 'skin*0.82', band=False, detail=True)
        h.boxc(0.86, 0.08, sz * 0.285, 0.12, 0.1, 0.02, M + 'eye|' + M + 'eyeGlow!', band=False, keep=True, surface=False)
    h.prism([(1.1, -0.16), (1.1, 0.02), (1.26, -0.14)], -0.15, 0.15, M + 'beak', 'z', keep=True)
    h.blob(0.68, 0.22, 0.0, 0.17, 0.08, 0.17, M + 'moss.1', seed=1, detail=True, floor=0.28)

    # One leg, around the hip joint: a pillar with a thick foot and three pale claws.
    leg = m.node('leg')
    leg.cyl(0, -0.62, 0, 0.3, 0.62, M + 'skin', segs=7, rtop=0.34, keep=True)
    leg.cyl(0, -0.62, 0, 0.33, 0.1, M + 'skin*0.88', segs=7, rtop=0.3, detail=True)
    for k in (-1, 0, 1):
        leg.prism([(0.24, -0.62), (0.4, -0.62), (0.26, -0.5)], k * 0.15 - 0.05, k * 0.15 + 0.05, M + 'claw', 'z', keep=(k == 0), detail=(k != 0))
