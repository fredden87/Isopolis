"""The four arcologies (plan step 2.8): the hero pieces of the late game.

Their windows are lit by the share of residents the view passes (`lit`), so one mesh serves every
occupancy. Ironreach's flue tops are `darkSmoke` anchors; the Aurora Ring's turning light halo is
the node `halo`, placed by the view at the `halo` anchor.
"""
import math

from isokit import facade, kit, model

A = 'ARCOLOGIES.'


@model('arcologies/beacon', footprint=(4, 4), kind='hero', brief='''
    Beacon Terraces: a stepped glass ziggurat of six tapering tiers with planted terraces, crowned by a lantern and a tall beacon mast.
    Silhouette: a stepped pyramid of glass with lit fins on its corners, ending in a needle with a glowing tip.
    Identity: blue glass growing paler with height (ARCOLOGIES.beacon.glassLow to glassHigh) and a warm beacon.''')
def beacon(m):
    B = A + 'beacon.'
    m.box(-1.97, 0, -1.97, 3.94, 0.14, 3.94, B + 'base', top=B + 'baseTop', band=False, keep=True)
    # Entrance porticos in the middle of every side of the podium.
    for t in range(4):
        with m.at(0, 0.14, 0, turn=t):
            m.box(-0.34, 0, 1.6, 0.68, 0.2, 0.36, B + 'crown', top=B + 'baseTop', band=False, keep=True)
            if not m.far:
                m.decal((-0.26, 0.0, 1.964), (0.26, 0.0, 1.964), (0.26, 0.16, 1.964), (-0.26, 0.16, 1.964), B + 'window|GLOW.lamp')
            for sx in (-1, 1):
                kit.tree(m, sx * 1.2, 1.74, 1.1, 'round', leaf=A + 'garden', y=0.0, seed=t * 2 + sx)
    y = 0.14
    tiers = 6
    for k in range(tiers):
        s = 3.5 - k * 0.5
        s2 = s - 0.14
        h = 0.44
        glass = B + ('glassLow' if k < 3 else 'glassHigh') + ('*%.2f' % (0.92 + 0.05 * (k % 3)))
        m.frustum(0, y, 0, s, s, s2, s2, h, glass, top=B + 'glassTop', keep=True)
        # Two window bands per tier on the leaning glass; panes lit one by one.
        cols = max(3, round(s / 0.22))
        for t in range(4):
            with m.at(0, 0, 0, turn=t):
                for r in range(2):
                    y0, y1 = y + 0.06 + r * 0.19, y + 0.19 + r * 0.19
                    lean = (s - s2) / 2 / h
                    z0, z1 = s / 2 - (y0 - y) * lean + 0.004, s / 2 - (y1 - y) * lean + 0.004
                    if m.far:
                        m.decal((-s2 / 2 + 0.1, y0, z0), (s2 / 2 - 0.1, y0, z0), (s2 / 2 - 0.1, y1, z1), (-s2 / 2 + 0.1, y1, z1), B + ('window|GLOW.lamp?' if k % 2 else 'window|GLOW.cool?'))
                        continue
                    cw = (s2 - 0.2) / cols
                    for c in range(cols):
                        x0 = -s2 / 2 + 0.1 + c * cw + cw * 0.12
                        m.decal((x0, y0, z0), (x0 + cw * 0.76, y0, z0), (x0 + cw * 0.76, y1, z1), (x0, y1, z1), B + ('window|GLOW.lamp?' if k % 2 else 'window|GLOW.cool?'))
        # Glowing fins on the corners.
        for (cx, cz) in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            m.boxc(cx * (s / 2 - 0.035), y, cz * (s / 2 - 0.035), 0.07, h + 0.02, 0.07, B + ('mullion|ARCOLOGIES.beacon.mullionGlow' if k % 2 else 'mullion'), band=False, keep=(k % 2 == 1), surface=False)
        # Terrace planters with small trees at the corners.
        if k < tiers - 1:
            t2 = s2 / 2 - 0.1
            m.ring(-t2 - 0.04, y + h, -t2 - 0.04, 2 * t2 + 0.08, 0.05, 2 * t2 + 0.08, 0.1, A + 'garden', keep=True)
            if k < 4:
                for (cx, cz) in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
                    kit.tree(m, cx * (t2 - 0.02), cz * (t2 - 0.02), 0.8, 'round', leaf=A + 'garden', y=y + h + 0.04, seed=k * 4 + cx + cz)
        y += h
    # Crown lantern and the beacon mast.
    m.frustum(0, y, 0, 0.74, 0.74, 0.5, 0.5, 0.34, B + 'crown|ARCOLOGIES.beacon.crownGlow', top=B + 'glassTop', keep=True)
    m.cyl(0, y + 0.34, 0, 0.06, 1.7, B + 'mast', segs=8, rtop=0.03, keep=True)
    for k in range(3):
        m.torus(0, y + 0.72 + k * 0.42, 0, 0.12 - k * 0.025, 0.02, B + 'ring', segs=8, sides=4, detail=True)
    m.cyl(0, y + 2.02, 0, 0.11, 0.16, B + 'tip|ARCOLOGIES.beacon.tipGlow!', segs=10, keep=True)
    m.cyl(0, y + 2.18, 0, 0.11, 0.08, B + 'tip|ARCOLOGIES.beacon.tipGlow!', segs=10, rtop=0, detail=True)


