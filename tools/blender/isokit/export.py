"""Writes a model to the asset contract (docs/BLENDER_ASSETS_PLAN.md): one small .glb.

The file is plain glTF 2.0 with KHR_mesh_quantization, written by hand so the layout is exactly
the narrow profile the game's reader expects:

  nodes   "lod0" and "lod1" (plus "<name>.lod0" / "<name>.lod1" for moving parts). Scene 0
          holds the lod0 nodes, scene 1 the lod1 nodes, so a glTF viewer shows the near model.
  mesh    one triangle-list primitive per node (not indexed, see INDEXED) with
            POSITION    unsigned short x 3, dequantised by the node's translation and scale
            NORMAL      signed byte x 3, normalised (flat shading: the face normal)
            _ROLE       unsigned byte: index into extras.roles
            _OCCLUSION  unsigned byte: baked occlusion, 255 = fully occluded
            _SURFACE    unsigned byte: local outline surface, 0 = none
            _VAR        unsigned byte: random value of the part (lit windows)
  extras  { isopolis: 1, name, roles, anchors, footprint, solids, overhang, tris, kind, hash }

Before writing, faces nobody can see are removed: faces pointing straight down (models are open
at the bottom and the camera never looks up) and faces buried inside another part.
"""
import json
import math
import struct

import bpy
import numpy as np

from . import bake

FORMAT_VERSION = 1
#: Faces whose normal points down more steeply than this are never seen (camera elevation 30 degrees).
DOWN_LIMIT = -0.88
#: Whether vertices are shared through an index buffer. They are not: sequential 16-bit indices
#: hardly compress, while repeated vertices in a plain triangle list do. Measured on the first 53
#: models: 0.69 MB compressed with an index buffer, 0.51 MB without.
INDEXED = False
#: Positions are stored in steps of 1 / GRID tile.
GRID = 1024
#: Number of occlusion steps stored (see bake_model).
OCCLUSION_LEVELS = 31
#: Models may have at most this many outline surfaces (one byte, 0 = none).
MAX_SURFACES = 255


def _normal(pts):
    """Newell normal of a polygon."""
    nx = ny = nz = 0.0
    n = len(pts)
    for i in range(n):
        ax, ay, az = pts[i]
        bx, by, bz = pts[(i + 1) % n]
        nx += (ay - by) * (az + bz)
        ny += (az - bz) * (ax + bx)
        nz += (ax - bx) * (ay + by)
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    if length < 1e-12:
        return None
    return (nx / length, ny / length, nz / length)


def _hidden(model, poly, normal):
    """A face is hidden when it points straight down or every probe point just in front of it
    lies inside another part."""
    # Faces that point straight down are never seen, except on a part that turns over (a rotor).
    if poly.drop or (normal[1] < DOWN_LIMIT and not model.free):
        return True
    # A decal lies in front of its own wall, so any volume it is inside of hides it.
    probe = 0.004
    pts = poly.pts
    n = len(pts)
    cx = sum(p[0] for p in pts) / n
    cy = sum(p[1] for p in pts) / n
    cz = sum(p[2] for p in pts) / n
    samples = [(cx, cy, cz)]
    for p in pts:
        samples.append((cx + (p[0] - cx) * 0.9, cy + (p[1] - cy) * 0.9, cz + (p[2] - cz) * 0.9))
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        mx, my, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2
        samples.append((cx + (mx - cx) * 0.9, cy + (my - cy) * 0.9, cz + (mz - cz) * 0.9))
    part = -1 if poly.decal else poly.part
    if poly.decal:
        # A window half behind a bay or a pier would show as a sliver: drop it when its centre
        # is covered, keep it whole otherwise.
        c = samples[0]
        return bake.inside(model.volumes, (c[0] + normal[0] * probe, c[1] + normal[1] * probe, c[2] + normal[2] * probe), part)
    for s in samples:
        q = (s[0] + normal[0] * probe, s[1] + normal[1] * probe, s[2] + normal[2] * probe)
        if q[1] < -model.below:
            continue
        if not bake.inside(model.volumes, q, part):
            return False
    return True


