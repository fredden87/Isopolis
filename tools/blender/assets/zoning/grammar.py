"""The building grammar shared by the three zone classes: how a plain massing box becomes a
building of its era.

Era 0, brick (before 1950): load-bearing walls with tall narrow windows in pale frames, a string
course above the ground floor, a projecting cornice, pitched roofs on small buildings and a flat
roof with a water tank on big ones.
Era 1, concrete (1950-1999): horizontal bands of wide windows, stacked balconies, flat roofs with
thin parapets, stair heads, air handlers and antennas.
Era 2, glass (2000 and later): floor-to-ceiling glazing between slim piers, cantilevered roof slabs,
setbacks with roof gardens, solar panels.

Buildings stand on y = 0 (the view puts them on the lot slab). They keep clear of the outer strip
of their tile block, which belongs to the lot dressing (lots.py): one-tile buildings stay within
x +-0.38, z -0.42..0.24; 2 x 2 buildings within +-0.86, z up to 0.62; 3 x 3 within +-1.3, z up to 1.02.
"""
from isokit import facade, kit, paint

FLOOR = 0.17
WALL, WALL2, ROOF, FLAT, TRIM, ACCENT = 'slot.wall', 'slot.wall2', 'slot.roof', 'slot.flat', 'slot.trim', 'slot.accent'
WIN = 'slot.win|slot.glow?'
#: Pale trim. Never pure white: on a roof edge that is the brightest thing in the scene.
STONE = 'MATERIAL.stoneDark'
FRAME = 'MATERIAL.stone'
#: Warm cladding of the glass era, so its homes still read as residential.
TIMBER = 'MATERIAL.woodLight'
STEP = 'MATERIAL.stoneGrey'
GLASS_RAIL = 'MATERIAL.glassLight'

BRICK, CONCRETE, GLASS = 0, 1, 2


def floors_of(h):
    return max(1, round(h / FLOOR))


def body(m, box, era, wall=WALL, sides='nesw', rows=None, cols=None, crown=True, skip=None, frames=True, top=FLAT,
         pitch=None, ground=None, covered=False, tall=False, win=WIN, glazing=None, base=True):
    """A storeyed block with the windows, bands and roof edge of its era. Returns its top height.

    `ground` is the height of a ground floor treated differently (shop fronts, a plinth): windows
    start above it. `tall` marks towers: fewer, larger window units keep them within budget.
    `crown=False` leaves the roof edge plain (another volume stands on top).

    `glazing` is the share of a bay that is glass. Left out, the block is a home: punched windows
    that leave the warm wall in charge (about a third of the wall is glass in every era). Shops and
    offices pass a high value and get the bands and curtain walls of their era.
    `base` adds a darker base course, which reads from far away where sills and mullions do not."""
    x, y, z, w, h, d = box
    m.box(x, y, z, w, h, d, wall, top=top, covered=covered)
    g = ground or 0.0
    wb = (x, y + g, z, w, h - g, d)
    n = rows if rows is not None else floors_of(h - g)
    home = glazing is None
    if base and h > 0.36 and not m.far:
        facade.band(m, box, y, 0.04, wall + '*0.74', out=0.01, sides=sides if len(sides) < 4 else 'nesw', detail=True)
    if tall and home:
        # A tower shaft needs more than a window grid: corner piers in the second wall colour
        # and a band under the roof read from far away.
        pier = WALL2 if wall == WALL else WALL
        for (px, pz) in ((x - 0.015, z - 0.015), (x + w - 0.065, z - 0.015), (x - 0.015, z + d - 0.065), (x + w - 0.065, z + d - 0.065)):
            m.box(px, y, pz, 0.08, h, 0.08, pier, band=False, keep=(w * d > 0.5), detail=(w * d <= 0.5), surface=False)
        facade.band(m, box, y + h - 0.12, 0.07, pier, out=0.02, keep=True, surface=False)
    if era == BRICK:
        p = pitch or (0.25 if tall else 0.2)
        facade.windows(m, wb, sides, rows=n, cols=cols, role=win, fill=0.46, tall=0.58, base=0.24, pitch=p, frame=(STONE if frames and not tall else None), skip=skip)
        if g:
            facade.band(m, box, y + g - 0.02, 0.03, STONE, out=0.014, detail=True)
        if crown and not covered:
            t = facade.cornice(m, box, STONE, out=0.045 if h > 0.5 else 0.03, t=0.04, top=top)
            return facade.parapet(m, (x, y, z, w, t - y, d), wall + '*0.9', h=0.03, t=0.03, top=top, keep=(w * d > 0.3))
    elif era == CONCRETE:
        p = pitch or (0.3 if tall else 0.24)
        facade.windows(m, wb, sides, rows=n, cols=cols, role=win, fill=(0.56 if home else max(0.6, glazing - 0.1)), tall=0.46, base=0.3, pitch=p, skip=skip)
        if g:
            facade.band(m, box, y + g - 0.025, 0.035, TRIM, out=0.018, detail=True)
        if crown and not covered:
            return facade.parapet(m, box, TRIM, h=0.035, t=0.03, top=top, keep=(w * d > 0.3))
    else:
        p = pitch or (0.32 if tall else 0.26)
        if home:
            facade.windows(m, wb, sides, rows=n, cols=cols, role=win, fill=0.6, tall=0.54, base=0.24, pitch=p, skip=skip)
        else:
            facade.windows(m, wb, sides, rows=n, cols=cols, role=win, fill=glazing, tall=0.74, base=0.14, pitch=p, skip=skip)
        if g:
            facade.band(m, box, y + g - 0.02, 0.025, FRAME, out=0.02, detail=True)
        if crown and not covered:
            return facade.cornice(m, box, FRAME, out=0.04, t=0.024, top=top)
    return y + h


