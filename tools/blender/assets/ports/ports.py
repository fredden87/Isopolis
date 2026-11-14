"""Ports and bases (plan step 2.6): seaport in both orientations, airport, naval yard, army base.

The seaport's quay is on +Z (`ports/seaport`, footprint 4 x 3) or on +X (`ports/seaportSide`, the
same yard laid out for a quay along the short side); the view picks one by where the water is. The
crane booms reach out over the water, which the models declare as overhang. The naval yard's dock
basin opens to +Z.
"""
import math

from isokit import facade, kit, model, paint

Y = 0.06
PT = 'PORTS.'
LAMP = 'MATERIAL.glassDark|GLOW.lamp?'
LIGHT = 'GLOW.lens|GLOW.lamp'


def _crane(m, x, z, role):
    """A ship-to-shore gantry crane, boom toward +Z."""
    with m.group():
        for dx in (-0.16, 0.16):
            for dz in (-0.2, 0.2):
                m.box(x + dx - 0.025, Y, z + dz - 0.025, 0.05, 0.9, 0.05, role, band=False, keep=(dz > 0), detail=(dz < 0))
        for dx in (-0.16, 0.16):
            m.tube([(x + dx, Y + 0.3, z - 0.2), (x + dx, Y + 0.84, z + 0.2)], 0.014, role, detail=True)
        m.box(x - 0.2, Y + 0.84, z - 0.25, 0.4, 0.08, 0.5, role, band=False, keep=True)
        m.box(x - 0.05, Y + 0.92, z - 0.55, 0.1, 0.07, 1.45, role + '*0.9', band=False, keep=True)
        m.tube([(x, Y + 1.3, z - 0.1), (x, Y + 0.99, z + 0.88)], 0.012, 'MATERIAL.wire', detail=True)
        m.box(x - 0.02, Y + 0.99, z - 0.12, 0.04, 0.32, 0.04, role, band=False, detail=True)
        m.box(x - 0.09, Y + 0.74, z - 0.08, 0.18, 0.12, 0.16, PT + 'cabin|GLOW.warm', band=False, detail=True)
        m.box(x - 0.012, Y + 0.56, z + 0.6, 0.024, 0.36, 0.024, 'MATERIAL.black', band=False, detail=True)
        m.box(x - 0.08, Y + 0.44, z + 0.52, 0.16, 0.12, 0.16, 'PORTS.containers.3', band=False, detail=True)
        m.boxc(x, Y + 0.99, z - 0.5, 0.06, 0.04, 0.04, 'SIGNAL.redBright|GLOW.red!', band=False, detail=True)


def _containers(m, x0, z0, cols, rows, seed, along='x'):
    rng = paint.Rng(f'containers:{seed}')
    for r in range(rows):
        for c in range(cols):
            tiers = 2 + int(rng.unit() * 3)
            roles = [f'PORTS.containers.{int(rng.unit() * 6) % 6}' for _ in range(tiers)]
            if along == 'x':
                kit.container(m, x0 + c * 0.36, z0 + r * 0.17, roles, 'x', y=Y, n=tiers)
            else:
                kit.container(m, x0 + c * 0.17, z0 + r * 0.36, roles, 'z', y=Y, n=tiers)