def bake_model(model, scene_name='model'):
    """Bakes one Model and returns its triangle soup as numpy arrays (game coordinates)."""
    occluder = bake.build_object(model, scene_name + '-solid')
    obj = bake.build_object(model, scene_name, inset=True)
    # A moving part is baked in the open: the ground plane of the scene would cut through it
    # (a leg hangs below its hip) or darken it as if it lay on the ground (a rotor, a halo).
    ground = bpy.data.objects.get('ground')
    floating = not math.isfinite(model.below)
    if ground is not None:
        ground.hide_render = floating
    blocked = bake.bake_occlusion(obj)
    if ground is not None:
        ground.hide_render = False
    bpy.data.objects.remove(occluder, do_unlink=True)
    occlusion = bake.calibrate(model, blocked)
    mesh = obj.data
    mesh.calc_loop_triangles()
    tri_loops = np.zeros(len(mesh.loop_triangles) * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get('loops', tri_loops)
    tri_poly = np.zeros(len(mesh.loop_triangles), dtype=np.int32)
    mesh.loop_triangles.foreach_get('polygon_index', tri_poly)
    # Loops are in polygon order and no vertices are shared, so loop k is corner k of the soup.
    corners = [p for poly in model.polys for p in poly.pts]
    normals = [_normal(poly.pts) for poly in model.polys]
    keep = [n is not None and not _hidden(model, poly, n) for poly, n in zip(model.polys, normals)]
    # Compact outline surfaces to 1..N in order of first use.
    remap = {}
    pos = []
    nor = []
    role = []
    occ = []
    surf = []
    var = []
    tri_loops = tri_loops.reshape(-1, 3)
    for t in range(len(tri_poly)):
        pi = int(tri_poly[t])
        if not keep[pi]:
            continue
        poly = model.polys[pi]
        sid = poly.surface
        if sid:
            if sid not in remap:
                remap[sid] = min(MAX_SURFACES, len(remap) + 1)
            sid = remap[sid]
        n = normals[pi]
        for li in tri_loops[t]:
            pos.append(corners[int(li)])
            nor.append(n)
            role.append(poly.role)
            occ.append(float(occlusion[int(li)]))
            surf.append(sid)
            var.append(poly.var)
    bpy.data.objects.remove(obj, do_unlink=True)
    return {
        'position': np.array(pos, dtype=np.float64).reshape(-1, 3),
        'normal': np.array(nor, dtype=np.float64).reshape(-1, 3),
        'role': np.array(role, dtype=np.uint8),
        # 32 levels are far below what the eye can tell apart, and they remove the sampling noise
        # that would otherwise keep equal corners from merging and the file from compressing.
        'occlusion': np.clip(np.round(np.round(np.array(occ, dtype=np.float64) * OCCLUSION_LEVELS) / OCCLUSION_LEVELS * 255), 0, 255).astype(np.uint8),
        'surface': np.array(surf, dtype=np.uint8),
        'var': np.array(var, dtype=np.uint8),
    }


def _pad4(data):
    return data + b'\x00' * ((4 - len(data) % 4) % 4)


class _Glb:
    def __init__(self):
        self.bin = bytearray()
        self.views = []
        self.accessors = []

    def view(self, data, stride=None, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if stride:
            v['byteStride'] = stride
        if target:
            v['target'] = target
        self.bin.extend(data)
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, view, component, count, kind, normalized=False, lo=None, hi=None):
        a = {'bufferView': view, 'componentType': component, 'count': count, 'type': kind}
        if normalized:
            a['normalized'] = True
        if lo is not None:
            a['min'] = lo
            a['max'] = hi
        self.accessors.append(a)
        return len(self.accessors) - 1


def _primitive(glb, soup):
    """Quantises, deduplicates and writes one triangle soup. Returns (primitive, translation, scale)."""
    pos = soup['position']
    count = len(pos)
    # Positions snap to a fixed grid of 1/1024 tile. Equal coordinates then repeat exactly, which
    # compresses far better than the tightest fit of 16 bits to the bounds would.
    lo = np.floor(pos.min(axis=0) * GRID) / GRID if count else np.zeros(3)
    q = np.round((pos - lo) * GRID)
    if count and q.max() > 65535:
        raise ValueError('Model larger than 64 tiles')
    q = q.astype(np.uint16)
    size = np.full(3, 65535.0 / GRID)
    n = np.clip(np.round(soup['normal'] * 127), -127, 127).astype(np.int8)
    packed = np.zeros((count, 16), dtype=np.uint8)
    packed[:, 0:6] = q.view(np.uint8).reshape(-1, 6)
    packed[:, 8:11] = n.view(np.uint8).reshape(-1, 3)
    packed[:, 12] = soup['role']
    packed[:, 13] = soup['occlusion']
    packed[:, 14] = soup['surface']
    packed[:, 15] = soup['var']
    if INDEXED:
        # Deduplicate identical vertices, keeping the order of first use (stable output).
        seen = {}
        index = np.zeros(count, dtype=np.uint32)
        unique = []
        for i in range(count):
            key = packed[i].tobytes()
            j = seen.get(key)
            if j is None:
                j = len(unique)
                seen[key] = j
                unique.append(i)
            index[i] = j
    else:
        unique = list(range(count))
        index = None
    u = packed[unique]
    nv = len(unique)
    ARRAY, ELEMENT = 34962, 34963
    v_pos = glb.view(u[:, 0:8].tobytes(), 8, ARRAY)
    v_nor = glb.view(u[:, 8:12].tobytes(), 4, ARRAY)

    def byte_view(col):
        data = np.zeros((nv, 4), dtype=np.uint8)
        data[:, 0] = u[:, col]
        return glb.view(data.tobytes(), 4, ARRAY)

    qu = q[unique] if nv else np.zeros((0, 3), dtype=np.uint16)
    attributes = {
        'POSITION': glb.accessor(v_pos, 5123, nv, 'VEC3', lo=[int(v) for v in qu.min(axis=0)] if nv else [0, 0, 0], hi=[int(v) for v in qu.max(axis=0)] if nv else [0, 0, 0]),
        'NORMAL': glb.accessor(v_nor, 5120, nv, 'VEC3', normalized=True),
        '_ROLE': glb.accessor(byte_view(12), 5121, nv, 'SCALAR'),
        '_OCCLUSION': glb.accessor(byte_view(13), 5121, nv, 'SCALAR'),
        '_SURFACE': glb.accessor(byte_view(14), 5121, nv, 'SCALAR'),
        '_VAR': glb.accessor(byte_view(15), 5121, nv, 'SCALAR'),
    }
    prim = {'attributes': attributes, 'mode': 4}
    if index is not None:
        wide = nv > 65535
        v_idx = glb.view(index.astype(np.uint32 if wide else np.uint16).tobytes(), None, ELEMENT)
        prim['indices'] = glb.accessor(v_idx, 5125 if wide else 5123, count, 'SCALAR')
    return prim, [float(v) for v in lo], [float(v) / 65535 for v in size]


def write_glb(path, name, lods, kind, source_hash):
    """Writes the asset. `lods` is [Model lod0, Model lod1], already built by the generator."""
    glb = _Glb()
    meshes = []
    nodes = []
    scenes = [[], []]
    tris = [0, 0]
    node_tris = {}
    for level, model in enumerate(lods):
        entries = [(f'lod{level}', model)] + [(f'{n}.lod{level}', child) for n, child in sorted(model.nodes.items())]
        for node_name, m in entries:
            soup = bake_model(m, node_name)
            prim, translation, scale = _primitive(glb, soup)
            meshes.append({'name': node_name, 'primitives': [prim]})
            nodes.append({'name': node_name, 'mesh': len(meshes) - 1, 'translation': translation, 'scale': scale})
            scenes[level].append(len(nodes) - 1)
            count = len(soup['position']) // 3
            tris[level] += count
            node_tris[node_name] = count
    main = lods[0]
    anchors = dict(main.anchors)
    for child_name, child in main.nodes.items():
        for k, v in child.anchors.items():
            anchors.setdefault(f'{child_name}.{k}', []).extend(v)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'isopolis isokit'},
        'extensionsUsed': ['KHR_mesh_quantization'],
        'extensionsRequired': ['KHR_mesh_quantization'],
        'scene': 0,
        'scenes': [{'name': 'lod0', 'nodes': scenes[0]}, {'name': 'lod1', 'nodes': scenes[1]}],
        'nodes': nodes,
        'meshes': meshes,
        'accessors': glb.accessors,
        'bufferViews': glb.views,
        'buffers': [{'byteLength': len(glb.bin) + (4 - len(glb.bin) % 4) % 4}],
        'extras': {
            'isopolis': FORMAT_VERSION,
            'name': name,
            'kind': kind,
            'roles': main.roles.names,
            'anchors': anchors,
            'footprint': list(main.footprint),
            'overhang': main.overhang,
            'below': main.below,
            'solids': main.solids[:24],
            'tris': tris,
            'nodeTris': node_tris,
            'hash': source_hash,
        },
    }
    js = json.dumps(gltf, separators=(',', ':'), sort_keys=True).encode('utf8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    body = _pad4(bytes(glb.bin))
    total = 12 + 8 + len(js) + 8 + len(body)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON'))
        f.write(js)
        f.write(struct.pack('<I4s', len(body), b'BIN\x00'))
        f.write(body)
    return tris