def shed(m, box, rise, role=ROOF, axis='x', flip=False, overhang=0.04, wall=WALL):
    """A mono-pitch roof: one plane rising across the block, with the wall carried up under it.
    axis 'x': the ridge line runs along X and the roof rises toward +Z (toward -Z when flipped)."""
    x, y, z, w, h, d = box
    top = y + h
    if axis == 'x':
        lo, hi = (z + d, z) if flip else (z, z + d)
        m.prism([(lo, top), (hi, top), (hi, top + rise)], x, x + w, wall, 'x', surface=False, keep=True)
        s = 1 if hi > lo else -1
        a = (x - overhang, top - 0.004, lo - s * overhang)
        b = (x + w + overhang, top - 0.004, lo - s * overhang)
        c = (x + w + overhang, top + rise + 0.03, hi + s * overhang)
        e = (x - overhang, top + rise + 0.03, hi + s * overhang)
        m.slab(*((b, a, e, c) if s > 0 else (a, b, c, e)), role, 0.022, keep=True)
    else:
        lo, hi = (x + w, x) if flip else (x, x + w)
        m.prism([(lo, top), (hi, top), (hi, top + rise)], z, z + d, wall, 'z', surface=False, keep=True)
        s = 1 if hi > lo else -1
        a = (lo - s * overhang, top - 0.004, z - overhang)
        b = (lo - s * overhang, top - 0.004, z + d + overhang)
        c = (hi + s * overhang, top + rise + 0.03, z + d + overhang)
        e = (hi + s * overhang, top + rise + 0.03, z - overhang)
        m.slab(*((a, b, c, e) if s > 0 else (b, a, e, c)), role, 0.022, keep=True)
    return top + rise + 0.03


def low_hip(m, box, rise=0.14, role=ROOF, overhang=0.05, ridge=None):
    """A low hipped roof with wide eaves over a block (the concrete era's warm roof)."""
    x, y, z, w, h, d = box
    m.hip(x + w / 2, y + h, z + d / 2, w + 2 * overhang, rise, d + 2 * overhang, role, ridge=ridge, keep=True)
    return y + h + rise


