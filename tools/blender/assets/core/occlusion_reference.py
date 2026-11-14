"""Reference shapes of the occlusion calibration (plan step 1.3).

Three simple arrangements that `src/core/render/assets.test.ts` also builds with GeoBuilder:
the two results must agree within 0.05 at matching corners.
"""
from isokit import model


@model('core/occlusion_reference', footprint=(8, 2), kind='reference', brief='''
    Calibration shapes, not a game model.
    A box on the ground, a box with a lower box against its side, a box under a wider slab.
    Plain concrete.''')
def occlusion_reference(m):
    c = 'MATERIAL.concrete'
    # A: a box on the ground.
    m.box(-3.5, 0, -0.5, 1, 1, 1, c)
    # B: an inside corner.
    m.box(-0.5, 0, -0.5, 1, 1, 1, c)
    m.box(0.5, 0, -0.25, 0.5, 0.6, 0.5, c)
    # C: an overhang.
    m.box(2.5, 0, -0.5, 1, 1, 1, c)
    m.box(2.35, 1, -0.65, 1.3, 0.1, 1.3, c)
