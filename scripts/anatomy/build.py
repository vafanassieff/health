# Builds the body map's model from Z-Anatomy's Startup.blend, inside Blender (headless), from an
# empty file: the sources are appended from the .blend, never opened as the scene (evaluating all
# of Z-Anatomy takes over 9 GB; appending what the model takes peaks under 4). build.sh runs it:
#   blender -b --factory-startup --disable-autoexec --python build.py -- \
#     Startup.blend defs.py structures.ts TA2.csv out.glb structures.json stats.json [max_faces] [min_ratio]
# One mesh per structure, named by its id; muscles' Tendon faces split into their proximal and
# distal tendons (the lower body's: those src/strength/structures.ts names; the upper body's: those
# defs.py's table names), the quadriceps' distal ones into the quadriceps and patellar tendons,
# articular cartilages split from their bones, the hip bone into ilium, ischium and pubis, the
# spine's long ligaments into their lumbar, thoracic and cervical parts; dense meshes decimated.
# structures.ts is the programme's side of the model: an id it names is never lost (the build stops).
import bpy, bmesh, sys, json, re, importlib.util
from collections import Counter, defaultdict
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
blend_path, defs_path, structures_ts, ta2_path, out_glb, out_catalog, out_stats = argv[:7]
MAX_FACES = int(argv[7]) if len(argv) > 7 else 10**9
MIN_RATIO = float(argv[8]) if len(argv) > 8 else 1.0

spec = importlib.util.spec_from_file_location("defs", defs_path)
D = importlib.util.module_from_spec(spec)
spec.loader.exec_module(D)

REQUIRED = set(re.findall(r"'([a-z0-9_]+)'", open(structures_ts, encoding="utf-8").read()))

# TA2.csv: every line one quoted "id;English;Latin;Français;..."
TA2 = {}
for line in open(ta2_path, encoding="utf-8-sig"):
    cols = line.strip().strip('"').split(";")
    if len(cols) >= 4 and cols[1]:
        TA2.setdefault(cols[1].lower(), (cols[2], cols[3]))

def ta2_latin(source):
    base = source.strip("()")
    for cand in (base, base + " muscle", base.replace(" of foot", " muscle of foot"),
                 base.replace(" muscles", ""), base.replace(" muscle", ""), base + "s"):
        hit = TA2.get(cand.lower())
        if hit and hit[0]:
            return hit[0]
    return None

TENDON_ALT = getattr(D, "TENDON_ALT", {})
SIDE = {".l": "left", ".r": "right", "": "midline"}
SFX = {".l": "_l", ".r": "_r", "": ""}

# The factory file's own cube, light and camera are not the model's
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

sources = [e["source"] for e in D.MUSCLES + D.WHOLE] + [D.HIP_BONE["source"]]
sources += [e["clear_over"] for e in D.MUSCLES if "clear_over" in e]
NAMES = {e["source"]: e["names"] for e in D.MUSCLES + D.WHOLE if "names" in e}

# The sources appended by name, with what they depend on (their parents, for their place)
with bpy.data.libraries.load(blend_path, link=False) as (lib, got):
    known = set(lib.objects)

    # A source's objects by side: its .l and .r copies, or the one object of a midline structure;
    # an entry may name them itself (Z-Anatomy's left iliocostalis colli has no .l)
    def sides_of(source):
        if source in NAMES:
            absent = [name for name in NAMES[source].values() if name not in known]
            if absent:
                raise SystemExit(f"source not found: {absent}")
            return list(NAMES[source])
        if source + ".l" in known and source + ".r" in known:
            return [".l", ".r"]
        if source in known:
            return [""]
        raise SystemExit(f"source not found: {source}")

    def name_of(source, sd):
        return NAMES[source][sd] if source in NAMES else source + sd

    absent = [source for source in sources if source not in NAMES and source not in known and source + ".l" not in known]
    if absent:
        raise SystemExit(f"sources not found: {absent}")
    wanted = sorted({name_of(source, sd) for source in sources for sd in sides_of(source)})
    got.objects = list(wanted)
objects = {name: o for name, o in zip(wanted, got.objects)}

def sides_of_entry(e):
    return sides_of(e["source"])
missing = [name for name, o in objects.items() if o is None or o.name != name]
if missing:
    raise SystemExit(f"not appended as named: {missing}")

