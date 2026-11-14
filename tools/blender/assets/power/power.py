"""The nine power plants (plan step 2.2).

Smoke, steam, spray and flame are placed by the view at the anchors of the same name; the wind
turbine's rotor is a separate node (`rotor`) that the view spins around the `hub` anchor, and the
orbital receiver's beam starts at `beam`. Palette roles with an `...Off` twin (walls, towers,
panels) are repainted by the reader when the plant is switched off.
"""
import math

from isokit import facade, kit, model

Y = kit.PAD
WARM = 'MATERIAL.glassDark|GLOW.lamp?'
COOL = 'MATERIAL.glassDark|GLOW.cool?'
STEEL = 'MATERIAL.steel'
DARK = 'MATERIAL.iron'


@model('power/coal', footprint=(4, 4), kind='hero', brief='''
    A coal-fired station: a tall brick boiler house, a long turbine hall and two striped chimneys.
    Silhouette: the big chimney and its smaller twin over the gabled boiler house, coal heaps and a conveyor.
    Identity: dark brick (POWER.coal.brick), black coal and the red-and-white chimney bands.''')
def coal(m):
    C = 'POWER.coal.'
    kit.pad(m, 4, 4, C + 'pad')
    boiler = (-1.85, Y, -1.72, 2.3, 1.22, 1.7)
    m.box(*boiler, C + 'brick', covered=True)
    facade.pilasters(m, boiler, 's', 7, C + 'brickTop', depth=0.025, width=0.06, y1=Y + 1.12)
    facade.pilasters(m, boiler, 'n', 7, C + 'brickTop', depth=0.025, width=0.06, y1=Y + 1.12)
    facade.band(m, boiler, Y + 1.12, 0.05, C + 'brickTop', out=0.03)
    facade.windows(m, (boiler[0], Y + 0.22, boiler[2], boiler[3], 0.84, boiler[5]), 'nesw', rows=2, cols={'n': 7, 's': 7, 'e': 5, 'w': 5}, role=WARM, fill=0.5, tall=0.72, base=0.14)
    m.gable(-0.7, Y + 1.22, -0.87, 2.3, 0.36, 1.7, C + 'roof', 'x', overhang=0.04, wall=C + 'brick')
    # Roof monitor: a raised strip of vents along the ridge.
    m.box(-1.6, Y + 1.5, -1.0, 1.8, 0.14, 0.26, C + 'brickTop', top=C + 'roof', band=False, keep=True)
    for k in range(6):
        m.flat(-1.52 + k * 0.29, Y + 1.5 + 0.141, -0.97, 0.2, 0.2, 'MATERIAL.soot', detail=True)
    # Turbine hall.
    hall = (-1.85, Y, 0.12, 2.3, 0.72, 1.5)
    m.box(*hall, C + 'shed', top=C + 'shedTop')
    facade.windows(m, (hall[0], Y + 0.12, hall[2], hall[3], 0.5, hall[5]), 'sew', rows=2, cols={'s': 9, 'e': 6, 'w': 6}, role=WARM, fill=0.6, tall=0.6)
    facade.parapet(m, hall, C + 'shed*0.9', h=0.035, top=C + 'shedTop')
    for k in range(4):
        m.cyl(-1.5 + k * 0.55, Y + 0.72, 0.85, 0.09, 0.07, C + 'vent', segs=6, detail=True)
    facade.door(m, hall, 's', 1.15, 'MATERIAL.pit', width=0.34, height=0.34)
    # Chimneys.
    kit.stack(m, 1.25, -1.25, 0.26, 3.1, C + 'stack', y=Y, anchor='darkSmoke')
    kit.stack(m, 0.65, -1.45, 0.17, 2.4, C + 'stackSmall', y=Y, anchor='smoke')
    m.box(0.92, Y, -1.56, 0.66, 0.42, 0.62, C + 'brickTop', top=C + 'roof', band=False)
    # Coal yard: heaps, a hopper and the inclined conveyor to the boiler house.
    m.blob(1.15, Y - 0.2, 0.9, 0.62, 0.36, 0.56, C + 'heap', seed=1, jitter=0.12, keep=True, floor=Y)
    m.blob(1.5, Y - 0.14, 1.5, 0.4, 0.24, 0.36, C + 'heapSmall', seed=2, jitter=0.12, keep=True, floor=Y)
    m.box(0.78, Y, 0.34, 0.3, 0.3, 0.3, C + 'conveyor', band=False)
    m.tube([(0.93, Y + 0.3, 0.44), (0.5, Y + 1.0, -0.2)], 0.055, C + 'conveyor', keep=True)
    for (sx, sy, sz) in ((0.8, 0.52, 0.22), (0.62, 0.8, -0.04)):
        m.box(sx - 0.02, Y, sz - 0.02, 0.04, sy, 0.04, STEEL, band=False, detail=True, surface=False)
    # Transformer yard behind a fence.
    for k in range(3):
        kit.transformer(m, 0.55 + k * 0.4, -0.36, C + 'hopper|POWER.coal.hopperGlow', C + 'vent')
    kit.fence_ring(m, 0.44, -0.46, 1.3, 0.46)
    m.flat(-1.9, Y, 1.66, 3.6, 0.22, 'MATERIAL.asphalt')
    kit.truck(m, -0.7, 1.77, 'VEHICLES.parked.2', C + 'heapSmall', 'x')
    kit.lamp(m, 0.3, 1.85, h=0.4)
    kit.lamp(m, 1.85, 0.2, h=0.4)


