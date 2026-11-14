"""Shared props: the small things that fill lots and tell the eye how big a building is.

Every prop takes the Model first and stands on y (default: the top of a 0.04 lot slab). Props are
one outline surface each (`m.group()`), and most of them disappear in lod1, where only their
largest part (a tree crown, a car body) remains.
"""
import math

from . import paint

PAD = 0.04
LEAF = 'NATURE.leaf'
TRUNK = 'NATURE.trunk'
LAMP = 'GLOW.lens|GLOW.warm'
RED_LIGHT = 'SIGNAL.red|GLOW.red!'


def pad(m, w, d, role, h=PAD, inset=0.02, x=0.0, z=0.0, **kw):
    """The ground slab of a lot, centred on (x, z)."""
    m.box(x - w / 2 + inset, 0, z - d / 2 + inset, w - 2 * inset, h, d - 2 * inset, role, band=False, keep=True, solid=False, **kw)
    return h


def tree(m, x, z, s=1.0, kind='round', leaf=LEAF, trunk=TRUNK, y=PAD, seed=0):
    """A planted tree: 'round' (broadleaf ball), 'cone' (conifer), 'poplar' (column), 'palm'."""
    with m.group():
        if kind == 'cone':
            m.cyl(x, y, z, 0.02 * s, 0.1 * s, trunk, segs=4, detail=True)
            m.cyl(x, y + 0.07 * s, z, 0.11 * s, 0.2 * s, leaf, segs=6, rtop=0.035 * s, keep=True)
            m.cyl(x, y + 0.22 * s, z, 0.075 * s, 0.17 * s, leaf, segs=6, rtop=0, detail=True)
        elif kind == 'poplar':
            m.cyl(x, y, z, 0.018 * s, 0.08 * s, trunk, segs=4, detail=True)
            m.lathe(x, y + 0.06 * s, z, [(0.045 * s, 0), (0.075 * s, 0.14 * s), (0.06 * s, 0.34 * s), (0, 0.46 * s)], leaf, segs=6, keep=True)
        elif kind == 'palm':
            m.cyl(x, y, z, 0.018 * s, 0.3 * s, trunk, segs=4, rtop=0.012 * s, keep=True)
            for k in range(5):
                a = k / 5 * math.tau + seed
                dx, dz = math.cos(a), math.sin(a)
                m.slab((x, y + 0.3 * s, z), (x + dx * 0.07 * s - dz * 0.03 * s, y + 0.31 * s, z + dz * 0.07 * s + dx * 0.03 * s),
                       (x + dx * 0.17 * s, y + 0.24 * s, z + dz * 0.17 * s), (x + dx * 0.07 * s + dz * 0.03 * s, y + 0.31 * s, z + dz * 0.07 * s - dx * 0.03 * s),
                       leaf, 0.006, detail=(k % 2 == 1))
        else:
            m.cyl(x, y, z, 0.022 * s, 0.13 * s, trunk, segs=4, detail=True)
            m.blob(x, y + 0.09 * s, z, 0.12 * s, 0.11 * s, 0.12 * s, leaf, seed=seed, keep=True)


def shrub(m, x, z, s=1.0, leaf='NATURE.hedge', y=PAD, seed=0):
    m.blob(x, y - 0.02 * s, z, 0.06 * s, 0.05 * s, 0.06 * s, leaf, seed=seed, detail=True)


def hedge(m, x, z, w, d, role='NATURE.hedge', h=0.06, y=PAD):
    """A clipped hedge from its minimum corner."""
    m.box(x, y, z, w, h, d, role, band=False, keep=max(w, d) > 0.5)


def flowerbed(m, x, z, w, d, colours=('NATURE.flowers.0', 'NATURE.flowers.1'), y=PAD):
    m.box(x, y, z, w, 0.02, d, 'NATURE.soil', band=False, detail=True)
    n = max(1, round(max(w, d) / 0.07))
    for k in range(n):
        t = (k + 0.5) / n
        px, pz = (x + w * t, z + d / 2) if w >= d else (x + w / 2, z + d * t)
        m.boxc(px, y + 0.02, pz, 0.04, 0.025, 0.04, colours[k % len(colours)], detail=True, surface=False, band=False)