# Every source in one visible collection, its modifiers as rendered, so the depsgraph evaluates it
coll = bpy.data.collections.new("anatomy_sources")
bpy.context.scene.collection.children.link(coll)
for o in objects.values():
    coll.objects.link(o)
    o.hide_viewport = False
    o.hide_set(False)
    for mod in o.modifiers:
        mod.show_viewport = mod.show_render
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
dg.update()

# Every bmesh made stays alive to the export: a structure may take faces from several of them
BMESHES = []

def world_bmesh(obj):
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    mats = [slot.material.name if slot.material else None for slot in ev.material_slots]
    ev.to_mesh_clear()
    world = ev.matrix_world.copy()
    bm.transform(world)
    if world.determinant() < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.verts.index_update()
    bm.faces.index_update()
    BMESHES.append(bm)
    return bm, mats

def mat_of(face, mats):
    return mats[face.material_index] if face.material_index < len(mats) else None

def components(faces):
    pool = set(faces)
    comps = []
    while pool:
        seed = pool.pop()
        comp, stack = [seed], [seed]
        while stack:
            f = stack.pop()
            for e in f.edges:
                for g in e.link_faces:
                    if g in pool:
                        pool.remove(g)
                        comp.append(g)
                        stack.append(g)
        comps.append(comp)
    return comps

def center_z(faces):
    return sum(f.calc_center_median().z for f in faces) / len(faces)

def zrange(bm):
    zs = [v.co.z for v in bm.verts]
    return min(zs), max(zs)

# How far from the midline
def xrange_of(bm):
    xs = [abs(v.co.x) for v in bm.verts]
    return min(xs), max(xs)

def center_x(faces):
    return sum(abs(f.calc_center_median().x) for f in faces) / len(faces)

# Structures made: id → dict(faces as (source bmesh, face), meta)
parts = {}
log = []
# Each upper muscle's tendon pieces of 12 faces or more, to choose its `ends` from
probes = {}

def add(id, bm, faces, meta):
    if not faces:
        raise SystemExit(f"no faces for {id}")
    if id in parts:
        parts[id]["faces"].extend((bm, f) for f in faces)
        parts[id]["meta"]["source"] += " + " + meta["source"]
    else:
        parts[id] = dict(faces=[(bm, f) for f in faces], meta=dict(meta))

def entry_meta(e, sd, **extra):
    return dict(kind=e["kind"], side=SIDE[sd], region=e["region"], english=e["english"],
                french=e["french"], french_alt=e["french_alt"],
                latin=e["latin"] or ta2_latin(e["source"] or ""), source=(e["source"] or "") + sd,
                upper=e.get("upper", False), **extra)

# The patella's lower quarter, per side: below it the quadriceps' distal tendon is the patellar one
patella_split = {}
for sd in sides_of("Patella"):
    lo, hi = zrange(world_bmesh(objects["Patella" + sd])[0])
    patella_split[sd] = lo + 0.25 * (hi - lo)

def words(id):
    return id.replace("_", " ").capitalize()

