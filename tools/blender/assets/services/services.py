"""The eight service buildings (plan step 2.1). The front faces +Z, like the procedural models.

Colours are the SERVICES palette roles: a calm body and one identity accent per building. The
switched-off look needs no second mesh: glow roles go dark and the view passes `on: false`.
"""
import math

from isokit import facade, kit, model

Y = kit.PAD
WIN = 'MATERIAL.glassDark|GLOW.lamp?'
GLASS = 'MATERIAL.glass|GLOW.lamp?'
ROOF = 'MATERIAL.roofGrey'
SLATE = 'MATERIAL.roofSlate'


@model('services/police', footprint=(2, 2), kind='landmark', brief='''
    A precinct house: a two-storey station with an entrance tower, a garage wing and a walled car park.
    Silhouette: the square tower with its blue lamp and the radio mast behind it.
    Identity: navy bands and trim (SERVICES.police.navy) on a pale grey wall.''')
def police(m):
    P = 'SERVICES.police.'
    kit.pad(m, 2, 2, 'MATERIAL.concrete')
    main = (-0.92, Y, -0.92, 1.14, 0.58, 0.96)
    m.box(*main, P + 'wall', top=ROOF)
    facade.band(m, main, Y + 0.27, 0.035, P + 'navy')
    facade.windows(m, main, 'nesw', rows=2, cols={'n': 5, 's': 5, 'e': 4, 'w': 4}, role=WIN, frame=P + 'sign', tall=0.46, base=0.3)
    top = facade.cornice(m, main, P + 'navy', out=0.022, t=0.04, top=ROOF)
    facade.parapet(m, (main[0], main[1], main[2], main[3], top - Y, main[5]), P + 'wall', h=0.035, t=0.03, top=ROOF)
    kit.roof_units(m, -0.8, top, -0.8, 0.6, 0.5, 1)
    # Entrance tower in front of the main block.
    tower = (-0.62, Y, 0.04, 0.42, 0.9, 0.3)
    m.box(*tower, P + 'wall', top=ROOF)
    facade.band(m, tower, Y + 0.62, 0.035, P + 'navy')
    facade.cornice(m, tower, P + 'navy', out=0.022, t=0.045, top=P + 'navy')
    facade.windows(m, (tower[0], Y + 0.36, tower[2], tower[3], 0.26, tower[5]), 'sew', rows=1, cols=1, role=WIN, frame=P + 'sign', fill=0.4, tall=0.7, base=0.1)
    facade.door(m, tower, 's', 0.21, P + 'porch', width=0.13, height=0.17, step='MATERIAL.stoneGrey')
    facade.sign(m, tower, 's', 0.06, 0.36, Y + 0.24, Y + 0.32, P + 'sign|GLOW.blue')
    facade.relief(m, tower, 's', -0.04, 0.46, Y + 0.19, Y + 0.225, 0.14, P + 'navy', keep=True, band=False)
    m.boxc(-0.41, Y + 0.985, 0.19, 0.12, 0.07, 0.12, P + 'beacon|SERVICES.police.beaconGlow!', top=P + 'beaconTop|SERVICES.police.beaconGlow!', band=False, keep=True)
    kit.antenna(m, -0.82, top + 0.035, -0.82, 0.62)
    # Garage wing with two roller doors facing the yard.
    garage = (0.22, Y, -0.92, 0.7, 0.34, 0.86)
    m.box(*garage, P + 'wall*0.93', top=ROOF)
    facade.cornice(m, garage, P + 'navy', out=0.015, t=0.03, top=ROOF)
    for k in range(2):
        u = 0.05 + k * 0.33
        facade.panel(m, garage, 's', u, u + 0.27, Y, Y + 0.25, P + 'door')
        for r in range(1, 4):
            facade.panel(m, garage, 's', u, u + 0.27, Y + r * 0.06, Y + r * 0.06 + 0.006, P + 'door*0.75', lift=0.006, detail=True)
    # The yard: patrol cars, a wall on the street side, a flag.
    kit.parking(m, 0.24, 0.02, 0.68, 0.84, cars=(P + 'car', P + 'car', None), along='x', bays=3)
    for k in range(2):
        m.flat(0.5, Y + 0.075, 0.105 + k * 0.28, 0.16, 0.05, P + 'carStripe', detail=True)
    kit.fence(m, 0.95, 0.02, 0.95, 0.9, P + 'wall*0.85', h=0.1, t=0.03, keep=True)
    kit.hedge(m, -0.95, 0.84, 0.85, 0.09)
    kit.flagpole(m, -0.82, 0.62, P + 'navy', h=0.5)
    kit.lamp(m, 0.1, 0.86)


