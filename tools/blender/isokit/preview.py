"""Contact sheets: every model from the four camera rotations, by day and at night.

Rendered with Cycles on the CPU (this machine has no GPU and the Blender build has no denoiser).
One strip per model: the top row shows the four rotations by day, the bottom row at night with
the glow roles lit. Colours come from tools/blender/palette.json, so the sheet shows the real
palette; the baked occlusion is multiplied in the way the game's city material does it.
`scripts/build-assets.mjs --sheets` joins the strips of a family into one image.
"""
import math

import bpy
import numpy as np

from . import bake, paint

CELL = 220
SAMPLES = 20


def _direction_shade(normals):
    """GeoBuilder's baked directional look: faces differ a little by the side they face."""
    nx, ny, nz = normals[:, 0], normals[:, 1], normals[:, 2]
    fx = np.where(nx > 0, 0.92, 0.8)
    fy = np.where(ny > 0, 1.08, 0.6)
    fz = np.where(nz > 0, 1.0, 0.86)
    return nx * nx * fx + ny * ny * fy + nz * nz * fz


def render_strip(model, occlusion, path, lit=0.6):
    """Renders the day and night rows of one model to `path` (PNG). `occlusion` is per polygon
    corner, as returned by bake.calibrate()."""
    scene = bpy.context.scene
    obj = bake.build_object(model, 'preview')
    mesh = obj.data
    shade = mesh.color_attributes.new('shade', 'FLOAT_COLOR', 'CORNER')
    lit_attr = mesh.color_attributes.new('lit', 'FLOAT_COLOR', 'CORNER')
    n_loops = len(mesh.loops)
    values = np.ones((n_loops, 4), dtype=np.float32)
    lit_values = np.zeros((n_loops, 4), dtype=np.float32)
    k = 0
    for poly in model.polys:
        n = len(poly.pts)
        on = 1.6 if ((poly.var * 2654435761) & 0xFFFFFFFF) / 4294967296 < lit else 0.0
        for i in range(n):
            s = 1.0 - float(occlusion[k + i]) * 0.9
            values[k + i, 0:3] = s
            lit_values[k + i, 0:3] = on
        k += n
    shade.data.foreach_set('color', values.reshape(-1))
    lit_attr.data.foreach_set('color', lit_values.reshape(-1))

    w, d = model.footprint
    span = max(w, d, model.top * 0.8) + 0.25
    copies = [obj]
    for r in range(1, 4):
        c = bpy.data.objects.new(f'preview{r}', mesh)
        scene.collection.objects.link(c)
        copies.append(c)
    for r, c in enumerate(copies):
        c.location = ((r - 1.5) * span * 1.1, (r - 1.5) * span * 1.1, 0)
        c.rotation_euler = (0, 0, r * math.pi / 2)
    ground = bake.add_ground(span * 6)
    gmat = bpy.data.materials.new('preview-ground')
    gmat.use_nodes = True
    ground.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new('cam')
    cam_data.type = 'ORTHO'
    cam = bpy.data.objects.new('cam', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    elev = math.radians(30)
    # Looking along the diagonal the copies are laid out across.
    az = math.radians(-45)
    dist = 60
    height = max(model.top, 0.4)
    target = (0, 0, height * 0.42)
    cam.location = (target[0] + math.cos(az) * math.cos(elev) * dist, target[1] + math.sin(az) * math.cos(elev) * dist, target[2] + math.sin(elev) * dist)
    cam.rotation_euler = (math.pi / 2 - elev, 0, az + math.pi / 2)
    row = span * 1.1 * math.sqrt(2)
    cam_data.ortho_scale = row * 4
    cell_h = max(CELL * 0.7, CELL * (height * math.cos(elev) + span * 0.9 * math.sin(elev)) / row)
    scene.render.resolution_x = CELL * 4
    scene.render.resolution_y = int(min(CELL * 3, cell_h))
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.cycles.samples = SAMPLES
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'Standard'

    sun_data = bpy.data.lights.new('sun', 'SUN')
    sun = bpy.data.objects.new('sun', sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(52), 0, math.radians(-110))
    sun_data.angle = math.radians(3)
    world = scene.world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')

    rows = []
    for night in (False, True):
        bake.preview_materials(model, night=night, lit=lit)
        gcol = paint.rgb(0x26303a if night else 0x8db35b)
        gmat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*gcol, 1)
        sun_data.energy = 0.25 if night else 3.2
        sun_data.color = (0.6, 0.7, 1.0) if night else (1.0, 0.95, 0.86)
        bg.inputs['Color'].default_value = (0.05, 0.07, 0.12, 1) if night else (0.81, 0.9, 1.0, 1)
        bg.inputs['Strength'].default_value = 0.6 if night else 0.9
        out = f'{path}.{"night" if night else "day"}.png'
        scene.render.filepath = out
        bpy.ops.render.render(write_still=True)
        rows.append(out)

    for c in copies[1:]:
        bpy.data.objects.remove(c, do_unlink=True)
    for o in (obj, ground, cam, sun):
        bpy.data.objects.remove(o, do_unlink=True)
    scene.cycles.samples = bake.SAMPLES
    return rows
