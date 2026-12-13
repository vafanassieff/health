#!/usr/bin/env python3
"""Build the Garmin-style 3D athletic mannequin (public/models/garmin-mannequin.glb).

Source: OpenGym3D's MakeHuman (MPFB2) anatomical rigged human (CC0 mesh, MIT rig,
https://github.com/AssiamahS/opengym3d).

What this script does (pure Python stdlib, reproducible):
1. Welds duplicate vertices and drops animation tracks, vertex colors and UVs.
2. Collapses facial micro-bones into `head`, toe bones into `foot_L`/`foot_R`,
   metacarpals into `wrist_L`/`wrist_R`, and breast bones into `spine02`, leaving
   a clean 66-bone athletic skeleton with dot-free Three.js bone names.
3. Replaces the high-poly bare face/ears with Garmin's iconic smooth featureless
   anatomical studio mannequin head (weighted to `head`, cleanly seated over the
   neck), and replaces the bare sculpted toes with sleek contoured Garmin running
   shoes (weighted to `foot_L`/`foot_R`, flat soles on y = 0). This cuts ~30k
   unused facial/toe vertices (nearly halving the GLB size!) while eliminating
   uncanny facial dimples and bare-toe seams.
4. Applies subtle 3D garment volume extrusion along smooth normals for the
   t-shirt and athletic shorts so they have a real physical silhouette (while the
   Three.js fragment shader paints razor-sharp anti-aliased seams and per-garment
   PBR roughness/clearcoat in a single draw call).
5. Encodes with glTF KHR_mesh_quantization (FLOAT32 positions, INT8 normalized
   normals, UINT8 joints & normalized weights, UINT16 indices).

Usage:
  python3 scripts/build-mannequin.py /path/to/squat.glb public/models/garmin-mannequin.glb
"""

import array
import json
import math
import struct
import sys
from collections import defaultdict


def read_glb(path):
    data = open(path, 'rb').read()
    magic, _, _ = struct.unpack('<III', data[:12])
    assert magic == 0x46546C67, 'not a .glb'
    offset, gltf, binary = 12, None, b''
    while offset < len(data):
        size, kind = struct.unpack('<II', data[offset : offset + 8])
        chunk = data[offset + 8 : offset + 8 + size]
        if kind == 0x4E4F534A:
            gltf = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        offset += 8 + size
    return gltf, binary


def read_accessor(gltf, binary, idx):
    acc = gltf['accessors'][idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    start = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    fmt = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}[acc['componentType']]
    tc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[acc['type']]
    arr = array.array(fmt)
    arr.frombytes(binary[start : start + acc['count'] * tc * arr.itemsize])
    return arr, acc['count'], tc


def canonical_bone(name):
    if name.startswith(
        (
            'eye',
            'orbicularis',
            'levator',
            'risorius',
            'oculi',
            'oris',
            'tongue',
            'jaw',
            'special',
            'temporalis',
        )
    ):
        return 'head'
    if name.startswith('toe') and name.endswith('.L'):
        return 'foot.L'
    if name.startswith('toe') and name.endswith('.R'):
        return 'foot.R'
    if name.startswith('metacarpal') and name.endswith('.L'):
        return 'wrist.L'
    if name.startswith('metacarpal') and name.endswith('.R'):
        return 'wrist.R'
    if name in ('breast.L', 'breast.R'):
        return 'spine02'
    return name


def clean_name(name):
    return name.replace('.', '_').replace('-', '_')


def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def compute_normals(verts, tris):
    nx = [0.0] * len(verts)
    ny = [0.0] * len(verts)
    nz = [0.0] * len(verts)
    for a, b, c in tris:
        ax, ay, az = verts[a]
        bx, by, bz = verts[b]
        cx, cy, cz = verts[c]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        fx = uy * vz - uz * vy
        fy = uz * vx - ux * vz
        fz = ux * vy - uy * vx
        nx[a] += fx
        ny[a] += fy
        nz[a] += fz
        nx[b] += fx
        ny[b] += fy
        nz[b] += fz
        nx[c] += fx
        ny[c] += fy
        nz[c] += fz
    out = []
    for i in range(len(verts)):
        l = math.sqrt(nx[i] * nx[i] + ny[i] * ny[i] + nz[i] * nz[i]) or 1.0
        out.append((nx[i] / l, ny[i] / l, nz[i] / l))
    return out