@model('services/fire', footprint=(2, 2), kind='landmark', brief='''
    A brick fire station: an engine hall with three red doors and a hose-drying tower.
    Silhouette: the slim tower with louvres and a hipped roof beside the long gabled hall.
    Identity: fire-engine red doors and trim (SERVICES.fire.red) on red brick with cream bands.''')
def fire(m):
    F = 'SERVICES.fire.'
    kit.pad(m, 2, 2, 'MATERIAL.concrete')
    hall = (-0.94, Y, -0.86, 1.36, 0.5, 1.02)
    m.box(*hall, F + 'brick', covered=True)
    facade.band(m, hall, Y + 0.36, 0.035, F + 'trim')
    m.gable(hall[0] + hall[3] / 2, Y + 0.5, hall[2] + hall[5] / 2, hall[3], 0.26, hall[5], SLATE, 'x', overhang=0.035, wall=F + 'brick')
    for k in range(3):
        u = 0.07 + k * 0.42
        facade.relief(m, hall, 's', u - 0.02, u + 0.38, Y, Y + 0.33, 0.012, F + 'trim', detail=True, surface=False, band=False)
        facade.panel(m, hall, 's', u, u + 0.36, Y, Y + 0.31, F + 'red|SERVICES.fire.doorGlow', lift=0.016)
        for r in range(1, 4):
            facade.panel(m, hall, 's', u, u + 0.36, Y + r * 0.075, Y + r * 0.075 + 0.007, F + 'red*0.7', lift=0.019, detail=True)
    facade.windows(m, (hall[0], Y + 0.38, hall[2], hall[3], 0.12, hall[5]), 'new', rows=1, role=WIN, tall=0.7, base=0.15, pitch=0.22)
    facade.windows(m, hall, 'new', rows=1, role=WIN, tall=0.34, base=0.3, pitch=0.3, frame=F + 'trim')
    facade.dormer(m, -0.6, Y + 0.56, -0.02, 0.16, 0.1, 0.2, F + 'brick', SLATE, 's', win=WIN)
    facade.dormer(m, 0.05, Y + 0.56, -0.02, 0.16, 0.1, 0.2, F + 'brick', SLATE, 's', win=WIN)
    # Hose tower.
    tower = (0.5, Y, -0.86, 0.36, 1.22, 0.36)
    m.box(*tower, F + 'brick', covered=True)
    facade.band(m, tower, Y + 0.95, 0.035, F + 'trim')
    facade.windows(m, (tower[0], Y + 0.98, tower[2], tower[3], 0.22, tower[5]), 'nesw', rows=1, cols=2, role='MATERIAL.iron', fill=0.6, tall=0.75, base=0.1)
    facade.windows(m, (tower[0], Y + 0.3, tower[2], tower[3], 0.6, tower[5]), 'se', rows=2, cols=1, role=WIN, fill=0.3, tall=0.5)
    m.hip(0.68, Y + 1.22, -0.68, 0.46, 0.24, 0.46, F + 'towerRoof', ridge=0)
    m.boxc(0.68, Y + 1.46, -0.68, 0.07, 0.07, 0.07, F + 'red|GLOW.red', band=False, keep=True)
    # Apron with an engine out front.
    m.flat(-0.92, Y, 0.18, 1.36, 0.74, F + 'apron')
    with m.at(-0.5, Y, 0.56, turn=0):
        with m.group():
            m.box(-0.09, 0.012, -0.2, 0.18, 0.12, 0.3, F + 'red', band=False, keep=True)
            m.box(-0.085, 0.012, 0.1, 0.17, 0.15, 0.11, F + 'red', band=False, detail=True)
            m.box(-0.075, 0.1, 0.19, 0.15, 0.05, 0.022, 'MATERIAL.glassDark', band=False, detail=True)
            m.box(-0.03, 0.135, -0.19, 0.06, 0.02, 0.3, F + 'ladder', band=False, detail=True)
            m.box(-0.06, 0.165, 0.12, 0.12, 0.018, 0.03, 'GLOW.red|GLOW.red', band=False, detail=True)
    m.cyl(0.78, Y, 0.74, 0.03, 0.09, F + 'hydrant', segs=6, detail=True)
    kit.hedge(m, 0.5, 0.3, 0.42, 0.07)
    kit.lamp(m, 0.78, 0.9)
    kit.flagpole(m, 0.58, 0.55, F + 'red', h=0.46)


@model('services/hospital', footprint=(3, 3), kind='landmark', brief='''
    A general hospital: a tall ward block with a rooftop helipad, a lower wing and a glazed entrance.
    Silhouette: the white slab with the round helipad on top and a red cross on its lift tower.
    Identity: white walls with a red cross (SERVICES.hospital.cross) and ribbon windows.''')
