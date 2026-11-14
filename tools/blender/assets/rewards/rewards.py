"""The five reward buildings (plan step 2.7): mayor's lodge, city hall, monument, otter pavilion
and medal plaza. Smoke and spray are placed by the view at the `smoke` and `spray` anchors, in the
order of the effect table in src/features/rewards/render/models.ts.
"""
import math

from isokit import facade, kit, model

R = 'REWARDS.'
LAMP = 'MATERIAL.glassDark|GLOW.lamp?'


def _lantern(m, x, z, y, h=0.3):
    with m.detail():
        with m.group():
            m.box(x - 0.01, y, z - 0.01, 0.02, h, 0.02, 'MATERIAL.iron', band=False)
            m.boxc(x, y + h, z, 0.05, 0.05, 0.05, R + 'lantern|GLOW.lamp', band=False)


@model('rewards/lodge', footprint=(2, 2), kind='landmark', brief='''
    The mayor's lodge: a log house with a steep green roof, a fieldstone chimney and a porch, among pines.
    Silhouette: the big steep roof with its chimney smoke and a flag, pointed trees around it.
    Identity: warm logs (REWARDS.lodge.log) under a forest green roof (REWARDS.lodge.roof).''')
def lodge(m):
    L = R + 'lodge.'
    y = kit.pad(m, 2, 2, 'NATURE.lawn', h=0.03)
    body = (-0.7, y, -0.75, 1.3, 0.42, 0.9)
    m.box(*body, L + 'log', covered=True)
    for k in range(1, 5):
        facade.band(m, body, y + k * 0.085 - 0.006, 0.012, L + 'logTop', out=0.008, detail=True)
    m.gable(-0.05, y + 0.42, -0.3, 1.3, 0.56, 0.9, L + 'roof', 'x', overhang=0.07, wall=L + 'log', thick=0.025)
    facade.windows(m, body, 'nsew', rows=1, cols={'n': 4, 's': 5, 'e': 2, 'w': 2}, role=L + 'window|GLOW.lamp?', frame=L + 'logTop', fill=0.5, tall=0.44, base=0.3, skip=lambda s, r, c: s == 's' and c == 2)
    facade.door(m, body, 's', 0.65, L + 'logTop', width=0.14, height=0.22)
    for side in 'ew':
        facade.panel(m, (-0.7, y + 0.42, -0.75, 1.3, 0.4, 0.9), side, 0.37, 0.53, y + 0.52, y + 0.68, L + 'window|GLOW.lamp?', detail=True)
    # Porch: a lean-to roof on log posts along the front.
    m.box(-0.62, y, 0.15, 1.14, 0.03, 0.28, 'MATERIAL.deck', band=False, keep=True)
    m.slab((-0.66, y + 0.3, 0.46), (0.56, y + 0.3, 0.46), (0.56, y + 0.42, 0.15), (-0.66, y + 0.42, 0.15), L + 'roof', 0.02, keep=True)
    for k in range(4):
        m.box(-0.6 + k * 0.36, y + 0.03, 0.4, 0.03, 0.28, 0.03, L + 'logTop', band=False, detail=True, surface=False)
    facade.dormer(m, -0.05, y + 0.62, 0.02, 0.2, 0.14, 0.26, L + 'log', L + 'roof', 's', win=L + 'window|GLOW.lamp?')
    # Fieldstone chimney on the gable end.
    m.box(0.36, y, -0.62, 0.2, 1.04, 0.2, R + 'stone', band=False, keep=True)
    m.box(0.34, y + 1.04, -0.64, 0.24, 0.03, 0.24, L + 'chimneyTop', band=False, detail=True)
    m.anchor('smoke', 0.46, 1.1, -0.52)
    # Yard: woodpile, flag, lanterns, pines and a path.
    m.flat(-0.12, y, 0.43, 0.14, 0.55, 'NATURE.path')
    for k in range(3):
        m.box(0.7, y + k * 0.035, -0.5 + k * 0.01, 0.2, 0.035, 0.26 - k * 0.02, L + 'logTop' if k % 2 else L + 'log', band=False, detail=True)
    kit.flagpole(m, -0.82, 0.7, L + 'flag', h=0.6, y=y)
    _lantern(m, 0.12, 0.84, y)
    _lantern(m, -0.26, 0.84, y)
    for (tx, tz, s) in ((-0.82, -0.78, 1.5), (0.84, 0.76, 1.3), (0.86, 0.1, 1.1), (-0.86, -0.2, 1.2), (0.3, 0.86, 0.0)):
        if s:
            kit.tree(m, tx, tz, s, 'cone', leaf='TREES.pine.light', y=y, seed=tx)


