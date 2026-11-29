# Steps (2026-11-29, round 2):
#  1. node node/crucifix_feet_merge.mjs <crucifix.glb> --scan-obj scan.obj   (the scan with its ankle stubs clipped off)
#  2. blender ... -P crucifix_feet_texrender.py (the scan's albedo rendered flat from the front) + python crucifix_feet_atlas.py
#  3. blender -b --factory-startup -P crucifix_feet.py -- feet.obj scan.obj 0.0018 880 8   (phone: 0.003 220 6)
#  4. SCAN_ALBEDO=<scan albedo png> node node/crucifix_feet_merge.mjs <crucifix.glb> feet.obj feet_albedo.png feet_normal.png <out.glb> [256 for the phone]
# Carved crossed feet for the 성당 crucifix scan (the antique original lost its feet at the ankles), 2026-11-29 round 2.
# blender -b --factory-startup -P crucifix_feet.py -- <out.obj> <scan_cut.obj> <voxel m> <body tris> <toe segments> [k=v ...]
#   PC: 0.0018 1500 12 ; phone: 0.003 170 6 (toes as single ellipsoids)
# Blender coords: X = gltf x, Y = -gltf z (cross front face at Y=+0.084, figure toward -Y), Z = gltf y (up).
# Objects written: body (ankles, heels, insteps: ellipsoids + a lofted foot fused by a voxel remesh), toes (5 per foot, carved as
# two phalanx ellipsoids each, separate pieces), nail (a forged square head standing proud), rest (a sloped oak suppedaneum).
# Vertex colour = ambient occlusion baked in Cycles with the scan (legs, cross) as occluder.
import bpy, bmesh, sys, math
from mathutils import Vector, Matrix, Euler
a = sys.argv[sys.argv.index("--") + 1:]
OUT, SCAN, VOX, TRIS, TSEG = a[0], a[1], float(a[2]), int(a[3]), int(a[4])
P = dict(kv.split("=") for kv in a[5:])
f = lambda k, d: float(P.get(k, d))
PHONE = TSEG <= 6
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
sc = bpy.context.scene