def hospital(m):
    H = 'SERVICES.hospital.'
    kit.pad(m, 3, 3, H + 'lot')
    ward = (-1.38, Y, -1.38, 1.5, 1.1, 1.2)
    m.box(*ward, H + 'wall', top=H + 'roof')
    for f in range(1, 6):
        facade.band(m, ward, Y + f * 0.183 - 0.012, 0.02, H + 'roof', out=0.01, detail=True)
    facade.windows(m, ward, 'nesw', rows=6, role=GLASS, fill=0.78, tall=0.5, base=0.24, pitch=0.2)
    top = facade.parapet(m, ward, H + 'wall', h=0.04, top=H + 'roof')
    kit.helipad(m, -0.82, top - 0.04, -0.78, 0.42)
    for k in range(4):
        a = k / 4 * math.tau + 0.4
        m.boxc(-0.82 + math.cos(a) * 0.46, top - 0.04, -0.78 + math.sin(a) * 0.46, 0.035, 0.03, 0.035, H + 'padLight|SERVICES.hospital.padGlow!', band=False, detail=True)
    # Lift and stair tower with the cross.
    lift = (-0.3, Y, -1.38, 0.42, 1.36, 0.5)
    m.box(*lift, H + 'wing', top=H + 'wingRoof')
    # A red cross on a white board high on the two street-side walls of the ward block.
    for side, u in (('s', 1.16), ('e', 0.9), ('w', 0.3)):
        facade.relief(m, ward, side, u - 0.19, u + 0.19, Y + 0.7, Y + 1.08, 0.012, 'MATERIAL.white', keep=True, band=False)
        facade.panel(m, ward, side, u - 0.05, u + 0.05, Y + 0.74, Y + 1.04, H + 'cross|GLOW.red', lift=0.016)
        facade.panel(m, ward, side, u - 0.15, u + 0.15, Y + 0.84, Y + 0.94, H + 'cross|GLOW.red', lift=0.017)
    # Outpatient wing.
    wing = (-1.38, Y, -0.18, 2.3, 0.52, 0.86)
    m.box(*wing, H + 'wing', top=H + 'wingRoof')
    facade.windows(m, wing, 'sew', rows=3, role=GLASS, fill=0.72, tall=0.5, pitch=0.2)
    facade.parapet(m, wing, H + 'wing', h=0.035, top=H + 'wingRoof')
    kit.roof_units(m, -1.2, Y + 0.52, 0.0, 1.2, 0.5, 3, n=4)
    # The red cross on the roof identifies the hospital from far away.
    m.flat(0.2, Y + 0.52, 0.16, 0.56, 0.16, H + 'cross')
    m.flat(0.4, Y + 0.52, -0.04, 0.16, 0.56, H + 'cross')
    # Glazed entrance with a canopy and the ambulance bay.
    m.box(-0.5, Y, 0.68, 0.7, 0.26, 0.2, 'MATERIAL.glassLight|GLOW.lamp', top=H + 'canopy', band=False)
    m.box(-0.62, Y + 0.26, 0.6, 0.94, 0.035, 0.5, H + 'canopy', band=False, keep=True)
    for sx in (-0.58, 0.28):
        m.box(sx, Y, 1.04, 0.03, 0.26, 0.03, 'MATERIAL.steelLight', band=False, detail=True)
    facade.panel(m, (-0.62, Y, 0.6, 0.94, 0.3, 0.5), 's', 0.3, 0.64, Y + 0.3, Y + 0.38, H + 'cross|GLOW.red', lift=0.004)
    m.flat(-1.3, Y, 0.7, 2.7, 0.6, 'MATERIAL.asphalt')
    with m.at(-1.0, Y, 0.98):
        with m.group():
            m.box(-0.16, 0.012, -0.075, 0.32, 0.12, 0.15, 'MATERIAL.white', band=False, keep=True)
            m.box(-0.16, 0.06, -0.078, 0.2, 0.025, 0.156, H + 'cross', band=False, detail=True)
            m.box(0.06, 0.1, -0.06, 0.08, 0.04, 0.12, 'MATERIAL.glassDark', band=False, detail=True)
            m.box(-0.02, 0.132, -0.04, 0.03, 0.016, 0.08, 'GLOW.red|GLOW.red', band=False, detail=True)
    kit.parking(m, 0.98, -1.3, 0.4, 1.9, cars=('VEHICLES.parked.0', 'VEHICLES.parked.1', None, 'VEHICLES.parked.2', 'VEHICLES.parked.0', None, 'VEHICLES.parked.1'), along='x', bays=8)
    for (tx, tz) in ((-1.3, 1.36), (0.6, 1.36), (1.32, 1.36), (1.32, 0.85)):
        kit.tree(m, tx, tz, 0.9, seed=tx)
    kit.lamp(m, 0.5, 1.2)
    kit.lamp(m, -1.36, 0.62)


