"""Facade grammar: the human-scale parts that tell the eye how big a building is.

Everything here works on a wall given as a box (x, y, z, w, h, d: minimum corner and size, the
same arguments as Model.box) and a side letter: 'n' is -Z, 's' is +Z, 'e' is +X, 'w' is -X.

Windows are decals: flat quads just in front of the wall, each with its own random value, so the
game lights them one by one at night exactly like the procedural window grids. In lod1 a row of
windows becomes one band (one quad instead of many), which keeps the rhythm of the floors.
Depth comes from real geometry around them: pilasters, string courses, cornices, bays, balconies.
"""
import math

WIN = 'slot.win|slot.glow?'
E = 0.004


def _frame(box, side):
    """Origin, right vector and outward normal of a wall, plus its width.

    Returns (ox, oz, rx, rz, nx, nz, width) so that a point u along the wall is
    (ox + rx * u, oz + rz * u) and `right x up` points outward."""
    x, _, z, w, _, d = box
    if side == 's':
        return x, z + d, 1, 0, 0, 1, w
    if side == 'n':
        return x + w, z, -1, 0, 0, -1, w
    if side == 'e':
        return x + w, z + d, 0, -1, 1, 0, d
    if side == 'w':
        return x, z, 0, 1, -1, 0, d
    raise ValueError(f'Unknown side {side}')


def panel(m, box, side, u0, u1, y0, y1, role, lift=E, var=None, detail=False):
    """A decal on a wall from u0..u1 along it and y0..y1 up (absolute heights)."""
    ox, oz, rx, rz, nx, nz, _ = _frame(box, side)
    ax, az = ox + rx * u0 + nx * lift, oz + rz * u0 + nz * lift
    bx, bz = ox + rx * u1 + nx * lift, oz + rz * u1 + nz * lift
    m.decal((ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az), role, var=var, detail=detail)


def relief(m, box, side, u0, u1, y0, y1, depth, role, **kw):
    """A box standing out of a wall by `depth` (pilaster, sill band, sign board, bay)."""
    ox, oz, rx, rz, nx, nz, _ = _frame(box, side)
    xa, za = ox + rx * u0, oz + rz * u0
    xb, zb = ox + rx * u1 + nx * depth, oz + rz * u1 + nz * depth
    return m.box(min(xa, xb), y0, min(za, zb), abs(xb - xa), y1 - y0, abs(zb - za), role, **kw)


def windows(m, box, sides='nesw', rows=None, cols=None, role=WIN, fill=0.56, tall=0.5, base=0.28, floor=0.17, pitch=0.2,
            margin=0.0, frame=None, skip=None, first=0, last=None, mullion=False):
    """A grid of windows on the given sides of a box.

    rows / cols default to the box size divided by `floor` / `pitch`. A window fills `fill` of its
    column and `tall` of its floor and starts `base` of a floor above the floor line.
    `frame` is a role for a slightly larger quad behind each window (lod0 only).
    `skip(side, row, col)` leaves a window out; `first` / `last` limit the rows.
    """
    x, y, z, w, h, d = box
    n_rows = rows if rows is not None else max(1, round(h / floor))
    rh = h / n_rows
    last = n_rows if last is None else last
    for side in sides:
        _, _, _, _, _, _, width = _frame(box, side)
        usable = width - 2 * margin
        n_cols = cols if cols is not None else max(1, round(usable / pitch))
        if isinstance(n_cols, dict):
            n_cols = n_cols.get(side, 1)
        cw = usable / n_cols
        for r in range(first, last):
            y0 = y + r * rh + rh * base
            y1 = y0 + rh * tall
            if m.far:
                # One band per floor keeps the storeys readable from far away.
                cells = [c for c in range(n_cols) if not (skip and skip(side, r, c))]
                if cells:
                    panel(m, box, side, margin + min(cells) * cw + cw * (1 - fill) / 2, margin + (max(cells) + 1) * cw - cw * (1 - fill) / 2, y0, y1, role)
                continue
            for c in range(n_cols):
                if skip and skip(side, r, c):
                    continue
                u0 = margin + c * cw + cw * (1 - fill) / 2
                u1 = u0 + cw * fill
                if frame:
                    t = min(0.012, cw * 0.08)
                    panel(m, box, side, u0 - t, u1 + t, y0 - t, y1 + t, frame, lift=E * 0.5, detail=True)
                if mullion and u1 - u0 > 0.07:
                    mid = (u0 + u1) / 2
                    var = m.rng.byte()
                    panel(m, box, side, u0, mid - 0.004, y0, y1, role, var=var)
                    panel(m, box, side, mid + 0.004, u1, y0, y1, role, var=var)
                else:
                    panel(m, box, side, u0, u1, y0, y1, role)