def _seaport(m, length, depth):
    """A container port with its quay along +Z, on a length x depth yard."""
    hl, hd = length / 2, depth / 2
    m.box(-hl, 0, -hd, length, Y, depth, 'MATERIAL.concrete', band=False, keep=True, solid=False)
    # Quay edge: a darker strip, bollards and the yellow safety line.
    m.flat(-hl, Y, hd - 0.14, length, 0.14, PT + 'quay')
    m.flat(-hl + 0.05, Y + 0.002, hd - 0.22, length - 0.1, 0.02, 'MATERIAL.safetyYellow', detail=True)
    for k in range(round(length * 2)):
        m.box(-hl + 0.2 + k * 0.5, Y, hd - 0.09, 0.05, 0.06, 0.05, PT + 'bollard', band=False, detail=True)
    # Crane rails.
    for z in (hd - 0.6, hd - 0.18):
        m.flat(-hl + 0.1, Y + 0.002, z, length - 0.2, 0.015, 'MATERIAL.steelDark', detail=True)
    # Warehouses at the back with roof vents and big doors.
    ww = hl * 0.84
    wd = depth * 0.3
    for k, cx in enumerate((-hl * 0.5, hl * 0.5)):
        shed = (cx - ww / 2, Y, -hd + 0.08, ww, 0.4, wd)
        m.box(*shed, PT + 'warehouse', covered=True)
        m.gable(cx, Y + 0.4, -hd + 0.08 + wd / 2, ww, 0.2, wd, PT + 'warehouseRoof', 'x', overhang=0.03, wall=PT + 'warehouse')
        facade.panel(m, shed, 's', ww / 2 - 0.2, ww / 2 + 0.2, Y, Y + 0.3, PT + 'warehouseDoor')
        facade.windows(m, shed, 's', rows=1, cols=4, role=LAMP, tall=0.25, base=0.6, skip=lambda s, r, c: c in (1, 2))
        m.box(cx - ww * 0.3, Y + 0.57, -hd + 0.08 + wd / 2 - 0.05, ww * 0.6, 0.05, 0.1, PT + 'warehouseRoof*0.85', band=False, detail=True)
    # Container yard, a reach stacker and two lorries.
    cols = int((length - 0.7) / 0.36)
    _containers(m, -hl + 0.3, -hd + 0.2 + wd + 0.16, cols, max(3, int((depth - wd - 1.3) / 0.17)), 5)
    kit.truck(m, hl - 0.5, hd - 0.42, 'VEHICLES.parked.2', 'PORTS.containers.1', 'x')
    kit.truck(m, -hl + 0.6, hd - 0.42, 'VEHICLES.parked.0', 'PORTS.containers.0', 'x')
    m.box(-0.1, Y, hd - 0.9, 0.2, 0.12, 0.14, 'MATERIAL.caution', band=False, detail=True)
    # Ship-to-shore cranes and light masts.
    _crane(m, -hl + length * 0.3, hd - 0.38, PT + 'craneOrange')
    _crane(m, -hl + length * 0.72, hd - 0.38, PT + 'craneTeal')
    for lx in (-hl + 0.15, hl - 0.15):
        m.box(lx - 0.02, Y, -0.05, 0.04, 0.85, 0.04, 'MATERIAL.steelDark', band=False, keep=True)
        m.box(lx - 0.07, Y + 0.84, -0.08, 0.14, 0.05, 0.1, LIGHT, band=False, keep=True, surface=False)


@model('ports/seaport', footprint=(4, 3), kind='hero', overhang=0.65, brief='''
    A container port with its quay on +Z: two gantry cranes reaching over the water, stacks of coloured containers and two warehouses.
    Silhouette: the two tall cranes with long booms, one orange and one teal, over a patchwork of containers.
    Identity: container colours (PORTS.containers) and crane orange (PORTS.craneOrange).''')
def seaport(m):
    _seaport(m, 4, 3)


@model('ports/seaportSide', footprint=(4, 3), kind='hero', overhang=0.65, brief='''
    The container port laid out for water on the east or west: the quay runs along the short +X side.
    Silhouette: the same two cranes, booms pointing out over the short side, with a deeper container yard behind.
    Identity: container colours (PORTS.containers) and crane orange (PORTS.craneOrange).''')
def seaport_side(m):
    with m.at(turn=1):
        _seaport(m, 3, 4)