@model('power/hydro', footprint=(2, 2), kind='landmark', brief='''
    A hydroelectric dam: a concrete wall with three spillway gates on the water side (+Z) and a powerhouse behind it.
    Silhouette: the stepped dam with its yellow gantry crane, white water pouring from the gates.
    Identity: pale concrete (POWER.hydro.dam) and the light blue spill (POWER.hydro.spill).''')
def hydro(m):
    H = 'POWER.hydro.'
    kit.pad(m, 2, 2, H + 'pad')
    # Dam: a sloped wall, thicker at the foot, with a crest road.
    m.prism([(0.42, Y), (0.94, Y), (0.84, Y + 0.95), (0.5, Y + 0.95)], -0.98, 0.98, H + 'dam', 'x', keep=True)
    m.box(-0.98, Y + 0.95, 0.46, 1.96, 0.03, 0.42, H + 'damTop', band=False, keep=True)
    for k in range(4):
        x = -0.93 + k * 0.62
        m.prism([(0.84, Y + 0.2), (1.0, Y), (0.94, Y), (0.84, Y + 0.95), (0.9, Y + 0.95)], x - 0.045, x + 0.045, H + 'damTop', 'x', keep=True, surface=False)
    for k in range(3):
        x = -0.62 + k * 0.62
        m.box(x - 0.2, Y + 0.3, 0.86, 0.4, 0.5, 0.04, H + 'gate', band=False, keep=True)
        # The sheet of water pouring from the gate (corners counter-clockwise seen from the water).
        m.slab((x - 0.19, Y + 0.0, 0.99), (x + 0.19, Y + 0.0, 0.99), (x + 0.19, Y + 0.34, 0.91), (x - 0.19, Y + 0.34, 0.91), H + 'spill', 0.012, keep=True)
    m.flat(-0.9, Y, 0.95, 1.8, 0.04, H + 'spill')
    m.anchor('spray', 0, 0.1, 0.99)
    for k in range(9):
        m.box(-0.97 + k * 0.24, Y + 0.98, 0.84, 0.02, 0.05, 0.02, 'MATERIAL.steelDark', band=False, detail=True, surface=False)
    m.box(-0.97, Y + 1.03, 0.842, 1.94, 0.012, 0.016, 'MATERIAL.steelDark', band=False, detail=True)
    # Gantry crane on the crest.
    kit.gantry(m, -0.84, 0.5, 1.68, 0.32, 0.07, 'MATERIAL.caution', y=Y + 0.98)
    m.box(-0.2, Y + 1.2, 0.5, 0.16, 0.1, 0.1, 'MATERIAL.caution*0.85', band=False, detail=True)
    # Powerhouse with tall windows, fed by three penstocks.
    hall = (-0.86, Y, -0.9, 1.72, 0.66, 1.1)
    m.box(*hall, H + 'hall', covered=True)
    facade.pilasters(m, hall, 'n', 6, H + 'hallTop', depth=0.02, width=0.045)
    facade.windows(m, (hall[0], Y + 0.1, hall[2], hall[3], 0.5, hall[5]), 'new', rows=1, cols={'n': 6, 'e': 4, 'w': 4}, role=COOL, fill=0.46, tall=0.82, base=0.08)
    m.hip(0, Y + 0.66, -0.35, 1.8, 0.24, 1.18, H + 'roof', ridge=0.9, keep=True)
    for k in range(3):
        m.tube([(-0.55 + k * 0.55, Y + 0.5, 0.2), (-0.55 + k * 0.55, Y + 0.74, 0.5)], 0.07, H + 'gate', segs=6, keep=(k == 1), detail=(k != 1))
    kit.transformer(m, -0.96, -0.2, H + 'gate', 'POWER.coal.vent', w=0.1, d=0.2, h=0.2)
    kit.lamp(m, 0.93, -0.9, h=0.36)


