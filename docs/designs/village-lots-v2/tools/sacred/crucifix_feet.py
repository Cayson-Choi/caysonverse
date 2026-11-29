# Usage: blender -b --factory-startup -P crucifix_feet.py -- <out.obj> <voxel m> <feet tris> [k=v ...]
#   PC: 0.002 1400, phone: 0.002 560 psm=4; params used 2026-11-29: rsx=0.019 rsy=0.022 rsu=0.0 lsx=0.017 lsy=0.02 lsu=0.0
#   then node node/crucifix_feet_merge.mjs <original crucifix glb> <out.obj> <new glb>  (TINT=0.94,0.89,0.84)
# Crossed, nailed feet + a small footrest for the chapel crucifix scan (the antique original lost its feet at the ankles).
# Blender coords: X = gltf x, Y = -gltf z (cross front face at Y=+0.085, figure toward -Y), Z = gltf y (up).
# Parts are ellipsoids fused by a voxel remesh, smoothed, then decimated to TRIS.
import bpy, bmesh, sys, math
from mathutils import Vector, Matrix, Euler
a = sys.argv[sys.argv.index("--")+1:]
OUT = a[0]; VOX = float(a[1]); TRIS = int(a[2])
P = dict(kv.split("=") for kv in a[3:]) if len(a) > 3 else {}
f = lambda k, d: float(P.get(k, d))
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
sc = bpy.context.scene

def ell(c, s, rot=(0, 0, 0), seg=20):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2 + 2, radius=1.0)
    M = Matrix.Translation(Vector(c)) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    return bm

def foot(name, m, ankle, yaw, tilt, k=1.0, shin=(0, 0, -1), sh=(0.018, 0.020, 0.040, 0.030)):
    """m: +1 when the big toe is on +x (local). Local frame: x side, y toward the sole (the cross), z up the leg."""
    parts = []
    R = Euler((tilt, yaw, 0), 'XYZ').to_matrix()
    up = (R.inverted() @ (-Vector(shin).normalized()))               # up the scan's shin, in the foot's frame
    parts.append(ell(tuple(up * sh[3]), (sh[0], sh[1], sh[2]), rot=up.to_track_quat('Z', 'Y').to_euler()))  # lower shin, into the stump
    parts.append(ell((0.020*m, 0.004, 0.006), (0.0085, 0.010, 0.012)))   # medial malleolus
    parts.append(ell((-0.021*m, 0.008, -0.004), (0.0085, 0.010, 0.012)))  # lateral malleolus (lower)
    parts.append(ell((0, 0.024, -0.012), (0.020, 0.016, 0.026)))          # heel, toward the cross
    # the foot itself: a lofted tube ankle -> ball, sole side flat (y = +SOLE), dorsum arched (toward -y)
    SOLE = 0.030
    keys = [  # z, half-width, thickness, x shift (toward the big toe)
        (0.020, 0.023, 0.052, 0.000), (0.000, 0.024, 0.054, 0.000), (-0.030, 0.026, 0.048, 0.001),
        (-0.065, 0.031, 0.038, 0.002), (-0.100, 0.037, 0.029, 0.003), (-0.125, 0.041, 0.024, 0.004), (-0.140, 0.039, 0.020, 0.004)]
    def lerp(z):
        for (z0, *v0), (z1, *v1) in zip(keys, keys[1:]):
            if z1 <= z <= z0:
                t = (z0 - z) / (z0 - z1); t = t * t * (3 - 2 * t)
                return [p + (q - p) * t for p, q in zip(v0, v1)]
        return list(keys[-1][1:]) if z < keys[-1][0] else list(keys[0][1:])
    bm = bmesh.new(); rings = []; NS = 24
    z = keys[0][0]
    while z >= keys[-1][0] - 1e-6:
        w, th, xs = lerp(z); yc = SOLE - th / 2; ring = []
        for i in range(NS):
            a = 2 * math.pi * i / NS; c, s_ = math.cos(a), math.sin(a)
            ys = abs(s_) ** (0.55 if s_ > 0 else 1.0) * (1 if s_ > 0 else -1)   # flatter sole
            ring.append(bm.verts.new((xs * m + w * c, yc + th / 2 * ys, z)))
        rings.append(ring); z -= 0.005
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(NS):
            bm.faces.new((r0[i], r0[(i + 1) % NS], r1[(i + 1) % NS], r1[i]))
    for r in (rings[0], rings[-1]): bm.faces.new(r)
    parts.append(bm)
    toes = [(0.025, 0.0098, 0.044), (0.008, 0.0068, 0.036), (-0.006, 0.0063, 0.032), (-0.019, 0.0058, 0.028), (-0.030, 0.0052, 0.023)]
    for i, (x, r, ln) in enumerate(toes):
        z = -0.130 - ln * 0.5 + abs(x - 0.025) * 0.30
        parts.append(ell((x*m, SOLE - 0.0105 - (0.002 if i == 0 else 0), z), (r, r*0.85, ln*0.5), rot=(0.06, 0, 0), seg=12))
    bm = bmesh.new()
    me = bpy.data.meshes.new(name)
    for p in parts:
        tmp = bpy.data.meshes.new("t"); p.to_mesh(tmp); p.free(); bm.from_mesh(tmp); bpy.data.meshes.remove(tmp)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    ob.matrix_world = Matrix.Translation(Vector(ankle)) @ Euler((tilt, yaw, 0), 'XYZ').to_matrix().to_4x4() @ Matrix.Scale(k, 4)
    return ob

