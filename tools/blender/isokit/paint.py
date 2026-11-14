"""Roles, the seeded random source and the preview colours.

A role is a string and is used as the Blender material name. Its grammar (shared with
`src/core/render/assets.ts`, which resolves it when geometry is built):

    role   = colour [ "*" factor ] [ "|" colour [ "?" | "!" ] ]
    colour = "slot." name            filled in by the view (wall, roof, win, body, ...)
           | GROUP "." path          a palette role, e.g. MATERIAL.brick or SERVICES.police.wall

The part before "|" is the day colour, optionally multiplied by a factor. The part after "|"
is the night glow:  plain = glows while the building is switched on,
                    "?"   = a window: glows when its random value is below the lit fraction,
                    "!"   = always glows (beacons).
Assets never contain colour values, only these names.
"""
import hashlib
import json
import os

#: Slot names a view may fill in (must match KNOWN_SLOTS in src/core/render/assets.ts).
KNOWN_SLOTS = (
    'wall', 'wall2', 'roof', 'flat', 'trim', 'accent', 'win', 'glow', 'lot', 'sign',
    'body', 'leaf', 'trunk', 'ground', 'light',
)


class Rng:
    """Deterministic random numbers from a string seed (no global state, same on every machine)."""

    def __init__(self, seed):
        self.state = int.from_bytes(hashlib.sha256(str(seed).encode()).digest()[:8], 'little') or 1

    def next(self):
        # xorshift64*
        x = self.state
        x ^= (x >> 12)
        x ^= (x << 25) & 0xFFFFFFFFFFFFFFFF
        x ^= (x >> 27)
        self.state = x
        return (x * 0x2545F4914F6CDD1D) & 0xFFFFFFFFFFFFFFFF

    def unit(self):
        return (self.next() >> 11) / float(1 << 53)

    def byte(self):
        return 1 + int(self.unit() * 254.999)

    def range(self, lo, hi):
        return lo + (hi - lo) * self.unit()

    def pick(self, items):
        return items[int(self.unit() * len(items)) % len(items)]

    def chance(self, p):
        return self.unit() < p


class RoleTable:
    """Role names in the order they were first used; the index is the `_ROLE` byte."""

    def __init__(self):
        self.names = []
        self._index = {}

    def index(self, name):
        i = self._index.get(name)
        if i is None:
            parse_role(name)
            i = len(self.names)
            if i > 255:
                raise ValueError('More than 256 roles in one model')
            self.names.append(name)
            self._index[name] = i
        return i


def parse_role(name):
    """Splits a role into (colour, factor, glow, mode). Raises ValueError on a malformed role."""
    body, _, glow = name.partition('|')
    mode = ''
    if glow and glow[-1] in '?!':
        mode = glow[-1]
        glow = glow[:-1]
    colour, _, factor = body.partition('*')
    f = float(factor) if factor else 1.0
    for ref in (colour, glow):
        if not ref:
            continue
        if ref.startswith('slot.'):
            if ref[5:] not in KNOWN_SLOTS:
                raise ValueError(f'Unknown slot in role "{name}"')
        elif '.' not in ref or not ref[0].isupper():
            raise ValueError(f'Malformed role "{name}"')
    if not colour:
        raise ValueError(f'Role without a colour: "{name}"')
    return colour, f, glow, mode


_palette = None


def palette():
    """The palette exported by scripts/export-palette.ts (tools/blender/palette.json)."""
    global _palette
    if _palette is None:
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'palette.json')
        with open(path, encoding='utf8') as f:
            _palette = json.load(f)
    return _palette


def lookup(path):
    """Colour (0xRRGGBB) of a palette path such as MATERIAL.brick or NATURE.flowers.1, or None."""
    node = palette()
    for key in path.split('.'):
        if isinstance(node, list):
            if not key.isdigit() or int(key) >= len(node):
                return None
            node = node[int(key)]
        elif isinstance(node, dict) and key in node:
            node = node[key]
        else:
            return None
    return node if isinstance(node, int) else None


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb(hexv, factor=1.0):
    """Linear RGB of an sRGB hex colour, multiplied in sRGB like GeoBuilder's shade()."""
    out = []
    for shift in (16, 8, 0):
        v = min(255, max(0, round(((hexv >> shift) & 255) * factor)))
        out.append(srgb_to_linear(v / 255))
    return out


def preview_colour(role, slots):
    """(day linear rgb, glow linear rgb or None, mode) of a role for the contact sheets."""
    colour, factor, glow, mode = parse_role(role)

    def resolve(ref):
        if ref.startswith('slot.'):
            ref = slots.get(ref[5:], 'MATERIAL.concrete')
            if isinstance(ref, int):
                return ref
        v = lookup(ref)
        return 0xFF00FF if v is None else v

    day = rgb(resolve(colour), factor)
    g = None
    if glow:
        gv = resolve(glow)
        g = rgb(gv) if gv else None
    return day, g, mode