@model('power/oil', footprint=(3, 3), kind='landmark', brief='''
    An oil-fired station: three white fuel tanks, a boiler hall with a striped chimney and a flare stack.
    Silhouette: the cluster of round tanks, one tall chimney and the thin flare with its flame.
    Identity: off-white tanks (POWER.oil.tank), rust-brown pipework and the orange flame.''')
def oil(m):
    O = 'POWER.oil.'
    kit.pad(m, 3, 3, O + 'pad')
    # Tank farm inside a low bund wall.
    m.ring(-1.42, Y, -1.42, 2.02, 0.07, 2.02, 0.04, O + 'pad*0.85', keep=True)
    for k, (x, z) in enumerate(((-0.88, -0.88), (-0.88, 0.08), (0.08, -0.88))):
        kit.tank(m, x, z, 0.4, 0.56, O + 'tank', top=O + 'tankTop', ladder=O + 'ladder')
        m.cyl(x, Y + 0.56 + 0.056, z, 0.05, 0.05, O + 'ladder', segs=5, detail=True)
        m.torus(x, Y + 0.38, z, 0.405, 0.012, O + 'tankTop', segs=12, sides=4, detail=True)
    kit.pipe(m, [(-0.88, Y + 0.3, -0.48), (-0.88, Y + 0.3, -0.32)], 0.035, O + 'pipe')
    kit.pipe(m, [(-0.48, Y + 0.3, -0.88), (-0.32, Y + 0.3, -0.88)], 0.035, O + 'pipe')
    # Boiler hall.
    hall = (-0.3, Y, 0.32, 1.72, 0.78, 1.04)
    m.box(*hall, O + 'hall', top=O + 'hallTop')
    facade.pilasters(m, hall, 's', 6, O + 'hallTop', depth=0.02, width=0.05)
    facade.windows(m, (hall[0], Y + 0.12, hall[2], hall[3], 0.58, hall[5]), 'nsew', rows=2, cols={'n': 6, 's': 6, 'e': 4, 'w': 4}, role=WARM, fill=0.55, tall=0.62)
    top = facade.parapet(m, hall, O + 'hall*0.9', h=0.04, top=O + 'hallTop')
    kit.roof_units(m, -0.2, top - 0.04, 0.42, 1.5, 0.8, 4, role=O + 'ladder', n=4)
    facade.door(m, hall, 's', 0.4, 'MATERIAL.pit', width=0.3, height=0.3)
    # Chimney on a plinth, and the flare.
    m.box(0.72, Y, -0.63, 0.46, 0.3, 0.46, O + 'hallTop', band=False)
    kit.stack(m, 0.95, -0.4, 0.17, 2.2, O + 'stack', y=Y, anchor='darkSmoke')
    m.cyl(-1.2, Y, 1.15, 0.045, 1.5, O + 'flare', segs=6, keep=True)
    m.cyl(-1.2, Y + 1.5, 1.15, 0.075, 0.08, O + 'flareTip|GLOW.fire', segs=6, keep=True, surface=False)
    for k in range(3):
        m.tube([(-1.2, Y + 0.5 + k * 0.4, 1.15), (-1.2 + 0.16, Y + 0.3 + k * 0.4, 1.15 - 0.16)], 0.012, DARK, detail=True)
    m.anchor('fire', -1.2, 1.62 + Y, 1.15)
    # Pipe rack from the tanks to the hall, and pump skids.
    kit.pipe(m, [(-0.45, Y + 0.36, -0.88), (0.2, Y + 0.36, -0.88), (0.2, Y + 0.36, 0.32)], 0.04, O + 'pipe', supports=[(0.2, Y + 0.33, -0.5), (0.2, Y + 0.33, 0.0)])
    kit.pipe(m, [(-0.88, Y + 0.3, 0.48), (-0.88, Y + 0.3, 0.75), (-0.3, Y + 0.3, 0.75)], 0.04, O + 'pipe', supports=[(-0.6, Y + 0.27, 0.75)])
    for k in range(2):
        m.box(0.42 + k * 0.3, Y, -1.3, 0.2, 0.12, 0.26, O + 'ladder', band=False, detail=True)
    kit.truck(m, 0.95, -1.14, 'VEHICLES.parked.2', O + 'tank', 'x')
    kit.fence(m, -1.44, 1.44, 1.44, 1.44, 'MATERIAL.steelDark', h=0.08, keep=True)
    kit.lamp(m, 1.38, 1.3, h=0.4)


