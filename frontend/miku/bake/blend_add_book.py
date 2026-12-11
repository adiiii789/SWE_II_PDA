"""In der Miku-.blend ein Buch anlegen (läuft IN Blender):

  Prop_Buch        aufgeschlagenes Buch (Einband, zwei Seitenblöcke, angedeutete Zeilen), in Lesehaltung vor
                   ihrer Brust; hängt am Knochen UpperBody2 (wandert mit dem Oberkörper)
  Prop_Buch_Seite  eine einzelne Seite auf dem rechten Block - der Viewer blättert sie um (read.js)

Wie Stuhl und Zeigestock: Armature-Modifier mit einer Vertexgruppe -> der Export nimmt beide mit.

  blender -b Miku.blend --python blend_add_book.py
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
coll = bpy.data.collections.get("Collection") or bpy.context.scene.collection
for name in ("Prop_Buch", "Prop_Buch_Seite"):            # mehrmals laufen lassen: vorher entfernen
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)
if bpy.context.view_layer.objects.active is not None and bpy.context.view_layer.objects.active.mode != 'OBJECT':
    bpy.ops.object.mode_set(mode='OBJECT')


def bind(obj, group):
    vg = obj.vertex_groups.new(name=group)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm
    obj.matrix_parent_inverse = arm.matrix_world.inverted()


def material(name, col, rough=0.7):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs["Base Color"].default_value = col
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = 0.0
    m.diffuse_color = col
    return m


def box(bm, x0, x1, y0, y1, z0, z1, mat):
    v = [bm.verts.new((x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    # Reihenfolge: (x,y,z) Bits -> Index x*4 + y*2 + z
    for a, b, c, d in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        bm.faces.new((v[a], v[b], v[c], v[d])).material_index = mat


# Buch-Raum: x = von ihrer linken zur rechten Seite des aufgeschlagenen Buchs, y = zur Oberkante der Seiten,
# z = zur Leserin hin (Normale der Seiten). Maße in m.
W, H, COVER, PAGES = 0.145, 0.105, 0.004, 0.012
bm = bmesh.new()
for s in (-1, 1):                                   # linke / rechte Hälfte
    x0, x1 = sorted((s * 0.003, s * W))
    box(bm, x0, x1, -H, H, -COVER, 0.0, 0)                                      # Einband
    px0, px1 = sorted((s * 0.004, s * (W - 0.006)))
    box(bm, px0, px1, -H + 0.005, H - 0.005, 0.0, PAGES, 1)                     # Seitenblock
    for i in range(9):                                                           # Zeilen (angedeutet)
        y = H - 0.028 - i * 0.018
        lx0, lx1 = sorted((s * 0.018, s * (W - 0.022 - (0.03 if i == 8 else 0))))
        box(bm, lx0, lx1, y - 0.0022, y + 0.0022, PAGES, PAGES + 0.0006, 2)
box(bm, -0.004, 0.004, -H, H, -COVER - 0.004, 0.002, 0)                         # Buchrücken
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
me = bpy.data.meshes.new("Prop_Buch")
bm.to_mesh(me)
bm.free()

pbm = bmesh.new()                                   # die Seite zum Umblättern: liegt auf dem rechten Block
box(pbm, 0.005, W - 0.008, -H + 0.006, H - 0.006, PAGES + 0.0008, PAGES + 0.0016, 0)
for i in range(9):
    y = H - 0.028 - i * 0.018
    box(pbm, 0.018, W - 0.022 - (0.03 if i == 8 else 0), y - 0.0022, y + 0.0022, PAGES + 0.0016, PAGES + 0.0021, 1)
bmesh.ops.recalc_face_normals(pbm, faces=pbm.faces)
pme = bpy.data.meshes.new("Prop_Buch_Seite")
pbm.to_mesh(pme)
pbm.free()

# Lage: vor der Brust (UpperBody2), etwas tiefer, zu ihr hin geneigt. Miku schaut nach -Y, ihre linke Seite ist +X.
B, Wm = arm.data.bones, arm.matrix_world
chest = Wm @ B["UpperBody2"].head_local
center = chest + Vector((0.0, -0.24, -0.10))
tilt = math.radians(48)
x_dir = Vector((-1.0, 0.0, 0.0))                                  # von ihrer linken zur rechten Seite (Leserin)
y_dir = Vector((0.0, -math.cos(tilt), math.sin(tilt)))            # Oberkante: weiter weg und höher
z_dir = x_dir.cross(y_dir)                                        # zur Leserin (nach oben/hinten)
R = Matrix((x_dir, y_dir, z_dir)).transposed().to_4x4()
M = Matrix.Translation(center) @ R
me.transform(M)
pme.transform(M)

cover = material("Buch Einband", (0.55, 0.12, 0.16, 1), 0.6)
paper = material("Buch Seiten", (0.96, 0.93, 0.84, 1), 0.9)
ink = material("Buch Schrift", (0.25, 0.27, 0.33, 1), 0.9)
for m in (cover, paper, ink):
    me.materials.append(m)
for m in (paper, ink):
    pme.materials.append(m)

for nm, mesh in (("Prop_Buch", me), ("Prop_Buch_Seite", pme)):
    obj = bpy.data.objects.new(nm, mesh)
    coll.objects.link(obj)
    bind(obj, "UpperBody2")
print("Buch: Mitte", tuple(round(v, 3) for v in center), "Neigung", round(math.degrees(tilt)), "Grad")
bpy.ops.wm.save_mainfile()