@model('rewards/hall', footprint=(3, 3), kind='landmark', brief='''
    A city hall: a domed civic building with a columned portico, a clock under the pediment and two flags.
    Silhouette: the tall green dome with a gold finial on a white drum, over a wide stone block and steps.
    Identity: marble white (REWARDS.marble), a green dome (REWARDS.hall.dome) and gold.''')
def hall(m):
    H = R + 'hall.'
    y = kit.pad(m, 3, 3, 'PARKS.plaza', h=0.04)
    m.box(-1.3, y, -1.3, 2.6, 0.06, 2.3, R + 'stone', band=False, keep=True)
    base = y + 0.06
    body = (-1.2, base, -1.22, 2.4, 0.6, 1.6)
    m.box(*body, R + 'marble', top=H + 'roof')
    facade.band(m, body, base + 0.3, 0.03, R + 'stone', out=0.012, detail=True)
    facade.windows(m, body, 'nsew', rows=2, cols={'n': 10, 's': 10, 'e': 6, 'w': 6}, role=H + 'window|GLOW.lamp?', fill=0.42, tall=0.56, base=0.24, skip=lambda s, r, c: s == 's' and 3 <= c <= 6)
    top = facade.cornice(m, body, H + 'pediment', out=0.04, t=0.05, top=H + 'roof')
    facade.parapet(m, (body[0], base, body[2], body[3], top - base, body[5]), R + 'marble', h=0.04, top=H + 'roof')
    # Portico with six columns, a pediment and the clock.
    facade.stairs(m, 0, y, 0.86, 2.0, 0.34, 0.06 + 0.05, R + 'stone', steps=4, side='s')
    m.box(-1.02, base, 0.38, 2.04, 0.05, 0.3, R + 'stone', band=False, keep=True)
    for k in range(8):
        m.cyl(-0.91 + k * 0.26, base + 0.05, 0.6, 0.045, 0.52, H + 'column', segs=6, keep=(k % 7 == 0 or k in (3, 4)))
    m.box(-1.02, base + 0.57, 0.38, 2.04, 0.07, 0.3, H + 'pediment', band=False, keep=True)
    m.prism([(-1.06, base + 0.64), (1.06, base + 0.64), (0, base + 0.98)], 0.38, 0.7, H + 'pediment', 'z', cap=H + 'pediment', keep=True)
    facade.panel(m, (-0.09, base + 0.68, 0.6, 0.18, 0.18, 0.1), 's', 0.0, 0.18, base + 0.68, base + 0.86, H + 'clock|GLOW.pale', lift=0.003)
    facade.door(m, body, 's', 1.2, 'MATERIAL.woodDark', width=0.24, height=0.34)
    # Drum, dome, lantern and gold finial.
    m.box(-0.64, top, -1.04, 1.28, 0.12, 1.28, R + 'marble', band=False, keep=True)
    m.cyl(0, top + 0.12, -0.4, 0.54, 0.34, H + 'drum', segs=12, keep=True)
    for k in range(12):
        a = (k + 0.5) / 12 * math.tau
        if not m.far:
            px, pz = math.cos(a) * 0.527, -0.4 - math.sin(a) * 0.527
            tx, tz = -math.sin(a) * 0.055, -math.cos(a) * 0.055
            m.decal((px - tx, top + 0.19, pz - tz), (px + tx, top + 0.19, pz + tz), (px + tx, top + 0.4, pz + tz), (px - tx, top + 0.4, pz - tz), H + 'window|GLOW.lamp?')
    m.torus(0, top + 0.46, -0.4, 0.55, 0.03, H + 'pediment', segs=12, sides=4, detail=True)
    m.dome(0, top + 0.46, -0.4, 0.54, 0.62, H + 'dome*0.82', segs=12, rings=4, keep=True)
    m.cyl(0, top + 1.08, -0.4, 0.09, 0.14, H + 'drum|GLOW.lamp', segs=6, keep=True)
    m.cyl(0, top + 1.22, -0.4, 0.11, 0.09, H + 'dome*0.82', segs=6, rtop=0.01, detail=True)
    m.cyl(0, top + 1.31, -0.4, 0.02, 0.22, R + 'gold|REWARDS.hall.finialGlow', segs=4, keep=True)
    # Forecourt: flags, lanterns, clipped trees and benches.
    kit.flagpole(m, -1.2, 1.0, R + 'flagRed', h=0.7, y=y)
    kit.flagpole(m, 1.2, 1.0, R + 'flagBlue', h=0.7, y=y)
    for sx in (-1, 1):
        _lantern(m, sx * 0.7, 1.3, y)
        kit.tree(m, sx * 1.32, 1.2, 1.0, 'round', y=y, seed=sx)
        kit.tree(m, sx * 1.34, 0.55, 0.9, 'poplar', y=y, seed=sx + 3)
        kit.bench(m, sx * 1.1, 1.36, y=y)
    kit.hedge(m, -1.46, 1.38, 0.7, 0.07, y=y)
    kit.hedge(m, 0.76, 1.38, 0.7, 0.07, y=y)


