"""In der Miku-.blend Requisiten anlegen (läuft IN Blender):

  Prop_Stuhl       Stuhl aus "Arona room" (CC BY 4.0, C4_62195), auf Mikus Größe skaliert (Sitzfläche 0,42 m),
                   steht dort, wo sie beim Sitzen sitzt (hinter ihr), Blick wie Miku. Hängt am Knochen Root.
  Prop_Zeigestock  Zeigestock in der linken Hand, hängt am Knochen Wrist.L (wandert mit der Hand).

Beide über einen Armature-Modifier (eine Vertexgruppe, Gewicht 1) - so nimmt der Export (blend_export_glb.py)
sie ohne Änderung mit. Im Viewer sind sie unsichtbar, bis sie gebraucht werden (chair.js, gestures.js).

  blender -b Miku.blend --python blend_add_props.py -- "Arona room.glb"
"""
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

room_glb = sys.argv[sys.argv.index("--") + 1]
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
coll = bpy.data.collections.get("Collection") or bpy.context.scene.collection

for name in ("Prop_Stuhl", "Prop_Zeigestock"):          # zweimal laufen lassen: vorher entfernen
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)

if bpy.context.view_layer.objects.active is not None and bpy.context.view_layer.objects.active.mode != 'OBJECT':
    bpy.ops.object.mode_set(mode='OBJECT')


def bind(obj, group):
    """Alle Vertices fest an einen Knochen hängen (Armature-Modifier wie beim Miku-Mesh)."""
    vg = obj.vertex_groups.new(name=group)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm
    obj.matrix_parent_inverse = arm.matrix_world.inverted()


# ---------------------------------------------------------------- Stuhl aus dem Raum
before_objs = set(bpy.data.objects)
before_mats = set(bpy.data.materials)
before_imgs = set(bpy.data.images)
tmp = bpy.data.collections.new("a3d_tmp_import")
bpy.context.scene.collection.children.link(tmp)
layer_coll = bpy.context.view_layer.layer_collection.children[tmp.name]
bpy.context.view_layer.active_layer_collection = layer_coll
bpy.ops.import_scene.gltf(filepath=room_glb)
imported = [o for o in bpy.data.objects if o not in before_objs]
chair = next(o for o in imported if o.name.startswith("Chair") and o.type == 'EMPTY' and o.name == "Chair")
parts = [o for o in chair.children_recursive if o.type == 'MESH']
print("Stuhl-Teile:", len(parts))

# Teile kopieren (Daten werden von anderen Stühlen mitbenutzt), Weltlage einrechnen, zusammenfügen
me = bpy.data.meshes.new("Prop_Stuhl")
bm = bmesh.new()
mats = []
for p in parts:
    pm = p.data.copy()
    pm.transform(p.matrix_world)
    tb = bmesh.new()
    tb.from_mesh(pm)
    offset = len(mats)
    for s in p.material_slots:
        mats.append(s.material)
    for f in tb.faces:
        f.material_index += offset
    tmp_me = bpy.data.meshes.new("a3d_tmp")
    tb.to_mesh(tmp_me)
    tb.free()
    bm.from_mesh(tmp_me)
    bpy.data.meshes.remove(tmp_me)
    bpy.data.meshes.remove(pm)
bm.to_mesh(me)
bm.free()
# gleiche Materialien zusammenlegen
uniq = []
for m in mats:
    if m not in uniq:
        uniq.append(m)
remap = [uniq.index(m) for m in mats]
for poly in me.polygons:
    poly.material_index = remap[poly.material_index]
names = {"Material.002": "Stuhl Gestell", "Material.007": "Stuhl Kappen"}
for m in uniq:
    nm = names.get(m.name, "Stuhl Holz")
    copy = m.copy()
    copy.name = nm
    me.materials.append(copy)
obj = bpy.data.objects.new("Prop_Stuhl", me)
coll.objects.link(obj)

# Ausrichten: Im Raum zeigt die Sitzfläche nach +X (Lehne bei kleinem x) -> nach -Y drehen (wie Miku)
co = [v.co.copy() for v in me.vertices]
lo = Vector((min(c.x for c in co), min(c.y for c in co), min(c.z for c in co)))
hi = Vector((max(c.x for c in co), max(c.y for c in co), max(c.z for c in co)))
seat_raw_top = 0.247 / 0.1442                       # Oberkante Sitz im Raum-Maßstab (gemessen, room_chair_parts.py)
seat_raw_center_x = lo.x + 0.177 / 0.1442           # Mitte der Sitzfläche (vom Rücken aus)
SEAT_HEIGHT = 0.42
s = SEAT_HEIGHT / seat_raw_top
center = Vector((seat_raw_center_x, (lo.y + hi.y) / 2, lo.z))
M = (Matrix.Translation(Vector((0.0, 0.235, 0.0)))                    # Sitzmitte 0,235 m hinter Miku (Blender +Y = hinten)
     @ Matrix.Rotation(math.radians(-90), 4, 'Z')                      # +X -> -Y
     @ Matrix.Scale(s, 4)
     @ Matrix.Translation(-center))
