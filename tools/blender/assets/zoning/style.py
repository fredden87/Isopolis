"""Preview colours of zone buildings: what `styleOf` in src/features/zoning/render/palette.ts
picks for the middle wealth tier. Only the contact sheets use this; in the game the view fills the
slots, so tier, era, condition and the lit share never need another mesh."""
from isokit import paint


def _shade(c, f):
    return (min(255, round(((c >> 16) & 255) * f)) << 16) | (min(255, round(((c >> 8) & 255) * f)) << 8) | min(255, round((c & 255) * f))


def _mix(a, b, t):
    r = round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t)
    g = round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t)
    bl = round((a & 255) * (1 - t) + (b & 255) * t)
    return (r << 16) | (g << 8) | bl


def slots(cls, stage, shape, era):
    """Slot colours (ints) of a zone building of the middle tier."""
    z = paint.palette()['ZONES']
    v = shape & 3
    sign = 0
    if cls == 'r':
        r = z['residential']
        wall, wall2, roof = r['walls'][era][v], r['walls'][era][(v + 2) & 3], r['roofs'][era][v]
        accent, win, glow = r['accents'][v], (r['windowGlass'] if era == 2 else r['window']), r['glow']
    elif cls == 'c':
        c = z['commercial']
        wall, wall2 = c['walls'][era][v], c['walls'][era][(v + 1) & 3]
        roof = c['roofGlass'] if era == 2 else c['roof']
        accent, win = c['accents'][v], c['windows'][era]
        glow = c['glowOld'] if era == 0 else c['glow']
        sign = c['signs'][(v + stage) & 3]
    else:
        i = z['industrial']
        wall, wall2, roof = i['walls'][v], i['walls'][(v + 1) & 3], i['roofs'][v]
        accent, win, glow = i['accents'][(v + era) & 3], i['window'], i['glow']
    return {
        'wall': wall, 'wall2': wall2, 'roof': roof, 'flat': _shade(_mix(roof, z['flatMix'], 0.55), 1.05),
        'trim': _shade(wall, 0.72), 'accent': accent, 'win': win, 'glow': glow, 'lot': z['lots'][cls][1], 'sign': sign,
    }
