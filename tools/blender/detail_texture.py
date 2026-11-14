"""Detail texture of experiment 6.1 (docs/BLENDER_ASSETS_PLAN.md): one small tileable greyscale
pattern per channel, multiplied onto the vertex colour of crafted models when the experiment is
switched on.

    blender -b -P tools/blender/detail_texture.py -- --out src/core/render/textures/detail.png

  R  masonry courses: eight courses in running bond with darker joints
  G  roof tiles: eight rows, each lighter toward its lower edge, with staggered joints
  B  ground grain: soft noise for paving and gravel

Every channel averages mid grey (0.5), so a surface keeps its colour when the texture blurs out
in the distance. Nothing here is random at run time: the patterns come from a fixed seed.
"""
import sys

import bpy
import numpy as np

SIZE = 128
ROWS = 8


def normalised(a):
    """Shifts a pattern so that it averages mid grey."""
    return np.clip(a + (0.5 - a.mean()), 0.0, 1.0)


def courses(rng):
    a = np.zeros((SIZE, SIZE))
    h = SIZE // ROWS
    w = h * 2
    for row in range(ROWS):
        shift = (w // 2) * (row % 2)
        for col in range(SIZE // w):
            x0 = (col * w + shift) % SIZE
            tone = 0.53 + (rng.random() - 0.5) * 0.12
            xs = [(x0 + k) % SIZE for k in range(w)]
            a[row * h:(row + 1) * h, xs] = tone
            a[row * h:(row + 1) * h, x0] = 0.33
        a[row * h, :] = 0.33
    return normalised(a)


def tiles(rng):
    a = np.zeros((SIZE, SIZE))
    h = SIZE // ROWS
    for row in range(ROWS):
        # Image row 0 is the bottom: each tile row is lightest at its lower edge and falls into
        # the shadow of the row above.
        for k in range(h):
            a[row * h + k, :] = 0.6 - 0.2 * (k / (h - 1)) ** 1.5
        shift = (h // 2) * (row % 2)
        for col in range(SIZE // h):
            x0 = (col * h + shift) % SIZE
            a[row * h:(row + 1) * h, x0] -= 0.14
            xs = [(x0 + k) % SIZE for k in range(1, h)]
            a[np.ix_(range(row * h, (row + 1) * h), xs)] += (rng.random() - 0.5) * 0.06
    return normalised(a)


def grain(rng):
    a = np.zeros((SIZE, SIZE))
    for period, amp in ((16, 0.07), (4, 0.04)):
        n = SIZE // period
        lattice = rng.random((n, n))
        # Bilinear interpolation that wraps, so the texture tiles.
        idx = np.arange(SIZE) / period
        i0 = np.floor(idx).astype(int) % n
        i1 = (i0 + 1) % n
        f = idx - np.floor(idx)
        f = f * f * (3 - 2 * f)
        rows = lattice[i0][:, i0] * (1 - f)[None, :] + lattice[i0][:, i1] * f[None, :]
        rows1 = lattice[i1][:, i0] * (1 - f)[None, :] + lattice[i1][:, i1] * f[None, :]
        a += ((rows * (1 - f)[:, None] + rows1 * f[:, None]) - 0.5) * 2 * amp
    return normalised(a + 0.5)


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    out = args[args.index('--out') + 1]
    rng = np.random.default_rng(6101)
    rgba = np.ones((SIZE, SIZE, 4), dtype=np.float32)
    rgba[:, :, 0] = courses(rng)
    rgba[:, :, 1] = tiles(rng)
    rgba[:, :, 2] = grain(rng)
    image = bpy.data.images.new('detail', SIZE, SIZE, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw = out
    image.file_format = 'PNG'
    scene = bpy.context.scene
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.view_settings.view_transform = 'Standard'
    image.save_render(out, scene=scene)
    print(f'ISOKIT-DETAIL {out} {SIZE}x{SIZE}')


main()