def door(m, box, side, u, role='slot.trim', width=0.07, height=0.13, step=None, canopy=None, glow=None):
    """A door centred at u along a wall, optionally with a step and a small canopy."""
    y = box[1]
    panel(m, box, side, u - width / 2, u + width / 2, y, y + height, role)
    if glow:
        panel(m, box, side, u - width / 2 + 0.012, u + width / 2 - 0.012, y + height * 0.62, y + height * 0.9, glow, lift=E * 1.5, detail=True)
    if step:
        relief(m, box, side, u - width * 0.8, u + width * 0.8, y, y + 0.018, 0.05, step, detail=True, surface=False)
    if canopy:
        relief(m, box, side, u - width * 0.9, u + width * 0.9, y + height + 0.01, y + height + 0.03, 0.06, canopy, detail=True)


def band(m, box, y0, t, role, out=0.012, sides='nesw', **kw):
    """A string course: a thin band standing out of the walls at height y0 (absolute)."""
    x, _, z, w, _, d = box
    if sides == 'nesw':
        return m.ring(x - out, y0, z - out, w + 2 * out, t, d + 2 * out, out + 0.004, role, **kw)
    for side in sides:
        _, _, _, _, _, _, width = _frame(box, side)
        relief(m, box, side, 0, width, y0, y0 + t, out, role, **kw)
    return None


def cornice(m, box, role, out=0.025, t=0.03, top=None):
    """A slab on top of a box that overhangs its walls. Returns the new top height."""
    x, y, z, w, h, d = box
    m.box(x - out, y + h, z - out, w + 2 * out, t, d + 2 * out, role, top=top or role, band=False, keep=True)
    return y + h + t


def parapet(m, box, role, h=0.04, t=0.03, top=None, inset=0.0, keep=True):
    """A low wall around the top of a flat-roofed box. Returns the top height of the parapet.
    With keep=False the far model does without it (small buildings)."""
    x, y, z, w, hh, d = box
    m.ring(x + inset, y + hh, z + inset, w - 2 * inset, h, d - 2 * inset, t, role, top=top, keep=keep, detail=not keep, surface=False)
    return y + hh + h


def pilasters(m, box, side, count, role, depth=0.012, width=0.03, y0=None, y1=None, ends=True):
    """Vertical strips dividing a wall into `count` bays."""
    _, y, _, _, h, _ = box
    _, _, _, _, _, _, total = _frame(box, side)
    lo = y if y0 is None else y0
    hi = y + h if y1 is None else y1
    for k in range(count + 1):
        if not ends and k in (0, count):
            continue
        u = total * k / count
        u0 = max(0.0, min(total - width, u - width / 2))
        relief(m, box, side, u0, u0 + width, lo, hi, depth, role, detail=True, surface=False, band=False)


def balcony(m, box, side, u0, u1, y, role, rail=None, depth=0.06, t=0.014, rail_h=0.045):
    """A balcony slab with a solid front."""
    relief(m, box, side, u0, u1, y, y + t, depth, role, detail=True, surface=False)
    ox, oz, rx, rz, nx, nz, _ = _frame(box, side)
    xa, za = ox + rx * u0 + nx * (depth - 0.01), oz + rz * u0 + nz * (depth - 0.01)
    xb, zb = ox + rx * u1 + nx * depth, oz + rz * u1 + nz * depth
    m.box(min(xa, xb), y + t, min(za, zb), abs(xb - xa), rail_h, abs(zb - za), rail or role, detail=True, surface=False, band=False)