def _plane(m, x, y, z, s=1.0, turn=0.0):
    """A small airliner pointing along +X."""
    P = PT + 'plane.'
    with m.at(x, y, z, turn=turn, scale=s):
        with m.group():
            ring = lambda px, r: [(px, 0.1 + math.cos(a) * r, math.sin(a) * r * 0.9) for a in [k / 6 * math.tau for k in range(6)]]
            stations = [(-0.45, 0.025), (-0.3, 0.055), (0.3, 0.06), (0.42, 0.045), (0.5, 0.012)]
            verts = [v for (px, r) in stations for v in ring(px, r)]
            faces = [tuple(range(6)), tuple(range(24, 30))]
            for i in range(4):
                for k in range(6):
                    faces.append((i * 6 + k, i * 6 + (k + 1) % 6, (i + 1) * 6 + (k + 1) % 6, (i + 1) * 6 + k))
            m.solid(verts, faces, P + 'body', keep=True)
            m.slab((-0.12, 0.085, -0.46), (0.02, 0.085, -0.46), (0.14, 0.085, 0.0), (-0.1, 0.085, 0.0), P + 'wing', 0.014, keep=True)
            m.slab((-0.1, 0.085, 0.0), (0.14, 0.085, 0.0), (0.02, 0.085, 0.46), (-0.12, 0.085, 0.46), P + 'wing', 0.014, keep=True)
            m.slab((-0.46, 0.11, -0.18), (-0.38, 0.11, -0.18), (-0.32, 0.11, 0.0), (-0.44, 0.11, 0.0), P + 'wing', 0.01, detail=True)
            m.slab((-0.44, 0.11, 0.0), (-0.32, 0.11, 0.0), (-0.38, 0.11, 0.18), (-0.46, 0.11, 0.18), P + 'wing', 0.01, detail=True)
            m.prism([(-0.46, 0.13), (-0.3, 0.13), (-0.4, 0.3), (-0.47, 0.3)], -0.008, 0.008, P + 'tail', 'z', keep=True)
            m.box(0.3, 0.12, -0.04, 0.1, 0.03, 0.08, P + 'cockpit|GLOW.warm', band=False, detail=True)
            for sz in (-0.2, 0.2):
                m.cyl(0.02, 0.03, sz, 0.025, 0.001, P + 'nose', segs=4, detail=True)
                m.box(-0.02, 0.035, sz - 0.022, 0.1, 0.045, 0.044, P + 'nose', band=False, detail=True)


@model('ports/airport', footprint=(6, 4), kind='hero', brief='''
    An airport: a runway along the +Z side, a glass terminal with a curved roof and jet bridges, a control tower and an arched hangar.
    Silhouette: the control tower with its glowing cab, the long terminal and an airliner on the apron beside the runway.
    Identity: pale terminal glass (PORTS.terminal), white aircraft and the runway's edge lights.''')