def mansard(m, box, rise=0.2, role=ROOF, inset=0.12, dormers=True, win=WIN):
    """A mansard: steep roof faces around a flat top, with dormer windows (brick-era big roofs)."""
    x, y, z, w, h, d = box
    top = y + h
    m.frustum(x + w / 2, top, z + d / 2, w + 0.06, d + 0.06, w - 2 * inset, d - 2 * inset, rise, role, top=FLAT, keep=True)
    if dormers and not m.far:
        lean = (inset + 0.03) / rise
        for side, length in (('s', w), ('n', w), ('e', d), ('w', d)):
            n = max(1, round(length / 0.34))
            for k in range(n):
                u = (k + 0.5) * length / n
                ox, oz, rx, rz, nx, nz, _ = facade._frame((x - 0.03, top, z - 0.03, w + 0.06, rise, d + 0.06), side)
                y0, y1 = top + rise * 0.22, top + rise * 0.72
                p = []
                for (uu, yy) in ((u - 0.05, y0), (u + 0.05, y0), (u + 0.05, y1), (u - 0.05, y1)):
                    back = (yy - top) * lean - 0.006
                    p.append((ox + rx * uu - nx * back, yy, oz + rz * uu - nz * back))
                m.decal(*p, win)
    return top + rise


def hat(m, cx, y, cz, w, d, role=ROOF, lift=0.07, t=0.03, posts=TRIM):
    """A roof slab floating on short posts above a flat roof: the crown of a concrete tower."""
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.boxc(cx + sx * (w / 2 - 0.08), y, cz + sz * (d / 2 - 0.08), 0.05, lift, 0.05, posts, band=False, detail=True, surface=False)
    m.boxc(cx, y, cz, w * 0.5, lift, d * 0.5, posts, band=False, keep=True)
    m.boxc(cx, y + lift, cz, w, t, d, role, top=role, band=False, keep=True)
    return y + lift + t


def stair_tower(m, box, era, wall=WALL2, cap=ROOF):
    """A core that rises above the roof line (stairs and lifts), with a slot of glazing."""
    x, y, z, w, h, d = box
    m.box(x, y, z, w, h, d, wall, top=FLAT, band=False, keep=True)
    facade.windows(m, box, 'ns' if w < d else 'ew', cols=1, role=WIN, fill=0.3, tall=0.5, base=0.3)
    m.box(x - 0.02, y + h, z - 0.02, w + 0.04, 0.025, d + 0.04, cap, band=False, keep=True)
    return y + h + 0.025


def pitched(m, box, era, axis='x', wall=WALL, steep=None, hip=False, flip=False):
    """The roof of a small building: steep gable or hip (brick), low wide-eaved gable or hip
    (concrete), or a mono-pitch roof (glass). `box` is the wall block it sits on."""
    x, y, z, w, h, d = box
    top = y + h
    cx, cz = x + w / 2, z + d / 2
    if era == GLASS:
        return shed(m, box, steep if steep is not None else 0.1, axis=axis, flip=flip, wall=wall)
    rise = steep if steep is not None else (0.2 if era == BRICK else 0.1)
    over = 0.04 if era == BRICK else 0.06
    roof = ROOF
    if hip:
        m.hip(cx, top, cz, w + 2 * over, rise, d + 2 * over, roof, keep=True)
    else:
        m.gable(cx, top, cz, w, rise, d, roof, axis, overhang=over, wall=wall)
    return top + rise


def balconies(m, box, era, side, cols, rows=None, first=1, role=None, width=0.16, depth=0.055):
    """A stack of balconies on one side of a block: `cols` are positions along the wall (0..1).
    Their fronts take the roof colour (concrete) or timber (glass), so they read as warm bands
    instead of disappearing into the wall."""
    role = role or (ROOF if era != GLASS else TIMBER)
    x, y, z, w, h, d = box
    n = rows if rows is not None else floors_of(h)
    length = w if side in 'ns' else d
    rh = h / n
    for r in range(first, n):
        for c in cols:
            u = c * length
            if era == GLASS:
                facade.balcony(m, box, side, u - width / 2, u + width / 2, y + r * rh + 0.01, role, rail=GLASS_RAIL, depth=depth, t=0.014, rail_h=0.04)
            else:
                facade.balcony(m, box, side, u - width / 2, u + width / 2, y + r * rh + 0.01, role, depth=depth)