me.transform(M)
me.update()
co = [v.co for v in me.vertices]
print("Stuhl: Maßstab %.4f, Box x %.3f..%.3f y %.3f..%.3f z %.3f..%.3f" % (
    s, min(c.x for c in co), max(c.x for c in co), min(c.y for c in co), max(c.y for c in co), min(c.z for c in co), max(c.z for c in co)))
bind(obj, "Root")

# Import wieder entfernen (nur der Stuhl bleibt), Bilder des Holzes einpacken
for o in imported:
    bpy.data.objects.remove(o, do_unlink=True)
bpy.data.collections.remove(tmp)
bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection
for m in [m for m in bpy.data.materials if m not in before_mats and m.users == 0]:
    bpy.data.materials.remove(m)
for img in [i for i in bpy.data.images if i not in before_imgs]:
    if img.users == 0:
        bpy.data.images.remove(img)
    elif not img.packed_file:
        img.pack()
for m in me.materials:
    print("  Material", m.name, [n.image.name for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image] if m.use_nodes else "")
for o in [o for o in bpy.data.objects if o.type in ('LIGHT', 'CAMERA') and o not in before_objs]:
    bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------- Zeigestock (linke Hand)
B = arm.data.bones
W = arm.matrix_world
wrist, idx, mid, thumb = (W @ B["Wrist.L"].head_local, W @ B["Index1.L"].head_local,
                          W @ B["Middle1.L"].head_local, W @ B["Thumb1.L"].head_local)
d = ((idx + mid) / 2 - wrist).normalized()                             # Richtung der Hand (zu den Fingern)
side = thumb - mid
side = (side - d * side.dot(d)).normalized()                           # zur Daumenseite
base = wrist + d * 0.045 + side * 0.012                                # mitten in der Hand
up = d.cross(side).normalized()
R = Matrix((side, up, d)).transposed().to_4x4()                         # lokale z-Achse = Stabrichtung
Rt = Matrix.Translation(base) @ R


def ring(bm, z, r, n=12):
    return [bm.verts.new((r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z)) for i in range(n)]


def tube(bm, z0, z1, r0, r1, mat, n=12, cap0=True, cap1=True):
    a, b = ring(bm, z0, r0, n), ring(bm, z1, r1, n)
    for i in range(n):
        f = bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        f.material_index = mat
    if cap0:
        bm.faces.new(list(reversed(a))).material_index = mat
    if cap1:
        bm.faces.new(b).material_index = mat


sbm = bmesh.new()
tube(sbm, -0.055, 0.065, 0.0105, 0.0100, 0)             # Griff
tube(sbm, 0.065, 0.50, 0.0058, 0.0042, 1)               # Stab
tube(sbm, 0.50, 0.522, 0.0075, 0.0075, 2)               # Spitze
sphere = bmesh.ops.create_uvsphere(sbm, u_segments=12, v_segments=8, radius=0.0078)
for v in sphere["verts"]:
    v.co.z += 0.522
for f in {f for v in sphere["verts"] for f in v.link_faces}:
    f.material_index = 2
bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
sme = bpy.data.meshes.new("Prop_Zeigestock")
sbm.to_mesh(sme)
sbm.free()
sme.transform(Rt)
for nm, col, rough in (("Zeigestock Griff", (0.10, 0.07, 0.06, 1), 0.6), ("Zeigestock Holz", (0.78, 0.55, 0.32, 1), 0.5),
                       ("Zeigestock Spitze", (0.85, 0.12, 0.16, 1), 0.4)):
    m = bpy.data.materials.get(nm) or bpy.data.materials.new(nm)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs["Base Color"].default_value = col
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = 0.0
    m.diffuse_color = col
    sme.materials.append(m)
for p in sme.polygons:
    p.use_smooth = True
stick = bpy.data.objects.new("Prop_Zeigestock", sme)
coll.objects.link(stick)
bind(stick, "Wrist.L")
print("Zeigestock: Griff bei", tuple(round(v, 3) for v in base), "Richtung", tuple(round(v, 3) for v in d))

bpy.ops.wm.save_mainfile()
print("gespeichert:", bpy.data.filepath)