def make_garmin_head(n_lat=28, n_lon=40):
    """Build Garmin's smooth, featureless anatomical mannequin head (egg-cranium + subtle jawline)."""
    verts = []
    tris = []
    # Positioned right over the MakeHuman neck (neck top around y=1.535, z=0.025)
    # Height: chin at y=1.515, crown at y=1.730 (21.5 cm tall, classic athletic proportions)
    cy = 1.622
    ry = 0.107
    for i in range(n_lat + 1):
        # phi: 0 at crown (+Y), pi at chin (-Y)
        phi = math.pi * i / n_lat
        sp = math.sin(phi)
        cp = math.cos(phi)  # +1 at crown, -1 at chin
        # Anatomical egg profile: fuller cranium at top/back, gently tapered jaw/chin below
        jaw = smoothstep(-0.95, 0.25, cp)
        rx = 0.044 + 0.031 * jaw  # narrower chin (4.4cm half-width), fuller temples (7.5cm)
        rz_front = 0.068 + 0.028 * smoothstep(-0.9, 0.15, cp)
        rz_back = 0.046 + 0.052 * smoothstep(-0.8, 0.30, cp)  # occiput curves cleanly into neck
        # Slight forward tilt of the face plane (chin slightly forward of neck axis)
        cz = 0.036 + 0.012 * (1.0 - smoothstep(-0.85, 0.4, cp))
        y = cy + ry * cp
        for j in range(n_lon):
            theta = 2.0 * math.pi * j / n_lon
            st = math.sin(theta)
            ct = math.cos(theta)
            # Subtle brow & chin contour (still completely smooth & featureless like Garmin!)
            rz = rz_front if ct >= 0.0 else rz_back
            # Very subtle flat cheek taper on the lower front
            cheek = 1.0 - 0.05 * (1.0 - jaw) * (st * st)
            x = rx * cheek * sp * st
            z = cz + rz * sp * ct
            verts.append((x, y, z))

    for i in range(n_lat):
        for j in range(n_lon):
            jn = (j + 1) % n_lon
            a = i * n_lon + j
            b = (i + 1) * n_lon + j
            c = (i + 1) * n_lon + jn
            d = i * n_lon + jn
            if i > 0:
                tris.append((a, b, d))
            if i < n_lat - 1:
                tris.append((b, c, d))
    return verts, tris