@model('services/school', footprint=(3, 2), kind='landmark', brief='''
    A brick schoolhouse: a gabled hall between two classroom wings, with a bell cupola.
    Silhouette: the central gable with its little cupola over a long low roof, a playground in front.
    Identity: light brick and a tiled roof with a blue door and a yellow school bus.''')
def school(m):
    S = 'SERVICES.school.'
    kit.pad(m, 3, 2, S + 'field')
    m.flat(-1.46, Y, 0.1, 1.9, 0.86, 'MATERIAL.concreteLight')
    wing = (-1.42, Y, -0.94, 2.3, 0.42, 0.66)
    m.box(*wing, S + 'brick', covered=True)
    facade.band(m, wing, Y + 0.35, 0.03, S + 'cream')
    m.gable(wing[0] + wing[3] / 2, Y + 0.42, wing[2] + wing[5] / 2, wing[3], 0.24, wing[5], S + 'roof', 'x', overhang=0.035, wall=S + 'brick')
    facade.windows(m, wing, 'ns', rows=1, cols=11, role=WIN, frame=S + 'cream', fill=0.62, tall=0.48, base=0.3, skip=lambda s, r, c: s == 's' and 4 <= c <= 6)
    facade.windows(m, wing, 'ew', rows=1, cols=2, role=WIN, frame=S + 'cream', tall=0.48, base=0.3)
    # Central hall, gable to the street.
    hall = (-0.76, Y, -0.94, 0.9, 0.6, 0.94)
    m.box(*hall, S + 'brick', covered=True)
    m.gable(hall[0] + hall[3] / 2, Y + 0.6, hall[2] + hall[5] / 2, hall[3], 0.3, hall[5], S + 'roof', 'z', overhang=0.035, wall=S + 'cream')
    facade.windows(m, hall, 's', rows=1, cols=3, role=WIN, frame=S + 'cream', fill=0.5, tall=0.3, base=0.55, skip=lambda s, r, c: False)
    facade.door(m, hall, 's', 0.4, S + 'blue', width=0.16, height=0.2, step='MATERIAL.stoneGrey', canopy=S + 'cream')
    facade.panel(m, hall, 's', 0.39, 0.51, Y + 0.66, Y + 0.78, S + 'cream', detail=True)
    # Bell cupola.
    m.boxc(-0.31, Y + 0.86, -0.5, 0.16, 0.14, 0.16, S + 'cream', band=False, keep=True)
    m.hip(-0.31, Y + 1.0, -0.5, 0.22, 0.16, 0.22, S + 'blue', ridge=0, keep=True)
    facade.chimney(m, 0.56, Y + 0.44, -0.7, 0.3, S + 'brick', cap=S + 'cream')
    # Playground: sand pit, slide, painted court.
    m.flat(-1.36, Y, 0.2, 0.5, 0.42, S + 'sandPit')
    m.slab((-1.2, Y + 0.02, 0.6), (-1.08, Y + 0.02, 0.6), (-1.08, Y + 0.16, 0.34), (-1.2, Y + 0.16, 0.34), S + 'slide', 0.012, detail=True)
    m.box(-1.2, Y, 0.28, 0.12, 0.16, 0.06, S + 'blue', band=False, detail=True)
    m.flat(-0.7, Y, 0.32, 0.86, 0.5, 'SERVICES.school.slide')
    m.flat(-0.29, Y + 0.002, 0.32, 0.02, 0.5, 'MATERIAL.marking', detail=True)
    m.ring(-0.7, Y + 0.003, 0.32, 0.86, 0.004, 0.5, 0.02, 'MATERIAL.marking', detail=True)
    # Bus, field, fence and trees.
    with m.at(0.62, Y, 0.56):
        with m.group():
            m.box(-0.22, 0.012, -0.075, 0.44, 0.13, 0.15, S + 'yellow', band=False, keep=True)
            m.box(-0.2, 0.075, -0.078, 0.36, 0.045, 0.156, 'MATERIAL.glassDark', band=False, detail=True)
    m.flat(0.3, Y, 0.36, 0.72, 0.4, 'MATERIAL.asphalt')
    kit.fence(m, -1.46, 0.96, 0.24, 0.96, S + 'fence', h=0.07, keep=True)
    kit.flagpole(m, -0.05, 0.08, S + 'blue', h=0.48)
    for (tx, tz, k) in ((1.26, -0.72, 'round'), (1.3, -0.2, 'round'), (1.24, 0.3, 'cone'), (0.98, -0.5, 'round'), (1.3, 0.8, 'round')):
        kit.tree(m, tx, tz, 1.0, k, seed=tz)