def lamp(m, x, z, h=0.32, glow=LAMP, y=PAD, arm=None):
    """A street lamp; `arm` (dx, dz) hangs the head off to one side."""
    with m.detail():
        with m.group():
            m.box(x - 0.01, y, z - 0.01, 0.02, h, 0.02, 'MATERIAL.iron', band=False)
            hx, hz = (x + arm[0], z + arm[1]) if arm else (x, z)
            if arm:
                m.box(min(x, hx) - 0.008, y + h - 0.015, min(z, hz) - 0.008, abs(hx - x) + 0.016, 0.015, abs(hz - z) + 0.016, 'MATERIAL.iron', band=False)
            m.boxc(hx, y + h - (0.03 if arm else 0), hz, 0.055, 0.03, 0.055, glow, band=False)


def flagpole(m, x, z, flag, h=0.5, y=PAD):
    with m.group():
        m.box(x - 0.008, y, z - 0.008, 0.016, h, 0.016, 'MATERIAL.pole', keep=True, band=False)
        m.box(x + 0.008, y + h - 0.1, z - 0.004, 0.14, 0.085, 0.008, flag, keep=True, band=False)


def bench(m, x, z, along='x', y=PAD):
    w, d = (0.11, 0.035) if along == 'x' else (0.035, 0.11)
    m.boxc(x, y, z, w, 0.03, d, 'MATERIAL.wood', detail=True, band=False)


def fence(m, x0, z0, x1, z1, role='MATERIAL.steelDark', h=0.09, t=0.012, y=PAD, keep=False):
    """A straight fence or wall between two points (axis-aligned)."""
    m.box(min(x0, x1) - t / 2, y, min(z0, z1) - t / 2, abs(x1 - x0) + t, h, abs(z1 - z0) + t, role, band=False, keep=keep, surface='none')


def fence_ring(m, x, z, w, d, role='MATERIAL.steel', h=0.07, t=0.01, y=PAD, keep=True):
    """A light perimeter fence. It has no outline surface, so it does not frame the lot in black."""
    m.ring(x, y, z, w, h, d, t, role, keep=keep, surface='none')


def car(m, x, z, body, along='x', beacon=None, y=PAD, s=1.0, glass='MATERIAL.glassDark'):
    """A parked car; `beacon` is a role for a light bar on the roof."""
    lw, sw = 0.26 * s, 0.13 * s
    w, d = (lw, sw) if along == 'x' else (sw, lw)
    with m.group():
        m.boxc(x, y + 0.012, z, w, 0.06 * s, d, body, band=False, keep=True, bevel=0.012 * s)
        cw, cd = (w * 0.55, d * 0.86) if along == 'x' else (w * 0.86, d * 0.55)
        m.boxc(x, y + 0.072 * s, z, cw, 0.045 * s, cd, glass, band=False, top=body, detail=True)
        if beacon:
            bw, bd = (0.03, d * 0.6) if along == 'x' else (w * 0.6, 0.03)
            m.boxc(x, y + 0.117 * s, z, bw, 0.015, bd, beacon, band=False, detail=True)


def truck(m, x, z, cab, box, along='x', y=PAD, s=1.0):
    """A lorry: a cab and a cargo box."""
    with m.group():
        if along == 'x':
            m.box(x - 0.2 * s, y + 0.02, z - 0.07 * s, 0.27 * s, 0.14 * s, 0.14 * s, box, band=False, keep=True)
            m.box(x + 0.08 * s, y + 0.02, z - 0.065 * s, 0.1 * s, 0.1 * s, 0.13 * s, cab, band=False, detail=True)
        else:
            m.box(x - 0.07 * s, y + 0.02, z - 0.2 * s, 0.14 * s, 0.14 * s, 0.27 * s, box, band=False, keep=True)
            m.box(x - 0.065 * s, y + 0.02, z + 0.08 * s, 0.13 * s, 0.1 * s, 0.1 * s, cab, band=False, detail=True)