def make_garmin_shoe(sign, n_len=28, n_rad=28):
    """Build a sleek contoured Garmin athletic running shoe for left (+1) or right (-1) foot.

    Seated cleanly around MakeHuman's ankle (x = sign*0.201, z = 0.015) with flat sole on y = 0.
    """
    verts = []
    tris = []
    fx = sign * 0.203
    z_heel = -0.056
    z_toe = 0.214
    length = z_toe - z_heel  # 27.0 cm shoe length

    # Build a closed sculpted shoe shell parameterized along length t in [0..1] (heel -> toe)
    # and around cross-section angle a in [0..2*pi] (0=top, pi/2=outer, pi=bottom, 3pi/2=inner)
    for i in range(n_len + 1):
        t = i / n_len
        # Smooth end-cap cosine spacing for rounded heel & toe tip
        s = 0.5 * (1.0 - math.cos(math.pi * t))
        z = z_heel + s * length

        # Longitudinal shoe profile:
        # End-cap envelope (goes cleanly to 0 at s=0 heel back and s=1 toe tip)
        heel_cap = math.sqrt(max(0.0, 1.0 - ((max(0.0, 0.14 - s) / 0.14) ** 2)))
        toe_cap = math.sqrt(max(0.0, 1.0 - ((max(0.0, s - 0.72) / 0.28) ** 2)))
        end_env = min(heel_cap, toe_cap)

        # Width profile: narrow heel (3.8cm), slight arch waist (3.6cm), fuller forefoot (4.9cm)
        half_w_base = (
            0.038
            + 0.012 * math.exp(-(((s - 0.66) / 0.22) ** 2))
            - 0.004 * math.exp(-(((s - 0.36) / 0.12) ** 2))
        )
        half_w = half_w_base * end_env

        # Subtle anatomical foot curve (toe curves slightly inward, outer forefoot slightly wider)
        x_curve = sign * (0.003 * math.sin(math.pi * s) - 0.006 * smoothstep(0.55, 1.0, s))

        # Top height profile: high padded heel collar (9.2cm), ankle opening dip (8.0cm),
        # laced instep tongue (8.6cm), smooth sloped running-shoe toe-box (3.6cm -> 1.8cm)
        collar_h = (
            0.094 * math.exp(-(((s - 0.16) / 0.14) ** 2))
            + 0.088 * math.exp(-(((s - 0.42) / 0.18) ** 2))
        )
        vamp_h = 0.072 * (1.0 - 0.56 * smoothstep(0.32, 0.96, s))
        top_h = max(collar_h, vamp_h)
        # Taper cleanly at very tips
        tip_h = 0.016 + (top_h - 0.016) * end_env

        # Bottom sole height: flat on y = 0.000, slight athletic toe spring at front & heel bevel
        sole_y = 0.007 * smoothstep(0.78, 1.0, s) + 0.005 * smoothstep(0.09, 0.0, s)
        mid_y = sole_y + 0.36 * (tip_h - sole_y)

        for j in range(n_rad):
            ang = 2.0 * math.pi * j / n_rad
            # Superellipse cross-section: flat stable sole on bottom, sleek rounded vamp on top
            ca = math.cos(ang)  # +1 top, -1 bottom
            sa = math.sin(ang)  # +1 +X, -1 -X
            # Flat-bottomed sole cross-section (squircle bottom, dome top)
            if ca >= 0.0:
                # Upper sneaker dome
                rx_scale = math.pow(abs(sa), 0.85) * (1.0 if sa >= 0 else -1.0)
                y = mid_y + (tip_h - mid_y) * math.pow(ca, 0.88)
                x = fx + x_curve + half_w * rx_scale
            else:
                # Cushioned midsole with crisp flat bottom contact patch
                rx_scale = math.pow(abs(sa), 0.62) * (1.0 if sa >= 0 else -1.0)
                sole_flare = 1.04  # slight cushioned midsole flare like Garmin sneakers
                y = mid_y - (mid_y - sole_y) * math.pow(-ca, 0.42)
                x = fx + x_curve + half_w * sole_flare * rx_scale
            if y < 0.0012:
                y = 0.0
            verts.append((x, y, z))

    # Connect rings with outward-facing winding
    for i in range(n_len):
        for j in range(n_rad):
            jn = (j + 1) % n_rad
            a = i * n_rad + j
            b = (i + 1) * n_rad + j
            c = (i + 1) * n_rad + jn
            d = i * n_rad + jn
            tris.append((a, b, c))
            tris.append((a, c, d))

    return verts, tris