@model('arcologies/verdant', footprint=(4, 4), kind='hero', brief='''
    Verdant Spire: a round tower wrapped in garden terraces that climb it like the turns of a shell, in a ring of trees.
    Silhouette: a green cone of stacked leafy rings narrowing to a pale spire with a soft green light.
    Identity: leaf green terraces (ARCOLOGIES.verdant.leaf) over sea-green glass (ARCOLOGIES.verdant.glassLow).''')
def verdant(m):
    V = A + 'verdant.'
    m.cyl(0, 0, 0, 1.95, 0.12, V + 'base', segs=20, cap=V + 'lawn', keep=True)
    for k in range(10):
        a = k / 10 * math.tau
        kit.tree(m, math.cos(a) * 1.65, -math.sin(a) * 1.65, 1.7, 'cone' if k % 3 == 0 else 'round', leaf=V + 'leaf', y=0.12, seed=300 + k)
    for k in range(5):
        a = (k + 0.5) / 5 * math.tau
        m.flat(math.cos(a) * 1.3 - 0.1, 0.12, -math.sin(a) * 1.3 - 0.1, 0.2, 0.2, 'NATURE.path', detail=True)
    y = 0.12
    tiers = 9
    wobble = (0.0, 0.07, -0.05, 0.08, -0.04, 0.06, -0.03, 0.04, 0.0)
    for k in range(tiers):
        r = 1.44 - k * 0.135 + wobble[k]
        h = 0.52 - k * 0.008
        glass = V + ('glassLow' if k < 4 else 'glassHigh')
        m.cyl(0, y, 0, r, h, glass, segs=16, keep=True, cap=V + 'terrace')
        # A dark band of windows around each storey pair, lit pane by pane.
        n = 16
        for band in range(2):
            y0, y1 = y + 0.07 + band * 0.2, y + 0.19 + band * 0.2
            for s in range(n):
                if m.far and s % 2:
                    continue
                a0 = (s + 0.5 - (0.9 if m.far else 0.42)) / n * math.tau
                a1 = (s + 0.5 + (0.9 if m.far else 0.42)) / n * math.tau
                rr = r * math.cos(math.pi / n) + 0.006
                am = (s + 0.5) / n * math.tau
                # The pane lies on the flat facet of the 16-sided drum.
                p0 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(a0 - am), -math.sin(am) * rr - math.cos(am) * rr * math.tan(a0 - am))
                p1 = (math.cos(am) * rr - math.sin(am) * rr * math.tan(a1 - am), -math.sin(am) * rr - math.cos(am) * rr * math.tan(a1 - am))
                m.decal((p0[0], y0, p0[1]), (p1[0], y0, p1[1]), (p1[0], y1, p1[1]), (p0[0], y1, p0[1]), V + 'band|ARCOLOGIES.verdant.light?')
        # The garden terrace: a leafy ring wider than the storey above, with shrubs.
        m.torus(0, y + h - 0.02, 0, r + 0.02, 0.15, V + 'leaf|ARCOLOGIES.verdant.leafGlow', segs=16, sides=5, squash=0.5, keep=True)
        if k < tiers - 1:
            for s in range(5):
                a = (s + (k % 2) * 0.5) / 5 * math.tau + k * 0.4
                kit.tree(m, math.cos(a) * (r + 0.04), -math.sin(a) * (r + 0.04), 0.9 + 0.5 * ((s * 7 + k * 3) % 4) / 3, 'round' if (s + k) % 4 else 'cone', leaf=V + 'leaf*0.88', y=y + h + 0.03, seed=k * 5 + s) if (s + k) % 2 == 0 else kit.shrub(m, math.cos(a) * (r + 0.04), -math.sin(a) * (r + 0.04), 1.6, leaf=V + 'leaf*0.88', y=y + h + 0.07, seed=k * 5 + s)
        y += h
    m.cyl(0, y, 0, 0.22, 0.3, V + 'terrace', segs=10, rtop=0.12, keep=True)
    m.cyl(0, y + 0.3, 0, 0.08, 1.5, V + 'spire', segs=6, rtop=0.015, keep=True)
    m.cyl(0, y + 0.9, 0, 0.12, 0.05, V + 'spire|ARCOLOGIES.verdant.tipGlow!', segs=8, keep=True)
    m.cyl(0, y + 1.25, 0, 0.08, 0.04, V + 'spire|ARCOLOGIES.verdant.tipGlow!', segs=8, detail=True)