def fire_escape(m, box, side, u, rows, role='MATERIAL.iron'):
    """Brick-era iron fire escape: landings joined by ladders (near model only)."""
    x, y, z, w, h, d = box
    n = floors_of(h)
    rh = h / n
    with m.detail():
        for r in range(1, min(n, rows + 1)):
            facade.relief(m, box, side, u - 0.07, u + 0.07, y + r * rh + 0.01, y + r * rh + 0.02, 0.045, role, surface=False, band=False)
            facade.relief(m, box, side, u - 0.07, u - 0.06, y + (r - 1) * rh + 0.03, y + r * rh + 0.01, 0.045, role, surface=False, band=False)


def stoop(m, box, side, u, era, door=ACCENT, width=0.08):
    """The entrance of a small building: a door in the accent colour under a little canopy, with
    steps in the brick era. Colour and shadow make it visible where a plain door is not."""
    if era == BRICK:
        facade.door(m, box, side, u, door, width=width, height=0.13, step=STEP, canopy=ROOF)
    elif era == CONCRETE:
        facade.door(m, box, side, u, door, width=width, height=0.13, step=STEP, canopy=ROOF)
    else:
        facade.door(m, box, side, u, door, width=width * 1.2, height=0.14, canopy=TIMBER)


def bay(m, box, side, u, era, wall=WALL, width=0.14, floors=1, depth=0.045):
    """A projecting bay window (brick) or a glazed box (glass); a concrete building gets a
    recessed-looking panel instead."""
    x, y, z, w, h, d = box
    top = y + floors * FLOOR + 0.03
    if era == CONCRETE:
        facade.panel(m, box, side, u - width / 2, u + width / 2, y + 0.04, top - 0.03, WIN)
        return
    role = wall if era == BRICK else TIMBER
    facade.relief(m, box, side, u - width / 2, u + width / 2, y, top, depth, role, band=False, keep=True)
    ox, oz, rx, rz, nx, nz, _ = facade._frame(box, side)
    bx0, bz0 = ox + rx * (u - width / 2) + nx * depth, oz + rz * (u - width / 2) + nz * depth
    bx1, bz1 = ox + rx * (u + width / 2) + nx * depth, oz + rz * (u + width / 2) + nz * depth
    e = 0.004
    for f in range(floors):
        y0, y1 = y + f * FLOOR + 0.05, y + f * FLOOR + 0.135
        m.decal((bx0 + rx * 0.02 + nx * e, y0, bz0 + rz * 0.02 + nz * e), (bx1 - rx * 0.02 + nx * e, y0, bz1 - rz * 0.02 + nz * e),
                (bx1 - rx * 0.02 + nx * e, y1, bz1 - rz * 0.02 + nz * e), (bx0 + rx * 0.02 + nx * e, y1, bz0 + rz * 0.02 + nz * e), WIN)
    facade.relief(m, box, side, u - width / 2 - 0.012, u + width / 2 + 0.012, top, top + 0.018, depth + 0.012, ROOF if era == BRICK else TIMBER, detail=True, surface=False, band=False)