def make_garmin_neck(n_rings=10, n_rad=28):
    """Smooth sculpted anatomical neck cylinder bridging chest/collar seamlessly into the head."""
    verts = []
    tris = []
    ring_weights = []
    # From inside collar (y=1.455, z=0.020) up into the head core (y=1.590, z=0.036)
    for i in range(n_rings + 1):
        t = i / n_rings
        y = 1.455 + t * (1.590 - 1.455)
        z_c = 0.020 + t * (0.036 - 0.020)
        # Flared slightly at base (trapezius/collar) and top (under-skull), slim mid-neck (4.7cm radius)
        r_x = 0.049 + 0.014 * ((1.0 - t) ** 2.2) + 0.004 * (t ** 2)
        r_z = 0.052 + 0.012 * ((1.0 - t) ** 2.2)
        for j in range(n_rad):
            ang = 2.0 * math.pi * j / n_rad
            x = r_x * math.sin(ang)
            z = z_c + r_z * math.cos(ang)
            verts.append((x, y, z))
            # Smoothly blend skinning weight from neck01 -> neck02 -> head along height
            ring_weights.append(t)
    for i in range(n_rings):
        for j in range(n_rad):
            jn = (j + 1) % n_rad
            a = i * n_rad + j
            b = (i + 1) * n_rad + j
            c = (i + 1) * n_rad + jn
            d = i * n_rad + jn
            tris.append((a, c, b))
            tris.append((a, d, c))
    return verts, tris, ring_weights


def garment_extrusion(x, y, z, dom_bone):
    """Subtle 3D silhouette thickness (metres) matching the fragment shader garment boundaries."""
    ax = abs(x)
    # Athletic shorts
    if y >= 0.715 and y <= 0.975 and ax < 0.25:
        hem = 0.728 + 0.010 * smoothstep(0.10, 0.19, ax)
        w = smoothstep(hem - 0.006, hem + 0.010, y) * smoothstep(0.975, 0.955, y)
        if w > 0:
            return 0.0036 * w

    # Athletic orange t-shirt (torso + short sleeves)
    neck_y = 1.464 - 0.032 * smoothstep(0.02, 0.095, z) + 0.014 * smoothstep(-0.01, -0.055, z)
    neck_r = math.hypot(x, (z - 0.028) * 1.15)
    neck_cut = 1.0 - smoothstep(neck_y - 0.008, neck_y + 0.008, y) * smoothstep(0.098, 0.084, neck_r)

    if dom_bone in (
        'spine01',
        'spine02',
        'spine03',
        'spine04',
        'spine05',
        'clavicle.L',
        'clavicle.R',
        'shoulder01.L',
        'shoulder01.R',
        'neck01',
        'neck02',
    ):
        w = smoothstep(0.950, 0.966, y) * smoothstep(1.495, 1.475, y) * neck_cut
        return 0.0042 * w

    if dom_bone in ('upperarm01.L', 'upperarm01.R', 'upperarm02.L', 'upperarm02.R'):
        dx = ax - 0.201
        dy = y - 1.379
        al = math.hypot(0.169, -0.189)
        along = (dx * 0.169 + dy * -0.189) / al
        w = smoothstep(0.138, 0.120, along) * neck_cut
        return 0.0042 * w

    return 0.0