def _buttress(m, turn, off, role):
    """A flying buttress against the keep wall, on the side `turn` quarter turns from +Z."""
    with m.at(0, 0.1, 0, turn=turn):
        m.prism([(1.35, 0.0), (1.9, 0.0), (1.9, 0.5), (1.46, 1.9), (1.35, 1.9)], off - 0.11, off + 0.11, role + '*1.25', 'x', keep=True)
        m.box(off - 0.14, 0.5, 1.76, 0.28, 0.1, 0.18, role + '*1.12', band=False, detail=True)


@model('arcologies/ironreach', footprint=(4, 4), kind='hero', brief='''
    Ironreach Bastion: a dark fortress of industry, a buttressed keep with four hooded corner towers and three flues that never stop smoking.
    Silhouette: a heavy black block bristling with buttresses, pointed tower hoods and tall flues with glowing tips.
    Identity: soot-dark stone and iron (ARCOLOGIES.ironreach.stone) with furnace orange light (ARCOLOGIES.ironreach.glow).''')
def ironreach(m):
    I = A + 'ironreach.'
    WIN = I + 'window|ARCOLOGIES.ironreach.glow?'
    m.box(-1.98, 0, -1.98, 3.96, 0.1, 3.96, I + 'base', band=False, keep=True)
    keep = (-1.35, 0.1, -1.35, 2.7, 2.3, 2.7)
    m.box(*keep, I + 'stone*1.3', top=I + 'top')
    # Tall lancet windows in bays between the buttresses.
    facade.windows(m, (keep[0], 0.34, keep[2], keep[3], 1.86, keep[5]), 'nsew', rows=7, cols=9, role=WIN, fill=0.4, tall=0.62, base=0.2, skip=lambda s, r, c: c in (1, 4, 7))
    for f in (0.95, 1.7):
        facade.band(m, keep, f, 0.06, 'MATERIAL.copper', out=0.03, detail=(f < 1))
    # Great gates with a glowing arch on two sides.
    for side in 'sn':
        facade.relief(m, keep, side, 1.0, 1.7, 0.1, 0.72, 0.06, I + 'iron', keep=True, band=False)
        facade.panel(m, keep, side, 1.1, 1.6, 0.1, 0.6, I + 'furnace|GLOW.fire', lift=0.064)
    # Upper ward set back behind battlements.
    ward = (-0.95, 2.4, -0.95, 1.9, 0.8, 1.9)
    m.box(*ward, I + 'stone*1.5', top=I + 'topUpper')
    facade.windows(m, (ward[0], 2.5, ward[2], ward[3], 0.6, ward[5]), 'nsew', rows=2, cols=6, role=I + 'window|ARCOLOGIES.ironreach.glowUpper?', fill=0.4, tall=0.6)
    for k in range(8):
        t = -1.25 + k * 0.357
        for (x, z) in ((t, -1.3), (t, 1.3), (-1.3, t), (1.3, t)):
            m.boxc(x, 2.4, z, 0.16, 0.14, 0.12 if abs(z) > 1.2 else 0.16, I + 'stone*1.7', band=False, keep=(k % 2 == 0), detail=(k % 2 == 1), surface=False)
    for k in range(5):
        t = -0.82 + k * 0.41
        for (x, z) in ((t, -0.92), (t, 0.92), (-0.92, t), (0.92, t)):
            m.boxc(x, 3.2, z, 0.14, 0.12, 0.14, I + 'stone*1.2', band=False, detail=True, surface=False)
    # Buttresses on every face.
    for turn in range(4):
        for off in (-0.8, 0.0, 0.8):
            _buttress(m, turn, off, I + 'iron')
    # Corner towers with conical hoods and a ring of furnace light.
    for (x, z) in ((-1.45, -1.45), (1.45, -1.45), (-1.45, 1.45), (1.45, 1.45)):
        m.cyl(x, 0.1, z, 0.36, 2.6, I + 'stone*1.2', segs=10, keep=True)
        m.cyl(x, 1.56, z, 0.4, 0.09, I + 'furnace|GLOW.fire', segs=10, keep=True, surface=False)
        m.cyl(x, 2.62, z, 0.43, 0.08, 'MATERIAL.copper', segs=10, keep=True, surface=False)
        m.cyl(x, 2.7, z, 0.42, 0.55, I + 'hood*1.3', segs=10, rtop=0, keep=True)
        m.cyl(x, 3.25, z, 0.012, 0.25, I + 'iron', segs=4, detail=True)
    # Flues with glowing tips, braced with iron hoops; pipes on the roof.
    for (x, z) in ((-0.5, -0.4), (0.45, 0.35), (0.2, -0.55)):
        m.box(x - 0.2, 3.2, z - 0.2, 0.4, 0.14, 0.4, I + 'iron', band=False, detail=True)
        m.cyl(x, 3.2, z, 0.16, 1.1, I + 'flue*1.4', segs=8, rtop=0.12, keep=True, cap=I + 'flueTip')
        for hk in range(2):
            m.torus(x, 3.55 + hk * 0.36, z, 0.15 - hk * 0.012, 0.022, 'MATERIAL.copper', segs=8, sides=4, keep=True)
        m.cyl(x, 4.25, z, 0.13, 0.05, I + 'flueTip|ARCOLOGIES.ironreach.flueGlow', segs=8, keep=True, surface=False)
        m.anchor('darkSmoke', x, 4.3, z)
    kit.pipe(m, [(-0.5, 3.3, -0.4), (0.2, 3.3, -0.55)], 0.05, I + 'iron')
    kit.pipe(m, [(0.45, 3.3, 0.35), (0.2, 3.3, -0.55)], 0.05, I + 'iron')
    # Yard: rail spur, ore heaps and lamps.
    for sx in (-1, 1):
        m.blob(sx * 0.9, 0.02, 1.82, 0.22, 0.14, 0.12, I + 'furnace', seed=sx, keep=True, floor=0.1)
        kit.lamp(m, sx * 1.9, 1.9, h=0.5, y=0.1, glow='GLOW.lens|GLOW.sodium')
        kit.lamp(m, sx * 1.9, -1.9, h=0.5, y=0.1, glow='GLOW.lens|GLOW.sodium')


