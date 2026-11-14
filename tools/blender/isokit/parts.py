"""Model: the part helpers every generator builds with.

Generators write in game model space: one unit is one tile, the footprint is centred on the
origin, Y is up, the ground is at Y = 0. (Blender is Z up; the conversion happens in bake.py.)

Every helper adds one *part*: a closed solid made of polygons. A part carries
  - a role per face (a role is the material name, see paint.py),
  - one outline surface number (thin parts join the surface before them),
  - one random value (`var`), which decides whether a window is lit.
Parts are closed on purpose. Cycles needs closed solids for a correct occlusion bake and the
exporter needs them to find hidden faces; faces nobody can see are removed at export.

Levels of detail are made by running the same generator twice. With `lod == 1` the helpers drop
parts marked as detail and parts too thin to read from far away, use fewer segments on round
parts, skip bevels and merge window grids into bands.
"""
import math
from contextlib import contextmanager

import bmesh
from mathutils import Matrix, Vector

from . import paint

#: Parts whose middle dimension is below this are dropped from lod1 (posts, rails, rods).
LOD1_MIN_MID = 0.06
#: Parts whose largest dimension is below this are dropped from lod1 (small cubes).
LOD1_MIN_MAX = 0.1
#: Parts thinner than this keep the outline surface of the part before them.
SURFACE_MIN = 0.05
#: Reach of the baked occlusion (GeoBuilder's AO_RADIUS); tall walls get a contact row this high.
AO_RADIUS = 0.2
#: Walls taller than this that stand on something get a contact row (as in GeoBuilder).
SPLIT_MIN_HEIGHT = 0.3
SPLIT_MIN_SIZE = 0.1
#: Boxes at least this large on every axis are recorded as occluders for procedural neighbours.
SOLID_MIN = 0.12

SIDES = ('e', 'w', 's', 'n')  # +X, -X, +Z, -Z


class Poly:
    __slots__ = ('pts', 'role', 'surface', 'var', 'decal', 'part', 'drop')

    def __init__(self, pts, role, surface, var, decal, part):
        self.drop = False
        self.pts = pts
        self.role = role
        self.surface = surface
        self.var = var
        self.decal = decal
        self.part = part