@model('services/college', footprint=(4, 4), kind='landmark', brief='''
    A college quadrangle: stone ranges around a lawn, a clock tower with a copper spire and a modern lab wing.
    Silhouette: the tower and spire over long slate roofs, with a glassy lab block at one corner.
    Identity: warm stone (SERVICES.college.stone), slate roofs and weathered copper.''')
def college(m):
    C = 'SERVICES.college.'
    kit.pad(m, 4, 4, C + 'lawn')
    # Three ranges around the quad, open to the street.
    ranges = [((-1.9, Y, -1.9, 3.0, 0.5, 0.62), 'x'), ((-1.9, Y, -1.28, 0.62, 0.5, 2.3), 'z'), ((0.48, Y, -1.28, 0.62, 0.5, 1.5), 'z')]
    for box, axis in ranges:
        m.box(*box, C + 'stone', covered=True)
        facade.band(m, box, Y + 0.25, 0.025, C + 'stone*0.86', detail=True)
        m.gable(box[0] + box[3] / 2, Y + 0.5, box[2] + box[5] / 2, box[3], 0.24, box[5], C + 'slate', axis, overhang=0.03, wall=C + 'stone')
        facade.windows(m, box, 'nesw', rows=2, role=WIN, fill=0.42, tall=0.56, base=0.2, pitch=0.21)
    for k in range(4):
        facade.dormer(m, -1.3 + k * 0.62, Y + 0.56, -1.36, 0.13, 0.09, 0.2, C + 'stone', C + 'slate', 's', win=WIN)
    # Clock tower on the middle of the north range.
    tower = (-0.72, Y, -1.74, 0.5, 1.3, 0.5)
    m.box(*tower, C + 'stone', covered=True)
    facade.band(m, tower, Y + 0.98, 0.04, C + 'stone*0.86')
    facade.cornice(m, tower, C + 'stone*0.92', out=0.03, t=0.045)
    for side in 'nesw':
        facade.panel(m, tower, side, 0.17, 0.33, Y + 1.06, Y + 1.22, 'MATERIAL.white|GLOW.pale', detail=False)
    facade.windows(m, (tower[0], Y + 0.5, tower[2], tower[3], 0.45, tower[5]), 'nesw', rows=2, cols=1, role=WIN, fill=0.24, tall=0.6)
    m.hip(-0.47, Y + 1.345, -1.49, 0.5, 0.2, 0.5, C + 'copper', ridge=0, top=0.2, keep=True)
    m.cyl(-0.47, Y + 1.545, -1.49, 0.085, 0.5, C + 'copper', segs=6, rtop=0, keep=True)
    facade.door(m, (tower[0], Y, tower[2], tower[3], 0.5, tower[5] + 0.12), 's', 0.25, 'MATERIAL.woodDark', width=0.16, height=0.22)
    # Lab wing: a modern glass block.
    lab = (1.14, Y, -1.9, 0.76, 0.86, 1.5)
    m.box(*lab, C + 'lab', top=C + 'labRoof')
    for f in range(1, 4):
        facade.band(m, lab, Y + f * 0.215 - 0.02, 0.03, C + 'lab*0.82', out=0.012, detail=True)
    facade.windows(m, lab, 'nesw', rows=4, role=C + 'labGlass|GLOW.cool?', fill=0.86, tall=0.62, base=0.14, pitch=0.19)
    top = facade.parapet(m, lab, C + 'labRoof', h=0.035)
    kit.roof_units(m, 1.2, top - 0.035, -1.8, 0.6, 1.2, 5, role=C + 'plant', n=4)
    kit.dish(m, 1.52, top - 0.035, -0.62, 0.11)
    # The quad: paths, a fountain, trees.
    m.flat(-1.28, Y, -0.6, 1.76, 0.12, C + 'path')
    m.flat(-0.46, Y, -1.28, 0.12, 3.18, C + 'path')
    m.cyl(-0.4, Y, -0.54, 0.24, 0.05, C + 'fountainRim', segs=10, keep=True)
    m.cyl(-0.4, Y + 0.05, -0.54, 0.19, 0.012, C + 'fountain', segs=10, detail=True, surface=False)
    m.cyl(-0.4, Y, -0.54, 0.03, 0.16, C + 'jet', segs=5, detail=True, surface=False)
    m.anchor('spray', -0.4, Y + 0.2, -0.54)
    for (tx, tz, s) in ((-1.0, -0.2, 1.2), (0.2, -0.95, 1.1), (-0.95, 0.9, 1.3), (0.1, 0.4, 1.2), (0.9, 0.6, 1.25), (1.6, 0.2, 1.1), (1.5, 1.3, 1.3), (-0.2, 1.5, 1.1), (0.8, 1.55, 1.0), (-1.5, 1.6, 1.2)):
        kit.tree(m, tx, tz, s, 'round', seed=tx + tz)
    kit.hedge(m, -1.9, 1.84, 1.3, 0.08)
    kit.hedge(m, -0.3, 1.84, 2.2, 0.08)
    for (lx, lz) in ((-0.6, 0.6), (-0.3, 1.7), (0.9, -0.1)):
        kit.lamp(m, lx, lz)
    kit.bench(m, -0.75, -0.5, 'z')
    kit.bench(m, -0.05, -0.5, 'z')