QUAD = D.QUADRICEPS
for e in D.MUSCLES:
    for sd in sides_of(e["source"]):
        bm, mats = world_bmesh(objects[name_of(e["source"], sd)])
        lo, hi = zrange(bm)
        xlo, xhi = xrange_of(bm)
        belly_id = e["id"] + SFX[sd]
        tendon_faces = [f for f in bm.faces if mat_of(f, mats) == "Tendon"]
        belly = [f for f in bm.faces if mat_of(f, mats) != "Tendon"]
        merged = Counter()
        upper = e.get("upper", False)
        for comp in components(tendon_faces):
            if e.get("axis", "z") == "x":
                t = (center_x(comp) - xlo) / (xhi - xlo)
                end = "distal" if t > 0.65 else "proximal" if t < 0.35 else None
            else:
                t = (center_z(comp) - lo) / (hi - lo)
                end = "distal" if t < 0.35 else "proximal" if t > 0.65 else None
            if upper and len(comp) >= 12:
                probes.setdefault(belly_id, []).append(dict(
                    faces=len(comp), tz=round((center_z(comp) - lo) / (hi - lo), 2),
                    tx=round((center_x(comp) - xlo) / max(xhi - xlo, 1e-9), 2), end=end,
                    z=round(center_z(comp), 3), x=round(center_x(comp), 3)))
            if len(comp) < 12 or end is None:
                belly += comp
                merged["small" if len(comp) < 12 else "middle"] += len(comp)
                continue
            if e["id"] in QUAD["heads"] and end == "distal":
                split = patella_split[sd]
                below = [f for f in comp if f.calc_center_median().z < split] if e["id"] == "rectus_femoris" else []
                above = [f for f in comp if f not in set(below)]
                for qid, qfaces in (("patellar_ligament", below), ("quadriceps_tendon", above)):
                    if qfaces:
                        q = QUAD[qid]
                        add(qid + SFX[sd], bm, qfaces, dict(kind="tendon", side=SIDE[sd], region=q["region"],
                            english=q["english"], french=q["french"], french_alt=q["french_alt"], latin=q["latin"],
                            source=f"{e['source']}{sd} (distal tendon)"))
                continue
            tid = f"{e['id']}_{end}_tendon"
            if upper and end in e["drop"]:
                merged[f"{end}, left out"] += len(comp)
                continue
            if (end not in e["ends"]) if upper else (tid + SFX[sd] not in REQUIRED):
                belly += comp
                merged[end] += len(comp)
                continue
            if upper and not isinstance(e["ends"][end], str):
                # A tendon several muscles share
                c = D.COMMON_TENDONS[e["ends"][end][1]]
                add(c["id"] + SFX[sd], bm, comp, dict(kind="tendon", side=SIDE[sd], region=c["region"],
                    english=c["english"], french=c["french"], french_alt=c["french_alt"], latin=c["latin"],
                    source=f"{e['source']}{sd} ({end} tendon)", upper=True))
                continue
            add(tid + SFX[sd], bm, comp, dict(kind="tendon", side=SIDE[sd], region=e["ends"][end] if upper else None, upper=upper,
                english=f"{words(e['id'])} {end} tendon", french=f"tendon {end} {e['de']}",
                french_alt=TENDON_ALT.get(tid), latin=f"Tendo {e['gen']} ({end}is)",
                source=f"{e['source']}{sd} ({end} tendon)"))
        if "clear_over" in e:
            # The part lying over another structure is that structure's (the latissimus dorsi's
            # lumbar aponeurosis is the thoracolumbar fascia's posterior layer): within its width
            # and under its top, the faces are left out, so a click there lands on it
            under = world_bmesh(objects[name_of(e["clear_over"], sd)])[0]
            width, top = xrange_of(under)[1], zrange(under)[1]
            over = {f for f in belly if abs(f.calc_center_median().x) < width and f.calc_center_median().z < top}
            belly = [f for f in belly if f not in over]
            merged[f"over {e['clear_over']}, left out"] += len(over)
        add(belly_id, bm, belly, entry_meta(e, sd))
        if merged:
            log.append(f"{belly_id}: tendon faces kept in the belly {dict(merged)}")

# Bones whose articular cartilage is its own structure
cart_rules = defaultdict(list)
for bone, which, c in D.CARTILAGES_OF_BONES:
    cart_rules[bone].append((which, c))

for e in D.WHOLE:
    for sd in sides_of(e["source"]):
        bm, mats = world_bmesh(objects[name_of(e["source"], sd)])
        faces = list(bm.faces)
        if e["source"] in cart_rules:
            lo, hi = zrange(bm)
            cart = components([f for f in faces if mat_of(f, mats) == "Cartilage"])
            taken = set()
            for which, c in cart_rules[e["source"]]:
                if which == "all":
                    chosen = [f for comp in cart for f in comp]
                elif which == "top":
                    chosen = [f for comp in cart if center_z(comp) > (lo + hi) / 2 for f in comp]
                elif which == "bottom":
                    chosen = [f for comp in cart if center_z(comp) <= (lo + hi) / 2 for f in comp]
                elif which == "plateau":
                    chosen = [f for comp in cart if center_z(comp) > hi - 0.02 for f in comp]
                elif which == "highest":
                    big = [comp for comp in cart if len(comp) >= 20]
                    chosen = max(big, key=center_z)
                add(c["id"] + SFX[sd], bm, chosen, dict(kind=c["kind"], side=SIDE[sd], region=c["region"],
                    english=c["english"], french=c["french"], french_alt=c["french_alt"], latin=c["latin"],
                    source=f"{e['source']}{sd} (Cartilage faces, {which})"))
                taken.update(chosen)
            faces = [f for f in faces if f not in taken]
        add(e["id"] + SFX[sd], bm, faces, entry_meta(e, sd))

