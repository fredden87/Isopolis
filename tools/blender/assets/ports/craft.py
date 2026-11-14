"""Ships and aircraft (plan step 4.3): the container ship that sails from the seaport and the
airliner that flies from the airport. Both are built around their origin and point along +X.
"""
import math

from isokit import model

S = 'PORTS.ship.'
P = 'PORTS.plane.'


@model('ports/ship', footprint=(1, 1), kind='craft', overhang=0.06, brief='''
    A container ship: a dark hull with a raked bow, a white bridge at the stern and rows of coloured containers.
    Silhouette: a long low hull with a block at the back.
    Identity: container colours (PORTS.containers) on a slate hull (PORTS.ship.hull).''')
def ship(m):
    hull = [(-0.44, 0.0, -0.09), (0.36, 0.0, -0.09), (0.5, 0.0, 0.0), (0.36, 0.0, 0.09), (-0.44, 0.0, 0.09),
            (-0.46, 0.1, -0.1), (0.38, 0.1, -0.1), (0.54, 0.1, 0.0), (0.38, 0.1, 0.1), (-0.46, 0.1, 0.1)]
    faces = [(0, 1, 2, 3, 4), (5, 6, 7, 8, 9)] + [(k, (k + 1) % 5, 5 + (k + 1) % 5, 5 + k) for k in range(5)]
    with m.group():
        m.solid(hull, faces, S + 'hull', roles=[S + 'hull', S + 'deck'] + [S + 'hull'] * 5, keep=True)
        m.box(-0.42, 0.1, -0.08, 0.15, 0.16, 0.16, S + 'bridge', band=False, keep=True)
        m.box(-0.425, 0.19, -0.083, 0.16, 0.04, 0.166, S + 'window|GLOW.warm!', band=False, keep=True)
        m.box(-0.4, 0.26, -0.03, 0.05, 0.07, 0.06, 'POWER.stripe', band=False, detail=True)
        for k in range(4):
            for tier in range(2 if k % 2 == 0 else 1):
                m.box(-0.22 + k * 0.145, 0.1 + tier * 0.07, -0.07, 0.13, 0.07, 0.14, f'PORTS.containers.{(k + tier * 2) % 6}', band=False, keep=(tier == 0), detail=(tier > 0))
        m.boxc(0.44, 0.1, 0, 0.02, 0.03, 0.02, 'SIGNAL.green|GLOW.green!', band=False, detail=True)
        m.boxc(-0.35, 0.33, 0, 0.02, 0.06, 0.02, 'GLOW.white|GLOW.white!', band=False, detail=True)


@model('ports/plane', footprint=(1, 1), kind='craft', brief='''
    An airliner: a round white fuselage, swept wings with engines, a blue tail fin and wingtip lights.
    Silhouette: a cross with a fin.
    Identity: white (PORTS.plane.body) with a blue tail (PORTS.plane.tail).''')
def plane(m):
    s = 0.75
    with m.at(scale=s):
        with m.group():
            def ring(px, r):
                return [(px, 0.1 + math.cos(a) * r, math.sin(a) * r * 0.9) for a in [k / 6 * math.tau for k in range(6)]]
            stations = [(-0.45, 0.025), (-0.3, 0.055), (0.3, 0.06), (0.42, 0.045), (0.5, 0.012)]
            verts = [v for (px, r) in stations for v in ring(px, r)]
            faces = [tuple(range(6)), tuple(range(24, 30))]
            for i in range(4):
                for k in range(6):
                    faces.append((i * 6 + k, i * 6 + (k + 1) % 6, (i + 1) * 6 + (k + 1) % 6, (i + 1) * 6 + k))
            m.solid(verts, faces, P + 'body', keep=True)
            for sz in (-1, 1):
                m.slab((-0.12, 0.085, sz * 0.46), (0.02, 0.085, sz * 0.46), (0.14, 0.085, 0.0), (-0.1, 0.085, 0.0), P + 'wing', 0.014, under=P + 'wing', keep=True)
                m.slab((-0.46, 0.11, sz * 0.18), (-0.38, 0.11, sz * 0.18), (-0.32, 0.11, 0.0), (-0.44, 0.11, 0.0), P + 'wing', 0.01, under=P + 'wing', detail=True)
                m.box(-0.02, 0.035, sz * 0.2 - 0.022, 0.1, 0.045, 0.044, P + 'nose', band=False, detail=True)
            m.prism([(-0.46, 0.13), (-0.3, 0.13), (-0.4, 0.3), (-0.47, 0.3)], -0.008, 0.008, P + 'tail', 'z', keep=True)
            m.box(0.3, 0.12, -0.04, 0.1, 0.03, 0.08, P + 'cockpit|GLOW.warm!', band=False, detail=True)
            m.boxc(-0.05, 0.085, -0.46, 0.04, 0.03, 0.03, 'SIGNAL.red|GLOW.red!', band=False, detail=True)
            m.boxc(-0.05, 0.085, 0.46, 0.04, 0.03, 0.03, 'SIGNAL.green|GLOW.green!', band=False, detail=True)