fl = foot("foot_left", -1, (f("lx", 0.043), f("ly", 0.060), f("lz", 0.452)), math.radians(f("lyaw", 8)), math.radians(f("ltilt", 0)), f("k", 1.0), shin=(-0.08, 0.36, -0.93), sh=(f("lsx", 0.022), f("lsy", 0.026), 0.045, f("lsu", 0.03)))
fr = foot("foot_right", +1, (f("rx", -0.030), f("ry", 0.012), f("rz", 0.415)), math.radians(f("ryaw", -26)), math.radians(f("rtilt", 10)), f("k", 1.0), shin=(0.0, 0.49, -0.87), sh=(f("rsx", 0.027), f("rsy", 0.035), 0.050, f("rsu", 0.03)))
bpy.ops.object.select_all(action='DESELECT')
for o in (fl, fr): o.select_set(True)
bpy.context.view_layer.objects.active = fl
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.join(); feet = bpy.context.view_layer.objects.active; feet.name = "feet"
feet.data.remesh_voxel_size = VOX
bpy.ops.object.voxel_remesh()
sm = feet.modifiers.new("s", 'CORRECTIVE_SMOOTH'); sm.iterations = 3; sm.use_only_smooth = True
bpy.ops.object.modifier_apply(modifier="s")
dec = feet.modifiers.new("d", 'DECIMATE'); dec.ratio = min(1.0, TRIS / max(1, len(feet.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier="d")
if f("psm", 0) > 0:  # the phone's low count: a light smooth after the decimate (its collapses leave a saw-tooth on the toes)
    ps = feet.modifiers.new("ps", 'SMOOTH'); ps.iterations = int(f("psm", 0)); ps.factor = 0.5
    bpy.ops.object.modifier_apply(modifier="ps")
bm = bmesh.new(); bm.from_mesh(feet.data)
bmesh.ops.bisect_plane(bm, geom=bm.verts[:]+bm.edges[:]+bm.faces[:], plane_co=(0, 0.084, 0), plane_no=(0, 1, 0), clear_outer=True)
bmesh.ops.triangulate(bm, faces=bm.faces[:])
bm.to_mesh(feet.data); bm.free()
bpy.ops.object.shade_smooth()
feet.data.color_attributes.new("Col", 'FLOAT_COLOR', 'POINT')
feet.data.color_attributes.active_color = feet.data.color_attributes["Col"]
bpy.context.view_layer.objects.active = feet
try:
    bpy.ops.paint.vertex_color_dirt(blur_strength=1.0, blur_iterations=2, clean_angle=3.14159, dirt_angle=0.0, dirt_only=False, normalize=True)
    print("DIRT ok")
except Exception as e:
    print("DIRT fail", e)

# nail through both feet: a forged head on the right foot's instep (ray-cast onto the surface)
nx, nz = f("nx", 0.004), f("nz", 0.335)
hit, loc, nor, _ = feet.ray_cast(Vector((nx, -0.3, nz)), Vector((0, 1, 0)))
print("NAIL hit", hit, tuple(round(v, 3) for v in loc), tuple(round(v, 2) for v in nor))
bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.0085, depth=0.012)
nail = bpy.context.active_object; nail.name = "nail"
nail.matrix_world = Matrix.Translation(loc + nor * 0.003) @ nor.to_track_quat('Z', 'Y').to_matrix().to_4x4() @ Matrix.Rotation(math.pi / 8, 4, 'Z')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.shade_flat()
# footrest (suppedaneum): a small oak block on the post, the toes resting on it
fz = min((feet.matrix_world @ v.co).z for v in feet.data.vertices)
rz = fz - 0.004 - 0.017
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.004, 0.084 - 0.030, rz))
rest = bpy.context.active_object; rest.name = "rest"; rest.scale = (0.150, 0.060, 0.032)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bv = rest.modifiers.new("b", 'BEVEL'); bv.width = 0.005; bv.segments = 2
bpy.ops.object.modifier_apply(modifier="b")
for o in (feet, nail, rest):
    print("PART", o.name, len(o.data.polygons), [round(v, 3) for v in o.dimensions])
bpy.ops.object.select_all(action='SELECT')
bpy.ops.wm.obj_export(filepath=OUT, export_selected_objects=True, export_uv=False, export_materials=False, export_normals=True,
                      export_triangulated_mesh=True, export_colors=True)
