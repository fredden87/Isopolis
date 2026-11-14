"""The shared construction-site kit (plan step 2.9). `core/render/siteKit.ts` assembles a building
site of any footprint from these pieces, so every family gets the same scaffold, crane and clutter.

Pieces are built around their own origin: a scaffold bay is one tile long and stands in the
z = 0 plane facing +Z; a frame level covers one tile.
"""
from isokit import kit, model

SCAFFOLD = 'ZONES.crane'
PLANK = 'MATERIAL.woodLight'
CONCRETE = 'MATERIAL.concrete'


@model('core/site_scaffold', footprint=(1, 1), kind='site', brief='''
    One bay of builders' scaffolding: two standards, a ledger, a plank deck and a diagonal brace.
    Silhouette: a yellow lattice one storey high, tiled around a building under construction.
    Identity: scaffold yellow (ZONES.crane) with pale planks.''')
def scaffold(m):
    if m.far:
        # From far away a bay is a strip of safety netting.
        m.decal((-0.5, 0.0, 0.0), (0.5, 0.0, 0.0), (0.5, 0.3, 0.0), (-0.5, 0.3, 0.0), SCAFFOLD + '*0.9')
        m.decal((0.5, 0.0, -0.001), (-0.5, 0.0, -0.001), (-0.5, 0.3, -0.001), (0.5, 0.3, -0.001), SCAFFOLD + '*0.75')
        return
    with m.group():
        for x in (-0.49, 0.0, 0.47):
            m.box(x, 0, -0.01, 0.02, 0.3, 0.02, SCAFFOLD, band=False, keep=True)
        m.box(-0.5, 0.27, -0.008, 1.0, 0.018, 0.016, SCAFFOLD + '*0.9', band=False, keep=True)
        m.box(-0.5, 0.13, -0.008, 1.0, 0.012, 0.016, SCAFFOLD + '*0.9', band=False, keep=True)
        m.box(-0.5, 0.0, -0.07, 1.0, 0.012, 0.07, PLANK, band=False, keep=True)
        m.tube([(-0.48, 0.02, 0.0), (-0.01, 0.27, 0.0)], 0.007, SCAFFOLD + '*0.8', keep=True)


@model('core/site_frame', footprint=(1, 1), kind='site', brief='''
    One level of a concrete frame: four columns under a floor slab, with a stack of formwork on it.
    Silhouette: a bare grey table; stacked, the skeleton of the building to come.
    Identity: raw concrete (MATERIAL.concrete).''')
def frame(m):
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.boxc(sx * 0.42, 0, sz * 0.42, 0.09, 0.27, 0.09, CONCRETE + '*0.92', band=False, keep=(sx == sz), detail=(sx != sz), surface=False)
    m.box(-0.5, 0.27, -0.5, 1.0, 0.045, 1.0, CONCRETE, top='MATERIAL.concreteLight', band=False, keep=True)
    m.box(-0.3, 0.315, -0.2, 0.3, 0.03, 0.2, PLANK, band=False, detail=True)
    for k in range(3):
        m.box(0.2 + k * 0.08, 0.315, 0.3, 0.012, 0.12, 0.012, 'MATERIAL.iron', band=False, detail=True)


@model('core/site_crane', footprint=(1, 1), kind='site', overhang=1.2, brief='''
    A tower crane: a lattice mast on a ballast base with a long jib, a counterweight and a cab.
    Silhouette: the tall yellow T over the site, a red light at the tip.
    Identity: crane yellow (ZONES.crane).''')
def crane(m):
    m.box(-0.16, 0, -0.16, 0.32, 0.06, 0.32, 'MATERIAL.concreteDark', band=False, keep=True)
    with m.group():
        m.box(-0.035, 0.06, -0.035, 0.07, 1.6, 0.07, SCAFFOLD, band=False, keep=True)
        for k in range(8):
            m.tube([(-0.035, 0.1 + k * 0.19, 0.036), (0.035, 0.28 + k * 0.19, 0.036)], 0.006, SCAFFOLD + '*0.8', detail=True)
        m.box(-0.4, 1.66, -0.03, 1.6, 0.05, 0.06, SCAFFOLD, band=False, keep=True)
        m.box(-0.42, 1.58, -0.06, 0.16, 0.09, 0.12, 'ZONES.craneWeight', band=False, keep=True)
        m.box(0.04, 1.58, -0.05, 0.09, 0.08, 0.1, 'MATERIAL.glassDark|GLOW.lamp', band=False, detail=True)
        m.tube([(0.0, 1.9, 0.0), (1.15, 1.71, 0.0)], 0.006, 'ZONES.craneCable', detail=True)
        m.tube([(0.0, 1.9, 0.0), (-0.36, 1.71, 0.0)], 0.006, 'ZONES.craneCable', detail=True)
        m.box(-0.012, 1.71, -0.012, 0.024, 0.2, 0.024, SCAFFOLD, band=False, detail=True)
        m.box(0.8, 1.3, -0.004, 0.008, 0.36, 0.008, 'ZONES.craneCable', band=False, detail=True)
        m.box(0.76, 1.22, -0.04, 0.08, 0.08, 0.08, CONCRETE, band=False, detail=True)
        m.boxc(1.18, 1.71, 0, 0.035, 0.03, 0.035, 'SIGNAL.red|GLOW.red!', band=False, detail=True)