@model('rewards/monument', footprint=(1, 1), kind='landmark', brief='''
    A monument: a tall stone obelisk with a gilded tip on a stepped plinth with a bronze plaque.
    Silhouette: a single needle far taller than its tile is wide.
    Identity: pale stone (REWARDS.monument.obelisk) with a glowing gold tip.''')
def monument(m):
    M = R + 'monument.'
    y = kit.pad(m, 1, 1, M + 'ground', h=0.04, inset=0.03)
    for k in range(3):
        e = 0.3 - k * 0.07
        m.boxc(0, y + k * 0.045, 0, e * 2, 0.045, e * 2, R + 'stone' if k % 2 == 0 else R + 'marble', band=False, keep=(k == 0), surface=(None if k == 0 else False))
    base = y + 0.135
    m.boxc(0, base, 0, 0.24, 0.2, 0.24, R + 'marble', band=False, keep=True)
    for side in 'ns':
        facade.panel(m, (-0.12, base, -0.12, 0.24, 0.2, 0.24), side, 0.05, 0.19, base + 0.05, base + 0.15, M + 'plaque', detail=True)
    m.frustum(0, base + 0.2, 0, 0.2, 0.2, 0.1, 0.1, 1.45, M + 'obelisk', keep=True)
    m.hip(0, base + 1.65, 0, 0.1, 0.14, 0.1, M + 'tip|GLOW.lamp', ridge=0, keep=True)
    for (x, z) in ((-0.4, -0.4), (0.4, -0.4), (-0.4, 0.4), (0.4, 0.4)):
        m.boxc(x, y, z, 0.06, 0.04, 0.06, M + 'light|GLOW.pale', band=False, detail=True)
        m.box(x * 0.55 - 0.02, y, z * 0.55 - 0.02, 0.04, 0.09, 0.04, 'MATERIAL.iron', band=False, detail=True)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        m.tube([(math.cos(a) * 0.31, y + 0.07, math.sin(a) * 0.31), (math.cos(a + math.pi / 2) * 0.31, y + 0.07, math.sin(a + math.pi / 2) * 0.31)], 0.006, 'MATERIAL.iron', detail=True)


@model('rewards/otterPavilion', footprint=(3, 3), kind='landmark', brief='''
    A water garden: a lily pond crossed by a red arched bridge, with a teal-roofed pavilion on a rock island and bronze otters.
    Silhouette: the two-tiered pavilion roof with upturned eaves over water, the red bridge leading to it.
    Identity: teal roof (REWARDS.pavilion.roof), lacquer red bridge (REWARDS.pavilion.bridge) and pool blue.''')