@model('power/gas', footprint=(3, 3), kind='landmark', brief='''
    A gas turbine station: a vaulted turbine hall, two slim exhaust stacks and a green gasholder.
    Silhouette: the barrel roof beside twin white stacks, with the round gasholder in its guide frame.
    Identity: cool blue-grey cladding (POWER.gas.hall) and the green holder (POWER.gas.holder).''')
def gas(m):
    G = 'POWER.gas.'
    kit.pad(m, 3, 3, G + 'pad')
    hall = (-1.36, Y, -1.22, 1.9, 0.72, 1.16)
    m.box(*hall, G + 'hall', covered=True)
    facade.windows(m, (hall[0], Y + 0.1, hall[2], hall[3], 0.52, hall[5]), 'nsew', rows=2, cols={'n': 8, 's': 8, 'e': 4, 'w': 4}, role=COOL, fill=0.62, tall=0.6)
    # Barrel roof: a segmented arch along the hall.
    arch = [(hall[2] + hall[5] / 2 + math.cos(a) * (hall[5] / 2 + 0.03), Y + 0.72 + math.sin(a) * 0.3) for a in (0, 0.5, 1.05, 1.57, 2.09, 2.64, 3.1416)]
    m.prism(arch, hall[0] - 0.03, hall[0] + hall[3] + 0.03, G + 'roof', 'x', cap=G + 'hall', keep=True)
    for k in range(3):
        m.box(-1.1 + k * 0.62, Y + 0.98, -0.72, 0.22, 0.07, 0.16, G + 'hallTop', band=False, detail=True)
    # Air intake house and the two stacks.
    m.box(0.56, Y, -1.1, 0.78, 0.5, 1.5, G + 'hallTop', top=G + 'roof')
    facade.windows(m, (0.56, Y + 0.16, -1.1, 0.78, 0.26, 1.5), 'e', rows=1, cols=6, role=DARK, fill=0.8, tall=0.8, base=0.1)
    for z in (-0.75, 0.15):
        m.cyl(0.95, Y + 0.5, z, 0.14, 1.4, G + 'stack', segs=10, rtop=0.12, keep=True, cap='MATERIAL.soot')
        m.cyl(0.95, Y + 1.72, z, 0.135, 0.06, G + 'stackBand', segs=10, detail=True, surface=False)
        m.anchor('smoke', 0.95, 1.95, z)
    # Gasholder in a guide frame.
    m.cyl(-0.75, Y, 0.75, 0.56, 0.2, G + 'holder*0.85', segs=14, keep=True)
    m.cyl(-0.75, Y + 0.2, 0.75, 0.52, 0.44, G + 'holder', segs=14, cap=G + 'holderTop', keep=True)
    m.cyl(-0.75, Y + 0.64, 0.75, 0.5, 0.07, G + 'holderTop', segs=14, rtop=0.1, surface=False)
    for k in range(6):
        a = k / 6 * math.tau + 0.3
        m.box(-0.75 + math.cos(a) * 0.6 - 0.02, Y, 0.75 - math.sin(a) * 0.6 - 0.02, 0.04, 0.86, 0.04, STEEL, band=False, keep=(k % 2 == 0), detail=(k % 2 == 1), surface=False)
    m.torus(-0.75, Y + 0.86, 0.75, 0.6, 0.018, STEEL, segs=12, sides=4, detail=True)
    # Transformers and pipework.
    for k in range(3):
        kit.transformer(m, 0.24 + k * 0.38, 0.96, G + 'unit', G + 'unitVent|POWER.gas.unitGlow')
    kit.fence_ring(m, 0.14, 0.86, 1.26, 0.48)
    kit.pipe(m, [(-0.2, Y + 0.3, 0.75), (0.3, Y + 0.3, 0.75), (0.3, Y + 0.3, 0.4)], 0.04, G + 'stackBand', supports=[(0.3, Y + 0.27, 0.6)])
    kit.lamp(m, -1.36, 1.38, h=0.4)
    kit.lamp(m, 1.38, -1.3, h=0.4)


