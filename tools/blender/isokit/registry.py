"""The list of generators. Filled while the modules under tools/blender/assets are imported."""
import inspect
import os

#: Triangle budgets by kind: (lod0, lod1). Mirrored in scripts/check-assets.ts.
KINDS = ('zone12', 'zone34', 'zone5', 'landmark', 'hero', 'tree', 'car', 'vehicle', 'craft', 'prop', 'site', 'lot', 'actor', 'reference')

REGISTRY = {}


class Entry:
    def __init__(self, name, footprint, kind, fn, brief, slots, source, overhang, args, below=0.0):
        self.below = below
        self.name = name
        self.footprint = footprint
        self.kind = kind
        self.fn = fn
        self.brief = ' '.join((brief or '').split())
        self.slots = slots or {}
        self.source = source
        self.overhang = overhang
        self.args = args


def register(name, footprint, kind, fn, brief='', slots=None, overhang=0.0, args=None, source=None, below=0.0):
    """Registers a generator. `args` are extra keyword arguments passed to fn(m, **args).

    `overhang` is how far the model may reach past its footprint (piers, eaves over the street)
    and `below` how far under the ground (piles standing in water); both default to 0."""
    if kind not in KINDS:
        raise ValueError(f'{name}: unknown kind {kind}')
    if name in REGISTRY:
        raise ValueError(f'{name}: registered twice')
    if '/' not in name:
        raise ValueError(f'{name}: the name must be <slice>/<file>')
    if source is None:
        source = inspect.getsourcefile(fn)
    REGISTRY[name] = Entry(name, footprint, kind, fn, brief, slots, os.path.abspath(source), overhang, args or {}, below)


def model(name, footprint, kind, brief='', slots=None, overhang=0.0, below=0.0):
    """Decorator form of register()."""

    def wrap(fn):
        register(name, footprint, kind, fn, brief, slots, overhang, below=below)
        return fn

    return wrap
