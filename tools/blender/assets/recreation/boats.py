"""The boats moored at the marina (plan step 4.3). A boat is built around its origin with the bow
toward +Z; its waterline is y = 0 and the hull reaches a little below it.
"""
from isokit import register

B = 'PARKS.boat.'


def boat(m, k):
    hull_role = f'PARKS.boat.hulls.{k % 3}'
    L, W = 0.42, 0.13
    hull = [(-W / 2, -0.02, -L / 2), (W / 2, -0.02, -L / 2), (W / 2, -0.02, L * 0.25), (0, -0.02, L / 2), (-W / 2, -0.02, L * 0.25),
            (-W / 2 - 0.01, 0.05, -L / 2), (W / 2 + 0.01, 0.05, -L / 2), (W / 2 + 0.01, 0.05, L * 0.25), (0, 0.05, L / 2 + 0.02), (-W / 2 - 0.01, 0.05, L * 0.25)]
    faces = [(0, 1, 2, 3, 4), (5, 6, 7, 8, 9)] + [(i, (i + 1) % 5, 5 + (i + 1) % 5, 5 + i) for i in range(5)]
    with m.group():
        m.solid(hull, faces, hull_role, roles=[hull_role, B + 'deck'] + [hull_role] * 5, keep=True)
        m.box(-0.04, 0.05, -0.12, 0.08, 0.05, 0.12, B + 'cabin|PARKS.boat.cabinGlow', band=False, keep=True)
        if k % 2 == 0:
            m.box(-0.006, 0.05, 0.014, 0.012, 0.5, 0.012, B + 'mast', band=False, keep=True)
            m.slab((0, 0.1, 0.03), (0, 0.1, -0.17), (0, 0.53, 0.03), (0, 0.53, 0.031), B + 'sail', 0.006, under=B + 'sail', keep=True)
            m.slab((0, 0.12, 0.05), (0, 0.42, 0.05), (0, 0.12, 0.18), (0, 0.12, 0.181), B + 'jib', 0.006, under=B + 'jib', detail=True)
        else:
            m.box(-0.035, 0.1, -0.07, 0.07, 0.06, 0.1, 'MATERIAL.white', band=False, keep=True)
            m.box(-0.036, 0.12, -0.02, 0.072, 0.025, 0.052, 'MATERIAL.glassDark', band=False, detail=True)


WHAT = ('A white sailing yacht with mainsail and jib.', 'A blue motor launch with a wheelhouse.', 'A red sailing dinghy.')
for _k in range(3):
    register(f'recreation/boat_{_k}', (1, 1), 'craft', boat, below=0.03,
             brief=f'{WHAT[_k]} Silhouette: a small pointed hull with a sail or a cabin. Identity: its hull colour (PARKS.boat.hulls.{_k}).', args={'k': _k}, source=__file__)