@model('power/nuclear', footprint=(4, 4), kind='hero', brief='''
    A nuclear station: two hyperboloid cooling towers, a domed reactor building and a turbine hall.
    Silhouette: the twin waisted towers with their steam, and the white dome between hall and vent stack.
    Identity: pale concrete (POWER.nuclear.tower), the white dome and a cold green reactor light.''')
def nuclear(m):
    N = 'POWER.nuclear.'
    kit.pad(m, 4, 4, N + 'pad')
    for x in (-0.95, 0.95):
        kit.cooling_tower(m, x, -0.95, 0.88, 2.36, N + 'tower', y=Y, segs=16, anchor='steam')
        m.torus(x, Y + 0.06, -0.95, 0.9, 0.03, N + 'hallTop', segs=16, sides=4, detail=True)
    # Reactor containment: a drum under a dome, with a glowing vent.
    m.cyl(-0.9, Y, 1.0, 0.62, 0.62, N + 'dome', segs=14, keep=True)
    m.torus(-0.9, Y + 0.62, 1.0, 0.63, 0.025, N + 'hallTop', segs=14, sides=4, detail=True)
    m.dome(-0.9, Y + 0.62, 1.0, 0.62, 0.5, N + 'dome', segs=14, rings=3, keep=True)
    m.cyl(-0.9, Y + 1.12, 1.0, 0.07, 0.08, N + 'hallTop|POWER.nuclear.ventGlow', segs=6, detail=True)
    m.box(-0.28, Y, 0.74, 0.32, 0.5, 0.52, N + 'hall', top=N + 'hallTop')
    # Turbine hall with a long roof light.
    hall = (0.04, Y, 0.3, 1.82, 0.74, 1.1)
    m.box(*hall, N + 'hall', top=N + 'hallTop')
    facade.pilasters(m, hall, 's', 7, N + 'hallTop', depth=0.02, width=0.05)
    facade.windows(m, (hall[0], Y + 0.14, hall[2], hall[3], 0.5, hall[5]), 'nsew', rows=2, cols={'n': 7, 's': 7, 'e': 4, 'w': 4}, role=COOL, fill=0.6, tall=0.6)
    top = facade.parapet(m, hall, N + 'hall*0.92', h=0.04, top=N + 'hallTop')
    kit.skylight(m, 0.3, top - 0.04, 0.62, 1.3, 0.34, glass='MATERIAL.glassLight|GLOW.cool')
    # Control building, vent stack, switchyard.
    ctrl = (0.5, Y, 1.46, 0.9, 0.34, 0.42)
    m.box(*ctrl, N + 'control|POWER.nuclear.controlGlow', top=N + 'hallTop')
    facade.windows(m, ctrl, 's', rows=1, cols=5, role=COOL, fill=0.8, tall=0.5)
    m.cyl(1.72, Y, 1.66, 0.07, 1.7, N + 'hallTop', segs=6, rtop=0.05, keep=True)
    m.cyl(1.72, Y + 1.56, 1.66, 0.075, 0.06, 'POWER.stripe|POWER.stripeGlow!', segs=6, detail=True, surface=False)
    for k in range(3):
        kit.transformer(m, -1.8 + k * 0.36, 0.16, 'POWER.gas.unit', 'POWER.gas.unitVent|POWER.gas.unitGlow', w=0.2, d=0.22, h=0.22)
    kit.fence_ring(m, -1.94, -1.94, 3.88, 3.88)
    m.box(-0.1, Y, 1.74, 0.2, 0.16, 0.16, N + 'hall', top=N + 'hallTop', band=False)
    m.flat(-0.5, Y, 1.5, 0.9, 0.2, 'MATERIAL.asphalt')
    for (lx, lz) in ((-1.8, 1.8), (1.8, 0.1), (-0.1, -0.1)):
        kit.lamp(m, lx, lz, h=0.42, glow='GLOW.lens|GLOW.pale')


