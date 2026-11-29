# The 성당 crucifix from the original museum scan, as it is (owner 2026-11-29, option A: "원본 그대로"):
# "Crucified Christ" from St. Jadwiga's hospital, Museum of the Biecz Land AH/1273, digitised by RDW MIC /
# Małopolska's Virtual Museums, CC0 (Zenodo 21567941, Sketchfab d2404e52b2d144e18f0621903c98c06a).
# The corpus (its own material) and its cross are decimated apart, re-unwrapped, and their colour (the scan's own dark warm
# wood, no recolour) and tangent normals baked from the full scan. 2.4 m tall, origin at the bottom centre, front +Z (glTF).
#   blender -b --factory-startup -P crucifix_scan_lod.py -- <scan.glb> <out.glb> <corpus tris> <cross tris> <corpus tex> <cross tex> <node name>
#   PC:    ... 14500 1500 1024 512 lotstatue__lot_chapel_nave_crucifix
#   phone: ... 5000 900 512 256 lotstatue__lot_chapel_nave_crucifix_phone
# Then the PNG maps go to KTX2 with node/ktx2_glb.mjs.
import bpy, bmesh, sys, os, math
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT, T_CORPUS, T_CROSS, X_CORPUS, X_CROSS, NAME = a[0], a[1], int(a[2]), int(a[3]), int(a[4]), int(a[5]), a[6]
HEIGHT = 2.4
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.import_scene.gltf(filepath=SRC)
sc = bpy.context.scene
meshes = [o for o in sc.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')


def join(obs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name
    return o


corpus_parts = [o for o in meshes if o.data.materials[0].name == 'material_1']
cross_parts = [o for o in meshes if o.data.materials[0].name == 'material_0']
corpus_hi = join(corpus_parts, "corpus_hi")
cross_hi = join(cross_parts, "cross_hi")
for o in (corpus_hi, cross_hi):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    o.matrix_world = o.matrix_world.copy()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in list(sc.objects):
    if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
# scale and place: 2.4 m, bottom at 0, centred in x and in depth (Blender Y; the figure toward -Y = glTF +Z)
vs = [v.co for o in (corpus_hi, cross_hi) for v in o.data.vertices]
mn = Vector([min(v[i] for v in vs) for i in range(3)]); mx = Vector([max(v[i] for v in vs) for i in range(3)])
s = HEIGHT / (mx.z - mn.z)
M = Matrix.Scale(s, 4) @ Matrix.Translation(Vector((-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z)))
for o in (corpus_hi, cross_hi):
    o.data.transform(M); o.data.update()
print("SIZE", [round((mx[i] - mn[i]) * s, 3) for i in range(3)])


def low_from(hi, tris, name):
    lo = hi.copy(); lo.data = hi.data.copy(); lo.name = name; sc.collection.objects.link(lo)
    bm = bmesh.new(); bm.from_mesh(lo.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(lo.data); bm.free()
    bpy.ops.object.select_all(action='DESELECT'); lo.select_set(True); bpy.context.view_layer.objects.active = lo
    d = lo.modifiers.new("d", 'DECIMATE'); d.ratio = min(1.0, tris / max(1, len(lo.data.polygons)))
    bpy.ops.object.modifier_apply(modifier="d")
    lo.data.materials.clear()
    while lo.data.uv_layers: lo.data.uv_layers.remove(lo.data.uv_layers[0])
    lo.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    for p in lo.data.polygons: p.use_smooth = True
    print("LOW", name, len(lo.data.polygons))
    return lo


def bake(hi, lo, res, matname):
    col = bpy.data.images.new(matname + "_albedo", res, res); col.colorspace_settings.name = 'sRGB'
    nor = bpy.data.images.new(matname + "_normal", res, res); nor.colorspace_settings.name = 'Non-Color'
    m = bpy.data.materials.new(matname); m.use_nodes = True; nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tc = nt.nodes.new("ShaderNodeTexImage"); tc.image = col
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = nor
    lo.data.materials.append(m)
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 8; sc.cycles.device = 'CPU'
    bk = sc.render.bake
    bk.use_selected_to_active = True; bk.cage_extrusion = 0.012; bk.max_ray_distance = 0.03; bk.margin = 4
    bpy.ops.object.select_all(action='DESELECT'); hi.select_set(True); lo.select_set(True); bpy.context.view_layer.objects.active = lo
    nt.nodes.active = tc
    bk.use_pass_direct = False; bk.use_pass_indirect = False; bk.use_pass_color = True
    bpy.ops.object.bake(type='DIFFUSE')
    nt.nodes.active = tn
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')
    nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])
    nm = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(tn.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Roughness"].default_value = 0.62; bsdf.inputs["Metallic"].default_value = 0.0
    for img in (col, nor):
        img.filepath_raw = os.path.join(os.path.dirname(OUT), img.name + ".png"); img.file_format = 'PNG'; img.save()


c_lo = low_from(corpus_hi, T_CORPUS, "corpus_lo")
x_lo = low_from(cross_hi, T_CROSS, "cross_lo")
bake(corpus_hi, c_lo, X_CORPUS, "lotstatue__lot_chapel_nave_crucifix_mat")
bake(cross_hi, x_lo, X_CROSS, "lotstatue__lot_chapel_nave_crucifix_cross_mat")
for o in (corpus_hi, cross_hi): bpy.data.objects.remove(o, do_unlink=True)
node = join([c_lo, x_lo], NAME)
bpy.ops.object.select_all(action='DESELECT'); node.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_image_format='AUTO', export_yup=True,
                          export_apply=True, export_tangents=False, export_texcoords=True, export_normals=True)
print("TRIS", sum(len(p.vertices) - 2 for p in node.data.polygons))
