"""Turns a Model into a Blender mesh and bakes its ambient occlusion with Cycles.

Cycles bakes straight into a face-corner colour attribute (bake target VERTEX_COLORS). A ground
plane under the model gives the contact shading at the base of the walls.

Calibration (plan step 1.3). A vertex bake measures how much of the hemisphere over a corner is
blocked: 0.5 where a wall meets the ground, 0.75 in a corner between two walls and the ground.
GeoBuilder's baked shading in the game uses the same idea but with its own strengths
(AO_GROUND 0.5, AO_SOLID 0.45, at most AO_MAX 0.75), and it weakens a contact gradient that
would otherwise smear across a large face (`reach()`), because one value per corner cannot
describe a narrow contact band on a big wall. `calibrate()` applies the same three rules to the
Cycles result, so crafted and procedural models get the same contact shading. The agreement is
tested in src/core/render/assets.test.ts against tools/blender/assets/core/occlusion_reference.py.
"""
import math

import bpy
import numpy as np

from . import paint

#: Cycles samples of the bake. The vertex bake of a whole model takes well under a second.
SAMPLES = 1024
#: Reach of the occlusion in tiles (GeoBuilder's AO_RADIUS).
AO_RADIUS = 0.2
#: How far inside its face a corner is sampled (see build_object).
SAMPLE_INSET = 0.02
#: How far the sample mesh floats in front of the real faces.
SAMPLE_LIFT = 0.0005
#: Gain from the blocked share of the hemisphere to GeoBuilder's strength.
AO_GAIN = 1.1
#: Upper bound of the baked occlusion of one vertex (GeoBuilder's AO_MAX).
AO_MAX = 0.75
#: Occlusion below this is noise of the sampler and is stored as 0.
AO_FLOOR = 0.03


def to_blender(p):
    """Game (Y up) to Blender (Z up)."""
    return (p[0], -p[2], p[1])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    scene.cycles.samples = SAMPLES
    scene.cycles.seed = 1
    scene.cycles.use_animated_seed = False
    # Adaptive sampling stops after a few dozen samples and leaves +-0.03 of noise in the bake.
    scene.cycles.use_adaptive_sampling = False
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = 2
    world = bpy.data.worlds.new('world')
    scene.world = world
    world.light_settings.distance = AO_RADIUS
    return scene


def _inset(pts):
    """Corners of a polygon moved a little way in along both of their edges and lifted a hair
    off the face, so the sample mesh floats just in front of the real one."""
    n = len(pts)
    nx = ny = nz = 0.0
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        nx += (a[1] - b[1]) * (a[2] + b[2])
        ny += (a[2] - b[2]) * (a[0] + b[0])
        nz += (a[0] - b[0]) * (a[1] + b[1])
    nl = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    lift = (nx / nl * SAMPLE_LIFT, ny / nl * SAMPLE_LIFT, nz / nl * SAMPLE_LIFT)
    out = []
    for i in range(n):
        p = pts[i]
        q = [p[0] + lift[0], p[1] + lift[1], p[2] + lift[2]]
        for j in ((i + 1) % n, (i - 1) % n):
            o = pts[j]
            dx, dy, dz = o[0] - p[0], o[1] - p[1], o[2] - p[2]
            length = math.sqrt(dx * dx + dy * dy + dz * dz)
            if length < 1e-9:
                continue
            e = min(SAMPLE_INSET, length * 0.25) / length
            q[0] += dx * e
            q[1] += dy * e
            q[2] += dz * e
        out.append(tuple(q))
    return out