@model('core/site_hut', footprint=(1, 1), kind='site', brief='''
    A site office: a container cabin with a door and a window, a portable toilet and a skip beside it.
    Silhouette: a small flat-roofed box with a blue cubicle next to it.
    Identity: timber brown cabin (ZONES.siteHut) and site yellow.''')
def hut(m):
    m.box(-0.3, 0, -0.16, 0.42, 0.2, 0.28, 'ZONES.siteHut', top='ZONES.siteHutRoof', band=False, keep=True)
    if not m.far:
        m.decal((-0.24, 0.0, 0.123), (-0.16, 0.0, 0.123), (-0.16, 0.15, 0.123), (-0.24, 0.15, 0.123), 'MATERIAL.woodDark')
        m.decal((-0.1, 0.08, 0.123), (0.06, 0.08, 0.123), (0.06, 0.15, 0.123), (-0.1, 0.15, 0.123), 'MATERIAL.glassDark|GLOW.lamp?')
    m.box(0.18, 0, -0.14, 0.1, 0.19, 0.1, 'ZONES.industrial.crateBlue', top='MATERIAL.white', band=False, detail=True)
    m.frustum(0.28, 0, 0.1, 0.2, 0.12, 0.26, 0.16, 0.08, 'MATERIAL.caution', top='MATERIAL.soot', detail=True)


@model('core/site_clutter', footprint=(1, 1), kind='site', brief='''
    Building materials: a sand heap, pallets of bricks, a cement mixer and a cable drum.
    Silhouette: low lumps and boxes scattered over a tile.
    Identity: sand, brick red and mixer yellow.''')
def clutter(m):
    m.blob(-0.22, -0.07, -0.2, 0.2, 0.11, 0.17, 'NATURE.sandPit', seed=1, jitter=0.12, keep=True, floor=0.0)
    for (x, z, n) in ((0.14, -0.26, 2), (0.3, 0.08, 1)):
        m.box(x, 0, z, 0.16, 0.02, 0.12, PLANK, band=False, detail=True)
        m.box(x + 0.01, 0.02, z + 0.01, 0.14, 0.05 * n, 0.1, 'MATERIAL.brick', band=False, keep=True)
    with m.group():
        m.box(-0.05, 0, 0.2, 0.02, 0.1, 0.12, 'MATERIAL.iron', band=False, detail=True)
        m.cyl(-0.04, 0.07, 0.26, 0.06, 0.1, 'MATERIAL.caution', segs=6, rtop=0.04, detail=True)
    m.cyl(-0.3, 0, 0.25, 0.06, 0.05, 'MATERIAL.wood', segs=6, detail=True)


@model('core/site_fence', footprint=(1, 1), kind='site', brief='''
    A hoarding panel: a board fence one tile long with a warning stripe.
    Silhouette: a low wall along the street edge of a building site.
    Identity: timber with a yellow and black stripe.''')
def fence(m):
    m.box(-0.5, 0, -0.012, 1.0, 0.13, 0.024, 'MATERIAL.woodLight', band=False, keep=True)
    if not m.far:
        for k in range(5):
            x = -0.5 + k * 0.2
            m.decal((x, 0.09, 0.0125), (x + 0.1, 0.09, 0.0125), (x + 0.1, 0.12, 0.0125), (x, 0.12, 0.0125), 'MATERIAL.safetyYellow')
            m.decal((x + 0.1, 0.09, 0.0125), (x + 0.2, 0.09, 0.0125), (x + 0.2, 0.12, 0.0125), (x + 0.1, 0.12, 0.0125), 'MATERIAL.black')