class Model:
    """Geometry of one model at one level of detail."""

    def __init__(self, name, footprint, lod=0, seed=None):
        self.name = name
        self.footprint = (float(footprint[0]), float(footprint[1]))
        self.lod = lod
        self.rng = paint.Rng(name if seed is None else f'{name}:{seed}')
        self.polys = []
        self.roles = paint.RoleTable()
        self.anchors = {}
        #: Axis-aligned boxes (x0, y0, z0, x1, y1, z1) of the main masses.
        self.solids = []
        #: Analytic volumes used to find hidden faces: ('box', x0, y0, z0, x1, y1, z1, part) or
        #: ('cyl', cx, cz, r, y0, y1, part).
        self.volumes = []
        #: Separately exported moving parts (wind rotor): name -> Model.
        self.nodes = {}
        #: Slot colours for previews: slot name -> palette path.
        self.preview_slots = {}
        self.overhang = 0.0
        #: How far below the ground the model may reach (piles in water).
        self.below = 0.0
        #: A moving part that may turn upside down keeps its downward faces (see node()).
        self.free = False
        self._surface = 0
        self._surface_count = 0
        self._group = 0
        self._detail = 0
        self._part = 0
        self._stack = [Matrix.Identity(4)]
        self._aligned = [True]

    # ------------------------------------------------------------------ context

    @property
    def far(self):
        """True while building the far level of detail."""
        return self.lod == 1

    @contextmanager
    def at(self, x=0.0, y=0.0, z=0.0, turn=0.0, scale=1.0, mirror=False):
        """Places everything inside the block at (x, y, z), turned `turn` quarter turns around Y.

        Quarter turns follow the game: one turn takes +X to -Z (the same sense as the rotation a
        structure view returns)."""
        m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(turn * math.pi / 2, 4, 'Y')
        if scale != 1.0:
            m = m @ Matrix.Scale(scale, 4)
        if mirror:
            m = m @ Matrix.Scale(-1, 4, (1, 0, 0))
        self._stack.append(self._stack[-1] @ m)
        self._aligned.append(self._aligned[-1] and float(turn).is_integer())
        try:
            yield
        finally:
            self._stack.pop()
            self._aligned.pop()

    @contextmanager
    def detail(self):
        """Everything inside the block exists only in lod0."""
        self._detail += 1
        try:
            yield
        finally:
            self._detail -= 1

    @contextmanager
    def group(self):
        """Everything inside the block shares one outline surface (a tree, a car)."""
        outer = self._group
        if not outer:
            self._group = self._new_surface()
        try:
            yield
        finally:
            self._group = outer

    def node(self, name, free=False):
        """A separately exported moving part with its own origin (same lod and footprint).

        `free` marks a part that may turn upside down (a rotor): it keeps the faces that point
        down. Other nodes swing or spin upright, so their undersides are never seen and are
        dropped like the bottom of any model."""
        child = self.nodes.get(name)
        if child is None:
            child = Model(f'{self.name}#{name}', self.footprint, self.lod)
            child.roles = self.roles
            # A node is built around its own joint, not on the ground: parts under its origin
            # (a leg below the hip, the lower blades of a rotor) are as visible as the rest.
            child.below = float('inf')
            child.free = free
            self.nodes[name] = child
        return child

    def anchor(self, name, x, y, z):
        """A named point for effects (smoke, spray, beacons). Several points may share a name."""
        p = self._stack[-1] @ Vector((x, y, z))
        self.anchors.setdefault(name, []).append([round(p.x, 4), round(p.y, 4), round(p.z, 4)])

    # ------------------------------------------------------------------ part plumbing

    def _new_surface(self):
        self._surface_count += 1
        return self._surface_count

    def _skip(self, dims, detail, keep):
        """Whether a part of the given bounding dimensions is left out of this level of detail."""
        if self.lod == 0:
            return False
        if detail or self._detail:
            return True
        if keep:
            return False
        a = sorted(dims)
        return a[1] < LOD1_MIN_MID or a[2] < LOD1_MIN_MAX

    def _begin(self, dims, surface):
        """Chooses the outline surface of a new part and returns (surface, var, part id)."""
        self._part += 1
        if surface == 'none':
            # No outline at all: fences and kerbs would otherwise draw a dark line round the lot.
            return 0, self.rng.byte(), self._part
        if self._group:
            sid = self._group
        elif surface is False or (surface is None and min(dims) < SURFACE_MIN and self._surface):
            sid = self._surface
        else:
            sid = self._new_surface()
        self._surface = sid
        return sid, self.rng.byte(), self._part

    def _emit(self, verts, faces, roles, dims, surface=None, bevel=0.0, flip_check=True):
        """Adds a closed solid: `faces` index `verts`; `roles` is one role or one per face."""
        sid, var, part = self._begin(dims, surface)
        bm = bmesh.new()
        bv = [bm.verts.new(v) for v in verts]
        one = isinstance(roles, str)
        for k, f in enumerate(faces):
            try:
                face = bm.faces.new([bv[i] for i in f])
            except ValueError:
                continue
            face.material_index = self.roles.index(roles if one else roles[k])
        if flip_check:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        if bevel > 0 and self.lod == 0:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES', profile=0.5)
        mat = self._stack[-1]
        flip = mat.determinant() < 0
        for face in bm.faces:
            pts = [tuple(mat @ v.co) for v in face.verts]
            if flip:
                pts.reverse()
            self.polys.append(Poly(pts, face.material_index, sid, var, False, part))
        bm.free()
        return part

    def _world_box(self, x0, y0, z0, x1, y1, z1):
        """Bounds of a local box after the current transform (exact for quarter turns)."""
        mat = self._stack[-1]
        pts = [mat @ Vector((x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
        return (
            min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts),
            max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts),
        )

    def _axis_aligned(self):
        return self._aligned[-1]

    def _drop(self, part, test):
        """Marks faces of a part that are known to be hidden (test(points, normal_y) -> bool)."""
        for poly in reversed(self.polys):
            if poly.part != part:
                break
            if test(poly.pts):
                poly.drop = True

    def rests(self, x0, y, z0, x1, z1):
        """Whether a footprint at height y stands on the ground or on top of a recorded box."""
        bx = self._world_box(x0, y, z0, x1, y, z1)
        if abs(bx[1]) < 1e-3:
            return True
        for v in self.volumes:
            if v[0] != 'box':
                continue
            if abs(v[5] - bx[1]) < 1e-3 and v[1] < bx[3] - 1e-4 and v[4] > bx[0] + 1e-4 and v[3] < bx[5] - 1e-4 and v[6] > bx[2] + 1e-4:
                return True
        return False

    # ------------------------------------------------------------------ primitives

    def box(self, x, y, z, w, h, d, role, top=None, sides=None, bevel=0.0, surface=None, detail=False, keep=False, band=None, solid=None, covered=False):
        """Axis-aligned box from its minimum corner: w along X, h up, d along Z.

        `top` is the role of the top face, `sides` a dict of roles by side letter (e/w/s/n).
        Tall boxes that stand on something get a contact row (see AO_RADIUS) unless band=False.
        `covered` leaves out the top face (a roof sits on it).
        """
        if w <= 0 or h <= 0 or d <= 0 or self._skip((w, h, d), detail, keep):
            return None
        x1, y1, z1 = x + w, y + h, z + d
        split = band
        if split is None:
            split = self.lod == 0 and bevel == 0 and h > SPLIT_MIN_HEIGHT and min(w, d) >= SPLIT_MIN_SIZE and self.rests(x, y, z, x1, z1)
        ys = [y, y + AO_RADIUS, y1] if split else [y, y1]
        verts = []
        for yy in ys:
            verts += [(x, yy, z), (x1, yy, z), (x1, yy, z1), (x, yy, z1)]
        faces = []
        roles = []
        side_role = {'n': role, 'e': role, 's': role, 'w': role}
        if sides:
            side_role.update(sides)
        for r in range(len(ys) - 1):
            a = r * 4
            b = a + 4
            # n (-Z), e (+X), s (+Z), w (-X)
            for k, s in enumerate('nesw'):
                i0 = a + k
                i1 = a + (k + 1) % 4
                faces.append((i0, i1, b + (k + 1) % 4, b + k))
                roles.append(side_role[s])
        t = (len(ys) - 1) * 4
        faces.append((t, t + 1, t + 2, t + 3))
        roles.append(top or role)
        faces.append((3, 2, 1, 0))
        roles.append(role)
        part = self._emit(verts, faces, roles, (w, h, d), surface, bevel)
        if covered:
            self._drop(part, lambda pts: all(abs(p[1] - pts[0][1]) < 1e-6 for p in pts) and _up(pts))
        if self._axis_aligned():
            wb = self._world_box(x, y, z, x1, y1, z1)
            self.volumes.append(('box', *wb, part))
            big = solid if solid is not None else min(wb[3] - wb[0], wb[4] - wb[1], wb[5] - wb[2]) >= SOLID_MIN
            if big:
                self.solids.append([round(c, 4) for c in wb])
        return part

    def boxc(self, cx, y, cz, w, h, d, role, **kw):
        """Box centred on (cx, cz) standing on y."""
        return self.box(cx - w / 2, y, cz - d / 2, w, h, d, role, **kw)

    def ring(self, x, y, z, w, h, d, t, role, top=None, surface=None, detail=False, keep=False):  # noqa: D401
        """A rectangular wall ring of thickness t around a w x d rectangle (parapets, fences, kerbs)."""
        if w <= 2 * t or d <= 2 * t or self._skip((w, max(h, t), d), detail, keep):
            return None
        x1, z1 = x + w, z + d
        outer = [(x, z), (x1, z), (x1, z1), (x, z1)]
        inner = [(x + t, z + t), (x1 - t, z + t), (x1 - t, z1 - t), (x + t, z1 - t)]
        verts = [(u, y, v) for (u, v) in outer] + [(u, y + h, v) for (u, v) in outer] + [(u, y, v) for (u, v) in inner] + [(u, y + h, v) for (u, v) in inner]
        faces = []
        roles = []
        for k in range(4):
            k1 = (k + 1) % 4
            faces += [(k, k1, 4 + k1, 4 + k), (8 + k1, 8 + k, 12 + k, 12 + k1), (4 + k, 4 + k1, 12 + k1, 12 + k), (k1, k, 8 + k, 8 + k1)]
            roles += [role, role, top or role, role]
        return self._emit(verts, faces, roles, (w, max(h, t * 2), d), surface)

    def cyl(self, cx, y, cz, r, h, role, segs=8, rtop=None, cap=None, surface=None, detail=False, keep=False, phase=0.5):
        """Vertical cylinder, frustum (rtop) or cone (rtop=0) centred on (cx, cz)."""
        rt = r if rtop is None else rtop
        rmax = max(r, rt)
        if self._skip((2 * rmax, h, 2 * rmax), detail, keep):
            return None
        n = segs if self.lod == 0 else max(4, (segs + 1) // 2 if segs > 6 else min(segs, 5))
        verts = []
        for k in range(n):
            a = (k + phase) / n * math.pi * 2
            verts.append((cx + math.cos(a) * r, y, cz - math.sin(a) * r))
        faces = [tuple(range(n))]
        roles = [role]
        if rt > 1e-6:
            for k in range(n):
                a = (k + phase) / n * math.pi * 2
                verts.append((cx + math.cos(a) * rt, y + h, cz - math.sin(a) * rt))
            for k in range(n):
                k1 = (k + 1) % n
                faces.append((k, k1, n + k1, n + k))
                roles.append(role)
            faces.append(tuple(range(n, 2 * n)))
            roles.append(cap or role)
        else:
            verts.append((cx, y + h, cz))
            for k in range(n):
                faces.append((k, (k + 1) % n, n))
                roles.append(role)
        part = self._emit(verts, faces, roles, (2 * rmax, h, 2 * rmax), surface)
        if rt > 1e-6:
            c = self._stack[-1] @ Vector((cx, y, cz))
            s = self._stack[-1].to_scale()
            self.volumes.append(('cyl', c.x, c.z, min(r, rt) * abs(s.x) * math.cos(math.pi / n), c.y, c.y + h * abs(s.y), part))
        return part

    def lathe(self, cx, y, cz, profile, role, segs=10, roles=None, surface=None, detail=False, keep=False, cap=None):
        """Surface of revolution around the vertical axis through (cx, cz).

        `profile` is a list of (radius, height above y) from bottom to top; radius 0 closes the
        shape to a point. `roles` may give one role per ring.
        """
        rmax = max(p[0] for p in profile)
        h = max(p[1] for p in profile) - min(p[1] for p in profile)
        if self._skip((2 * rmax, h, 2 * rmax), detail, keep):
            return None
        n = segs if self.lod == 0 else max(5, (segs + 1) // 2)
        prof = profile if self.lod == 0 or len(profile) <= 3 else _thin_profile(profile)
        verts = []
        rings = []
        for (r, py) in prof:
            if r <= 1e-6:
                rings.append([len(verts)])
                verts.append((cx, y + py, cz))
            else:
                rings.append(list(range(len(verts), len(verts) + n)))
                for k in range(n):
                    a = (k + 0.5) / n * math.pi * 2
                    verts.append((cx + math.cos(a) * r, y + py, cz - math.sin(a) * r))
        faces = []
        froles = []
        if len(rings[0]) > 1:
            faces.append(tuple(rings[0]))
            froles.append(role)
        for i in range(len(rings) - 1):
            a, b = rings[i], rings[i + 1]
            rr = roles[min(i, len(roles) - 1)] if roles else role
            for k in range(n):
                k1 = (k + 1) % n
                if len(a) > 1 and len(b) > 1:
                    faces.append((a[k], a[k1], b[k1], b[k]))
                elif len(a) > 1:
                    faces.append((a[k], a[k1], b[0]))
                elif len(b) > 1:
                    faces.append((a[0], b[k1], b[k]))
                else:
                    continue
                froles.append(rr)
        if len(rings[-1]) > 1:
            faces.append(tuple(rings[-1]))
            froles.append(cap or (roles[-1] if roles else role))
        return self._emit(verts, faces, froles, (2 * rmax, h, 2 * rmax), surface)

    def torus(self, cx, y, cz, radius, tube, role, segs=16, sides=6, surface=None, detail=False, keep=False, squash=1.0):
        """A horizontal ring (tokamak, halo) centred on (cx, y, cz); `squash` flattens the tube."""
        if self._skip((2 * (radius + tube), 2 * tube * squash, 2 * (radius + tube)), detail, keep):
            return None
        n = segs if self.lod == 0 else max(8, segs // 2)
        k = sides if self.lod == 0 else max(4, sides - 2)
        verts = []
        for i in range(n):
            a = i / n * math.tau
            for j in range(k):
                b = (j + 0.5) / k * math.tau
                rr = radius + math.cos(b) * tube
                verts.append((cx + math.cos(a) * rr, y + math.sin(b) * tube * squash, cz - math.sin(a) * rr))
        faces = []
        for i in range(n):
            i1 = (i + 1) % n
            for j in range(k):
                j1 = (j + 1) % k
                faces.append((i * k + j, i1 * k + j, i1 * k + j1, i * k + j1))
        return self._emit(verts, faces, role, (2 * (radius + tube), 2 * tube * squash, 2 * (radius + tube)), surface)

    def shell(self, cx, y, cz, profile, role, segs=12, inner=None, surface=None, detail=False, keep=False, squash=1.0, role_of=None):
        """A surface of revolution from a closed profile loop of (radius, height) points: bowls,
        rings and other hollow round shapes whose inside is seen. `inner` is the role of the faces
        of the second half of the loop (the inside of a dish). `squash` scales the shape along Z
        (an oval stadium bowl); `role_of(edge, segment, segments)` picks a role per face."""
        rmax = max(p[0] for p in profile)
        h = max(p[1] for p in profile) - min(p[1] for p in profile)
        if self._skip((2 * rmax, h, 2 * rmax), detail, keep):
            return None
        n = segs if self.lod == 0 else max(6, (segs + 1) // 2)
        count = len(profile)
        verts = []
        for (r, py) in profile:
            for k in range(n):
                a = (k + 0.5) / n * math.tau
                verts.append((cx + math.cos(a) * r, y + py, cz - math.sin(a) * r * squash))
        faces = []
        roles = []
        for i in range(count):
            i1 = (i + 1) % count
            if profile[i][0] < 1e-6 and profile[i1][0] < 1e-6:
                continue
            for k in range(n):
                k1 = (k + 1) % n
                faces.append((i * n + k, i * n + k1, i1 * n + k1, i1 * n + k))
                if role_of:
                    roles.append(role_of(i, k, n) or role)
                else:
                    roles.append(inner if inner and i >= count // 2 else role)
        return self._emit(verts, faces, roles, (2 * rmax, h, 2 * rmax), surface)

    def dome(self, cx, y, cz, r, h, role, segs=10, rings=3, **kw):
        """Half ellipsoid of radius r and height h."""
        n = rings if self.lod == 0 else max(2, rings - 1)
        prof = [(r * math.cos(i / n * math.pi / 2), h * math.sin(i / n * math.pi / 2)) for i in range(n)] + [(0, h)]
        return self.lathe(cx, y, cz, prof, role, segs, **kw)

    def prism(self, profile, a0, a1, role, axis='x', roles=None, cap=None, surface=None, detail=False, keep=False, bevel=0.0):
        """Extrudes a 2D profile along an axis.

        axis 'x': the profile is a list of (z, y) points, extruded from x = a0 to x = a1.
        axis 'z': the profile is a list of (x, y) points, extruded from z = a0 to z = a1.
        axis 'y': the profile is a list of (x, z) points, extruded from y = a0 to y = a1.
        `roles` gives one role per profile edge (edge k runs from point k to point k + 1) and
        `cap` the role of the two end faces.
        """
        us = [p[0] for p in profile]
        vs = [p[1] for p in profile]
        du, dv, da = max(us) - min(us), max(vs) - min(vs), abs(a1 - a0)
        if self._skip((du, dv, da), detail, keep):
            return None
        n = len(profile)

        def pt(u, v, a):
            if axis == 'x':
                return (a, v, u)
            if axis == 'z':
                return (u, v, a)
            return (u, a, v)

        verts = [pt(u, v, a0) for (u, v) in profile] + [pt(u, v, a1) for (u, v) in profile]
        faces = [tuple(range(n)), tuple(range(n, 2 * n))]
        froles = [cap or role, cap or role]
        for k in range(n):
            k1 = (k + 1) % n
            faces.append((k, k1, n + k1, n + k))
            froles.append(roles[k] if roles else role)
        return self._emit(verts, faces, froles, (du, dv, da), surface, bevel)

    def stem(self, cx, y, cz, r, h, role):
        """A three-sided post whose top ends inside what it carries (the trunk of a far tree):
        six triangles, kept at both levels of detail."""
        pts = [(cx + math.cos(a) * r, cz + math.sin(a) * r) for a in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6)]
        part = self.prism(pts, y, y + h, role, 'y', keep=True)
        if part is not None:
            self._drop(part, lambda face: all(abs(p[1] - face[0][1]) < 1e-6 for p in face) and _up(face))
        return part

    def gable(self, cx, y, cz, w, h, d, role, axis='x', overhang=0.03, wall=None, thick=0.018, **kw):
        """Pitched roof over a w x d rectangle centred on (cx, cz), ridge along `axis`.

        With `wall` the two gable ends are walls in that role and the roof is two thin slabs that
        overhang them by `overhang` on every side. Without it (and always in lod1) the roof is one
        solid wedge, as GeoBuilder.gable() draws it."""
        if self._skip((w, h, d), kw.get('detail', False), kw.get('keep', False)):
            return None
        if axis == 'z':
            # Build along X in a frame turned a quarter, so one code path serves both.
            with self.at(cx, 0, cz, turn=1):
                return self.gable(0, y, 0, d, h, w, role, 'x', overhang, wall, thick, **kw)
        half = d / 2
        if wall is None or self.lod == 1:
            prof = [(cz - half, y), (cz + half, y), (cz, y + h)]
            return self.prism(prof, cx - w / 2, cx + w / 2, role, 'x', cap=wall, keep=True)
        slope = h / half
        part = self.prism([(cz - half, y), (cz + half, y), (cz, y + h)], cx - w / 2, cx + w / 2, wall, 'x', surface=False, keep=True)
        # Only the two triangular ends of the gable wall are seen; the slabs cover the rest.
        self._drop(part, lambda pts: len(pts) == 4)
        lift = thick * math.sqrt(1 + slope * slope)
        x0, x1 = cx - w / 2 - overhang, cx + w / 2 + overhang
        ze = half + overhang
        ye = y - overhang * slope + lift
        yr = y + h + lift
        self._surface = 0
        self.slab((x0, ye, cz + ze), (x1, ye, cz + ze), (x1, yr, cz), (x0, yr, cz), role, thick, keep=True)
        self.slab((x1, ye, cz - ze), (x0, ye, cz - ze), (x0, yr, cz), (x1, yr, cz), role, thick, surface=False, keep=True)
        return part

    def hip(self, cx, y, cz, w, h, d, role, ridge=None, top=None, surface=None, detail=False, keep=False):
        """Hip roof over a w x d rectangle. `ridge` is the ridge length (default: the difference
        of the sides; 0 gives a pyramid). A positive `top` cuts the roof flat at that width."""
        if self._skip((w, h, d), detail, keep):
            return None
        x0, x1, z0, z1 = cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2
        along_x = w >= d
        r = abs(w - d) if ridge is None else ridge
        r = max(0.0, min(r, max(w, d)))
        verts = [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]
        faces = [(3, 2, 1, 0)]
        if top:
            hw, hd = (r / 2 + top / 2, top / 2) if along_x else (top / 2, r / 2 + top / 2)
            verts += [(cx - hw, y + h, cz - hd), (cx + hw, y + h, cz - hd), (cx + hw, y + h, cz + hd), (cx - hw, y + h, cz + hd)]
            faces += [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
        elif r < 1e-6:
            verts.append((cx, y + h, cz))
            faces += [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)]
        elif along_x:
            verts += [(cx - r / 2, y + h, cz), (cx + r / 2, y + h, cz)]
            faces += [(0, 1, 5, 4), (1, 2, 5), (2, 3, 4, 5), (3, 0, 4)]
        else:
            verts += [(cx, y + h, cz - r / 2), (cx, y + h, cz + r / 2)]
            faces += [(0, 1, 4), (1, 2, 5, 4), (2, 3, 5), (3, 0, 4, 5)]
        return self._emit(verts, faces, role, (w, h, d), surface)

    def frustum(self, cx, y, cz, w0, d0, w1, d1, h, role, top=None, dx=0.0, dz=0.0, **kw):
        """Tapered box: w0 x d0 at the bottom, w1 x d1 at the top (mansard roofs, hoppers, hulls)."""
        if self._skip((max(w0, w1), h, max(d0, d1)), kw.pop('detail', False), kw.pop('keep', False)):
            return None
        verts = [
            (cx - w0 / 2, y, cz - d0 / 2), (cx + w0 / 2, y, cz - d0 / 2), (cx + w0 / 2, y, cz + d0 / 2), (cx - w0 / 2, y, cz + d0 / 2),
            (cx + dx - w1 / 2, y + h, cz + dz - d1 / 2), (cx + dx + w1 / 2, y + h, cz + dz - d1 / 2),
            (cx + dx + w1 / 2, y + h, cz + dz + d1 / 2), (cx + dx - w1 / 2, y + h, cz + dz + d1 / 2),
        ]
        faces = [(3, 2, 1, 0), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
        roles = [role] * 5 + [top or role]
        return self._emit(verts, faces, roles, (max(w0, w1), h, max(d0, d1)), kw.get('surface'))

    def slab(self, a, b, c, d, role, thick=0.012, under=None, surface=None, detail=False, keep=False):
        """A thin closed panel through four corners (awnings, tilted solar panels, wings, ramps).

        The corners run counter-clockwise seen from the visible side; the panel is thickened
        away from that side."""
        va, vb, vc, vd = (Vector(p) for p in (a, b, c, d))
        n = (vb - va).cross(vc - va)
        if n.length < 1e-9:
            return None
        n.normalize()
        dims = [max(p[i] for p in (a, b, c, d)) - min(p[i] for p in (a, b, c, d)) for i in range(3)]
        big = sorted(dims)
        if self._skip((thick, big[1], big[2]) if big[0] < thick else dims, detail, keep):
            return None
        off = n * thick
        verts = [tuple(va), tuple(vb), tuple(vc), tuple(vd), tuple(va - off), tuple(vb - off), tuple(vc - off), tuple(vd - off)]
        faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        roles = [role, under or role] + [role] * 4
        part = self._emit(verts, faces, roles, (max(big[0], thick), big[1], big[2]), surface, flip_check=False)
        if under is None:
            # The back of a thin panel is never seen from the game's camera.
            back = [tuple(self._stack[-1] @ Vector(v)) for v in verts[4:8]]
            self._drop(part, lambda pts: all(any(_near(p, q) for q in back) for p in pts))
        return part

    def tube(self, points, r, role, segs=4, surface=None, detail=False, keep=False):
        """A pipe or beam of radius r along a polyline (square by default)."""
        lo = [min(p[i] for p in points) for i in range(3)]
        hi = [max(p[i] for p in points) for i in range(3)]
        dims = [max(hi[i] - lo[i], 2 * r) for i in range(3)]
        if self._skip(dims, detail, keep):
            return None
        sid = None
        first = True
        for p, q in zip(points, points[1:]):
            a, b = Vector(p), Vector(q)
            axis = b - a
            if axis.length < 1e-9:
                continue
            axis.normalize()
            side = axis.cross(Vector((0, 1, 0)))
            if side.length < 1e-6:
                side = Vector((1, 0, 0))
            side.normalize()
            up = side.cross(axis)
            ring = []
            for k in range(segs):
                ang = (k + 0.5) / segs * math.pi * 2
                ring.append(side * (math.cos(ang) * r) + up * (math.sin(ang) * r))
            verts = [tuple(a + o) for o in ring] + [tuple(b + o) for o in ring]
            faces = [tuple(range(segs)), tuple(range(segs, 2 * segs))]
            for k in range(segs):
                k1 = (k + 1) % segs
                faces.append((k, k1, segs + k1, segs + k))
            self._emit(verts, faces, role, dims, surface if first else False)
            first = False
        return sid

    def blob(self, cx, y, cz, rx, ry, rz, role, seed=0, jitter=0.18, squash=0.0, surface=None, detail=False, keep=False, floor=None):
        """An irregular low-poly ball (tree crowns, shrubs, rocks), standing on y.

        With `floor` the ball is cut flat at that height: pass a `y` below the floor to get a heap
        or a boulder half sunk into the ground instead of a ball resting on it."""
        if self._skip((2 * rx, 2 * ry, 2 * rz), detail, keep):
            return None
        rng = paint.Rng(f'{self.name}:blob:{seed}:{round(cx, 3)}:{round(cz, 3)}')
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        verts = []
        for v in bm.verts:
            k = 1 + (rng.unit() - 0.5) * 2 * jitter
            vy = v.co.z * k
            if squash and vy < 0:
                vy *= 1 - squash
            py = y + ry + vy * ry
            verts.append((cx + v.co.x * k * rx, py if floor is None else max(py, floor), cz + v.co.y * k * rz))
        index = {v: i for i, v in enumerate(bm.verts)}
        faces = [tuple(index[v] for v in f.verts) for f in bm.faces]
        bm.free()
        if self.lod == 1:
            # The far version is an octahedron-like hull of six points.
            ex = [max(verts, key=lambda p: p[0]), min(verts, key=lambda p: p[0]), max(verts, key=lambda p: p[1]),
                  min(verts, key=lambda p: p[1]), max(verts, key=lambda p: p[2]), min(verts, key=lambda p: p[2])]
            verts = ex
            faces = [(0, 2, 4), (4, 2, 1), (1, 2, 5), (5, 2, 0), (4, 3, 0), (1, 3, 4), (5, 3, 1), (0, 3, 5)]
        return self._emit(verts, faces, role, (2 * rx, 2 * ry, 2 * rz), surface)

    def solid(self, verts, faces, role, roles=None, surface=None, detail=False, keep=False, bevel=0.0):
        """A free-form closed solid from vertices and faces (normals are fixed automatically)."""
        dims = [max(v[i] for v in verts) - min(v[i] for v in verts) for i in range(3)]
        if self._skip(dims, detail, keep):
            return None
        return self._emit(verts, faces, roles or role, dims, surface, bevel)

    def decal(self, a, b, c, d, role, var=None, detail=False):
        """A flat quad drawn just in front of a wall (windows, doors, markings). Counter-clockwise
        seen from outside. It is not a solid: it never hides or occludes anything."""
        if self.lod == 1 and (detail or self._detail):
            return
        mat = self._stack[-1]
        pts = [tuple(mat @ Vector(p)) for p in (a, b, c, d)]
        if mat.determinant() < 0:
            pts.reverse()
        sid = self._group or self._surface
        self._part += 1
        self.polys.append(Poly(pts, self.roles.index(role), sid, self.rng.byte() if var is None else var, True, self._part))

    def flat(self, x, y, z, w, d, role, detail=False):
        """A horizontal marking lying on a surface at height y (parking lines, pads, pools)."""
        e = 0.003
        self.decal((x, y + e, z + d), (x + w, y + e, z + d), (x + w, y + e, z), (x, y + e, z), role, detail=detail)

    # ------------------------------------------------------------------ measures

    @property
    def top(self):
        """Highest point so far."""
        return max((p[1] for poly in self.polys for p in poly.pts), default=0.0)


def _up(pts):
    """Whether a polygon faces straight up."""
    n = len(pts)
    ny = sum((pts[i][2] - pts[(i + 1) % n][2]) * (pts[i][0] + pts[(i + 1) % n][0]) for i in range(n))
    return ny > 0


def _near(p, q):
    return abs(p[0] - q[0]) < 1e-6 and abs(p[1] - q[1]) < 1e-6 and abs(p[2] - q[2]) < 1e-6


def _thin_profile(profile):
    """Every other ring of a lathe profile, keeping both ends."""
    keep = [profile[0]]
    for i in range(1, len(profile) - 1):
        if i % 2 == 0:
            keep.append(profile[i])
    keep.append(profile[-1])
    return keep