def parking(m, x, z, w, d, cars=(), along='z', surface='MATERIAL.asphalt', y=PAD, bays=None, line='MATERIAL.marking'):
    """A car park from its minimum corner: asphalt, bay lines and some parked cars.

    `along` is the axis the cars point along; `cars` is a list of body roles (None = empty bay)."""
    m.flat(x, y, z, w, d, surface)
    span = w if along == 'z' else d
    n = bays or max(1, round(span / 0.19))
    step = span / n
    for k in range(1, n):
        if along == 'z':
            m.flat(x + k * step - 0.005, y + 0.002, z + 0.03, 0.01, d - 0.06, line, detail=True)
        else:
            m.flat(x + 0.03, y + 0.002, z + k * step - 0.005, w - 0.06, 0.01, line, detail=True)
    for k, body in enumerate(cars[:n]):
        if body is None:
            continue
        if along == 'z':
            car(m, x + (k + 0.5) * step, z + d / 2, body, 'z', y=y)
        else:
            car(m, x + w / 2, z + (k + 0.5) * step, body, 'x', y=y)


def antenna(m, x, y, z, h, light=RED_LIGHT, role='MATERIAL.steelLight', t=0.02):
    """A mast with a warning light. The mast stays in lod1: it is part of the silhouette."""
    m.box(x - t / 2, y, z - t / 2, t, h, t, role, band=False, keep=h > 0.3, detail=h <= 0.3)
    m.boxc(x, y + h, z, t * 2.2, t * 1.6, t * 2.2, light, band=False, detail=True)


def dish(m, x, y, z, r, role='MATERIAL.white', turn=0.0, tilt=0.5):
    """A satellite dish on a short post, facing outward at `turn` quarter turns."""
    with m.at(x, y, z, turn=turn):
        m.cyl(0, 0, 0, r * 0.12, r * 0.7, 'MATERIAL.steelDark', segs=4, detail=True)
        prof = [(0.02, 0.0), (r * 0.6, r * 0.12), (r, r * 0.36)]
        n = 8
        verts = []
        rings = []
        for (pr, py) in prof:
            ring = []
            for k in range(n):
                a = k / n * math.tau
                # A bowl opening toward +Z and up.
                lx, ly, lz = math.cos(a) * pr, math.sin(a) * pr, py
                yy = ly * math.cos(tilt) + lz * math.sin(tilt)
                zz = -ly * math.sin(tilt) + lz * math.cos(tilt)
                ring.append(len(verts))
                verts.append((lx, r * 0.8 + yy, zz))
            rings.append(ring)
        faces = [tuple(reversed(rings[0])), tuple(rings[-1])]
        for i in range(len(rings) - 1):
            for k in range(n):
                k1 = (k + 1) % n
                faces.append((rings[i][k], rings[i][k1], rings[i + 1][k1], rings[i + 1][k]))
        m.solid(verts, faces, role, keep=r > 0.12)


def stack(m, x, z, r, h, role, y=0.0, stripes=True, anchor='smoke', segs=10, taper=0.72, band_a='POWER.stripe|POWER.stripeGlow!', band_b='MATERIAL.white'):
    """A tapered industrial chimney with aviation bands near the top and a smoke anchor."""
    rt = r * taper
    m.cyl(x, y, z, r, h, role, segs=segs, rtop=rt, keep=True, cap='MATERIAL.soot')
    if stripes:
        for k in range(2):
            yy = y + h - 0.32 + k * 0.16
            rr = r + (rt - r) * ((yy - y) / h)
            m.cyl(x, yy, z, rr + 0.012, 0.07, band_a if k == 0 else band_b, segs=segs, detail=(k == 1), keep=(k == 0), surface=False)
    if anchor:
        m.anchor(anchor, x, y + h, z)


def tank(m, x, z, r, h, role, top=None, y=PAD, segs=12, ladder='MATERIAL.steelDark', dome=0.14):
    """A storage tank with a shallow conical roof and a ladder."""
    m.cyl(x, y, z, r, h, role, segs=segs, cap=top or role, keep=True)
    if dome:
        m.cyl(x, y + h, z, r * 0.94, r * dome, top or role, segs=segs, rtop=r * 0.1, surface=False)
    if ladder:
        m.box(x + r * 0.96, y, z - 0.02, 0.025, h, 0.04, ladder, detail=True, surface=False, band=False)