def awning(m, box, side, u0, u1, y, role, stripe=None, depth=0.09, drop=0.05, stripes=None):
    """A sloped shop awning. With `stripe` the canvas alternates between the two roles."""
    ox, oz, rx, rz, nx, nz, _ = _frame(box, side)
    n = 1 if (stripe is None or m.far) else (stripes or max(2, round((u1 - u0) / 0.07)))
    du = (u1 - u0) / n
    for k in range(n):
        a = u0 + k * du
        b = a + du
        r = role if k % 2 == 0 else stripe
        p0 = (ox + rx * a, y, oz + rz * a)
        p1 = (ox + rx * b, y, oz + rz * b)
        p2 = (ox + rx * b + nx * depth, y - drop, oz + rz * b + nz * depth)
        p3 = (ox + rx * a + nx * depth, y - drop, oz + rz * a + nz * depth)
        m.slab(p3, p2, p1, p0, r, 0.008, surface=(None if k == 0 else False), keep=True)


def shopfront(m, box, side, glass='slot.win|slot.glow?', frame='slot.trim', height=0.13, bays=None, margin=0.03, door_at=None, sill=0.02):
    """Large display windows along the ground floor of a wall, with an optional door bay."""
    _, y, _, _, _, _ = box
    _, _, _, _, _, _, total = _frame(box, side)
    n = bays or max(1, round((total - 2 * margin) / 0.2))
    bw = (total - 2 * margin) / n
    if m.far:
        panel(m, box, side, margin, total - margin, y + sill, y + height, glass)
        return
    for k in range(n):
        u0 = margin + k * bw + 0.012
        u1 = margin + (k + 1) * bw - 0.012
        if door_at is not None and k == door_at:
            panel(m, box, side, u0 + bw * 0.15, u1 - bw * 0.15, y, y + height, frame)
            panel(m, box, side, u0 + bw * 0.22, u1 - bw * 0.22, y + 0.02, y + height - 0.015, glass, lift=E * 1.6)
        else:
            panel(m, box, side, u0, u1, y + sill, y + height, glass)


def sign(m, box, side, u0, u1, y0, y1, role, depth=0.02):
    """A sign board that glows at night (role should carry a glow)."""
    relief(m, box, side, u0, u1, y0, y1, depth, role, keep=True, band=False)


def chimney(m, x, y, z, h, role, cap=None, w=0.07, d=0.07, anchor=None):
    """A brick chimney with an optional cap; `anchor` names the smoke point at its top."""
    m.boxc(x, y, z, w, h, d, role, keep=True, band=False)
    top = y + h
    if cap:
        m.boxc(x, top, z, w + 0.02, 0.018, d + 0.02, cap, detail=True, surface=False)
        top += 0.018
    if anchor:
        m.anchor(anchor, x, top, z)
    return top


def dormer(m, cx, y, cz, w, h, d, wall, roof, side='s', win=WIN):
    """A small gabled window house on a roof slope, looking out to `side`."""
    turn = {'s': 0, 'e': 1, 'n': 2, 'w': 3}[side]
    with m.at(cx, y, cz, turn=turn):
        m.boxc(0, 0, 0, w, h, d, wall, band=False, covered=True, detail=True)
        m.gable(0, h, 0, w, w * 0.45, d, roof, 'z', overhang=0.012, wall=wall, thick=0.01, detail=True)
        if not m.far:
            m.decal((-w * 0.3, h * 0.25, d / 2 + E), (w * 0.3, h * 0.25, d / 2 + E), (w * 0.3, h * 0.85, d / 2 + E), (-w * 0.3, h * 0.85, d / 2 + E), win)


def stairs(m, x, y, z, w, d, h, role, steps=3, side='s'):
    """A flight of steps rising away from `side` (a stoop). Occupies w x d, reaching height h."""
    turn = {'s': 0, 'e': 1, 'n': 2, 'w': 3}[side]
    with m.at(x, y, z, turn=turn):
        if m.far:
            m.box(-w / 2, 0, -d / 2, w, h * 0.6, d, role, band=False, surface=False)
            return
        for k in range(steps):
            hh = h * (k + 1) / steps
            dd = d / steps
            m.box(-w / 2, 0, d / 2 - (k + 1) * dd, w, hh, dd, role, band=False, surface=False, keep=True)


def polygon_points(cx, cz, r, n, phase=0.0):
    return [(cx + math.cos((k + phase) / n * math.tau) * r, cz - math.sin((k + phase) / n * math.tau) * r) for k in range(n)]
