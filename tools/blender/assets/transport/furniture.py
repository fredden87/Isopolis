"""Street furniture drawn by the network chunk layers (plan step 4.4): street lights, crossing
gates, bridge piers and parapets, tunnel portals. Each piece is built around its own origin; the
layer places it on the terrain, turns it, and stretches piers and portals to the height it needs.
Girder trusses and suspension cables stay procedural: their shape depends on the span.
"""
from isokit import model

POLE = 'TRANSPORT.pole'


@model('transport/streetLight', footprint=(1, 1), kind='prop', brief='''
    A street light: a slim pole with a curved arm reaching over the road (+X) and a glowing head.
    Silhouette: a thin hook.
    Identity: dark steel (TRANSPORT.pole) with a warm lamp.''')
def street_light(m):
    with m.group():
        m.box(-0.014, 0, -0.014, 0.028, 0.03, 0.028, 'MATERIAL.concreteDark', band=False, detail=True)
        if m.far:
            m.box(-0.011, 0, -0.011, 0.022, 0.42, 0.022, POLE, band=False, keep=True)
        else:
            m.tube([(0, 0, 0), (0, 0.38, 0), (0.035, 0.42, 0), (0.1, 0.42, 0)], 0.011, POLE, segs=4, keep=True)
        m.box(0.07, 0.395, -0.03, 0.075, 0.022, 0.06, 'GLOW.lens|GLOW.lamp!', top=POLE, band=False, keep=True)


@model('transport/highwayLight', footprint=(1, 1), kind='prop', brief='''
    A highway light mast: a tall pole with two arms, one over each carriageway (along X).
    Silhouette: a tall T.
    Identity: dark steel (TRANSPORT.pole) with two warm lamps.''')
def highway_light(m):
    with m.group():
        m.box(-0.02, 0, -0.02, 0.04, 0.5, 0.04, POLE, band=False, keep=True)
        m.box(-0.14, 0.5, -0.012, 0.28, 0.02, 0.024, POLE, band=False, detail=True)
        for sx in (-1, 1):
            m.boxc(sx * 0.12, 0.475, 0, 0.08, 0.025, 0.07, 'GLOW.lens|GLOW.lamp!', top=POLE, band=False, keep=True)


@model('transport/crossingGate', footprint=(1, 1), kind='prop', brief='''
    A level-crossing gate: a white post with a red band, a striped barrier arm (along +X) and a red warning lamp.
    Silhouette: a post with a raised arm.
    Identity: white and signal red (TRANSPORT.gateBand).''')
def crossing_gate(m):
    with m.group():
        m.box(-0.02, 0, -0.02, 0.04, 0.24, 0.04, 'MATERIAL.white', band=False, keep=True)
        m.box(-0.022, 0.08, -0.022, 0.044, 0.04, 0.044, 'TRANSPORT.gateBand', band=False, detail=True)
        m.box(-0.03, 0.24, -0.03, 0.06, 0.04, 0.06, 'TRANSPORT.gateLamp|GLOW.red!', band=False, keep=True)
        for k in range(4):
            a = 0.02 + k * 0.07
            m.tube([(a, 0.14 + a * 0.5, 0), (a + 0.07, 0.14 + (a + 0.07) * 0.5, 0)], 0.01, 'TRANSPORT.gateBand' if k % 2 == 0 else 'MATERIAL.white', keep=(k == 0), detail=(k > 0))
        m.cyl(0.0, 0.0, 0.07, 0.03, 0.012, 'MATERIAL.safetyYellow', segs=6, detail=True)


@model('transport/bridgePier', footprint=(1, 1), kind='prop', brief='''
    A bridge pier, one unit tall (the layer stretches it to the water depth): a stone shaft with pointed cutwaters and a cap.
    Silhouette: a tapering pillar under the deck.
    Identity: bridge stone (POWER.line.pier).''')