# The hip bone by material; what is neither (its cartilages) goes to the part it touches most
HB = D.HIP_BONE
for sd in sides_of(HB["source"]):
    bm, mats = world_bmesh(objects[HB["source"] + sd])
    label = {f: mat_of(f, mats) if mat_of(f, mats) in HB["parts"] else None for f in bm.faces}
    while any(v is None for v in label.values()):
        changed = False
        for f in [f for f, v in label.items() if v is None]:
            near = Counter(label[g] for e in f.edges for g in e.link_faces if g is not f and label[g] is not None)
            if near:
                label[f] = near.most_common(1)[0][0]
                changed = True
        if not changed:
            raise SystemExit("hip bone: faces touching no part")
    for mat, c in HB["parts"].items():
        add(c["id"] + SFX[sd], bm, [f for f, v in label.items() if v == mat], dict(kind=c["kind"], side=SIDE[sd],
            region=c["region"], english=c["english"], french=c["french"], french_alt=c["french_alt"],
            latin=c["latin"], source=f"{HB['source']}{sd} ({mat} faces)"))

# A split tendon's region from its height (metres above the floor, Blender's z)
def region_at(z):
    for top, name in ((0.045, "foot"), (0.13, "ankle"), (0.38, "leg"), (0.52, "knee"), (0.78, "thigh")):
        if z < top:
            return name
    return "hip"

# Where the spine's long ligaments change part: the tops of L1 and T1
top_of_l1, top_of_t1 = (zrange(world_bmesh(objects[name])[0])[1] for name in D.SPINE_BOUNDS)

def id_of_bm(bm):
    return next(i for i, known in enumerate(BMESHES) if known is bm)

out_coll = bpy.data.collections.new("anatomy_model")
bpy.context.scene.collection.children.link(out_coll)
made = []
stats = {}
catalog_meta = {}

def bisect(me, z, keep_below):
    b2 = bmesh.new()
    b2.from_mesh(me)
    bmesh.ops.bisect_plane(b2, geom=b2.verts[:] + b2.edges[:] + b2.faces[:], dist=1e-6,
                           plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_outer=keep_below, clear_inner=not keep_below)
    b2.to_mesh(me)
    b2.free()