def build_object(model, name='model', inset=False):
    """Creates a mesh object from the model's polygons: one material per role, no shared vertices.

    With `inset` every corner sits SAMPLE_INSET inside its face. The occlusion is baked on that
    mesh while the real mesh stands behind it as the occluder: measured exactly on a contact line
    every occluder blocks half the sky whatever its size, while a little way in a deep overhang
    counts more than a shallow eave, as it should."""
    verts = []
    faces = []
    for poly in model.polys:
        base = len(verts)
        verts.extend(to_blender(p) for p in (_inset(poly.pts) if inset else poly.pts))
        faces.append(tuple(range(base, base + len(poly.pts))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    for role in model.roles.names:
        mat = bpy.data.materials.get(role) or bpy.data.materials.new(role)
        mesh.materials.append(mat)
    if not mesh.materials:
        mesh.materials.append(bpy.data.materials.new('none'))
    mesh.polygons.foreach_set('material_index', [p.role for p in model.polys])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def add_ground(extent):
    size = max(8.0, extent * 4)
    mesh = bpy.data.meshes.new('ground')
    mesh.from_pydata([(-size, -size, 0), (size, -size, 0), (size, size, 0), (-size, size, 0)], [], [(0, 1, 2, 3)])
    mesh.update()
    obj = bpy.data.objects.new('ground', mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def bake_occlusion(obj):
    """Bakes ambient occlusion into a corner attribute and returns the blocked share per loop."""
    mesh = obj.data
    if len(mesh.loops) == 0:
        return np.zeros(0, dtype=np.float32)
    attr = mesh.color_attributes.new('ao', 'FLOAT_COLOR', 'CORNER')
    mesh.color_attributes.active_color = attr
    for mat in mesh.materials:
        mat.use_nodes = True
    scene = bpy.context.scene
    for o in scene.objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    scene.render.bake.target = 'VERTEX_COLORS'
    bpy.ops.object.bake(type='AO')
    cols = np.zeros(len(mesh.loops) * 4, dtype=np.float32)
    attr.data.foreach_get('color', cols)
    return 1.0 - cols.reshape(-1, 4)[:, 0]


#: Up to this extent a contact gradient follows GeoBuilder's reach(); beyond it, it fades faster.
REACH_KNEE = 0.8


def _reach(extent):
    """How much of a contact value survives on a face of the given extent.

    Up to REACH_KNEE this is GeoBuilder's reach(): sqrt(R / extent). One value per corner cannot
    draw a narrow contact band on a large face; it smears across it, so on faces larger than the
    knee (tower walls, big roofs) the value falls off faster, toward the R / extent that would
    keep the average darkening of the face right."""
    if extent <= AO_RADIUS:
        return 1.0
    if extent <= REACH_KNEE:
        return math.sqrt(AO_RADIUS / extent)
    return math.sqrt(AO_RADIUS / REACH_KNEE) * (REACH_KNEE / extent) ** 1.5


def inside(volumes, p, part):
    """Whether point p lies inside a recorded volume of another part."""
    x, y, z = p
    e = 1e-4
    for v in volumes:
        if v[-1] == part:
            continue
        if v[0] == 'box':
            if v[1] - e <= x <= v[4] + e and v[2] - e <= y <= v[5] + e and v[3] - e <= z <= v[6] + e:
                return True
        elif v[4] - e <= y <= v[5] + e and (x - v[1]) ** 2 + (z - v[2]) ** 2 <= (v[3] + e) ** 2:
            return True
    return False


def _unbury(model, poly, raw):
    """Replaces the samples of corners that lie inside another part.

    A wall corner covered by a pier, a cornice or a wing is never seen, but it bakes as fully
    occluded, and that value would be interpolated across the whole visible wall. Such a corner
    takes the smallest value of the corners that are in the open (0 when it has no open
    neighbour on the polygon: then the face is hidden anyway)."""
    pts = _inset(poly.pts)
    part = -1 if poly.decal else poly.part
    buried = [inside(model.volumes, p, part) for p in pts]
    if not any(buried):
        return raw
    open_values = [raw[i] for i in range(len(raw)) if not buried[i]]
    fill = min(open_values) if open_values else 0.0
    return [fill if buried[i] else raw[i] for i in range(len(raw))]


def calibrate(model, blocked):
    """Applies gain, ceiling and the face-size rule to the baked values (one per polygon corner,
    in polygon order). Returns the game's occlusion per corner, 0..AO_MAX."""
    out = np.zeros(len(blocked), dtype=np.float32)
    k = 0
    for poly in model.polys:
        n = len(poly.pts)
        raw = _unbury(model, poly, [min(1.0, max(0.0, float(blocked[k + i]))) for i in range(n)])
        for i in range(n):
            a = raw[i]
            if a < AO_FLOOR:
                continue
            nxt = (i + 1) % n
            prv = (i - 1) % n
            # Occlusion shared with a neighbouring corner is a contact along that edge; it fades
            # at right angles to the edge, over the extent of the face in that direction.
            u = min(a, raw[nxt])
            v = min(a, raw[prv])
            ru = _reach(_span(poly.pts, i, nxt, perpendicular=True))
            rv = _reach(_span(poly.pts, i, prv, perpendicular=True))
            both = 1 - (1 - u) * (1 - v)
            val = 1 - (1 - u * ru) * (1 - v * rv)
            if both <= a:
                # What the two edges do not explain is a point contact at this corner.
                rest = 1 - (1 - a) / max(1e-6, 1 - both)
                val = 1 - (1 - val) * (1 - rest * min(ru, rv))
            else:
                # The two edges explain more than was measured: they share one contact.
                val *= a / both
            out[k + i] = min(AO_MAX, val * AO_GAIN)
        k += n
    out[out < AO_FLOOR] = 0
    return out


def _span(pts, i, j, perpendicular):
    """Extent of a polygon at right angles to its edge i-j (within the polygon's plane)."""
    ax, ay, az = pts[i]
    bx, by, bz = pts[j]
    ex, ey, ez = bx - ax, by - ay, bz - az
    el = math.sqrt(ex * ex + ey * ey + ez * ez)
    if el < 1e-9:
        return 0.0
    ex, ey, ez = ex / el, ey / el, ez / el
    far = 0.0
    for (px, py, pz) in pts:
        dx, dy, dz = px - ax, py - ay, pz - az
        t = dx * ex + dy * ey + dz * ez
        rx, ry, rz = dx - t * ex, dy - t * ey, dz - t * ez
        far = max(far, math.sqrt(rx * rx + ry * ry + rz * rz))
    return far


def preview_materials(model, night=False, lit=0.6):
    """Gives every role material the colour it has in the game (used by preview.py)."""
    for role in model.roles.names:
        mat = bpy.data.materials.get(role)
        if mat is None:
            continue
        day, glow, mode = paint.preview_colour(role, model.preview_slots)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        nodes.clear()
        out = nodes.new('ShaderNodeOutputMaterial')
        diffuse = nodes.new('ShaderNodeBsdfDiffuse')
        ao = nodes.new('ShaderNodeVertexColor')
        ao.layer_name = 'shade'
        mix = nodes.new('ShaderNodeMixRGB')
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1.0
        mix.inputs[1].default_value = (*day, 1)
        mat.node_tree.links.new(ao.outputs['Color'], mix.inputs[2])
        mat.node_tree.links.new(mix.outputs[0], diffuse.inputs['Color'])
        if night and glow:
            emit = nodes.new('ShaderNodeEmission')
            emit.inputs['Color'].default_value = (*glow, 1)
            lit_attr = nodes.new('ShaderNodeVertexColor')
            lit_attr.layer_name = 'lit'
            add = nodes.new('ShaderNodeAddShader')
            if mode == '?':
                mat.node_tree.links.new(lit_attr.outputs['Color'], emit.inputs['Strength'])
            else:
                emit.inputs['Strength'].default_value = 1.6
            mat.node_tree.links.new(diffuse.outputs[0], add.inputs[0])
            mat.node_tree.links.new(emit.outputs[0], add.inputs[1])
            mat.node_tree.links.new(add.outputs[0], out.inputs['Surface'])
        else:
            mat.node_tree.links.new(diffuse.outputs[0], out.inputs['Surface'])