def bridge_pier(m):
    P = 'POWER.line.pier'
    # Across the bridge is Z; the cutwaters point up and down stream (along X).
    pts = [(-0.16, -0.36), (-0.1, -0.38), (0.1, -0.38), (0.16, -0.36), (0.16, 0.36), (0.1, 0.38), (-0.1, 0.38), (-0.16, 0.36)]
    m.prism(pts, 0.0, 0.9, P, 'y', keep=True)
    m.box(-0.14, 0.9, -0.4, 0.28, 0.1, 0.8, 'POWER.line.pier*1.08', band=False, keep=True)


@model('transport/bridgeRail', footprint=(1, 1), kind='prop', brief='''
    A stone bridge parapet, one tile long (along X): a low wall with a coping and three posts.
    Silhouette: a notched low wall.
    Identity: light concrete (MATERIAL.concreteLight).''')
def bridge_rail(m):
    m.box(-0.5, 0, -0.02, 1.0, 0.055, 0.04, 'MATERIAL.concreteLight', band=False, keep=True, surface='none')
    m.box(-0.5, 0.055, -0.026, 1.0, 0.014, 0.052, 'MATERIAL.stoneGrey', band=False, detail=True, surface='none')
    for x in (-0.5, -0.03, 0.44):
        m.box(x, 0, -0.03, 0.06, 0.09, 0.06, 'MATERIAL.stoneGrey', band=False, detail=True, surface='none')


def _portal(m, rail):
    P = 'TRANSPORT.portal'
    w0, w1 = (-0.25, 0.25) if rail else (-0.32, 0.32)
    # The headwall stands in the z = 0 plane, facing +Z; one unit tall, stretched by the layer.
    m.box(-0.52, 0, -0.08, 1.04, 1.0, 0.16, P, band=False, keep=True)
    m.box(-0.52, 0.9, 0.08, 1.04, 0.1, 0.035, 'TRANSPORT.portal*0.8', band=False, keep=True)
    for sx in (-1, 1):
        m.prism([(0.08, 0), (0.3, 0), (0.08, 0.7)], sx * 0.52 - 0.04, sx * 0.52 + 0.04, 'TRANSPORT.portal*0.9', 'x', keep=True)
    # The mouth is its own node: the layer stretches the headwall, never the opening.
    mouth = m.node('mouth')
    if not m.far:
        # A dark arch of three panes with a keystone.
        mouth.decal((w0, 0, 0.084), (w1, 0, 0.084), (w1, 0.3, 0.084), (w0, 0.3, 0.084), 'TRANSPORT.tunnel')
        mouth.decal((w0 + 0.05, 0.3, 0.084), (w1 - 0.05, 0.3, 0.084), (w1 - 0.14, 0.4, 0.084), (w0 + 0.14, 0.4, 0.084), 'TRANSPORT.tunnel')
        mouth.decal((w0, 0.3, 0.084), (w0 + 0.05, 0.3, 0.084), (w0 + 0.14, 0.4, 0.084), (w0, 0.4, 0.084), 'TRANSPORT.portal*0.86')
        mouth.decal((w1 - 0.05, 0.3, 0.084), (w1, 0.3, 0.084), (w1, 0.4, 0.084), (w1 - 0.14, 0.4, 0.084), 'TRANSPORT.portal*0.86')
        mouth.decal((-0.04, 0.4, 0.085), (0.04, 0.4, 0.085), (0.05, 0.47, 0.085), (-0.05, 0.47, 0.085), 'TRANSPORT.portal*1.15')
    else:
        mouth.decal((w0, 0, 0.084), (w1, 0, 0.084), (w1, 0.38, 0.084), (w0, 0.38, 0.084), 'TRANSPORT.tunnel')


@model('transport/portalRoad', footprint=(1, 1), kind='prop', overhang=0.07, brief='''
    A road tunnel portal: a headwall across the tile with a wide dark arch, a coping and two wing walls.
    Silhouette: a wall with a mouth.
    Identity: portal stone (TRANSPORT.portal).''')
def portal_road(m):
    _portal(m, False)


@model('transport/portalRail', footprint=(1, 1), kind='prop', overhang=0.07, brief='''
    A railway tunnel portal: the same headwall with a narrower arch for a single track.
    Silhouette: a wall with a tall narrow mouth.
    Identity: portal stone (TRANSPORT.portal).''')
def portal_rail(m):
    _portal(m, True)
