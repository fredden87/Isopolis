"""Wild trees (plan step 4.1): five species, two or three shapes each.

Names are terrain/tree_<species>_<k>. A tree stands on y = 0 around its trunk and is about half a
tile tall at scale 1; the terrain layer scales, turns and tints every tree. Foliage is the `leaf`
slot (mixed per tree between the species' dark and light greens), the trunk is `trunk`; upper
tiers are a touch lighter, as in the procedural trees. Trees are drawn in thousands, so the
budget is 40 triangles near and 16 far.
"""
from isokit import register

LEAF, TRUNK = 'slot.leaf', 'slot.trunk'
TOP = 'slot.leaf*1.1'
TIP = 'slot.leaf*1.18'


def pine(m, k):
    """A tall narrow conifer: stacked cones."""
    m.cyl(0, 0, 0, 0.028, 0.2, TRUNK, segs=4, detail=True)
    with m.group():
        if m.far:
            # The far tree keeps a three-sided trunk: the low presets show it close up too, and
            # a crown without one floats.
            m.stem(0, 0, 0, 0.03, 0.16, TRUNK)
            m.cyl(0, 0.12, 0, 0.16 if k == 0 else 0.15, 0.34, LEAF, segs=5, rtop=0, keep=True)
            m.cyl(0, 0.36, 0, 0.1, 0.36 if k == 0 else 0.42, TOP, segs=5, rtop=0, keep=True)
        elif k == 0:
            m.cyl(0, 0.12, 0, 0.16, 0.3, LEAF, segs=6, rtop=0, keep=True)
            m.cyl(0, 0.3, 0, 0.12, 0.28, TOP, segs=6, rtop=0, keep=True)
            m.cyl(0, 0.47, 0, 0.08, 0.24, TIP, segs=5, rtop=0, keep=True)
        else:
            m.cyl(0, 0.16, 0, 0.15, 0.28, LEAF, segs=5, rtop=0, keep=True)
            m.cyl(0, 0.34, 0, 0.115, 0.26, TOP, segs=5, rtop=0, keep=True)
            m.cyl(0, 0.52, 0, 0.065, 0.26, TIP, segs=5, rtop=0, keep=True)


def fir(m, k):
    """A broad conifer with drooping skirts."""
    m.cyl(0, 0, 0, 0.034, 0.14, TRUNK, segs=4, detail=True)
    with m.group():
        if m.far:
            m.stem(0, 0, 0, 0.035, 0.14, TRUNK)
            m.cyl(0, 0.1, 0, 0.22 if k == 0 else 0.2, 0.3, LEAF, segs=5, rtop=0, keep=True)
            m.cyl(0, 0.3, 0, 0.14, 0.32, TOP, segs=5, rtop=0, keep=True)
        elif k == 0:
            m.cyl(0, 0.1, 0, 0.22, 0.34, LEAF, segs=7, rtop=0, keep=True)
            m.cyl(0, 0.3, 0, 0.15, 0.3, TOP, segs=6, rtop=0, keep=True)
        else:
            m.cyl(0, 0.08, 0, 0.2, 0.24, LEAF, segs=6, rtop=0, keep=True)
            m.cyl(0, 0.24, 0, 0.16, 0.24, TOP, segs=6, rtop=0, keep=True)
            m.cyl(0, 0.4, 0, 0.1, 0.24, TIP, segs=5, rtop=0, keep=True)