@model('power/wind', footprint=(1, 1), kind='landmark', brief='''
    A wind turbine: a white tapering tower with a nacelle and a three-bladed rotor.
    Silhouette: the slim mast and the big turning rotor, a red light on the nacelle.
    Identity: plain white (POWER.wind.tower) against the sky.''')
def wind(m):
    W = 'POWER.wind.'
    m.cyl(0, 0, 0, 0.17, 0.05, 'MATERIAL.concrete', segs=8, keep=True)
    m.cyl(0, 0.05, 0, 0.06, 1.55, W + 'tower', segs=8, rtop=0.032, keep=True)
    m.flat(-0.05, 0.05, 0.16, 0.1, 0.06, 'MATERIAL.iron', detail=True)
    # Nacelle pointing west (-X); the rotor turns in the YZ plane in front of it.
    m.box(-0.12, 1.57, -0.06, 0.32, 0.12, 0.12, W + 'nacelle', band=False, keep=True, bevel=0.02)
    m.box(0.2, 1.6, -0.03, 0.05, 0.06, 0.06, 'MATERIAL.steelDark', band=False, detail=True)
    m.box(0.1, 0.05, -0.1, 0.16, 0.14, 0.2, 'POWER.solar.inverter', top='POWER.solar.inverterTop', band=False, detail=True)
    m.boxc(0.12, 1.68, 0, 0.03, 0.03, 0.03, 'SIGNAL.red|GLOW.red!', band=False, detail=True)
    m.anchor('hub', -0.12, 1.63, 0)
    r = m.node('rotor', free=True)
    # Hub cone and three blades around the origin of the node.
    r.cyl(0, 0, 0, 0.001, 0.001, W + 'hub', segs=4, detail=True)
    hub = [(-0.1, 0.0, 0.0)] + [(-0.0, math.cos(k / 6 * math.tau) * 0.05, math.sin(k / 6 * math.tau) * 0.05) for k in range(6)] + [(0.02, 0.0, 0.0)]
    faces = [(0, k + 1, (k + 1) % 6 + 1) for k in range(6)] + [(7, (k + 1) % 6 + 1, k + 1) for k in range(6)]
    r.solid(hub, faces, W + 'hub', keep=True)
    for k in range(3):
        a = k / 3 * math.tau
        c, s = math.cos(a), math.sin(a)

        def p(rad, half, x=-0.03):
            return (x, c * rad - s * half, s * rad + c * half)

        r.slab(p(0.03, 0.045), p(0.03, -0.045), p(0.54, -0.016), p(0.54, 0.016), W + 'blade', 0.012, under=W + 'blade', keep=True)
        r.slab(p(0.54, 0.016), p(0.54, -0.016), p(0.64, -0.01), p(0.64, 0.01), 'POWER.stripe', 0.012, under='POWER.stripe', keep=True)


@model('power/solar', footprint=(3, 3), kind='landmark', brief='''
    A solar farm: four long tables of tilted panels on steel legs and a small inverter house.
    Silhouette: low, striped and flat, deep blue rows on a gravel field.
    Identity: panel blue (POWER.solar.panel) with pale frame lines.''')