@model('services/library', footprint=(2, 2), kind='landmark', brief='''
    A public library in the classical manner: a columned portico and a copper dome on a drum.
    Silhouette: the green dome with its lantern over a low stone block, wide steps in front.
    Identity: pale stone (SERVICES.library.stone) and green copper (MATERIAL.patina).''')
def library(m):
    L = 'SERVICES.library.'
    kit.pad(m, 2, 2, L + 'lot')
    m.box(-0.8, Y, -0.86, 1.6, 0.05, 1.5, L + 'stepLow', band=False, keep=True)
    body = (-0.72, Y + 0.05, -0.8, 1.44, 0.46, 1.1)
    m.box(*body, L + 'stone', top=L + 'cornice')
    facade.windows(m, body, 'new', rows=1, role=L + 'window|GLOW.lamp?', frame=L + 'column', fill=0.4, tall=0.6, base=0.2, pitch=0.24)
    facade.pilasters(m, body, 'e', 4, L + 'column', depth=0.015, width=0.04)
    facade.pilasters(m, body, 'w', 4, L + 'column', depth=0.015, width=0.04)
    top = facade.cornice(m, body, L + 'cornice', out=0.035, t=0.05)
    facade.parapet(m, (body[0], body[1], body[2], body[3], top - body[1], body[5]), L + 'stone', h=0.03, top=L + 'cornice')
    # Portico: steps, six columns, entablature and pediment.
    facade.stairs(m, 0, Y, 0.5, 0.86, 0.3, 0.05 + 0.06, L + 'stepHigh', steps=3, side='s')
    m.box(-0.5, Y + 0.05, 0.3, 1.0, 0.06, 0.16, L + 'stepHigh', band=False, keep=True)
    for k in range(6):
        cx = -0.42 + k * 0.168
        m.cyl(cx, Y + 0.11, 0.39, 0.03, 0.36, L + 'column', segs=6, keep=(k % 5 == 0))
    m.box(-0.5, Y + 0.47, 0.3, 1.0, 0.05, 0.14, L + 'cornice', band=False, keep=True)
    m.prism([(-0.52, Y + 0.52), (0.52, Y + 0.52), (0, Y + 0.7)], 0.3, 0.45, L + 'cornice', 'z', cap=L + 'pediment', keep=True)
    facade.door(m, body, 's', 0.72, 'MATERIAL.woodDark', width=0.2, height=0.3)
    # Dome on a drum, with a lantern.
    m.cyl(0, top, -0.25, 0.36, 0.14, L + 'drum', segs=12, keep=True)
    for k in range(12):
        a = (k + 0.5) / 12 * math.tau
        if not m.far:
            px, pz = math.cos(a) * 0.362, -0.25 - math.sin(a) * 0.362
            tx, tz = -math.sin(a) * 0.035, -math.cos(a) * 0.035
            m.decal((px - tx, top + 0.03, pz - tz), (px + tx, top + 0.03, pz + tz), (px + tx, top + 0.11, pz + tz), (px - tx, top + 0.11, pz - tz), L + 'window|GLOW.lamp?')
    m.dome(0, top + 0.14, -0.25, 0.37, 0.28, L + 'copper', segs=12, rings=3, keep=True)
    m.cyl(0, top + 0.42, -0.25, 0.06, 0.08, L + 'lantern|GLOW.lamp', segs=6, keep=True)
    m.cyl(0, top + 0.5, -0.25, 0.075, 0.07, L + 'copper', segs=6, rtop=0, detail=True)
    for (tx, tz) in ((-0.84, 0.82), (0.84, 0.82), (-0.86, -0.1), (0.86, -0.1)):
        kit.tree(m, tx, tz, 0.95, 'cone' if tz > 0 else 'round', seed=tx)
    kit.lamp(m, -0.62, 0.9)
    kit.lamp(m, 0.62, 0.9)
    kit.bench(m, -0.7, 0.62)
    kit.bench(m, 0.7, 0.62)