def ell(c, s, rot=(0, 0, 0), seg=20, rings=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings or (seg // 2 + 2), radius=1.0)
    M = Matrix.Translation(Vector(c)) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    return bm


def obj_from(name, bms, M=Matrix()):
    me = bpy.data.meshes.new(name)
    acc = bmesh.new()
    for p in bms:
        tmp = bpy.data.meshes.new("t"); p.to_mesh(tmp); p.free(); acc.from_mesh(tmp); bpy.data.meshes.remove(tmp)
    bmesh.ops.recalc_face_normals(acc, faces=acc.faces)
    bmesh.ops.transform(acc, matrix=M, verts=acc.verts)
    acc.to_mesh(me); acc.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    return ob


SOLE = 0.030
KEYS = [  # z, half-width, thickness, x shift toward the big toe
    (0.020, 0.022, 0.050, 0.000), (0.000, 0.023, 0.052, 0.000), (-0.030, 0.025, 0.047, 0.001),
    (-0.060, 0.029, 0.039, 0.002), (-0.092, 0.034, 0.029, 0.003), (-0.110, 0.036, 0.024, 0.004), (-0.120, 0.034, 0.020, 0.004)]


def lerp(z):
    for (z0, *v0), (z1, *v1) in zip(KEYS, KEYS[1:]):
        if z1 <= z <= z0:
            t = (z0 - z) / (z0 - z1); t = t * t * (3 - 2 * t)
            return [p + (q - p) * t for p, q in zip(v0, v1)]
    return list(KEYS[-1][1:]) if z < KEYS[-1][0] else list(KEYS[0][1:])


def body_parts(m, R, shin, sh):
    parts = []
    up = R.inverted() @ (-Vector(shin).normalized())
    parts.append(ell(tuple(up * sh[3]), (sh[0], sh[1], sh[2]), rot=up.to_track_quat('Z', 'Y').to_euler()))  # lower shin, into the stump
    parts.append(ell((0.020 * m, 0.003, 0.006), (0.0095, 0.0105, 0.013)))    # medial malleolus (higher)
    parts.append(ell((-0.021 * m, 0.008, -0.006), (0.0095, 0.0105, 0.013)))  # lateral malleolus (lower)
    parts.append(ell((0, 0.025, -0.010), (0.020, 0.017, 0.028)))             # heel, toward the cross
    bm = bmesh.new(); rings = []; NS = 24
    z = KEYS[0][0]
    while z >= KEYS[-1][0] - 1e-6:
        w, th, xs = lerp(z); yc = SOLE - th / 2; ring = []
        for i in range(NS):
            an = 2 * math.pi * i / NS; c, s_ = math.cos(an), math.sin(an)
            ys = abs(s_) ** (0.55 if s_ > 0 else 1.0) * (1 if s_ > 0 else -1)
            # the arch: the sole's inner edge lifts (medial side, mid-foot)
            arch = 0.006 * max(0.0, c * m) * max(0.0, 1 - abs(z + 0.06) / 0.05) if s_ > 0 else 0.0
            ring.append(bm.verts.new((xs * m + w * c, yc + th / 2 * ys - arch, z)))
        rings.append(ring); z -= 0.005
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(NS):
            bm.faces.new((r0[i], r0[(i + 1) % NS], r1[(i + 1) % NS], r1[i]))
    for r in (rings[0], rings[-1]): bm.faces.new(r)
    parts.append(bm)
    return parts


# toes: x (big toe side +), radius, length; their roots along the ball's arc
TOES = [(0.0225, 0.0098, 0.050), (0.0065, 0.0068, 0.043), (-0.0065, 0.0064, 0.038), (-0.0180, 0.0059, 0.032), (-0.0280, 0.0053, 0.026)]


def toe_parts(m):
    parts = []
    for i, (x, r, ln) in enumerate(TOES):
        z0 = -0.108 + abs(x - 0.0225) * 0.30       # the root, on the ball's arc
        y0 = SOLE - 0.011
        if TSEG <= 8:   # one carved ellipsoid per toe (the budgets): its root in the ball, its tip curled a little to the sole
            parts.append(ell((x * m, y0 + 0.0015, z0 - ln * 0.46), (r * 0.97, r * 0.8, ln * 0.5), rot=(-0.12, 0, 0), seg=TSEG, rings=TSEG // 2 + 1))
            if i == 0 and not PHONE:
                parts.append(ell((x * m, y0 + 0.0015 - r * 0.66, z0 - ln * 0.78), (r * 0.6, r * 0.12, ln * 0.14), rot=(-0.12, 0, 0), seg=6, rings=4))
            continue
        # proximal phalanx, then the distal one turned a little toward the sole (a carved toe's knuckle and pad)
        parts.append(ell((x * m, y0, z0 - ln * 0.30), (r, r * 0.82, ln * 0.34), seg=TSEG, rings=TSEG // 2 + 1))
        parts.append(ell((x * m * 1.02, y0 + 0.0025, z0 - ln * 0.74), (r * 0.93, r * 0.74, ln * 0.27), rot=(-0.25, 0, 0), seg=TSEG, rings=TSEG // 2 + 1))
        # the big toe's nail plate on its distal segment (a carver's flat oval)
        if i == 0: parts.append(ell((x * m * 1.02, y0 + 0.0025 - r * 0.62, z0 - ln * 0.80), (r * 0.62, r * 0.12, ln * 0.14), rot=(-0.25, 0, 0), seg=6, rings=4))
    return parts


feet_def = [  # name, medial sign, ankle, yaw, tilt, shin dir, shin piece (sx, sy, sz, up)
    ("left", -1, (f("lx", 0.043), f("ly", 0.060), f("lz", 0.452)), math.radians(f("lyaw", 8)), math.radians(f("ltilt", 0)), (-0.08, 0.36, -0.93), (f("lsx", 0.017), f("lsy", 0.020), 0.045, f("lsu", 0.0))),
    ("right", 1, (f("rx", -0.030), f("ry", 0.012), f("rz", 0.415)), math.radians(f("ryaw", -26)), math.radians(f("rtilt", 10)), (0.0, 0.49, -0.87), (f("rsx", 0.019), f("rsy", 0.022), 0.050, f("rsu", 0.0))),
]
bodies, toes = [], []
for name, m, ankle, yaw, tilt, shin, sh in feet_def:
    R = Euler((tilt, yaw, 0), 'XYZ').to_matrix()
    M = Matrix.Translation(Vector(ankle)) @ R.to_4x4()
    bodies.append(obj_from("body_" + name, body_parts(m, R, shin, sh), M))
    toes.append(obj_from("toes_" + name, toe_parts(m), M))


def join(obs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = name
    return o


body = join(bodies, "body")
body.data.remesh_voxel_size = VOX
bpy.context.view_layer.objects.active = body
bpy.ops.object.voxel_remesh()
sm = body.modifiers.new("s", 'CORRECTIVE_SMOOTH'); sm.iterations = 3; sm.use_only_smooth = True
bpy.ops.object.modifier_apply(modifier="s")
dec = body.modifiers.new("d", 'DECIMATE'); dec.ratio = min(1.0, TRIS / max(1, len(body.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier="d")
toe = join(toes, "toes")

# the ankles grow out of the scan's legs: near the cut, the body's surface is drawn onto the scan's (a shrinkwrap faded in over
# the last few centimetres, kept a hair inside so the scan's own surface draws above the join)
bpy.ops.wm.obj_import(filepath=SCAN)
scan = [o for o in sc.objects if o not in (body, toe)]
for so in scan: so.name = "scan"
CUT_R, CUT_L, XS = 0.43, 0.465, 0.012
vg = body.vertex_groups.new(name="wrap")
for v in body.data.vertices:
    co = body.matrix_world @ v.co
    cut = CUT_R if co.x < XS else CUT_L
    w = min(1.0, max(0.0, (co.z - (cut - f("wlo", 0.03))) / f("wspan", 0.026)))
    w = min(w, max(0.0, min(1.0, (cut + 0.022 - co.z) / 0.012)))   # and back inside the leg above the join
    if w > 0: vg.add([v.index], w * w * (3 - 2 * w), 'REPLACE')
sw = body.modifiers.new("w", 'SHRINKWRAP'); sw.target = scan[0]; sw.wrap_method = 'NEAREST_SURFACEPOINT'; sw.offset = f("woff", 0.0008); sw.vertex_group = "wrap"
bpy.context.view_layer.objects.active = body
bpy.ops.object.modifier_apply(modifier="w")


def clip(o):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0.084, 0), plane_no=(0, 1, 0), clear_outer=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(o.data); bm.free()


for o in (body, toe):
    clip(o)
    for p in o.data.polygons: p.use_smooth = True

# the nail: a forged square head standing ~5 mm proud of the right instep, its shank into both feet
nx, nz = f("nx", 0.004), f("nz", 0.338)
deps = bpy.context.evaluated_depsgraph_get()
hit, loc, nor, _, _, _ = sc.ray_cast(deps, Vector((nx, -0.3, nz)), Vector((0, 1, 0)))
print("NAIL", hit, tuple(round(v, 3) for v in loc), tuple(round(v, 2) for v in nor))
bm = bmesh.new()
H, Wd, Tp = 0.0055, 0.0085, 0.55   # head height, half width, top / base ratio (a forged, slightly domed pyramid)
vs = [bm.verts.new((sx * Wd, sy * Wd, 0)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
vt = [bm.verts.new((sx * Wd * Tp, sy * Wd * Tp, H)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
cap = bm.verts.new((0, 0, H + 0.0012))
for i in range(4):
    j = (i + 1) % 4
    bm.faces.new((vs[i], vs[j], vt[j], vt[i])); bm.faces.new((vt[i], vt[j], cap))
me = bpy.data.meshes.new("nail"); bm.to_mesh(me); bm.free()
nail = bpy.data.objects.new("nail", me); sc.collection.objects.link(nail)
nail.matrix_world = Matrix.Translation(loc - nor * 0.0015) @ nor.to_track_quat('Z', 'Y').to_matrix().to_4x4() @ Matrix.Rotation(math.radians(12), 4, 'Z')
for p in nail.data.polygons: p.use_smooth = False

# the suppedaneum: a small oak block, its top sloping down to the front, under the toes
fz = min(min((o.matrix_world @ v.co).z for v in o.data.vertices) for o in (body, toe))
bm = bmesh.new()
x0, x1, yb, yf = -0.072, 0.080, 0.084, 0.026
zt_b, zt_f, zb = fz + 0.006, fz - 0.010, fz - 0.040   # the top slopes 16 mm over its 58 mm depth
pts = [(x0, yb, zb), (x1, yb, zb), (x1, yf, zb), (x0, yf, zb), (x0, yb, zt_b), (x1, yb, zt_b), (x1, yf, zt_f), (x0, yf, zt_f)]
V = [bm.verts.new(p) for p in pts]
for q in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
    bm.faces.new([V[i] for i in q])
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bmesh.ops.bevel(bm, geom=[e for e in bm.edges], offset=0.003, segments=1, affect='EDGES')
me = bpy.data.meshes.new("rest"); bm.to_mesh(me); bm.free()
rest = bpy.data.objects.new("rest", me); sc.collection.objects.link(rest)

# ambient occlusion into the vertex colours, the scan (legs, cross) and the pieces themselves occluding
sc.render.engine = 'CYCLES'; sc.cycles.samples = 48; sc.cycles.device = 'CPU'
sc.world = sc.world or bpy.data.worlds.new("w")
mine = (body, toe, nail, rest)
for o in mine:
    o.data.color_attributes.new("Col", 'FLOAT_COLOR', 'POINT')
    o.data.color_attributes.active_color = o.data.color_attributes["Col"]
    mt = bpy.data.materials.new("m_" + o.name); mt.use_nodes = True; o.data.materials.append(mt)
for o in mine:
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
for o in mine:
    print("PART", o.name, len(o.data.polygons), [round(v, 3) for v in o.dimensions])
bpy.ops.object.select_all(action='DESELECT')
for o in mine: o.select_set(True)
for o in scan: o.select_set(False)
bpy.ops.wm.obj_export(filepath=OUT, export_selected_objects=True, export_uv=False, export_materials=False, export_normals=True,
                      export_triangulated_mesh=True, export_colors=True)