def otter_pavilion(m):
    P = R + 'pavilion.'
    y = kit.pad(m, 3, 3, 'NATURE.lawn', h=0.03)
    # The pond: an irregular basin with a stone rim.
    m.shell(0.1, y, 0.15, [(1.02, 0.0), (1.14, 0.0), (1.14, 0.03), (1.02, 0.03)], 'PARKS.stone', segs=12, squash=0.86, keep=True)
    m.cyl(0.1, y, 0.15, 1.04, 0.015, 'NATURE.pool', segs=12, cap='NATURE.poolLight', keep=True, surface=False)
    for (lx, lz, r) in ((-0.5, 0.6, 0.09), (-0.3, 0.75, 0.06), (0.75, 0.55, 0.08), (0.55, -0.45, 0.07), (-0.55, -0.2, 0.06)):
        m.cyl(lx, y + 0.016, lz, r, 0.004, P + 'lily', segs=6, cap=P + 'lilyTop', detail=True)
    # Rock island with the pavilion.
    m.blob(0.3, y - 0.12, 0.0, 0.5, 0.16, 0.44, P + 'rock', seed=3, jitter=0.14, keep=True, floor=y)
    py = y + 0.18
    m.cyl(0.3, py, 0.0, 0.36, 0.04, 'PARKS.gazeboFloor', segs=6, keep=True)
    for k in range(6):
        a = k / 6 * math.tau
        m.cyl(0.3 + math.cos(a) * 0.29, py + 0.04, -math.sin(a) * 0.29, 0.02, 0.26, P + 'bridge', segs=4, detail=True)
    m.lathe(0.3, py + 0.3, 0.0, [(0.5, -0.02), (0.44, 0.02), (0.2, 0.12), (0.16, 0.13)], P + 'roof', segs=6, keep=True, cap=P + 'eave')
    m.cyl(0.3, py + 0.43, 0.0, 0.15, 0.08, P + 'bridge', segs=6, detail=True)
    m.lathe(0.3, py + 0.51, 0.0, [(0.3, -0.02), (0.25, 0.02), (0.06, 0.14), (0, 0.22)], P + 'roofTop', segs=6, keep=True)
    m.boxc(0.3, py + 0.26, 0.0, 0.07, 0.05, 0.07, P + 'lantern|GLOW.lamp', band=False, detail=True)
    m.anchor('spray', 0.35, 0.5, 0.02)
    m.anchor('spray', 0.2, 0.06, 0.6)
    # The arched bridge from the west bank to the island.
    arch = [(-1.1, y + 0.02), (-0.75, y + 0.2), (-0.4, y + 0.26), (-0.05, y + 0.2), (-0.05, y + 0.16), (-0.4, y + 0.22), (-0.75, y + 0.16), (-1.1, y - 0.0)]
    m.prism(arch, -0.1, 0.1, P + 'bridge', 'z', keep=True)
    for sz in (-0.1, 0.08):
        m.prism([(-1.08, y + 0.1), (-0.75, y + 0.27), (-0.4, y + 0.33), (-0.07, y + 0.27), (-0.07, y + 0.25), (-0.4, y + 0.31), (-0.75, y + 0.25), (-1.08, y + 0.08)], sz, sz + 0.02, P + 'bridgeRail', 'z', detail=True)
    # Otters, lanterns, rocks, a willow and bamboo.
    # The bronze otter: upright on a rock in the open water, facing the street.
    m.blob(-0.45, y - 0.06, 0.62, 0.17, 0.12, 0.15, P + 'rock', seed=9, keep=True, floor=y)
    with m.group():
        m.lathe(-0.45, y + 0.14, 0.62, [(0.055, 0.0), (0.075, 0.08), (0.06, 0.2), (0.07, 0.27), (0.05, 0.33), (0, 0.36)], P + 'otter', segs=6, keep=True)
        m.box(-0.49, y + 0.4, 0.67, 0.08, 0.05, 0.04, P + 'otterFace', band=False, detail=True)
        m.tube([(-0.45, y + 0.16, 0.56), (-0.36, y + 0.12, 0.46)], 0.02, P + 'otter', detail=True)
    for (ox, oz, t) in ((0.95, 0.75, 2.2), (0.6, 0.25, 1.0)):
        with m.at(ox, y + 0.03, oz, turn=t):
            with m.group():
                m.box(-0.07, 0, -0.03, 0.14, 0.05, 0.06, P + 'otter', band=False, keep=True, bevel=0.015)
                m.box(0.05, 0.03, -0.025, 0.05, 0.05, 0.05, P + 'otter', band=False, detail=True)
                m.box(0.09, 0.04, -0.015, 0.02, 0.025, 0.03, P + 'otterFace', band=False, detail=True)
    for (x, z) in ((-1.2, 0.5), (-1.2, -0.3), (1.3, -1.0), (-0.6, 1.36)):
        _lantern(m, x, z, y, 0.24)
    for (x, z, s) in ((1.25, 1.2, 0.2), (-1.1, -1.1, 0.26), (0.9, -1.2, 0.18)):
        m.blob(x, y - 0.05, z, s, s * 0.6, s * 0.8, P + 'rock', seed=x, keep=True, floor=y)
    kit.tree(m, -1.15, 1.15, 1.6, 'round', leaf='NATURE.leafLight', y=y, seed=1)
    kit.tree(m, 1.2, -0.3, 1.3, 'round', y=y, seed=2)
    for k in range(5):
        kit.tree(m, -0.4 + k * 0.22, -1.32, 0.9 + (k % 2) * 0.2, 'poplar', leaf='NATURE.leafLight', y=y, seed=k)
    kit.bench(m, -1.3, 0.1, 'z', y=y)