@model('services/museum', footprint=(3, 3), kind='landmark', brief='''
    A museum built like a temple: broad steps, a colonnade under a pediment and two long wings.
    Silhouette: the wide pediment over eight columns, hung with two banners, a statue in the forecourt.
    Identity: marble white (SERVICES.museum.marble) with a red and a blue banner.''')
def museum(m):
    M = 'SERVICES.museum.'
    kit.pad(m, 3, 3, M + 'lot')
    for k in range(3):
        e = 0.07 * (2 - k)
        m.box(-1.2 - e, Y + k * 0.035, -1.3, 2.4 + 2 * e, 0.035, 2.0 + e, f'{M}steps.{k}', band=False, keep=(k == 0), surface=(None if k == 0 else False))
    base = Y + 0.105
    hall = (-1.12, base, -1.24, 2.24, 0.66, 1.5)
    m.box(*hall, M + 'hall', top=M + 'entablature')
    facade.pilasters(m, hall, 'e', 6, M + 'marble', depth=0.02, width=0.05)
    facade.pilasters(m, hall, 'w', 6, M + 'marble', depth=0.02, width=0.05)
    facade.pilasters(m, hall, 'n', 9, M + 'marble', depth=0.02, width=0.05)
    facade.band(m, hall, base + 0.52, 0.05, M + 'frieze', out=0.015)
    top = facade.cornice(m, hall, M + 'entablature', out=0.04, t=0.05)
    # Skylit central gallery.
    # A temple roof over the whole hall, its ridge running to the portico, with a long skylight.
    m.gable(0, top, -0.49, 2.24, 0.34, 1.5, M + 'frieze', 'z', overhang=0.05, wall=M + 'pediment', thick=0.02)
    m.box(-0.16, top + 0.28, -1.1, 0.32, 0.08, 1.2, 'MATERIAL.glassLight|GLOW.lamp', band=False, keep=True)
    # Portico.
    m.box(-0.86, base, 0.26, 1.72, 0.03, 0.34, M + 'steps.2', band=False, keep=True)
    for k in range(8):
        cx = -0.77 + k * 0.22
        m.cyl(cx, base + 0.03, 0.5, 0.042, 0.6, M + 'marble', segs=6, keep=(k % 7 == 0))
    m.box(-0.88, base + 0.63, 0.26, 1.76, 0.07, 0.3, M + 'entablature', band=False, keep=True)
    m.prism([(-0.92, base + 0.7), (0.92, base + 0.7), (0, base + 0.98)], 0.26, 0.6, M + 'entablature', 'z', cap=M + 'pediment', keep=True)
    facade.door(m, hall, 's', 1.12, M + 'door|SERVICES.museum.doorGlow', width=0.26, height=0.42)
    for (u, role) in ((0.5, 'bannerRed|SERVICES.museum.bannerRedGlow'), (1.64, 'bannerBlue|SERVICES.museum.bannerBlueGlow')):
        facade.panel(m, hall, 's', u, u + 0.1, base + 0.14, base + 0.5, M + role, lift=0.006)
    # Forecourt: stairs, statue, clipped trees.
    facade.stairs(m, 0, Y, 0.98, 1.3, 0.3, 0.105, M + 'steps.1', steps=3, side='s')
    for sx in (-1, 1):
        m.box(sx * 0.9 - 0.11, Y, 0.86, 0.22, 0.2, 0.22, M + 'plinth', band=False, keep=True)
        m.lathe(sx * 0.9, Y + 0.2, 0.97, [(0.06, 0), (0.075, 0.1), (0.04, 0.2), (0.055, 0.27), (0, 0.34)], M + 'statue', segs=6, keep=True)
    for (tx, tz) in ((-1.34, 0.3), (1.34, 0.3), (-1.34, 0.9), (1.34, 0.9), (-1.34, -0.4), (1.34, -0.4)):
        kit.tree(m, tx, tz, 0.9, 'poplar', seed=tx + tz)
    kit.hedge(m, -1.44, 1.36, 0.8, 0.08)
    kit.hedge(m, 0.64, 1.36, 0.8, 0.08)
    kit.lamp(m, -0.5, 1.36)
    kit.lamp(m, 0.5, 1.36)