def roofscape(m, era, x, y, z, w, d, seed, cls='r', big=False):
    """What stands on a flat roof: water tank and stair head (brick), air handlers, stair head and
    antenna (concrete), solar panels and a roof garden (glass). (x, z) is the minimum corner."""
    rng = paint.Rng(f'{m.name}:roofscape:{seed}')
    if w < 0.3 or d < 0.3:
        return
    if era == BRICK:
        kit.water_tank(m, x + w * rng.range(0.25, 0.75), y, z + d * rng.range(0.25, 0.5), s=1.0 if not big else 1.25)
        kit.stair_head(m, x + w * 0.12, y, z + d * 0.6, WALL + '*0.9', top=FLAT, w=0.1, d=0.12, h=0.09)
        if big:
            facade.chimney(m, x + w * 0.82, y, z + d * 0.75, 0.16, TRIM, cap=STONE, w=0.08, d=0.08)
    elif era == CONCRETE:
        kit.stair_head(m, x + w * 0.1, y, z + d * 0.12, TRIM, top=FLAT, w=0.13, d=0.16, h=0.1)
        kit.roof_units(m, x + w * 0.35, y, z + d * 0.1, w * 0.6, d * 0.8, seed, n=3 if big else 2)
        if rng.chance(0.6) or big:
            kit.antenna(m, x + w * 0.85, y, z + d * 0.85, 0.34 if big else 0.2)
    else:
        if cls == 'r':
            m.box(x + w * 0.08, y, z + d * 0.5, w * 0.84, 0.02, d * 0.42, 'ZONES.roofGarden', band=False, keep=True)
            for k in range(3):
                kit.shrub(m, x + w * (0.2 + k * 0.3), z + d * 0.72, 1.1, leaf='ZONES.shrub', y=y + 0.03, seed=seed + k)
            kit.solar_rows(m, x + w * 0.1, y, z + d * 0.08, w * 0.8, d * 0.36, rows=2)
        else:
            kit.solar_rows(m, x + w * 0.1, y, z + d * 0.1, w * 0.8, d * 0.5)
            kit.roof_units(m, x + w * 0.1, y, z + d * 0.66, w * 0.8, d * 0.3, seed, n=2)
    if cls == 'c' and big:
        # A lift house with an accent-coloured lid on the big commercial roofs.
        m.box(x + w * 0.62, y, z + d * 0.55, w * 0.26, 0.1, d * 0.3, TRIM, top=ACCENT, band=False, keep=True)


def penthouse(m, era, cx, y, cz, w, d, h=0.16, role=None, mast=0.0):
    """A set-back top storey: a lift house (brick, concrete) or a glazed pavilion (glass)."""
    box = (cx - w / 2, y, cz - d / 2, w, h, d)
    if era == GLASS:
        m.box(*box, TIMBER, top=FLAT, band=False, keep=True)
        facade.windows(m, box, 'nesw', rows=1, role=WIN, fill=0.7, tall=0.6, base=0.2, pitch=0.2)
        m.box(box[0] - 0.04, y + h, box[2] - 0.04, w + 0.08, 0.022, d + 0.08, ROOF, top=ROOF, band=False, keep=True)
    else:
        m.box(*box, role or TRIM, top=FLAT, band=False, keep=True)
        facade.windows(m, box, 'nesw', rows=1, role=WIN, fill=0.5, tall=0.5, base=0.25, pitch=0.2)
    if mast:
        kit.antenna(m, cx, y + h, cz, mast)
    return y + h


def podium(m, box, era, wall=WALL2, shop=False):
    """A wide base under a tower: an arcade of shop windows when `shop`, else a plinth."""
    x, y, z, w, h, d = box
    m.box(x, y, z, w, h, d, wall, top=FLAT)
    if shop:
        for side in 'nesw':
            facade.shopfront(m, box, side, glass=WIN, height=h * 0.62, margin=0.05)
        facade.band(m, box, y + h * 0.7, h * 0.14, TRIM if era != GLASS else FRAME, out=0.02, detail=True)
    else:
        facade.windows(m, box, 'nesw', rows=1, role=WIN, fill=0.7 if era else 0.5, tall=0.5, base=0.3, pitch=0.24)
    if era == BRICK:
        return facade.cornice(m, box, STONE, out=0.025, t=0.03, top=FLAT)
    return facade.parapet(m, box, TRIM if era == CONCRETE else FRAME, h=0.03, t=0.03, top=FLAT)


SIGN = 'slot.sign|slot.sign'
AWNING, STRIPE = 'ZONES.commercial.awning', 'ZONES.commercial.awningStripe'