def solar(m):
    S = 'POWER.solar.'
    kit.pad(m, 3, 3, S + 'ground')
    for row in range(4):
        z0 = -1.26 + row * 0.66
        z1 = z0 + 0.44
        x0, x1 = -1.36, 1.04
        m.slab((x0, Y + 0.14, z1), (x1, Y + 0.14, z1), (x1, Y + 0.4, z0), (x0, Y + 0.4, z0), S + 'panel', 0.02, keep=True)
        if not m.far:
            for k in range(1, 8):
                x = x0 + (x1 - x0) * k / 8
                m.decal((x - 0.008, Y + 0.142, z1 - 0.002), (x + 0.008, Y + 0.142, z1 - 0.002), (x + 0.008, Y + 0.402, z0 + 0.002), (x - 0.008, Y + 0.402, z0 + 0.002), S + 'frame')
            m.decal((x0, Y + 0.262, (z0 + z1) / 2 + 0.01), (x1, Y + 0.262, (z0 + z1) / 2 + 0.01), (x1, Y + 0.275, (z0 + z1) / 2 - 0.012), (x0, Y + 0.275, (z0 + z1) / 2 - 0.012), S + 'frame')
        for x in (x0 + 0.12, -0.16, x1 - 0.12):
            m.box(x - 0.02, Y, z0 + 0.06, 0.04, 0.3, 0.04, STEEL, band=False, detail=True, surface=False)
            m.box(x - 0.02, Y, z1 - 0.1, 0.04, 0.14, 0.04, STEEL, band=False, detail=True, surface=False)
    inv = (1.14, Y, -1.32, 0.3, 0.32, 0.52)
    m.box(*inv, S + 'inverter', top=S + 'inverterTop')
    facade.panel(m, inv, 'n', 0.06, 0.2, Y + 0.14, Y + 0.24, S + 'display|POWER.solar.displayGlow')
    facade.panel(m, inv, 'w', 0.1, 0.3, Y + 0.0, Y + 0.22, 'MATERIAL.steelDark', detail=True)
    kit.transformer(m, 1.16, -0.7, 'POWER.gas.unit', 'POWER.gas.unitVent', w=0.2, d=0.2, h=0.2)
    m.flat(1.08, Y, -0.9, 0.3, 2.3, 'MATERIAL.gravel')
    kit.truck(m, 1.24, 0.6, 'VEHICLES.parked.2', 'MATERIAL.white', 'z')
    kit.lamp(m, 1.36, 1.3, h=0.36)
    kit.fence_ring(m, -1.46, -1.46, 2.92, 2.92)


@model('power/orbital', footprint=(4, 4), kind='hero', brief='''
    A receiver for power beamed from orbit: a great dish on a ring of struts with a tall glowing mast.
    Silhouette: the wide shallow bowl and the needle rising from its centre into the beam.
    Identity: white dish (POWER.orbital.dish) with a cyan receiver (POWER.orbital.receiver).''')
def orbital(m):
    O = 'POWER.orbital.'
    m.cyl(0, 0, 0, 1.92, 0.1, O + 'base', segs=20, cap=O + 'baseTop', keep=True)
    m.torus(0, 0.1, 0, 1.45, 0.05, O + 'strut', segs=20, sides=4, detail=True)
    for k in range(8):
        a = k / 8 * math.tau
        m.tube([(math.cos(a) * 1.45, 0.1, -math.sin(a) * 1.45), (math.cos(a) * 1.05, 0.64, -math.sin(a) * 1.05)], 0.05, 'MATERIAL.steelDark', keep=(k % 2 == 0), detail=(k % 2 == 1))
    # The dish: a thick bowl, white inside, grey underneath.
    inner = [(0.25 + k / 6 * 1.5, 0.57 + 0.34 * ((0.25 + k / 6 * 1.5) / 1.75) ** 2) for k in range(7)]
    outer = [(r, y - 0.05) for (r, y) in reversed(inner)]
    m.shell(0, 0, 0, outer + inner, O + 'dishBack', segs=20, inner=O + 'dish', keep=True)
    m.torus(0, 0.91, 0, 1.75, 0.03, O + 'strut', segs=20, sides=4, detail=True)
    for k in range(3):
        m.torus(0, 0.6 + 0.34 * ((0.55 + k * 0.4) / 1.75) ** 2 + 0.006, 0, 0.55 + k * 0.4, 0.01, O + 'dishBack', segs=20, sides=4, detail=True)
    # Receiver mast and feed struts.
    m.cyl(0, 0.5, 0, 0.09, 1.2, 'MATERIAL.steelDark', segs=8, rtop=0.06, keep=True)
    m.cyl(0, 1.7, 0, 0.16, 0.14, O + 'receiver|GLOW.cyan', segs=10, keep=True)
    m.cyl(0, 1.84, 0, 0.05, 0.3, O + 'receiver|GLOW.cyan', segs=6, rtop=0, detail=True)
    for k in range(3):
        a = k / 3 * math.tau + 0.3
        m.tube([(math.cos(a) * 1.2, 0.74, -math.sin(a) * 1.2), (0, 1.7, 0)], 0.028, O + 'strut', keep=True)
    m.anchor('beam', 0, 1.8, 0)
    # Control bunker with an antenna farm.
    hut = (1.22, 0.1, 1.18, 0.62, 0.3, 0.62)
    m.box(*hut, O + 'hut', top=O + 'baseTop', band=False)
    facade.windows(m, (hut[0], 0.14, hut[2], hut[3], 0.22, hut[5]), 'nsew', rows=1, cols=3, role=COOL, tall=0.6)
    kit.dish(m, 1.38, 0.4, 1.34, 0.1, turn=1)
    kit.antenna(m, 1.7, 0.4, 1.66, 0.4)
    for k in range(4):
        a = k / 4 * math.tau + 0.78
        m.boxc(math.cos(a) * 1.8, 0.1, -math.sin(a) * 1.8, 0.06, 0.05, 0.06, 'SIGNAL.red|GLOW.red!', band=False, detail=True)