# One structure's mesh: its faces copied out, kept between two heights when it is a part, decimated
# when dense
def emit(id, meta, faces, z_from=None, z_to=None, part=False):
    # A vertex is its bmesh's and its index there: the sources' index spaces overlap
    vmap, verts, polys = {}, [], []
    for bm, f in faces:
        poly = []
        for v in f.verts:
            key = (id_of_bm(bm), v.index)
            if key not in vmap:
                vmap[key] = len(verts)
                verts.append(v.co.copy())
            poly.append(vmap[key])
        polys.append(poly)
    me = bpy.data.meshes.new(id)
    me.from_pydata(verts, [], polys)
    me.validate()
    cut = False
    if z_to is not None and max(v.z for v in verts) > z_to:
        bisect(me, z_to, True)
        cut = True
    if z_from is not None and len(me.vertices) > 0 and min(v.co.z for v in me.vertices) < z_from:
        bisect(me, z_from, False)
        cut = True
    if len(me.polygons) == 0:
        # A part the source does not have (the supraspinous ligament ends at C7, the nuchal one
        # goes on): no structure
        if part:
            bpy.data.meshes.remove(me)
            log.append(f"{id}: no such part in the source")
            return
        raise SystemExit(f"{id}: nothing left between the cuts")
    me.shade_smooth()
    ob = bpy.data.objects.new(id, me)
    out_coll.objects.link(ob)
    tris = sum(len(poly.vertices) - 2 for poly in me.polygons)
    max_faces, min_ratio = D.UPPER_DECIMATE if meta.get("upper") and MAX_FACES < 10**9 else (MAX_FACES, MIN_RATIO)
    if tris > max_faces:
        ratio = max(min_ratio, max_faces / tris)
        mod = ob.modifiers.new("decimate", "DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.update()
        dg2 = bpy.context.evaluated_depsgraph_get()
        new = bpy.data.meshes.new_from_object(ob.evaluated_get(dg2))
        ob.modifiers.remove(mod)
        old = ob.data
        ob.data = new
        bpy.data.meshes.remove(old)
        new.name = id
    me = ob.data
    vs = [v.co for v in me.vertices]
    lo = [min(v[i] for v in vs) for i in range(3)]
    hi = [max(v[i] for v in vs) for i in range(3)]
    cz = sum(v.z for v in vs) / len(vs)
    if meta["region"] is None:
        meta["region"] = region_at(cz)
    stats[id] = dict(source=meta["source"], kind=meta["kind"], tris_source=tris,
                     tris=sum(len(poly.vertices) - 2 for poly in me.polygons), verts=len(me.vertices), cut=cut,
                     min=[round(x, 4) for x in lo], max=[round(x, 4) for x in hi])
    catalog_meta[id] = meta
    made.append(ob)

for id, p in sorted(parts.items()):
    base = re.sub(r"_[lr]$", "", id)
    if base not in D.SPINE_LIGAMENTS:
        emit(id, p["meta"], p["faces"])
        continue
    # A long ligament of the spine: its lumbar part under its own id, then the parts above
    sfx = id[len(base):]
    emit(id, p["meta"], p["faces"], None, top_of_l1)
    bounds = [(top_of_l1, top_of_t1), (top_of_t1, None)]
    for (prefix, region, english, french, latin), (z_from, z_to) in zip(D.SPINE_PARTS, bounds):
        meta = dict(p["meta"], upper=True, region=region, english=f"{p['meta']['english']}, {english}",
                    french=f"{p['meta']['french']}, {french}", latin=f"{p['meta']['latin']} ({latin})")
        emit(prefix + base + sfx, meta, p["faces"], z_from, z_to, part=True)

# The catalog, by id
catalog = {}
no_latin = sorted({meta["source"].rsplit(".", 1)[0] for meta in catalog_meta.values() if not meta["latin"]})
if no_latin:
    raise SystemExit(f"no Latin for {no_latin}")
for id in sorted(catalog_meta):
    meta = catalog_meta[id]
    catalog[id] = dict(latin=meta["latin"], english=meta["english"], french=meta["french"],
                       french_alt=meta["french_alt"], kind=meta["kind"], side=meta["side"],
                       region=meta["region"], source=meta["source"])

# The ids: well formed, every muscle and tendon structures.ts names still there, and every tendon
# the upper body's table asks for made
bad = [id for id in catalog if not re.fullmatch(r"[a-z0-9_]+", id)]
mt = {id for id, c in catalog.items() if c["kind"] in ("muscle", "tendon")}
asked = {(f"{e['id']}_{end}_tendon" if isinstance(to, str) else to[1]) + SFX[sd]
         for e in D.MUSCLES if e.get("upper") for end, to in e["ends"].items() for sd in sides_of_entry(e)}
if bad or REQUIRED - mt or asked - mt:
    raise SystemExit(f"ids: bad {bad}; missing {sorted(REQUIRED - mt)}; tendons asked and not found {sorted(asked - mt)}")

json.dump(catalog, open(out_catalog, "w", encoding="utf-8"), ensure_ascii=False, indent=2, sort_keys=True)
json.dump(dict(stats=stats, log=log, probes=probes, top_of_l1=top_of_l1, top_of_t1=top_of_t1, patella_split={SIDE[k]: v for k, v in patella_split.items()}),
          open(out_stats, "w", encoding="utf-8"), indent=1, sort_keys=True)

for o in bpy.context.view_layer.objects:
    o.select_set(False)
for ob in made:
    ob.select_set(True)
known = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
options = dict(filepath=out_glb, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
               export_texcoords=False, export_normals=True, export_tangents=False, export_materials="NONE",
               export_vertex_color="NONE", export_colors=False, export_attributes=False, export_cameras=False,
               export_lights=False, export_extras=False, export_animations=False, export_skins=False,
               export_morph=False, export_draco_mesh_compression_enable=False)
bpy.ops.export_scene.gltf(**{k: v for k, v in options.items() if k in known})
print(f"BUILD OK: {len(made)} meshes, {sum(s['tris'] for s in stats.values())} triangles")
if mt - REQUIRED:
    print(f"{len(mt - REQUIRED)} muscle and tendon ids are not in structures.ts yet: regenerate it (ids.mjs)")