def shop_base(m, box, era, sides='s', height=0.15, awning=True, sign=True, door_at=None, stripe=True):
    """The ground floor of a shop: display windows, an awning or canopy of its era, and a lit sign
    board above. `box` is the building block; the shop takes its lowest `height`."""
    x, y, z, w, h, d = box
    for side in sides:
        length = w if side in 'ns' else d
        facade.shopfront(m, box, side, glass=WIN, frame=TRIM, height=height, margin=0.04, door_at=door_at)
        if awning:
            if era == BRICK:
                facade.awning(m, box, side, 0.03, length - 0.03, y + height + 0.035, AWNING, stripe=(STRIPE if stripe else None), depth=0.085, drop=0.045)
            elif era == CONCRETE:
                facade.relief(m, box, side, 0.0, length, y + height + 0.01, y + height + 0.03, 0.09, ACCENT, keep=True, band=False)
            else:
                facade.relief(m, box, side, 0.02, length - 0.02, y + height + 0.012, y + height + 0.022, 0.07, FRAME, detail=True, band=False)
        if sign:
            facade.sign(m, box, side, length * 0.18, length * 0.82, y + height + 0.045, y + height + 0.1, SIGN, depth=0.018)


def blade_sign(m, box, side, u, y0, y1, role=SIGN, out=0.05):
    """A vertical sign standing out from a wall (cinemas, hotels, department stores)."""
    ox, oz, rx, rz, nx, nz, _ = facade._frame(box, side)
    cx, cz = ox + rx * u + nx * out / 2, oz + rz * u + nz * out / 2
    w, d = (0.025, out) if side in 'ns' else (out, 0.025)
    m.box(cx - w / 2, y0, cz - d / 2, w, y1 - y0, d, role, band=False, keep=True)


def roof_sign(m, x, y, z, w, role=SIGN, h=0.1, along='x'):
    """A sign board on legs on a roof edge."""
    if along == 'x':
        m.box(x, y + 0.03, z, w, h, 0.02, role, band=False, keep=True)
        for k in range(2):
            m.box(x + 0.03 + k * (w - 0.08), y, z + 0.004, 0.012, 0.03, 0.012, 'MATERIAL.iron', band=False, detail=True)
    else:
        m.box(x, y + 0.03, z, 0.02, h, w, role, band=False, keep=True)
        for k in range(2):
            m.box(x + 0.004, y, z + 0.03 + k * (w - 0.08), 0.012, 0.03, 0.012, 'MATERIAL.iron', band=False, detail=True)


def crown(m, era, cx, y, cz, w, d, accent=ACCENT, mast=0.5):
    """The top of a tall building: a stepped crown and spire (brick), a plant floor with a mast
    (concrete), or a tapered glass cap (glass). Returns the top height."""
    if era == BRICK:
        m.boxc(cx, y, cz, w * 0.78, 0.14, d * 0.78, WALL2, top=FLAT, band=False, keep=True)
        m.boxc(cx, y + 0.14, cz, w * 0.52, 0.14, d * 0.52, WALL, top=FLAT, band=False, keep=True)
        m.hip(cx, y + 0.28, cz, w * 0.52, 0.3, d * 0.52, accent, ridge=0, keep=True)
        kit.antenna(m, cx, y + 0.58, cz, mast)
        return y + 0.58 + mast
    if era == CONCRETE:
        # A plant floor under a roof slab in the accent colour: the teal or blue lid that marks
        # the commercial towers from far away.
        m.boxc(cx, y, cz, w * 0.6, 0.16, d * 0.6, TRIM, top=FLAT, band=False, keep=True)
        m.boxc(cx, y + 0.16, cz, w * 0.72, 0.035, d * 0.72, accent, top=accent, band=False, keep=True)
        kit.antenna(m, cx + w * 0.2, y + 0.19, cz, mast)
        kit.dish(m, cx - w * 0.18, y + 0.19, cz + d * 0.1, 0.07, turn=1)
        return y + 0.19 + mast
    m.frustum(cx, y, cz, w * 0.9, d * 0.9, w * 0.5, d * 0.5, 0.3, WALL, top=accent, keep=True)
    m.boxc(cx, y + 0.3, cz, w * 0.56, 0.03, d * 0.56, accent, top=accent, band=False, keep=True)
    m.cyl(cx, y + 0.3, cz, 0.03, mast, FRAME, segs=5, rtop=0.01, keep=True)
    m.boxc(cx, y + 0.3 + mast, cz, 0.04, 0.04, 0.04, kit.RED_LIGHT, band=False, detail=True)
    return y + 0.3 + mast