def airport(m):
    w, h = 6, 4
    hw, hh = w / 2, h / 2
    y = 0.03
    m.box(-hw, 0, -hh, w, y, h, 'NATURE.field', band=False, keep=True, solid=False)
    # Runway with centre line, threshold bars and edge lights.
    rz0, rz1 = hh - 1.15, hh - 0.25
    m.flat(-hw + 0.05, y, rz0, w - 0.1, rz1 - rz0, 'MATERIAL.asphalt')
    mid = (rz0 + rz1) / 2
    for k in range(9):
        m.flat(-hw + 0.7 + k * 0.52, y + 0.002, mid - 0.015, 0.28, 0.03, 'MATERIAL.white', detail=True)
    for end in (-hw + 0.15, hw - 0.45):
        for k in range(5):
            m.flat(end, y + 0.002, rz0 + 0.1 + k * 0.15, 0.3, 0.06, 'MATERIAL.white', detail=True)
    for k in range(13):
        x = -hw + 0.1 + k * ((w - 0.2) / 12)
        for z in (rz0 + 0.03, rz1 - 0.03):
            m.boxc(x, y, z, 0.04, 0.03, 0.04, 'GLOW.lens|GLOW.green!' if k in (0, 12) else 'GLOW.lens|GLOW.pale!', band=False, detail=True)
    # Taxiway and apron.
    m.flat(-hw + 0.4, y, rz0 - 0.45, w - 0.8, 0.25, 'MATERIAL.asphaltWorn')
    m.flat(-hw + 0.9, y + 0.001, -hh + 1.05, w * 0.55, rz0 - 0.45 - (-hh + 1.05), 'MATERIAL.tarmac')
    m.flat(-hw + 0.4, y + 0.002, rz0 - 0.33, w - 0.8, 0.012, 'MATERIAL.lineYellow', detail=True)
    # Terminal: a long glass hall under a shallow vault, with a pier and two jet bridges.
    term = (-hw + 0.9, y, -hh + 0.15, w * 0.55, 0.42, 0.85)
    m.box(*term, PT + 'terminal', covered=True)
    facade.windows(m, term, 'nsew', rows=2, cols={'n': 14, 's': 14, 'e': 4, 'w': 4}, role=PT + 'terminalWindow|GLOW.lamp?', fill=0.8, tall=0.6, base=0.2)
    zc = term[2] + term[5] / 2
    arch = [(zc + math.cos(a) * (term[5] / 2 + 0.06), y + 0.42 + math.sin(a) * 0.2) for a in (0, 0.6, 1.2, 1.94, 2.54, math.pi)]
    m.prism(arch, term[0] - 0.05, term[0] + term[3] + 0.05, PT + 'terminalRoof', 'x', cap=PT + 'terminal', keep=True)
    m.box(term[0] + 0.3, y, term[2] + term[5], term[3] - 0.6, 0.2, 0.14, PT + 'canopy', band=False, keep=True)
    for jx in (-hw + 1.4, -hw + 2.3, -hw + 3.2):
        m.box(jx, y + 0.14, -hh + 1.14, 0.08, 0.08, 0.4, PT + 'jetBridge', band=False, keep=True)
        m.box(jx + 0.02, y, -hh + 1.48, 0.04, 0.14, 0.04, 'MATERIAL.steelDark', band=False, detail=True)
    # Control tower.
    tx, tz = hw - 0.9, -hh + 0.6
    m.cyl(tx, y, tz, 0.14, 1.25, 'MATERIAL.concretePale', segs=8, keep=True)
    m.box(tx - 0.3, y, tz - 0.3, 0.6, 0.24, 0.6, PT + 'terminal*0.9', top=PT + 'terminalRoof', band=False)
    m.cyl(tx, y + 1.25, tz, 0.26, 0.2, PT + 'towerCab|PORTS.towerCabGlow', segs=8, rtop=0.3, keep=True)
    m.cyl(tx, y + 1.45, tz, 0.32, 0.05, PT + 'towerCap', segs=8, keep=True)
    kit.antenna(m, tx, y + 1.5, tz, 0.26, light='SIGNAL.redBright|GLOW.red!')
    kit.dish(m, tx + 0.16, y + 1.5, tz + 0.1, 0.07, turn=0.5)
    # Hangar with an arched roof.
    hx = hw - 1.95
    hang = (hx - 0.55, y, -hh + 0.15, 1.1, 0.36, 0.9)
    m.box(*hang, PT + 'hangar', covered=True)
    arch = [(hx + math.cos(a) * 0.57, y + 0.36 + math.sin(a) * 0.24) for a in (0, 0.6, 1.2, 1.94, 2.54, math.pi)]
    m.prism(arch, -hh + 0.13, -hh + 1.07, PT + 'hangarRoof', 'z', cap=PT + 'hangar', keep=True)
    facade.panel(m, hang, 's', 0.15, 0.95, y, y + 0.34, PT + 'hangarDoor')
    # Aircraft, fuel farm, radar and a car park.
    _plane(m, -hw + 3.0, y + 0.02, -hh + 1.8, 1.15)
    _plane(m, -hw + 1.55, y + 0.02, -hh + 1.84, 0.9, turn=0.25)
    for k in range(2):
        kit.tank(m, hw - 0.4, -hh + 1.3 + k * 0.4, 0.14, 0.2, 'MATERIAL.white', y=y, ladder=None)
    m.cyl(-hw + 0.45, y, -hh + 0.45, 0.04, 0.4, 'MATERIAL.steelDark', segs=5, keep=True)
    m.slab((-hw + 0.3, y + 0.4, -hh + 0.44), (-hw + 0.6, y + 0.4, -hh + 0.44), (-hw + 0.6, y + 0.52, -hh + 0.46), (-hw + 0.3, y + 0.52, -hh + 0.46), 'SIGNAL.redBright', 0.02, under='MATERIAL.white', keep=True)
    kit.parking(m, -hw + 0.12, -hh + 0.8, 0.66, 0.7, cars=('VEHICLES.parked.0', None, 'VEHICLES.parked.1', 'VEHICLES.parked.2'), along='x', bays=4, y=y)
    m.box(-hw + 0.3, y, rz1 + 0.06, 0.02, 0.3, 0.02, 'MATERIAL.steelDark', band=False, detail=True)
    m.slab((-hw + 0.32, y + 0.3, rz1 + 0.07), (-hw + 0.32, y + 0.2, rz1 + 0.07), (-hw + 0.5, y + 0.22, rz1 + 0.07), (-hw + 0.5, y + 0.28, rz1 + 0.07), 'SIGNAL.amber', 0.01, under='SIGNAL.amber', detail=True)


def _fence(m, r, y):
    m.ring(-r, y, -r, 2 * r, 0.12, 2 * r, 0.025, PT + 'army.fence', keep=True)


