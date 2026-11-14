"""Blender side of `npm run assets:build`.

    blender -b --python-exit-code 1 -P tools/blender/build.py -- [options]

Options:
    --root DIR        repository root (default: two levels above this file)
    --only PREFIX     build only models whose name starts with PREFIX (may be repeated)
    --shard K/N       build every N-th model starting at K (the driver runs N Blender processes)
    --sheets DIR      also render a contact-sheet strip per model into DIR
    --list            print the registered models as JSON and exit
    --force           rebuild files whose stored hash already matches the sources

Imports every module under tools/blender/assets/<slice>/ and builds the registered generators
twice (lod0 and lod1) into src/features/<slice>/render/models/<file>.glb.
"""
import glob
import hashlib
import importlib
import json
import os
import struct
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True

from isokit import Model, REGISTRY  # noqa: E402
from isokit import bake, export, preview  # noqa: E402


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'root': os.path.dirname(os.path.dirname(HERE)), 'only': [], 'shard': (0, 1), 'sheets': None, 'list': False, 'force': False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--root':
            opts['root'] = argv[i + 1]
            i += 1
        elif a == '--only':
            opts['only'].append(argv[i + 1])
            i += 1
        elif a == '--shard':
            k, n = argv[i + 1].split('/')
            opts['shard'] = (int(k), int(n))
            i += 1
        elif a == '--sheets':
            opts['sheets'] = argv[i + 1]
            i += 1
        elif a == '--list':
            opts['list'] = True
        elif a == '--force':
            opts['force'] = True
        else:
            raise SystemExit(f'Unknown option {a}')
        i += 1
    return opts


def load_generators():
    """Imports assets/<slice>/<module>.py in sorted order."""
    for path in sorted(glob.glob(os.path.join(HERE, 'assets', '*', '*.py'))):
        rel = os.path.relpath(path, HERE)[:-3].replace(os.sep, '.')
        if rel.endswith('__init__'):
            continue
        importlib.import_module(rel)


def _digest(files):
    h = hashlib.sha256()
    for path in files:
        rel = os.path.relpath(path, HERE).replace(os.sep, '/')
        with open(path, 'rb') as f:
            data = f.read().replace(b'\r\n', b'\n')
        h.update(rel.encode('utf8') + b'\n')
        h.update(str(len(data)).encode('ascii') + b'\n')
        h.update(data)
    return h.hexdigest()[:16]


_hash_cache = {}


def source_hash(entry):
    """Hash of everything a built file depends on: isokit, build.py and the generator's slice
    folder. scripts/check-assets.ts computes the same value; a mismatch means the file is stale."""
    folder = os.path.dirname(entry.source)
    if folder not in _hash_cache:
        files = sorted(glob.glob(os.path.join(HERE, 'isokit', '*.py'))) + [os.path.join(HERE, 'build.py')] + sorted(glob.glob(os.path.join(folder, '*.py')))
        _hash_cache[folder] = _digest(files)
    return _hash_cache[folder]


def stored_hash(path):
    try:
        with open(path, 'rb') as f:
            head = f.read(20)
            length = struct.unpack('<I', head[12:16])[0]
            return json.loads(f.read(length)).get('extras', {}).get('hash')
    except (OSError, ValueError, struct.error):
        return None


def out_path(root, name):
    slice_name, file_name = name.split('/', 1)
    if slice_name == 'core':
        return os.path.join(root, 'src', 'core', 'render', 'models', file_name + '.glb')
    return os.path.join(root, 'src', 'features', slice_name, 'render', 'models', file_name + '.glb')


def build_levels(entry):
    lod0 = Model(entry.name, entry.footprint, 0)
    lod1 = Model(entry.name, entry.footprint, 1)
    lod1.roles = lod0.roles
    for m in (lod0, lod1):
        m.overhang = entry.overhang
        m.below = entry.below
        m.preview_slots = dict(entry.slots)
        entry.fn(m, **entry.args)
        for child in m.nodes.values():
            child.preview_slots = m.preview_slots
    return lod0, lod1


def main():
    opts = parse_args()
    load_generators()
    names = sorted(REGISTRY)
    if opts['only']:
        names = [n for n in names if any(n.startswith(p) for p in opts['only'])]
    if opts['list']:
        print('ISOKIT-LIST ' + json.dumps([{'name': n, 'kind': REGISTRY[n].kind, 'footprint': REGISTRY[n].footprint, 'brief': REGISTRY[n].brief} for n in names]))
        return
    k, n = opts['shard']
    names = [name for i, name in enumerate(names) if i % n == k]
    failed = []
    for name in names:
        entry = REGISTRY[name]
        path = out_path(opts['root'], name)
        digest = source_hash(entry)
        fresh = os.path.exists(path) and stored_hash(path) == digest
        if fresh and not opts['force'] and not opts['sheets']:
            continue
        t0 = time.time()
        try:
            bake.reset_scene()
            bake.add_ground(max(entry.footprint))
            lod0, lod1 = build_levels(entry)
            if not fresh or opts['force']:
                os.makedirs(os.path.dirname(path), exist_ok=True)
                tris = export.write_glb(path, name, [lod0, lod1], entry.kind, digest)
                print(f'ISOKIT-BUILT {name} lod0={tris[0]} lod1={tris[1]} bytes={os.path.getsize(path)} {time.time() - t0:.2f}s')
            if opts['sheets']:
                os.makedirs(opts['sheets'], exist_ok=True)
                bake.build_object(lod0, 'sheet-solid')
                occ = bake.calibrate(lod0, bake.bake_occlusion(bake.build_object(lod0, 'sheet-bake', inset=True)))
                # A bake leaves Cycles in a state that renders the world black: start a clean scene.
                bake.reset_scene()
                preview.render_strip(lod0, occ, os.path.join(opts['sheets'], name.replace('/', '__')))
                print(f'ISOKIT-SHEET {name}')
        except Exception:  # noqa: BLE001 - report and continue with the other models
            traceback.print_exc()
            failed.append(name)
            print(f'ISOKIT-FAILED {name}')
    if failed:
        raise SystemExit(f'{len(failed)} model(s) failed: {", ".join(failed)}')


main()