def timber(m, box, side, u0=0.0, u1=None, y0=None, y1=None):
    """Timber cladding on part of a wall (glass era). It lies under the windows, which stay glass."""
    x, y, z, w, h, d = box
    length = w if side in 'ns' else d
    facade.panel(m, box, side, u0, length if u1 is None else u1, y if y0 is None else y0, y + h if y1 is None else y1, TIMBER, lift=0.002)


def bay_stack(m, box, side, u, era, width=0.32, y0=None, rows=None, depth=0.035):
    """A vertical stack two windows wide standing out of a tower wall, from `y0` to the top:
    a pier bay in the second wall colour (brick), a stack of roof-coloured balconies (concrete) or
    a timber-clad bay with ribbon windows (glass). It breaks the window grid where it matters:
    one bold stripe per side instead of many small details."""
    x, y, z, w, h, d = box
    lo = y + FLOOR * 1.4 if y0 is None else y0
    n = rows if rows is not None else max(2, floors_of(y + h - lo))
    if era == CONCRETE and n <= 5:
        length = w if side in 'ns' else d
        balconies(m, (x, lo, z, w, y + h - lo, d), era, side, [u / length], rows=n, first=0, width=width, depth=0.07)
        return
    # On a tower the concrete stack is one projecting bay in the roof colour with a dark loggia
    # opening per floor: the same stripe from far away for a fraction of the triangles.
    role = WALL2 if era == BRICK else ROOF if era == CONCRETE else TIMBER
    if era == CONCRETE:
        depth = 0.06
    part = facade.relief(m, box, side, u - width / 2, u + width / 2, lo, y + h, depth, role, keep=True, band=False)
    if part is None:
        return
    ox, oz, rx, rz, nx, nz, _ = facade._frame(box, side)
    xa, za = ox + rx * (u - width / 2), oz + rz * (u - width / 2)
    xb, zb = ox + rx * (u + width / 2) + nx * depth, oz + rz * (u + width / 2) + nz * depth
    bay = (min(xa, xb), lo, min(za, zb), abs(xb - xa), y + h - lo, abs(zb - za))
    if m.far:
        # From far away the bay is a stripe with one strip of glass.
        length = bay[3] if side in 'ns' else bay[5]
        facade.panel(m, bay, side, length * 0.25, length * 0.75, lo + 0.06, y + h - 0.08, WIN)
    elif era == BRICK:
        facade.windows(m, bay, side, rows=n, cols=2, role=WIN, fill=0.5, tall=0.58, base=0.24)
    elif era == CONCRETE:
        facade.windows(m, bay, side, rows=n, cols=1, role=WIN, fill=0.8, tall=0.42, base=0.46)
    else:
        facade.windows(m, bay, side, rows=n, cols=1, role=WIN, fill=0.84, tall=0.5, base=0.28)


def entrance(m, box, side, u, era, width=0.26, height=0.2, depth=0.16, role=None):
    """The front door of a big building, drawn larger than life so it survives the zoom: glazed
    doors under a deep canopy on two posts, in the accent colour."""
    x, y, z, w, h, d = box
    role = role or ACCENT
    facade.panel(m, box, side, u - width / 2, u + width / 2, y, y + height, 'MATERIAL.glassDark|slot.glow', lift=0.006)
    facade.relief(m, box, side, u - width * 0.75, u + width * 0.75, y + height + 0.01, y + height + 0.045, depth, role, keep=True, band=False)
    ox, oz, rx, rz, nx, nz, _ = facade._frame(box, side)
    for s in (-1, 1):
        px, pz = ox + rx * (u + s * width * 0.66) + nx * (depth - 0.02), oz + rz * (u + s * width * 0.66) + nz * (depth - 0.02)
        m.box(px - 0.012, y, pz - 0.012, 0.024, height + 0.01, 0.024, STONE, band=False, detail=True, surface=False)
    facade.relief(m, box, side, u - width * 0.6, u + width * 0.6, y, y + 0.018, depth * 0.8, STEP, detail=True, surface=False, band=False)