def sphere_tank(m, x, z, r, role, y=PAD, legs='MATERIAL.steelDark'):
    """A pressure sphere on legs."""
    m.lathe(x, y + r * 0.35, z, [(0, 0), (r * 0.72, r * 0.3), (r, r), (r * 0.72, r * 1.7), (0, r * 2)], role, segs=8, keep=True)
    for k in range(4):
        a = k / 4 * math.tau + 0.4
        m.box(x + math.cos(a) * r * 0.75 - 0.015, y, z + math.sin(a) * r * 0.75 - 0.015, 0.03, r * 1.1, 0.03, legs, detail=True, surface=False, band=False)


def cooling_tower(m, x, z, r, h, role, y=PAD, segs=14, anchor='steam', rim=None):
    """A hyperboloid cooling tower, open at the top."""
    prof = [(r, 0), (r * 0.82, h * 0.33), (r * 0.68, h * 0.66), (r * 0.68, h * 0.86), (r * 0.75, h)]
    m.lathe(x, y, z, prof, role, segs=segs, keep=True, cap='MATERIAL.pit')
    # The mouth is open and dark; a rim ring finishes the shell's edge.
    m.torus(x, y + h, z, r * 0.75, 0.022, rim or role + '*0.85', segs=segs, sides=4, detail=True)
    if anchor:
        m.anchor(anchor, x, y + h, z)


def transformer(m, x, z, body, vent, y=PAD, w=0.22, d=0.24, h=0.26):
    """A transformer with a glowing insulator on top."""
    m.box(x, y, z, w, h, d, body, band=False)
    m.box(x + w * 0.35, y + h, z + d * 0.35, w * 0.3, 0.12, d * 0.3, vent, band=False, detail=True, surface=False)


def pipe(m, points, r=0.03, role='MATERIAL.steel', supports=None, y=PAD):
    """A pipe along a polyline, with optional vertical supports at the given points."""
    m.tube(points, r, role, segs=4, keep=True)
    for (sx, sy, sz) in supports or ():
        m.box(sx - 0.012, y, sz - 0.012, 0.024, sy - y, 0.024, 'MATERIAL.steelDark', detail=True, surface=False, band=False)


def container(m, x, z, role, along='x', y=PAD, n=1):
    """Shipping containers stacked n high."""
    w, d = (0.34, 0.13) if along == 'x' else (0.13, 0.34)
    if m.far:
        # One block per stack from far away.
        m.box(x, y, z, w, 0.13 * n - 0.005, d, role if isinstance(role, str) else role[0], band=False, keep=True)
        return
    for k in range(n):
        m.box(x, y + k * 0.13, z, w, 0.125, d, role if isinstance(role, str) else role[k % len(role)], band=False, keep=True, surface=(None if k == 0 else False))


def roof_units(m, x, y, z, w, d, seed, role='ZONES.acUnit', n=None):
    """Rooftop machinery scattered over a w x d rectangle (minimum corner x, z)."""
    rng = paint.Rng(f'{m.name}:roof:{seed}')
    count = n if n is not None else 2 + int(rng.unit() * 2)
    for _ in range(count):
        uw, ud = rng.range(0.07, 0.13), rng.range(0.06, 0.11)
        ux = x + rng.range(0.03, max(0.04, w - uw - 0.03))
        uz = z + rng.range(0.03, max(0.04, d - ud - 0.03))
        m.box(ux, y, uz, uw, rng.range(0.04, 0.07), ud, role, band=False, detail=True)


def water_tank(m, x, y, z, s=1.0, wood='ZONES.waterTank', roof='ZONES.waterTankRoof'):
    """A rooftop water tank on legs: the signature of brick-era tenements."""
    with m.group():
        for sx in (-1, 1):
            for sz in (-1, 1):
                m.box(x + sx * 0.04 * s - 0.008, y, z + sz * 0.04 * s - 0.008, 0.016, 0.06 * s, 0.016, 'MATERIAL.iron', detail=True, band=False)
        m.cyl(x, y + 0.055 * s, z, 0.065 * s, 0.11 * s, wood, segs=7, keep=True)
        m.cyl(x, y + 0.165 * s, z, 0.075 * s, 0.05 * s, roof, segs=7, rtop=0, detail=True)