@model('arcologies/aurora', footprint=(4, 4), kind='hero', brief='''
    Aurora Ring: a ring city held in the air on six leaning pylons, around a glowing core sphere, under a slowly turning halo of light.
    Silhouette: the great floating ring with spokes to a bright ball at its centre and a mast above.
    Identity: pearl white ring (ARCOLOGIES.aurora.ring) with violet light (ARCOLOGIES.aurora.haloGlow).''')
def aurora(m):
    U = A + 'aurora.'
    m.cyl(0, 0, 0, 1.96, 0.1, U + 'base', segs=24, cap=U + 'baseTop', keep=True)
    m.torus(0, 0.1, 0, 1.2, 0.03, U + 'ringBand', segs=24, sides=4, detail=True)
    # Hub building under the core, banded with light.
    m.cyl(0, 0.1, 0, 0.62, 0.9, U + 'core', segs=16, keep=True, cap=U + 'baseTop')
    for k in range(3):
        m.cyl(0, 0.25 + k * 0.25, 0, 0.625, 0.08, U + 'band|ARCOLOGIES.aurora.bandGlow?', segs=16, keep=True, surface=False)
    for t in range(4):
        with m.at(0, 0.1, 0, turn=t):
            m.box(-0.14, 0, 0.56, 0.28, 0.22, 0.14, U + 'foot', band=False, detail=True)
    ring_y = 2.35
    # Pylons leaning out to the ring, each on a foot with a guide light.
    for k in range(6):
        a = k / 6 * math.tau + math.pi / 6
        fx, fz = math.cos(a) * 1.75, -math.sin(a) * 1.75
        m.tube([(fx, 0.1, fz), (math.cos(a) * 1.42, ring_y - 0.2, -math.sin(a) * 1.42)], 0.09, U + 'strut', keep=True)
        m.boxc(fx, 0.1, fz, 0.32, 0.12, 0.32, U + 'foot', band=False, keep=True)
        m.boxc(fx * 1.06, 0.22, fz * 1.06, 0.06, 0.04, 0.06, 'GLOW.lens|GLOW.blue!', band=False, detail=True)
        m.tube([(math.cos(a) * 1.6, 1.1, -math.sin(a) * 1.6), (math.cos(a + 1.047) * 1.6, 1.1, -math.sin(a + 1.047) * 1.6)], 0.022, U + 'spoke', detail=True)
    # The habitat ring: a fat torus with a window band outside and a bright band inside.
    m.torus(0, ring_y, 0, 1.42, 0.3, U + 'ring', segs=28, sides=8, keep=True)
    m.shell(0, ring_y, 0, [(1.715, -0.07), (1.725, -0.07), (1.725, 0.09), (1.715, 0.09)], U + 'ringBand|ARCOLOGIES.aurora.ringGlow', segs=28, keep=True)
    m.shell(0, ring_y, 0, [(1.105, -0.06), (1.125, -0.06), (1.125, 0.06), (1.105, 0.06)], U + 'halo|ARCOLOGIES.aurora.haloGlow!', segs=28, keep=True)
    for k in range(14):
        a = (k + 0.5) / 14 * math.tau
        m.boxc(math.cos(a) * 1.42, ring_y + 0.29, -math.sin(a) * 1.42, 0.1, 0.05, 0.1, U + 'foot', band=False, detail=True)
    # Spokes, the stem and the core sphere.
    for k in range(4):
        a = k / 4 * math.tau
        m.tube([(0, ring_y, 0), (math.cos(a) * 1.15, ring_y, -math.sin(a) * 1.15)], 0.045, U + 'spoke', keep=True)
    m.cyl(0, 1.0, 0, 0.09, ring_y - 1.3, U + 'spoke', segs=6, keep=True)
    core = [(max(0.02, math.sin(k / 6 * math.pi) * 0.46), -math.cos(k / 6 * math.pi) * 0.46) for k in range(7)]
    core[0] = (0, -0.46)
    core[-1] = (0, 0.46)
    m.lathe(0, ring_y, 0, core, U + 'spire|ARCOLOGIES.aurora.spireGlow!', segs=14, keep=True)
    m.torus(0, ring_y, 0, 0.5, 0.025, U + 'ringBand', segs=14, sides=4, detail=True)
    m.cyl(0, ring_y + 0.46, 0, 0.025, 0.8, U + 'mast', segs=4, keep=True)
    m.cyl(0, ring_y + 1.26, 0, 0.06, 0.06, 'GLOW.white|GLOW.white!', segs=6, keep=True)
    m.anchor('halo', 0, 3.05, 0)
    # The halo: twelve segments of light around the node's origin; the view turns it.
    h = m.node('halo')
    for k in range(12):
        a0 = k / 12 * math.tau
        a1 = a0 + 0.3
        r = 1.75
        p = [(math.cos(a0) * r, -0.03, -math.sin(a0) * r), (math.cos(a1) * r, -0.03, -math.sin(a1) * r), (math.cos(a1) * r, 0.03, -math.sin(a1) * r), (math.cos(a0) * r, 0.03, -math.sin(a0) * r)]
        h.slab(p[0], p[1], p[2], p[3], U + 'segment|ARCOLOGIES.aurora.haloGlow!', 0.02, under=U + 'segment|ARCOLOGIES.aurora.haloGlow!', keep=True)