def oak(m, k):
    """A broadleaf with a round crown on a stout trunk."""
    m.cyl(0, 0, 0, 0.042, 0.2, TRUNK, segs=4, rtop=0.03, detail=True)
    with m.group():
        if m.far:
            # A faceted ball (one ring between two points) on a three-sided trunk.
            m.stem(0, 0, 0, 0.04, 0.2, TRUNK)
            m.lathe(0.0 if k < 2 else -0.03, 0.14, 0, [(0, 0), (0.22, 0.14), (0, 0.34 if k != 1 else 0.38)], LEAF, segs=5, keep=True)
        elif k == 0:
            m.blob(0, 0.14, 0, 0.23, 0.17, 0.23, LEAF, seed=1, jitter=0.16, keep=True)
        elif k == 1:
            m.cyl(0, 0.16, 0, 0.2, 0.14, 'slot.leaf*0.92', segs=5, rtop=0.24, keep=True)
            m.cyl(0, 0.3, 0, 0.24, 0.16, TOP, segs=5, rtop=0, keep=True)
        else:
            m.blob(-0.05, 0.15, 0.02, 0.21, 0.15, 0.2, LEAF, seed=2, jitter=0.14, keep=True)
            m.cyl(0.08, 0.3, -0.04, 0.16, 0.17, TOP, segs=5, rtop=0, keep=True)


def birch(m, k):
    """A slender pale trunk with a small light crown."""
    lean = 0.0 if k == 0 else 0.05
    with m.group():
        if m.far:
            m.cyl(lean / 2, 0, 0, 0.022, 0.3, TRUNK, segs=3, keep=True)
            m.cyl(lean, 0.22, 0, 0.12, 0.34, LEAF, segs=4, rtop=0, keep=True)
            return
        m.tube([(0, 0, 0), (lean, 0.32, 0)], 0.022, TRUNK, segs=4, keep=True)
        # The leaning birch carries a fuller, lower crown.
        r = 0.12 if k == 0 else 0.14
        m.cyl(lean, 0.22 if k == 0 else 0.19, 0, r, 0.2 if k == 0 else 0.23, LEAF, segs=5, rtop=r - 0.02, keep=True)
        m.cyl(lean, 0.42, 0, r - 0.02, 0.14 if k == 0 else 0.17, TOP, segs=5, rtop=0, keep=True)


def poplar(m, k):
    """A tall column of foliage."""
    m.cyl(0, 0, 0, 0.026, 0.12, TRUNK, segs=4, detail=True)
    with m.group():
        if m.far:
            m.lathe(0, 0, 0, [(0.045, 0), (0.09, 0.26), (0, 0.62 if k == 0 else 0.52)], LEAF, segs=5, keep=True)
        elif k == 0:
            m.lathe(0, 0.1, 0, [(0.07, 0), (0.095, 0.16), (0.07, 0.38), (0, 0.52)], LEAF, segs=5, keep=True)
        else:
            m.lathe(0, 0.1, 0, [(0.06, 0), (0.085, 0.14), (0, 0.4)], LEAF, segs=5, keep=True)
            m.lathe(0.07, 0.08, 0.04, [(0.045, 0), (0.06, 0.1), (0, 0.28)], TOP, segs=4, keep=True)


SPECIES = {'pine': (pine, 2), 'fir': (fir, 2), 'oak': (oak, 3), 'birch': (birch, 2), 'poplar': (poplar, 2)}
BRIEF = {
    'pine': 'A pine: a narrow spire of stacked cones on a thin trunk. Silhouette: tall and pointed. Identity: dark blue-green (TREES.pine).',
    'fir': 'A fir: broad drooping skirts ending in a point. Silhouette: a wide cone. Identity: deep green (TREES.fir).',
    'oak': 'An oak: a round, lumpy crown on a stout trunk. Silhouette: a ball wider than it is tall. Identity: warm leaf green (TREES.oak).',
    'birch': 'A birch: a slender pale trunk with a small crown high up. Silhouette: a lollipop with a white stem. Identity: light yellow-green (TREES.birch) over a white trunk.',
    'poplar': 'A poplar: a tall column of foliage. Silhouette: a narrow flame. Identity: mid green (TREES.poplar).',
}
for _name, (_fn, _count) in SPECIES.items():
    for _k in range(_count):
        register(f'terrain/tree_{_name}_{_k}', (1, 1), 'tree', _fn, brief=BRIEF[_name], args={'k': _k}, source=__file__,
                 slots={'leaf': f'TREES.{_name}.dark', 'trunk': f'TREES.{_name}.trunk'})
