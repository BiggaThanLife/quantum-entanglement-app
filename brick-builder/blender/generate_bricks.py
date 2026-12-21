"""Build every part in assets/parts.json as a mesh and export one .glb per part,
plus all of them packed into assets/bricks/models.json (glTF JSON).

Run with the Blender app:
    blender --background --python blender/generate_bricks.py
or with the bpy module (pip install bpy):
    python blender/generate_bricks.py

Optional: add  -- --preview  to also render assets/bricks/preview.png.

Units: 1 Blender unit = 1 stud (8 mm). One plate is 0.4 tall, a brick 1.2.
Bricks are modelled with their minimum corner at the origin, so the game can
place them on the stud grid without offsets. Colour is applied by the game,
so every mesh is exported with a plain grey material.
"""
import base64
import json
import math
import struct
import os
import sys

import bpy  # must come first: with the pip bpy module, bmesh only exists after it
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PARTS_FILE = os.path.join(ROOT, "assets", "parts.json")
OUT_DIR = os.path.join(ROOT, "assets", "bricks")

PLATE = 0.4      # plate height in studs (3.2 mm / 8 mm)
GAP = 0.02       # visual gap between neighbouring bricks
STUD_R = 0.3     # stud radius (4.8 mm diameter)
STUD_H = 0.2     # stud height (1.7 mm)
BEVEL = 0.035
SLOPE_LIP = 0.3  # height of the front edge of a slope


def g(x, y, z):
    """Game space (x right, y up, z towards the viewer) to Blender space (z up).

    The glTF exporter turns Blender's (x, y, z) into (x, z, -y), so writing the
    game's z as -y here lands it back on the game's z in the exported file.
    """
    return Vector((x, -z, y))


def add_box(bm, w, h, d):
    """Bevelled box covering x 0..w, y 0..h, z 0..d (game space), less the gap."""
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    half = GAP / 2
    for v in verts:
        # create_cube spans -0.5..0.5; v.co is Blender space (x, y=-z_game, z=y_game)
        gx = half + (v.co.x + 0.5) * (w - GAP)
        gz = half + (-v.co.y + 0.5) * (d - GAP)
        gy = (v.co.z + 0.5) * (h - 0.005)
        v.co = g(gx, gy, gz)
    edges = list({e for v in verts for e in v.link_edges})
    bmesh.ops.bevel(bm, geom=edges + verts, offset=BEVEL, segments=2,
                    affect="EDGES", profile=0.5)


def add_slope(bm, w, h, d):
    """Wedge: full height over the back stud row (z 0..1), sloping down to z = d."""
    half = GAP / 2
    profile = [(half, 0), (d - half, 0), (d - half, SLOPE_LIP), (1.0, h - 0.005), (half, h - 0.005)]
    sides = []
    for x in (half, w - half):
        sides.append([bm.verts.new(g(x, py, pz)) for (pz, py) in profile])
    a, b = sides
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    n = len(profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], b[i], b[j], a[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])


def add_round(bm, w, h, d):
    """Cylinder of diameter w (less the gap), bevelled at the top and bottom rims."""
    r = w / 2 - GAP / 2
    m = Matrix.Translation(g(w / 2, h / 2, d / 2)) @ Matrix.Rotation(0, 4, "X")
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40,
                                radius1=r, radius2=r, depth=h - 0.005, matrix=m)
    verts = res["verts"]
    rims = [e for v in verts for e in v.link_edges if all(len(f.verts) > 4 for f in e.link_faces[:1]) or len(e.link_faces) == 2]
    rim_edges = list({e for e in rims if any(len(f.verts) > 4 for f in e.link_faces)})
    bmesh.ops.bevel(bm, geom=rim_edges, offset=BEVEL * 0.8, segments=2, affect="EDGES", profile=0.5)
    for f in bm.faces:
        if len(f.verts) == 4 and any(v in verts for v in f.verts):
            f.smooth = True


def add_stud(bm, x, top, z):
    m = Matrix.Translation(g(x, top + STUD_H / 2, z))
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24,
                                radius1=STUD_R, radius2=STUD_R, depth=STUD_H, matrix=m)
    for v in res["verts"]:
        for f in v.link_faces:
            if len(f.verts) == 4:
                f.smooth = True


