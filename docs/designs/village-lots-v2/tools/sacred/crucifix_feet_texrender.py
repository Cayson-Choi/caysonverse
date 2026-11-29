import bpy, sys, math
from mathutils import Vector
a = sys.argv[sys.argv.index("--")+1:]
obj, img, out, cx, cy, w, h, ppm = a[0], a[1], a[2], float(a[3]), float(a[4]), float(a[5]), float(a[6]), float(a[7])
view = a[8] if len(a) > 8 else "front"
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.wm.obj_import(filepath=obj)
ob = bpy.context.selected_objects[0]
m = bpy.data.materials.new("e"); m.use_nodes = True; nt = m.node_tree
for n in list(nt.nodes): nt.nodes.remove(n)
t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(img); t.interpolation = 'Closest'
if view == "normal": t.image.colorspace_settings.name = 'Non-Color'
e = nt.nodes.new("ShaderNodeEmission"); o = nt.nodes.new("ShaderNodeOutputMaterial")
nt.links.new(t.outputs[0], e.inputs[0]); nt.links.new(e.outputs[0], o.inputs[0])
ob.data.materials.clear(); ob.data.materials.append(m)
sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
sc.view_settings.view_transform = 'Standard'
sc.render.resolution_x = int(w * ppm); sc.render.resolution_y = int(h * ppm)
sc.render.film_transparent = True
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = max(w, h)
cam.location = (cx, -2.0, cy); cam.rotation_euler = (math.pi/2, 0, 0)
cam.data.clip_end = 10
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