@model('power/fusion', footprint=(4, 4), kind='hero', brief='''
    A fusion reactor: a tokamak ring on pillars around a tall solenoid, wrapped in copper field coils.
    Silhouette: the fat torus with its ribs and the bright column through the middle.
    Identity: steel blue ring (POWER.fusion.torus), copper coils and a pale cyan plasma glow.''')
def fusion(m):
    F = 'POWER.fusion.'
    kit.pad(m, 4, 4, F + 'pad')
    m.cyl(0, Y, 0, 1.62, 0.06, F + 'pillar', segs=20, keep=True)
    for k in range(8):
        a = k / 8 * math.tau
        m.boxc(math.cos(a) * 1.15, Y + 0.06, -math.sin(a) * 1.15, 0.14, 0.56, 0.14, F + 'pillar', band=False, keep=(k % 2 == 0))
    m.torus(0, Y + 0.92, 0, 1.15, 0.34, F + 'torus', segs=20, sides=8, keep=True)
    m.torus(0, Y + 0.92, 0, 0.8, 0.07, F + 'core|POWER.fusion.coreGlow', segs=20, sides=4, keep=True)
    # Field coils: copper hoops around the tube.
    for k in range(10):
        a = (k + 0.5) / 10 * math.tau
        with m.at(math.cos(a) * 1.15, Y + 0.92, -math.sin(a) * 1.15, turn=a / (math.pi / 2)):
            hoop = [(0.0, math.cos(b) * 0.4, math.sin(b) * 0.4) for b in [j / 8 * math.tau for j in range(8)]]
            verts = [(-0.05, y, z) for (_, y, z) in hoop] + [(0.05, y, z) for (_, y, z) in hoop]
            faces = [tuple(range(8)), tuple(range(8, 16))] + [(j, (j + 1) % 8, 8 + (j + 1) % 8, 8 + j) for j in range(8)]
            m.solid(verts, faces, F + 'magnet', keep=(k % 2 == 0), detail=(k % 2 == 1))
    # Central solenoid with a glowing cap.
    m.cyl(0, Y + 0.06, 0, 0.32, 1.42, F + 'column', segs=12, keep=True)
    for k in range(4):
        m.torus(0, Y + 0.3 + k * 0.3, 0, 0.325, 0.02, F + 'pillar', segs=12, sides=4, detail=True)
    m.cyl(0, Y + 1.48, 0, 0.26, 0.08, F + 'columnTop|POWER.fusion.columnGlow', segs=12, keep=True)
    # Cooling blocks with fans in the corners, piped to the ring.
    for (x, z) in ((-1.55, -1.55), (1.55, -1.55), (-1.55, 1.55), (1.55, 1.55)):
        m.boxc(x, Y, z, 0.62, 0.34, 0.62, F + 'hut', band=False)
        m.cyl(x, Y + 0.34, z, 0.22, 0.04, F + 'pillar', segs=10, cap=DARK, detail=True)
        kit.pipe(m, [(x * 0.8, Y + 0.24, z * 0.8), (x * 0.56, Y + 0.24, z * 0.56)], 0.045, F + 'magnet')
    m.anchor('steam', -1.55, 0.45, 1.55)
    m.anchor('steam', 1.55, 0.45, -1.55)
    ctrl = (-0.5, Y, 1.5, 1.0, 0.3, 0.36)
    m.box(*ctrl, F + 'hut', top=F + 'pillar', band=False)
    facade.windows(m, ctrl, 's', rows=1, cols=5, role=COOL, fill=0.8, tall=0.55)
    for (lx, lz) in ((-1.9, 0), (1.9, 0), (0, -1.9)):
        kit.lamp(m, lx, lz, h=0.4, glow='GLOW.lens|GLOW.cyan')