@model('ports/navalYard', footprint=(6, 6), kind='hero', brief='''
    A naval yard: a dock basin open to the sea (+Z) with a grey warship in it, a dock crane, barracks and a headquarters hall.
    Silhouette: the warship's stepped superstructure and mast in the basin, the crane beside it and three long sheds.
    Identity: warship grey (PORTS.naval.hull), dock blue and a navy flag.''')
def naval_yard(m):
    N = PT + 'naval.'
    m.box(-3, 0, -3, 6, Y, 6, 'MATERIAL.gravel', band=False, keep=True, solid=False)
    # Dock basin with stepped walls.
    m.flat(-1.6, Y + 0.004, 0.2, 2.2, 2.8, N + 'dock')
    for (x, w) in ((-1.78, 0.18), (0.6, 0.18)):
        m.box(x, Y, 0.2, w, 0.12, 2.8, N + 'dockWall', band=False, keep=True)
    m.box(-1.78, Y, 0.04, 2.56, 0.12, 0.18, N + 'dockWall', band=False, keep=True)
    for k in range(6):
        m.box(0.63, Y + 0.12, 0.4 + k * 0.48, 0.05, 0.05, 0.05, PT + 'bollard', band=False, detail=True)
    # The warship: a hull with a raked bow, superstructure, mast, funnel and guns.
    hull = [(-1.1, 0.03, 0.55), (-0.02, 0.03, 0.55), (0.06, 0.03, 2.3), (-0.56, 0.03, 2.85), (-1.18, 0.03, 2.3),
            (-1.14, 0.26, 0.5), (0.02, 0.26, 0.5), (0.1, 0.26, 2.32), (-0.56, 0.26, 2.95), (-1.22, 0.26, 2.32)]
    faces = [(0, 1, 2, 3, 4), (5, 6, 7, 8, 9)] + [(k, (k + 1) % 5, 5 + (k + 1) % 5, 5 + k) for k in range(5)]
    m.solid([(x, Y + y, z) for (x, y, z) in hull], faces, N + 'hull', roles=[N + 'hull', N + 'superstructure*0.8'] + [N + 'hull'] * 5, keep=True)
    m.box(-0.95, Y + 0.26, 1.0, 0.8, 0.2, 0.9, N + 'superstructure', band=False, keep=True)
    facade.windows(m, (-0.95, Y + 0.3, 1.0, 0.8, 0.14, 0.9), 'nsew', rows=1, role=LAMP, tall=0.5, pitch=0.16)
    m.box(-0.75, Y + 0.46, 1.3, 0.4, 0.2, 0.36, N + 'superstructure', band=False, keep=True)
    facade.windows(m, (-0.75, Y + 0.5, 1.3, 0.4, 0.12, 0.36), 'sew', rows=1, cols=3, role='MATERIAL.glassDark|GLOW.cool?', tall=0.6, fill=0.8)
    m.cyl(-0.56, Y + 0.46, 1.1, 0.09, 0.26, N + 'gun', segs=6, rtop=0.07, keep=True)
    kit.antenna(m, -0.55, Y + 0.66, 1.48, 0.42, light='SIGNAL.redBright|GLOW.red!', role=N + 'mast', t=0.03)
    m.box(-0.7, Y + 0.84, 1.47, 0.3, 0.02, 0.02, N + 'mast', band=False, detail=True)
    for (gz, t) in ((0.72, 2), (2.2, 0)):
        with m.at(-0.56, Y + 0.26, gz, turn=t):
            m.boxc(0, 0, 0, 0.2, 0.08, 0.24, N + 'gun', band=False, keep=True)
            m.box(-0.012, 0.03, 0.12, 0.024, 0.024, 0.26, N + 'mast', band=False, detail=True)
    # Barracks: three long sheds with pitched roofs.
    for k, bz in enumerate((-2.7, -1.9, -1.1)):
        shed = (-2.7, Y, bz, 1.6, 0.34, 0.6)
        m.box(*shed, N + 'shed', covered=True)
        m.gable(-1.9, Y + 0.34, bz + 0.3, 1.6, 0.18, 0.6, N + 'shedRoof', 'x', overhang=0.03, wall=N + 'shed')
        facade.windows(m, shed, 'nsew', rows=1, cols={'n': 6, 's': 6, 'e': 2, 'w': 2}, role=LAMP, tall=0.4, base=0.35)
    # Headquarters with a signal tower.
    hq = (1.0, Y, -2.7, 1.7, 0.68, 1.2)
    m.box(*hq, N + 'hall', top=N + 'shedRoof')
    facade.band(m, hq, Y + 0.33, 0.03, N + 'hall*0.85', detail=True)
    facade.windows(m, hq, 'nsew', rows=3, role=LAMP, pitch=0.21)
    top = facade.parapet(m, hq, N + 'hall*0.9', h=0.04, top=N + 'shedRoof')
    m.box(1.2, top - 0.04, -2.5, 0.4, 0.34, 0.4, N + 'hall', top=N + 'shedRoof', band=False, keep=True)
    facade.windows(m, (1.2, top + 0.1, -2.5, 0.4, 0.18, 0.4), 'nsew', rows=1, cols=2, role='MATERIAL.glassDark|GLOW.cool?', fill=0.8, tall=0.7)
    kit.antenna(m, 1.4, top + 0.3, -2.3, 0.4)
    kit.dish(m, 2.3, top - 0.04, -2.0, 0.14, turn=1)
    # Dock crane on rails, stores, flag and fence.
    with m.at(1.4, 0, 1.3, turn=3):
        _crane(m, 0, 0, PT + 'craneGrey')
    for k in range(3):
        kit.container(m, 1.2 + k * 0.4, 2.3, 'PORTS.containers.4', 'x', y=Y, n=1 + k % 2)
    m.flat(0.9, Y + 0.002, -1.3, 1.9, 1.2, 'MATERIAL.asphaltWorn')
    kit.truck(m, 1.6, -0.9, 'PORTS.army.tank', N + 'gun', 'x', y=Y)
    kit.truck(m, 2.2, -0.5, 'PORTS.army.tank', N + 'gun', 'x', y=Y)
    kit.flagpole(m, 2.4, -0.6, N + 'flag', h=0.9, y=Y)
    for (lx, lz) in ((-2.9, 0.0), (0.9, 0.0), (2.9, 2.9), (-0.8, -2.9)):
        kit.lamp(m, lx, lz, h=0.5, y=Y)
    _fence(m, 2.98, Y)


