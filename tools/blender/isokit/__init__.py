"""isokit: the shared library of the Isopolis model generators (docs/BLENDER_ASSETS_PLAN.md).

A generator is a Python function that receives a `Model` and adds parts to it. It is registered
with `@model(...)` (or `register(...)` for parametric families) under a name of the form
`<slice>/<file>`; the built file goes to `src/features/<slice>/render/models/<file>.glb`.

    from isokit import model

    @model('services/police', footprint=(2, 2), kind='landmark', brief='''
        A two-storey precinct with a garage wing.
        Silhouette: flat block, blue roof lamp, radio mast.
        Identity: navy trim (SERVICES.police.navy).''')
    def police(m):
        m.box(-0.9, 0, -0.9, 1.25, 0.62, 1.05, 'SERVICES.police.wall')

Run with `npm run assets:build`; see docs/ARCHITECTURE.md, "How to add a crafted model".
"""
from .parts import Model  # noqa: F401
from .registry import REGISTRY, model, register  # noqa: F401