@model('services/prison', footprint=(4, 4), kind='landmark', brief='''
    A walled prison: two long cell blocks and a yard inside a high wall with four watch towers.
    Silhouette: the square wall with a glazed cabin on every corner and a gatehouse on the street.
    Identity: bare grey concrete (SERVICES.prison.wall), dark wire and one searchlight.''')
def prison(m):
    P = 'SERVICES.prison.'
    kit.pad(m, 4, 4, P + 'lot')
    m.ring(-1.86, Y, -1.86, 3.72, 0.44, 3.72, 0.07, P + 'wall', keep=True)
    m.ring(-1.86, Y + 0.44, -1.86, 3.72, 0.04, 3.72, 0.07, P + 'wire', detail=True)
    for sx in (-1, 1):
        for sz in (-1, 1):
            cx, cz = sx * 1.78, sz * 1.78
            m.boxc(cx, Y, cz, 0.3, 0.9, 0.3, P + 'tower', band=False, keep=True)
            m.boxc(cx, Y + 0.9, cz, 0.38, 0.035, 0.38, P + 'tower*0.85', band=False, detail=True)
            m.boxc(cx, Y + 0.935, cz, 0.28, 0.14, 0.28, P + 'cabin|GLOW.lamp', band=False, keep=True)
            m.hip(cx, Y + 1.075, cz, 0.4, 0.1, 0.4, P + 'cabinRoof', ridge=0, keep=True)
    m.boxc(1.78, Y + 1.175, 1.78, 0.07, 0.06, 0.07, P + 'searchlight|GLOW.pale!', band=False, keep=True)
    # Gatehouse on the street side.
    gate = (-0.42, Y, 1.62, 0.84, 0.62, 0.3)
    m.box(*gate, P + 'gateTop', top=P + 'cabinRoof')
    facade.panel(m, gate, 's', 0.24, 0.6, Y, Y + 0.36, P + 'gate')
    for k in range(1, 5):
        facade.panel(m, gate, 's', 0.24 + k * 0.072, 0.246 + k * 0.072, Y, Y + 0.36, P + 'wire', lift=0.006, detail=True)
    facade.windows(m, (gate[0], Y + 0.4, gate[2], gate[3], 0.2, gate[5]), 's', rows=1, cols=4, role=P + 'blockWindow|SERVICES.prison.blockGlow?', tall=0.5)
    # Two cell blocks with small barred windows and roof vents.
    for k, bx in enumerate((-1.52, -0.36)):
        block = (bx, Y, -1.6, 0.9, 0.78, 2.1)
        m.box(*block, P + 'block', top=P + 'gateTop')
        facade.windows(m, block, 'nesw', rows=4, role=P + 'blockWindow|SERVICES.prison.blockGlow?', fill=0.34, tall=0.34, base=0.42, pitch=0.2)
        for f in range(1, 4):
            facade.band(m, block, Y + f * 0.195 - 0.01, 0.018, P + 'block*0.86', out=0.008, detail=True)
        facade.parapet(m, block, P + 'block*0.92', h=0.03, top=P + 'gateTop')
        for v in range(3):
            m.boxc(bx + 0.45, Y + 0.78, -1.2 + v * 0.65, 0.12, 0.07, 0.12, P + 'vent', band=False, detail=True)
    # Administration annex and the exercise yard.
    annex = (0.78, Y, -1.6, 0.88, 0.42, 1.0)
    m.box(*annex, P + 'annex', top=P + 'gateTop')
    facade.windows(m, annex, 'sew', rows=2, role=WIN, pitch=0.2)
    facade.parapet(m, annex, P + 'annex*0.9', h=0.03, top=P + 'gateTop')
    m.flat(0.74, Y, -0.4, 0.96, 1.86, P + 'yard')
    m.ring(0.84, Y + 0.004, -0.2, 0.76, 0.004, 1.0, 0.03, 'MATERIAL.marking', keep=True, surface='none')
    m.flat(1.2, Y + 0.004, -0.2, 0.03, 1.0, 'MATERIAL.marking')
    m.flat(0.84, Y + 0.004, 0.29, 0.76, 0.03, 'MATERIAL.marking')
    for k in range(2):
        m.box(0.9 + k * 0.56, Y, 1.1, 0.02, 0.2, 0.02, 'MATERIAL.steelDark', band=False, detail=True)
        m.box(0.86 + k * 0.56, Y + 0.2, 1.09, 0.1, 0.07, 0.012, 'MATERIAL.white', band=False, detail=True)
    kit.lamp(m, 0.6, 1.3, h=0.42, glow='GLOW.lens|GLOW.pale')
    kit.lamp(m, -1.7, 1.3, h=0.42, glow='GLOW.lens|GLOW.pale')