def stair_head(m, x, y, z, role, top=None, w=0.12, d=0.16, h=0.1, door='slot.trim'):
    """The small hut where the stairs reach a flat roof."""
    part = m.box(x, y, z, w, h, d, role, top=top or role, band=False)
    if part and not m.far:
        m.decal((x + w * 0.25, y, z + d + 0.003), (x + w * 0.75, y, z + d + 0.003), (x + w * 0.75, y + h * 0.75, z + d + 0.003), (x + w * 0.25, y + h * 0.75, z + d + 0.003), door, detail=True)


def skylight(m, x, y, z, w, d, glass='MATERIAL.glassLight|GLOW.warm', frame='MATERIAL.steelDark', h=0.04):
    m.box(x, y, z, w, h * 0.4, d, frame, band=False, detail=True)
    m.gable(x + w / 2, y + h * 0.4, z + d / 2, w * 0.92, h, d * 0.92, glass, 'x' if w >= d else 'z', detail=True)


def solar_rows(m, x, y, z, w, d, rows=None, role='ZONES.solarPanel', top='ZONES.solarPanelTop', tilt=0.035):
    """Rows of tilted solar panels over a w x d rectangle."""
    n = rows or max(1, round(d / 0.14))
    if m.far:
        m.flat(x, y, z, w, d, top)
        return
    step = d / n
    for k in range(n):
        z0 = z + k * step + step * 0.15
        z1 = z0 + step * 0.7
        m.slab((x, y + 0.012, z1), (x + w, y + 0.012, z1), (x + w, y + 0.012 + tilt, z0), (x, y + 0.012 + tilt, z0), top, 0.01, surface=(None if k == 0 else False), keep=True)


def helipad(m, x, y, z, r, role='SERVICES.hospital.helipad', mark='MATERIAL.white', segs=12):
    """A round landing pad with an H."""
    m.cyl(x, y, z, r, 0.025, role, segs=segs, keep=True)
    yy = y + 0.025
    m.flat(x - r * 0.38, yy, z - r * 0.45, r * 0.14, r * 0.9, mark, detail=True)
    m.flat(x + r * 0.24, yy, z - r * 0.45, r * 0.14, r * 0.9, mark, detail=True)
    m.flat(x - r * 0.3, yy, z - r * 0.07, r * 0.6, r * 0.14, mark, detail=True)


def crane_tower(m, x, z, h, jib, role='MATERIAL.caution', y=PAD, turn=0.0, cab='MATERIAL.glassDark'):
    """A tower crane: a mast and a horizontal jib with a counterweight."""
    with m.at(x, y, z, turn=turn):
        with m.group():
            m.box(-0.03, 0, -0.03, 0.06, h, 0.06, role, band=False, keep=True)
            m.box(-jib * 0.28, h, -0.025, jib * 1.28, 0.05, 0.05, role, band=False, keep=True)
            m.box(-jib * 0.28, h - 0.07, -0.05, 0.12, 0.07, 0.1, 'MATERIAL.concreteDark', band=False, detail=True)
            m.box(0.03, h - 0.05, -0.04, 0.07, 0.06, 0.08, cab, band=False, detail=True)
            m.box(jib * 0.8 - 0.004, h - 0.3, -0.004, 0.008, 0.3, 0.008, 'MATERIAL.wire', band=False, detail=True)


def gantry(m, x, z, span, h, depth, role='MATERIAL.caution', y=PAD, along='x'):
    """A portal crane: two legs and a beam (container and dry-dock cranes)."""
    with m.group():
        if along == 'x':
            m.box(x, y, z, 0.05, h, depth, role, band=False, keep=True)
            m.box(x + span - 0.05, y, z, 0.05, h, depth, role, band=False, keep=True)
            m.box(x - 0.12, y + h, z + depth / 2 - 0.04, span + 0.24, 0.07, 0.08, role, band=False, keep=True)
        else:
            m.box(x, y, z, depth, h, 0.05, role, band=False, keep=True)
            m.box(x, y, z + span - 0.05, depth, h, 0.05, role, band=False, keep=True)
            m.box(x + depth / 2 - 0.04, y + h, z - 0.12, 0.08, 0.07, span + 0.24, role, band=False, keep=True)