@model('rewards/medalPlaza', footprint=(2, 2), kind='landmark', brief='''
    A plaza of honour: a great gold medal standing on a plinth in a tiled square, with two small fountains and flags.
    Silhouette: the upright gold disc with a star, ringed by low jets and flag poles.
    Identity: gold (REWARDS.gold) on checkered pale tiles (REWARDS.medal.tile).''')
def medal_plaza(m):
    M = R + 'medal.'
    y = kit.pad(m, 2, 2, M + 'plaza', h=0.04)
    for i in range(4):
        for j in range(4):
            if (i + j) % 2 == 0:
                m.flat(-0.92 + i * 0.46, y, -0.92 + j * 0.46, 0.46, 0.46, M + 'tileLight' if (i * j) % 3 else M + 'tile', detail=(i in (0, 3) and j in (0, 3)))
    for k in range(2):
        e = 0.42 - k * 0.1
        m.cyl(0, y + k * 0.05, 0, e, 0.05, R + 'stone' if k == 0 else R + 'marble', segs=10, keep=(k == 0), surface=(None if k == 0 else False))
    m.boxc(0, y + 0.1, 0, 0.3, 0.16, 0.16, R + 'marble', band=False, keep=True)
    # The medal: a thick gold disc facing the street (+Z), with a rim and a raised star.
    cy = y + 0.26 + 0.42
    n = 14
    front = [(math.cos(k / n * math.tau) * 0.42, cy + math.sin(k / n * math.tau) * 0.42, 0.05) for k in range(n)]
    back = [(x, yy, -0.05) for (x, yy, _) in front]
    faces = [tuple(range(n)), tuple(range(n, 2 * n))] + [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)]
    m.solid(front + back, faces, R + 'gold|REWARDS.medal.goldGlow', roles=[R + 'gold|REWARDS.medal.goldGlow', R + 'goldDark'] + [R + 'goldDark|REWARDS.medal.rimGlow'] * n, keep=True)
    star = []
    for k in range(10):
        r = 0.27 if k % 2 == 0 else 0.11
        a = k / 10 * math.tau + math.pi / 2
        star.append((math.cos(a) * r, cy + math.sin(a) * r))
    if not m.far:
        for sz, flip in ((0.054, False), (-0.054, True)):
            for k in range(10):
                a, b = star[k], star[(k + 1) % 10]
                pts = [(0, cy, sz), (a[0], a[1], sz), (b[0], b[1], sz), (b[0], b[1], sz)]
                if flip:
                    pts = [pts[0], pts[2], pts[1], pts[1]]
                m.decal(*pts, M + 'star|REWARDS.medal.starGlow')
    # Ribbon stubs, fountains, flags and lanterns.
    m.prism([(-0.16, cy + 0.36), (0.16, cy + 0.36), (0.26, cy + 0.66), (0.1, cy + 0.66), (0, cy + 0.46), (-0.1, cy + 0.66), (-0.26, cy + 0.66)], -0.03, 0.03, R + 'flagRed', 'z', keep=True)
    for sx in (-1, 1):
        m.box(sx * 0.2 - 0.03, cy + 0.36, -0.031, 0.06, 0.3, 0.062, R + 'flagBlue', band=False, detail=True)
    for (fx, fz) in ((-0.75, -0.75), (0.75, 0.75)):
        m.shell(fx, y, fz, [(0.12, 0.0), (0.17, 0.0), (0.17, 0.06), (0.13, 0.06)], R + 'stone', segs=8, keep=True)
        m.cyl(fx, y, fz, 0.13, 0.045, 'NATURE.pool', segs=8, cap='NATURE.poolLight', detail=True, surface=False)
        m.anchor('spray', fx, 0.1, fz)
    kit.flagpole(m, 0.78, -0.78, R + 'flagRed', h=0.6, y=y)
    kit.flagpole(m, -0.78, 0.78, R + 'flagBlue', h=0.6, y=y)
    for (x, z) in ((-0.9, 0.0), (0.9, 0.0), (0.0, -0.9), (0.0, 0.9)):
        _lantern(m, x, z, y, 0.26)
    kit.bench(m, -0.5, 0.86, y=y)
    kit.bench(m, 0.5, -0.86, y=y)