def _tank(m, x, z, turn=0.0):
    A = PT + 'army.'
    with m.at(x, 0.04, z, turn=turn):
        with m.group():
            m.box(-0.21, 0, -0.13, 0.42, 0.07, 0.26, A + 'gun', band=False, detail=True)
            m.box(-0.2, 0.05, -0.11, 0.4, 0.08, 0.22, A + 'tank', band=False, keep=True, bevel=0.015)
            m.cyl(-0.02, 0.13, 0, 0.085, 0.06, A + 'turret', segs=6, keep=True)
            m.box(0.05, 0.15, -0.015, 0.3, 0.025, 0.03, A + 'gun', band=False, detail=True)


@model('ports/armyBase', footprint=(6, 6), kind='hero', brief='''
    An army base: rows of olive barracks around a parade ground with a flag, a vehicle depot, a line of tanks, a radar and two watch towers.
    Silhouette: low huts in ranks, with the radar drum and the two spindly towers standing above them.
    Identity: olive drab (PORTS.army.barracks) on dry khaki ground with a green flag.''')
def army_base(m):
    A = PT + 'army.'
    y = 0.04
    m.box(-3, 0, -3, 6, y, 6, A + 'ground', band=False, keep=True, solid=False)
    m.flat(-1.0, y, -1.0, 2.0, 2.0, A + 'parade')
    m.ring(-1.0, y + 0.002, -1.0, 2.0, 0.003, 2.0, 0.03, 'MATERIAL.marking', detail=True)
    # Barracks: four huts with pitched roofs and stove pipes.
    for bz in (-2.7, -2.0):
        for bx in (-2.7, -0.6):
            hut = (bx, y, bz, 1.6, 0.3, 0.5)
            m.box(*hut, A + 'barracks', covered=True)
            m.gable(bx + 0.8, y + 0.3, bz + 0.25, 1.6, 0.15, 0.5, A + 'barracksRoof', 'x', overhang=0.03, wall=A + 'barracks')
            facade.windows(m, hut, 'ns', rows=1, cols=6, role=LAMP, tall=0.4, base=0.35)
            facade.door(m, hut, 'e', 0.25, A + 'barracksRoof', width=0.1, height=0.18)
            m.cyl(bx + 1.3, y + 0.38, bz + 0.25, 0.02, 0.14, 'MATERIAL.iron', segs=4, detail=True)
    # Headquarters / vehicle depot with roller doors.
    hq = (1.3, y, -2.8, 1.5, 0.44, 1.3)
    m.box(*hq, A + 'hq', top=A + 'hqTop')
    facade.cornice(m, hq, A + 'hqTop', out=0.02, t=0.04)
    for k in range(3):
        facade.panel(m, hq, 's', 0.1 + k * 0.47, 0.5 + k * 0.47, y, y + 0.3, A + 'barracksRoof')
    facade.windows(m, hq, 'new', rows=1, role=LAMP, tall=0.3, base=0.5, pitch=0.25)
    kit.antenna(m, 2.6, y + 0.48, -2.6, 0.5)
    # Tank line and a lorry park.
    for k in range(4):
        _tank(m, -2.3 + k * 0.6, 1.72)
    for k in range(3):
        kit.truck(m, -2.3 + k * 0.5, 2.4, A + 'tank', A + 'barracks', 'z', y=y)
    m.flat(-2.7, y, 1.4, 2.5, 1.4, 'MATERIAL.gravel')
    # Radar: a drum on a mast, and a fuel store.
    m.cyl(2.1, y, 1.6, 0.05, 0.7, A + 'radarMast', segs=6, keep=True)
    m.cyl(2.1, y + 0.66, 1.6, 0.3, 0.32, A + 'radar', segs=10, keep=True)
    m.dome(2.1, y + 0.98, 1.6, 0.3, 0.1, A + 'radar', segs=10, rings=2, detail=True)
    for k in range(3):
        m.cyl(1.2 + k * 0.26, y, 2.5, 0.1, 0.16, A + 'turret', segs=6, detail=True)
    # Helipad with a helicopter.
    m.cyl(1.9, y, 0.2, 0.5, 0.012, 'MATERIAL.asphaltWorn', segs=12, keep=True)
    m.ring(1.65, y + 0.013, -0.05, 0.5, 0.003, 0.5, 0.04, 'MATERIAL.safetyYellow', detail=True)
    with m.at(1.9, y + 0.02, 0.2, turn=0.4):
        with m.group():
            m.box(-0.16, 0.04, -0.07, 0.3, 0.12, 0.14, A + 'tank', band=False, keep=True, bevel=0.03)
            m.box(-0.42, 0.1, -0.015, 0.28, 0.03, 0.03, A + 'tank', band=False, detail=True)
            m.box(0.04, 0.07, -0.072, 0.1, 0.07, 0.144, 'MATERIAL.glassDark', band=False, detail=True)
            m.box(-0.36, 0.18, -0.012, 0.72, 0.008, 0.024, A + 'gun', band=False, detail=True)
            m.box(-0.012, 0.18, -0.36, 0.024, 0.008, 0.72, A + 'gun', band=False, detail=True)
    # Watch towers with floodlights on two corners.
    for (wx, wz) in ((-2.8, 2.8), (2.8, -0.2)):
        for dx in (-0.08, 0.08):
            for dz in (-0.08, 0.08):
                m.box(wx + dx - 0.015, y, wz + dz - 0.015, 0.03, 0.7, 0.03, A + 'towerLeg', band=False, keep=(dx > 0 and dz > 0), detail=not (dx > 0 and dz > 0), surface=False)
        m.box(wx - 0.14, y + 0.7, wz - 0.14, 0.28, 0.16, 0.28, A + 'towerHut', band=False, keep=True)
        m.hip(wx, y + 0.86, wz, 0.34, 0.07, 0.34, A + 'barracksRoof', ridge=0, detail=True)
        m.boxc(wx, y + 0.93, wz, 0.1, 0.05, 0.1, LIGHT, band=False, detail=True)
    kit.flagpole(m, 0.0, 0.0, A + 'flag', h=0.9, y=y)
    m.box(-0.2, y, 2.86, 0.4, 0.2, 0.1, A + 'hq', top=A + 'hqTop', band=False)
    _fence(m, 2.98, y)