def build(source, target):
    gltf, binary = read_glb(source)
    prim = gltf['meshes'][0]['primitives'][0]
    skin = gltf['skins'][0]

    pos_raw, nv, _ = read_accessor(gltf, binary, prim['attributes']['POSITION'])
    jts_raw, _, _ = read_accessor(gltf, binary, prim['attributes']['JOINTS_0'])
    wts_raw, _, _ = read_accessor(gltf, binary, prim['attributes']['WEIGHTS_0'])
    idx_raw, ni, _ = read_accessor(gltf, binary, prim['indices'])
    ibm_raw, _, _ = read_accessor(gltf, binary, skin['inverseBindMatrices'])

    orig_joint_nodes = skin['joints']
    orig_joint_names = [gltf['nodes'][n].get('name', '') for n in orig_joint_nodes]

    # 1. Clean 66-bone athletic skeleton
    kept_names = []
    kept_node_ids = []
    kept_ibms = []
    old_to_new_joint = {}
    name_to_new_joint = {}

    for ji, node_id in enumerate(orig_joint_nodes):
        name = orig_joint_names[ji]
        if canonical_bone(name) == name:
            name_to_new_joint[name] = len(kept_names)
            kept_names.append(name)
            kept_node_ids.append(node_id)
            kept_ibms.append(list(ibm_raw[ji * 16 : (ji + 1) * 16]))

    for ji, name in enumerate(orig_joint_names):
        old_to_new_joint[ji] = name_to_new_joint[canonical_bone(name)]

    # 2. Weld vertices & remap weights
    weld_map = {}
    raw_verts = []
    raw_joints = []
    raw_weights = []
    old_to_weld = [0] * nv

    for i in range(nv):
        x, y, z = pos_raw[i * 3], pos_raw[i * 3 + 1], pos_raw[i * 3 + 2]
        key = (round(x, 5), round(y, 5), round(z, 5))
        if key not in weld_map:
            acc = defaultdict(float)
            for k in range(4):
                w = wts_raw[i * 4 + k]
                if w > 1e-6:
                    acc[old_to_new_joint[jts_raw[i * 4 + k]]] += w
            top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
            total = sum(w for _, w in top) or 1.0
            js = [0, 0, 0, 0]
            ws = [0.0, 0.0, 0.0, 0.0]
            for k, (j, w) in enumerate(top):
                js[k] = j
                ws[k] = w / total
            weld_map[key] = len(raw_verts)
            raw_verts.append((x, y, z))
            raw_joints.append(tuple(js))
            raw_weights.append(tuple(ws))
        old_to_weld[i] = weld_map[key]

    raw_dom = [kept_names[raw_joints[i][0]] for i in range(len(raw_verts))]

    # 3. Filter out the bare MakeHuman head (above neck y > 1.540) and bare feet (below ankle y < 0.068)
    #    Keep the neck cylinder up to y=1.545 and lower shin down to y=0.062 so they seat cleanly inside!
    def is_removed_vert(vi):
        bn = raw_dom[vi]
        x, y, z = raw_verts[vi]
        if bn in ('head', 'neck02', 'neck03') and y > 1.485:
            return True
        if bn == 'neck01' and y > 1.492:
            return True
        if bn in ('foot.L', 'foot.R') and y < 0.074:
            return True
        return False

    body_tris = []
    for t in range(0, ni, 3):
        a = old_to_weld[idx_raw[t]]
        b = old_to_weld[idx_raw[t + 1]]
        c = old_to_weld[idx_raw[t + 2]]
        if a == b or b == c or a == c:
            continue
        if is_removed_vert(a) or is_removed_vert(b) or is_removed_vert(c):
            continue
        body_tris.append((a, b, c))

    # Compact surviving body vertices
    used_map = {}
    verts = []
    vert_joints = []
    vert_weights = []
    dom_bones = []
    tris = []
    for a, b, c in body_tris:
        tri = []
        for v in (a, b, c):
            if v not in used_map:
                used_map[v] = len(verts)
                verts.append(raw_verts[v])
                vert_joints.append(raw_joints[v])
                vert_weights.append(raw_weights[v])
                dom_bones.append(raw_dom[v])
            tri.append(used_map[v])
        tris.append(tuple(tri))

    # Apply subtle 3D garment volume extrusion on the body mesh
    body_normals = compute_normals(verts, tris)
    extruded_verts = []
    for i, (x, y, z) in enumerate(verts):
        e = garment_extrusion(x, y, z, dom_bones[i])
        if e > 0.0:
            nx, ny, nz = body_normals[i]
            extruded_verts.append((x + nx * e, y + ny * e, z + nz * e))
        else:
            extruded_verts.append((x, y, z))
    verts = extruded_verts

    # 4. Append smooth Garmin mannequin head + sculpted left & right running shoes
    def append_part(p_verts, p_tris, bone_name):
        base = len(verts)
        ji = name_to_new_joint[bone_name]
        verts.extend(p_verts)
        vert_joints.extend([(ji, 0, 0, 0)] * len(p_verts))
        vert_weights.extend([(1.0, 0.0, 0.0, 0.0)] * len(p_verts))
        for a, b, c in p_tris:
            tris.append((base + a, base + b, base + c))

    neck_v, neck_t, neck_w = make_garmin_neck()
    neck_base = len(verts)
    j_n1 = name_to_new_joint['neck01']
    j_n2 = name_to_new_joint['neck02']
    j_hd = name_to_new_joint['head']
    verts.extend(neck_v)
    for t in neck_w:
        if t < 0.5:
            u = t * 2.0
            vert_joints.append((j_n1, j_n2, 0, 0))
            vert_weights.append((1.0 - u, u, 0.0, 0.0))
        else:
            u = (t - 0.5) * 2.0
            vert_joints.append((j_n2, j_hd, 0, 0))
            vert_weights.append((1.0 - u, u, 0.0, 0.0))
    for a, b, c in neck_t:
        tris.append((neck_base + a, neck_base + b, neck_base + c))

    head_v, head_t = make_garmin_head()
    append_part(head_v, head_t, 'head')

    shoe_l_v, shoe_l_t = make_garmin_shoe(+1.0)
    append_part(shoe_l_v, shoe_l_t, 'foot.L')

    shoe_r_v, shoe_r_t = make_garmin_shoe(-1.0)
    append_part(shoe_r_v, shoe_r_t, 'foot.R')

    n_verts = len(verts)
    final_normals = compute_normals(verts, tris)

    # 5. Build clean node tree
    orig_parent = {}
    for ni_idx, node in enumerate(gltf['nodes']):
        for ch in node.get('children', []):
            orig_parent[ch] = ni_idx

    kept_orig_set = set(kept_node_ids)
    orig_to_out_node = {}
    out_nodes = [
        {'name': 'Mannequin', 'mesh': 0, 'skin': 0},
        {'name': 'Armature', 'children': []},
    ]

    for ji, orig_nid in enumerate(kept_node_ids):
        out_nid = len(out_nodes)
        orig_to_out_node[orig_nid] = out_nid
        src = gltf['nodes'][orig_nid]
        nd = {'name': clean_name(kept_names[ji])}
        for prop in ('translation', 'rotation', 'scale'):
            if prop in src:
                nd[prop] = src[prop]
        out_nodes.append(nd)

    for ji, orig_nid in enumerate(kept_node_ids):
        out_nid = orig_to_out_node[orig_nid]
        p = orig_parent.get(orig_nid)
        while p is not None and p not in kept_orig_set:
            p = orig_parent.get(p)
        if p is not None:
            out_nodes[orig_to_out_node[p]].setdefault('children', []).append(out_nid)
        else:
            out_nodes[1]['children'].append(out_nid)

    # 6. Pack compact glTF with KHR_mesh_quantization
    xs = [v[0] for v in verts]
    ys = [v[1] for v in verts]
    zs = [v[2] for v in verts]

    buf = bytearray()
    views = []
    accessors = []

    def add_bv(raw_bytes, target_kind=None, stride=None):
        while len(buf) % 4:
            buf.append(0)
        bv = {'buffer': 0, 'byteOffset': len(buf), 'byteLength': len(raw_bytes)}
        if target_kind is not None:
            bv['target'] = target_kind
        if stride is not None:
            bv['byteStride'] = stride
        buf.extend(raw_bytes)
        views.append(bv)
        return len(views) - 1

    def add_acc(bv_idx, comp_type, count, acc_type, normalized=False, mn=None, mx=None):
        acc = {
            'bufferView': bv_idx,
            'componentType': comp_type,
            'count': count,
            'type': acc_type,
        }
        if normalized:
            acc['normalized'] = True
        if mn is not None:
            acc['min'] = mn
        if mx is not None:
            acc['max'] = mx
        accessors.append(acc)
        return len(accessors) - 1

    pos_arr = array.array('f')
    for x, y, z in verts:
        pos_arr.extend((x, y, z))
    pos_acc = add_acc(
        add_bv(pos_arr.tobytes(), 34962),
        5126,
        n_verts,
        'VEC3',
        mn=[min(xs), min(ys), min(zs)],
        mx=[max(xs), max(ys), max(zs)],
    )

    norm_bytes = bytearray(n_verts * 4)
    for i, (nx, ny, nz) in enumerate(final_normals):
        struct.pack_into(
            '<bbbB',
            norm_bytes,
            i * 4,
            max(-127, min(127, round(nx * 127.0))),
            max(-127, min(127, round(ny * 127.0))),
            max(-127, min(127, round(nz * 127.0))),
            0,
        )
    norm_acc = add_acc(add_bv(bytes(norm_bytes), 34962, stride=4), 5120, n_verts, 'VEC3', True)

    jts_bytes = bytearray(n_verts * 4)
    for i, (j0, j1, j2, j3) in enumerate(vert_joints):
        struct.pack_into('<BBBB', jts_bytes, i * 4, j0, j1, j2, j3)
    jts_acc = add_acc(add_bv(bytes(jts_bytes), 34962), 5121, n_verts, 'VEC4')

    wts_bytes = bytearray(n_verts * 4)
    for i, (w0, w1, w2, w3) in enumerate(vert_weights):
        q = [round(w * 255.0) for w in (w0, w1, w2, w3)]
        q[0] = max(0, min(255, q[0] + (255 - sum(q))))
        struct.pack_into('<BBBB', wts_bytes, i * 4, q[0], q[1], q[2], q[3])
    wts_acc = add_acc(add_bv(bytes(wts_bytes), 34962), 5121, n_verts, 'VEC4', True)

    idx_arr = array.array('H')
    for a, b, c in tris:
        idx_arr.extend((a, b, c))
    idx_acc = add_acc(add_bv(idx_arr.tobytes(), 34963), 5123, len(idx_arr), 'SCALAR')

    ibm_arr = array.array('f')
    for m in kept_ibms:
        ibm_arr.extend(m)
    ibm_acc = add_acc(add_bv(ibm_arr.tobytes()), 5126, len(kept_ibms), 'MAT4')

    while len(buf) % 4:
        buf.append(0)

    out_gltf = {
        'asset': {
            'version': '2.0',
            'generator': 'scripts/build-mannequin.py',
            'copyright': 'MakeHuman / MPFB2 (CC0) via OpenGym3D (MIT)',
        },
        'extensionsUsed': ['KHR_mesh_quantization'],
        'extensionsRequired': ['KHR_mesh_quantization'],
        'scene': 0,
        'scenes': [{'name': 'Scene', 'nodes': [0, 1]}],
        'nodes': out_nodes,
        'meshes': [
            {
                'name': 'GarminMannequin',
                'primitives': [
                    {
                        'attributes': {
                            'POSITION': pos_acc,
                            'NORMAL': norm_acc,
                            'JOINTS_0': jts_acc,
                            'WEIGHTS_0': wts_acc,
                        },
                        'indices': idx_acc,
                        'material': 0,
                    }
                ],
            }
        ],
        'skins': [
            {
                'name': 'Skeleton',
                'inverseBindMatrices': ibm_acc,
                'skeleton': orig_to_out_node[kept_node_ids[0]],
                'joints': [orig_to_out_node[nid] for nid in kept_node_ids],
            }
        ],
        'materials': [{'name': 'GarminMannequin'}],
        'accessors': accessors,
        'bufferViews': views,
        'buffers': [{'byteLength': len(buf)}],
    }

    text = json.dumps(out_gltf, separators=(',', ':')).encode()
    while len(text) % 4:
        text += b' '
    total = 12 + 8 + len(text) + 8 + len(buf)
    with open(target, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(buf), 0x004E4942) + bytes(buf))
    print(
        f'Wrote {target}: {total:,} bytes ({total / 1024:.1f} KiB), '
        f'{len(kept_names)} joints, {n_verts} verts, {len(tris)} tris'
    )


if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2])