def build_part(p):
    w, d, kind = p["w"], p["d"], p["kind"]
    h = p["h"] * PLATE
    bm = bmesh.new()
    if kind == "round":
        add_round(bm, w, h, d)
        if p.get("base") != "tile":
            for i in range(w):
                for j in range(d):
                    cx, cz = i + 0.5, j + 0.5
                    if w == 1 or math.hypot(cx - w / 2, cz - d / 2) <= w / 2 - 0.25:
                        add_stud(bm, cx, h, cz)
        stud_rows = range(0)
    elif kind == "slope":
        add_slope(bm, w, h, d)
        stud_rows = range(1)          # only the flat back row carries studs
    else:
        add_box(bm, w, h, d)
        stud_rows = range(d) if kind != "tile" else range(0)
    for i in range(w if kind != "round" else 0):
        for j in stud_rows:
            add_stud(bm, i + 0.5, h, j + 0.5)
    me = bpy.data.meshes.new(p["id"])
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(p["id"], me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def grey_material():
    mat = bpy.data.materials.new("brick")
    mat.diffuse_color = (0.8, 0.8, 0.8, 1.0)
    return mat


def export_one(ob, path):
    for o in bpy.context.scene.objects:
        o.select_set(o is ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_apply=True, export_yup=True, export_materials="EXPORT")


def glb_to_gltf(path):
    """Read a .glb and return the same model as glTF JSON with its buffer embedded.

    Some hosts won't serve .glb files, so every model is also packed into one
    models.json, which three.js's GLTFLoader can parse directly.
    """
    with open(path, "rb") as f:
        data = f.read()
    off, doc, binary = 12, None, b""
    while off < len(data):
        length, kind = struct.unpack_from("<I4s", data, off)
        chunk = data[off + 8: off + 8 + length]
        if kind == b"JSON":
            doc = json.loads(chunk)
        elif kind == b"BIN\x00":
            binary = chunk
        off += 8 + length
    doc["buffers"][0]["uri"] = "data:application/octet-stream;base64," + base64.b64encode(binary).decode()
    return doc


def render_preview(objects, path):
    """Lay the parts out in rows and render a quick Cycles image."""
    scene = bpy.context.scene
    x = z = row_d = 0.0
    for ob in objects:
        p = ob["part"]
        if x + p["w"] > 24:
            x, z, row_d = 0.0, z + row_d + 1.5, 0.0
        ob.location = g(x, 0, z)
        x += p["w"] + 1.0
        row_d = max(row_d, p["d"])
        ob.hide_render = False
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = g(12, 26, z + row_d + 22)
    target = g(12, 0, (z + row_d) / 2)
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_data.lens = 40
    scene.camera = cam
    # Cycles on the CPU, so the preview also renders on machines without a GPU.
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    world = bpy.data.worlds.new("w")
    world.color = (0.9, 0.92, 0.95)
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(40), math.radians(10), math.radians(30))
    scene.collection.objects.link(sun)
    palette = [(0.79, 0.02, 0.01), (0.0, 0.33, 0.75), (0.95, 0.8, 0.22), (0.14, 0.47, 0.25),
               (1.0, 0.54, 0.09), (0.9, 0.9, 0.9), (0.21, 0.68, 0.75)]
    for i, ob in enumerate(objects):
        m = bpy.data.materials.new(f"p{i}")
        m.diffuse_color = (*palette[i % len(palette)], 1.0)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*palette[i % len(palette)], 1.0)
            bsdf.inputs["Roughness"].default_value = 0.3
        ob.data.materials.clear()
        ob.data.materials.append(m)
    scene.render.resolution_x, scene.render.resolution_y = 1200, 800
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with open(PARTS_FILE) as f:
        parts = json.load(f)["parts"]
    os.makedirs(OUT_DIR, exist_ok=True)
    mat = grey_material()
    built, objects = [], []
    for p in parts:
        ob = build_part(p)
        ob.data.materials.append(mat)
        ob["part"] = p
        export_one(ob, os.path.join(OUT_DIR, p["id"] + ".glb"))
        built.append(p["id"])
        objects.append(ob)
        print("built", p["id"], p["name"])
    models = {pid: glb_to_gltf(os.path.join(OUT_DIR, pid + ".glb")) for pid in built}
    with open(os.path.join(OUT_DIR, "models.json"), "w") as f:
        json.dump(models, f, separators=(",", ":"))
    with open(os.path.join(OUT_DIR, "catalog.json"), "w") as f:
        json.dump({"generator": "blender/generate_bricks.py",
                   "blender": bpy.app.version_string, "parts": built}, f, indent=1)
    if "--preview" in argv:
        render_preview(objects, os.path.join(OUT_DIR, "preview.png"))
    print(f"done: {len(built)} parts -> {OUT_DIR}")


main()
