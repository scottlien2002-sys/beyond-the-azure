"""Stage 4.3 / 4.4 — high-poly masters → game assets (runs locally and in CI; needs only numpy, scipy, Pillow, gcc).

  python3 tools/asset-pipeline/build_stage4.py [character|sword|scabbard|cape|rig|all]

Outputs (metres, glTF right-handed, character faces +Z):
  public/assets/characters/CHR-001_Adventurer.glb      skinned LOD0 / LOD1 / LOD2 + skeleton (no embedded images)
  public/assets/characters/CHR-001_{albedo,normal,orm}.png|jpg
  public/assets/characters/CHR-001_rig.json            skeleton, inverse bind matrices, walk clip, sockets, proxies
  public/assets/weapons/WPN-001_Azure_Sword.glb, WPN-002_Azure_Scabbard.glb (+ textures)
  public/assets/equipment/EQP-001_Star_Cape.json (+ textures)   rebuilt cloth sheet (rest grid, UVs, anchors)
  docs/stage4/data/*.json                              measurements used by the reports
The masters in assets-source/ are never modified.
"""
import hashlib
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *  # noqa: E402,F403
from rig import Rig, q2m  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SRC = os.path.join(ROOT, "assets-source")
PUB = os.path.join(ROOT, "public", "assets")
DATA = os.path.join(ROOT, "docs", "stage4", "data")
PREV = os.path.join(ROOT, "reports", "stage4", "pipeline")
for d in (DATA, PREV, os.path.join(PUB, "characters"), os.path.join(PUB, "weapons"), os.path.join(PUB, "equipment")):
    os.makedirs(d, exist_ok=True)

HEIGHT_M = 1.82
SWORD_LEN_M = 1.10
BUDGET = {"character": (16000, 8000, 4000), "sword": (3000, 1200, 400), "scabbard": (2000, 800, 300)}


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def jdump(obj, path):
    def conv(o):
        if isinstance(o, np.ndarray):
            return o.tolist()
        if isinstance(o, (np.floating,)):
            return float(o)
        if isinstance(o, (np.integer,)):
            return int(o)
        raise TypeError(type(o))

    json.dump(obj, open(path, "w"), ensure_ascii=False, separators=(",", ":"), default=conv)


def r5(a, n=5):
    return np.round(np.asarray(a, float), n)


def fill_black(col, others):
    """Tripo leaves unpainted / hidden areas pure black in the source atlas; replace them (and the same texels of
    the other maps) with the nearest painted texel so no black holes show on the game model."""
    from scipy import ndimage

    c = np.asarray(col)
    bad = c.max(2) < 8
    if not bad.any():
        return col, others, 0.0
    idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
    out = [Image.fromarray(np.asarray(im)[idx[0], idx[1]]) for im in [col] + others]
    return out[0], out[1:], float(bad.mean())


def raster_attr(low, attr, res):
    """rasterise a per-vertex scalar (0..1) into the atlas → float image (res, res)"""
    ramp = Image.fromarray(np.tile(np.arange(256, dtype=np.uint8)[None, :, None], (4, 1, 3)))
    P = np.stack([low["UV"][:, 0] * res, low["UV"][:, 1] * res, np.zeros(len(low["UV"]))], 1)
    exe = os.path.join(BIN, "rast")
    if not os.path.exists(exe):
        render(low["P"], low["UV"], low["F"], ramp, [0], size=8)
    p = lambda n: os.path.join(TMP, n)
    P.astype("<f4").tofile(p("ap"))
    np.stack([np.clip(attr, 0, 1) * 0.996 + 0.002, np.full(len(attr), 0.5)], 1).astype("<f4").tofile(p("au"))
    low["F"].astype("<u4").tofile(p("ai"))
    np.asarray(ramp).tofile(p("at"))
    import subprocess

    subprocess.run([exe, str(res), str(res), str(len(P)), str(len(low["F"])), "256", "4", p("ap"), p("au"), p("ai"), p("at"), p("ao")], check=True)
    a = np.fromfile(p("ao"), np.uint8).reshape(res, res, 3)[..., 0].astype(float)
    return np.clip(a / (255 * 0.883), 0, 1)  # the previewer shades flat faces by 0.35 + 0.65·0.82 = 0.883


def hsv(c):
    c = c.astype(float) / 255
    mx, mn = c.max(2), c.min(2)
    d = mx - mn
    h = np.zeros_like(mx)
    m = d > 1e-6
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    h = np.where(m & (mx == r), ((g - b) / np.maximum(d, 1e-6)) % 6, h)
    h = np.where(m & (mx == g), (b - r) / np.maximum(d, 1e-6) + 2, h)
    h = np.where(m & (mx == b), (r - g) / np.maximum(d, 1e-6) + 4, h)
    return h * 60, np.where(mx > 0, d / np.maximum(mx, 1e-6), 0), mx


def smooth(a, r):
    from scipy import ndimage

    return ndimage.gaussian_filter(a.astype(float), r)


def build_lods(high, tex, targets, res, imp=None, tile=0.09, boost_v=None):
    """high: dict P,N,UV,F (+J,W). Returns (lods, textures(col,nor,orm at res), stats)."""
    Vw, Fw, inv = weld(high["P"], high["F"])
    w = np.ones(len(Vw))
    if imp is not None:
        np.maximum.at(w, inv, imp)
    V0, F0 = qem(Vw, Fw, targets[0], w)
    N0 = vertex_normals(V0, F0)
    boost = None
    if boost_v is not None:
        bw = np.ones(len(Vw))
        np.maximum.at(bw, inv, boost_v)
        tri, bc, _ = closest(Vw, Fw, V0)
        b0 = (bw[Fw[tri]] * bc).sum(1)
        boost = b0[F0].mean(1)
    F2, vsrc, UV, vch, atlas = unwrap(V0, F0, res, boost=boost, tile=tile)
    lod0 = {"P": V0[vsrc], "N": N0[vsrc], "UV": UV, "T": tangents(N0[vsrc], vch, atlas["cl"]), "F": F2, "vsrc": vsrc, "Vw": V0, "Fw": F0}
    col, nor, orm, cov = bake(high, tex, lod0, res)
    col, (nor, orm), black = fill_black(col, [nor, orm])
    # importance carried to the welded LOD0 for the next reductions
    w0 = np.ones(len(V0))
    if imp is not None:
        tri, bc, _ = closest(Vw, Fw, V0)
        w0 = np.maximum(1, (w[Fw[tri]] * bc).sum(1))
    lods = [lod0] + [lod_from(V0, F0, atlas, t, w0) for t in targets[1:]]
    stats = {"sourceTriangles": int(len(high["F"])), "sourceVertices": int(len(high["P"])), "weldedVertices": int(len(Vw)), "charts": int(len(atlas["cl"])), "atlasCoverage": round(float(cov), 3), "texelsPerMetre": round(float(atlas["scale"] * res), 1), "blackTexelsFilled": round(black, 4), "lods": [{"triangles": int(len(l["F"])), "vertices": int(len(l["P"]))} for l in lods]}
    return lods, (col, nor, orm), stats


def deviation(high, lod):
    """one-sided geometric deviation: LOD vertices → source surface (metres)"""
    _, _, d = closest(high["P"], high["F"], lod["P"])
    return {"mean": round(float(d.mean()), 5), "p95": round(float(np.percentile(d, 95)), 5), "max": round(float(d.max()), 5)}


def save_tex(prefix, col, nor, orm, sizes):
    out = {}
    for name, im, fmt in (("albedo", col, "jpg"), ("normal", nor, "png"), ("orm", orm, "png")):
        s = sizes[name]
        im2 = im if im.size[0] == s else im.resize((s, s), Image.LANCZOS)
        if name == "normal" and im.size[0] != s:  # renormalise after filtering
            a = np.asarray(im2).astype(float) / 127.5 - 1
            a /= np.maximum(np.linalg.norm(a, axis=2, keepdims=True), 1e-6)
            im2 = Image.fromarray(np.clip((a * 0.5 + 0.5) * 255 + 0.5, 0, 255).astype(np.uint8))
        p = f"{prefix}_{name}.{fmt}"
        im2.save(p, **({"quality": 92} if fmt == "jpg" else {}))
        out[name] = {"file": os.path.relpath(p, os.path.join(ROOT, "public")).replace(os.sep, "/"), "size": s, "bytes": os.path.getsize(p), "sha256": sha(p)}
    return out


# ------------------------------------------------------------------------------------------------ character
def character_orm(col, orm, headhand):
    """Region-aware PBR correction (no single global roughness / metallic): skin, hair, leather / cloth,
    steel, gold thread are told apart by the source metallic map, colour and the head / hand skin weights."""
    c = np.asarray(col)
    o = np.asarray(orm).astype(float) / 255
    h, s, v = hsv(c)
    rough_src, metal_src = o[..., 1], o[..., 2]
    hh = smooth(headhand, 1.5) > 0.5
    r, b = c[..., 0].astype(float), c[..., 2].astype(float)
    skin = hh & (v > 0.40) & (r > b * 1.22) & (s > 0.12) & (s < 0.62) & ((h < 42) | (h > 345))
    hair = hh & ~skin & (v < 0.42)
    steel = smooth(metal_src, 1.0) > 0.45
    gold = ~hh & ~steel & (h > 28) & (h < 52) & (s > 0.42) & (v > 0.48)
    rough = np.clip(0.50 + 0.45 * rough_src, 0.60, 0.92)  # leather / cloth keep the source variation
    metal = np.zeros_like(rough)
    rough = np.where(hair, np.clip(0.62 + 0.25 * rough_src, 0.66, 0.85), rough)
    rough = np.where(skin, np.clip(0.52 + 0.2 * rough_src, 0.56, 0.68), rough)
    rough = np.where(gold, 0.48, rough)
    metal = np.where(gold, 0.30, metal)
    sm = np.clip((smooth(metal_src, 1.0) - 0.35) / 0.25, 0, 1)
    metal = np.where(steel, np.maximum(metal, sm), metal)
    rough = np.where(steel, np.clip(rough_src * 0.9, 0.30, 0.55), rough)
    out = np.stack([np.ones_like(rough), smooth(rough, 0.7), smooth(metal, 0.7)], 2)
    stats = {k: round(float(m.mean()), 4) for k, m in (("skin", skin), ("hair", hair), ("steel", steel), ("goldThread", gold))}
    stats["roughness"] = {"p5": round(float(np.percentile(out[..., 1], 5)), 3), "p50": round(float(np.percentile(out[..., 1], 50)), 3), "p95": round(float(np.percentile(out[..., 1], 95)), 3)}
    return Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8)), stats


def clean_weights(rig, J, W):
    """The Tripo auto-rig bleeds weights between parts that merely touch in the A-pose: the right skirt / thigh
    carries finger weights (the hand hangs beside it) and neighbouring fingers share weights. Removed here:
      · hand / finger influences on vertices whose dominant joint is not in the same forearm–hand chain,
      · influences of a different finger on vertices dominated by the 2nd / 3rd phalanx of a finger.
    The remaining weights are renormalised. Returns (J, W, stats)."""
    names = rig.names
    nj = len(names)
    FING = ("Pinky", "Ring", "Mid", "Index", "Thumb")
    hand_grp = np.zeros(nj, int)  # 0 none, 1 left hand chain, 2 right
    arm_grp = np.zeros(nj, int)
    finger = np.full(nj, -1)
    seg = np.zeros(nj, int)
    for k, n in enumerate(names):
        side = 1 if n.startswith("L_") else 2 if n.startswith("R_") else 0
        if side and (n.endswith("_Hand") or any(f in n for f in FING)):
            hand_grp[k] = side
        if side and (hand_grp[k] or "Forearm" in n or "Elbow" in n):
            arm_grp[k] = side
        for fi, f in enumerate(FING):
            if side and f in n:
                finger[k] = side * 10 + fi
                seg[k] = int(n[-1])
    dom = J[np.arange(len(J)), np.argmax(W, 1)]
    bleed = (hand_grp[J] > 0) & (arm_grp[dom][:, None] != hand_grp[J])
    cross_ = (finger[J] >= 0) & (finger[dom][:, None] >= 0) & (finger[J] != finger[dom][:, None]) & (seg[dom][:, None] >= 2)
    far = (bleed | cross_) & (W > 0)
    removed = np.where(far, W, 0)
    W2 = np.where(far, 0, W)
    W2 = W2 / np.maximum(W2.sum(1, keepdims=True), 1e-20)
    aff = removed.sum(1) > 1e-4
    stats = {"verticesAffected": int(aff.sum()), "vertices": int(len(J)), "handBleedVertices": int((np.where(bleed, W, 0).sum(1) > 1e-4).sum()), "crossFingerVertices": int((np.where(cross_, W, 0).sum(1) > 1e-4).sum()), "maxRemovedWeight": round(float(removed.sum(1).max()), 4), "meanRemovedWeightAffected": round(float(removed.sum(1)[aff].mean()), 4)}
    return J, W2, stats


def load_rig():
    j, b = load_glb(os.path.join(SRC, "characters", "CHR-001_Adventurer_RIG.glb"))
    return j, b, primitive(j, b), Rig(j, b)


def build_character():
    j, b, m, rig = load_rig()
    S = HEIGHT_M / (m["POSITION"][:, 1].max() - m["POSITION"][:, 1].min())
    names = rig.names
    J, W, wstats = clean_weights(rig, m["JOINTS_0"], m["WEIGHTS_0"])
    head = [i for i, n in enumerate(names) if n in ("Head", "FacialBone", "L_Eye", "R_Eye")]
    hand = [i for i, n in enumerate(names) if any(k in n for k in ("Hand", "Pinky", "Ring", "Mid", "Index", "Thumb"))]
    wh = sum(np.where(np.isin(J[:, k], head), W[:, k], 0) for k in range(4))
    wf = sum(np.where(np.isin(J[:, k], hand), W[:, k], 0) for k in range(4))
    front = m["POSITION"][:, 2] > 0
    imp = 1 + wh * np.where(front, 5, 1.5) + wf * 2.5
    high = {"P": m["POSITION"], "N": m["NORMAL"], "UV": m["TEXCOORD_0"], "F": m["F"]}
    tex = {"col": image(j, b, 1), "nor": image(j, b, 0), "mr": image(j, b, 2)}
    lods, (col, nor, orm), stats = build_lods(high, tex, BUDGET["character"], 2048, imp, tile=0.09, boost_v=1 + wh * np.where(front, 0.8, 0.2))
    hh = raster_attr(lods[0], np.clip(transfer_scalar(high, wh + wf, lods[0]), 0, 1), 2048)
    orm, regions = character_orm(col, orm, hh)
    w = GlbWriter()
    w.j["materials"].append({"name": "CHR-001_Adventurer", "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 1, "roughnessFactor": 1}})
    # skeleton nodes (same names / hierarchy / rest pose as the Tripo rig, translations in metres)
    nj = len(names)
    for k in range(nj):
        w.j["nodes"].append({"name": names[k], "translation": (rig.rest_t[k] * S).tolist(), "rotation": rig.rest_r[k].tolist(), "scale": rig.rest_s[k].tolist()})
    for k in range(nj):
        ch = [c for c in range(nj) if rig.parent[c] == k]
        if ch:
            w.j["nodes"][k]["children"] = ch
    ibm = rig.ibm.copy()
    ibm[:, :3, 3] *= S
    ia = w.acc(ibm.transpose(0, 2, 1).reshape(-1, 16), "MAT4", 5126)
    root = rig.parent.index(-1)
    w.j["skins"] = [{"joints": list(range(nj)), "inverseBindMatrices": ia, "skeleton": root, "name": "CHR-001_Skin"}]
    mesh_nodes = []
    dev = []
    for li, lod in enumerate(lods):
        top, wt, d = transfer_skin(high["P"], high["F"], J, W, nj, lod["P"], lod["N"])
        mi = w.mesh(f"CHR-001_LOD{li}", {"P": lod["P"] * S, "N": lod["N"], "UV": lod["UV"], "F": lod["F"], "J": top, "W": wt}, 0)
        w.j["nodes"].append({"name": f"CHR-001_LOD{li}", "mesh": mi, "skin": 0})
        mesh_nodes.append(len(w.j["nodes"]) - 1)
        dv = deviation(high, lod)
        dev.append({k: round(v * S, 5) for k, v in dv.items()})
        stats["lods"][li].update({"deviationM": dev[-1], "maxInfluences": int((wt > 0).sum(1).max()), "weightSumMin": round(float(wt.sum(1).min()), 6), "skinTransferMaxDistM": round(float(d.max() * S), 5)})
        lod["J"], lod["W"] = top, wt
    w.j["nodes"].append({"name": "CHR-001_Adventurer", "children": [root] + mesh_nodes})
    w.j["scenes"][0]["nodes"] = [len(w.j["nodes"]) - 1]
    out = os.path.join(PUB, "characters", "CHR-001_Adventurer.glb")
    w.save(out)
    texs = save_tex(os.path.join(PUB, "characters", "CHR-001"), col, nor, orm, {"albedo": 2048, "normal": 1024, "orm": 1024})
    stats.update({"scaleToMetres": round(float(S), 5), "heightM": HEIGHT_M, "glb": {"file": "assets/characters/CHR-001_Adventurer.glb", "bytes": os.path.getsize(out), "sha256": sha(out)}, "textures": texs, "materialRegions": regions, "weightCleanup": wstats})
    jdump(stats, os.path.join(DATA, "character_optimization.json"))
    # previews: source vs LODs, face close-up, skinned walk frames on LOD0
    src = render(high["P"] * S, high["UV"], high["F"], tex["col"].resize((2048, 2048)), [0, 90, 180], size=420)
    rows = [np.asarray(src)] + [np.asarray(render(l["P"] * S, l["UV"], l["F"], col, [0, 90, 180], size=420)) for l in lods]
    Image.fromarray(np.concatenate(rows, 0)).save(os.path.join(PREV, "character_lods.png"))
    fc = [np.asarray(render(high["P"] * S, high["UV"], high["F"], tex["col"].resize((2048, 2048)), [20], size=560, zoom=0.3, center=[0, 1.64, 0]))] + [np.asarray(render(l["P"] * S, l["UV"], l["F"], col, [20], size=560, zoom=0.3, center=[0, 1.64, 0])) for l in lods]
    Image.fromarray(np.concatenate(fc, 1)).save(os.path.join(PREV, "character_face.png"))
    ch = rig.clip()
    hip = names.index("Hip")
    tiles = []
    for t in np.linspace(0.0417, 2.375, 8):
        Wd = rig.world(*rig.sample(ch, t))
        P = rig.skin(lods[0]["P"], lods[0]["J"], lods[0]["W"], Wd)
        P = (P - [Wd[hip][0, 3], 0, Wd[hip][2, 3]]) * S
        tiles.append(np.asarray(render(P, lods[0]["UV"], lods[0]["F"], col.resize((1024, 1024)), [60], size=300, zoom=1.1, center=[0, 0.95, 0])))
    Image.fromarray(np.concatenate(tiles, 1)).save(os.path.join(PREV, "character_walk_lod0.png"))
    Image.fromarray(np.concatenate([np.asarray(col.resize((512, 512))), np.asarray(nor.resize((512, 512))), np.stack([np.asarray(orm.resize((512, 512)))[..., 1]] * 3, 2), np.stack([np.asarray(orm.resize((512, 512)))[..., 2]] * 3, 2)], 1)).save(os.path.join(PREV, "character_textures.png"))
    print("character", json.dumps(stats["lods"]), "regions", regions)
    return stats


def transfer_scalar(high, attr, lod):
    tri, bc, _ = closest(high["P"], high["F"], lod["P"], lod["N"])
    return (attr[high["F"][tri]] * bc).sum(1)


# ------------------------------------------------------------------------------------------------ rig json
def build_rig_json():
    j, b, m, rig = load_rig()
    S = HEIGHT_M / (m["POSITION"][:, 1].max() - m["POSITION"][:, 1].min())
    names = rig.names
    ch = rig.clip()
    times = sorted({round(float(t), 6) for (k, p), (ts, v, _) in ch.items() for t in ts if len(ts) > 2})
    times = np.array(times)
    hip = names.index("Hip")
    # root motion: forward (+Z) travel of the hips, removed from the clip and reported as a speed
    hipw = np.array([rig.world(*rig.sample(ch, t))[hip][:3, 3] for t in times])
    dur = times[-1] - times[0]
    vz = (hipw[-1, 2] - hipw[0, 2]) / dur
    rot_joints = sorted({k for (k, p), (ts, v, _) in ch.items() if p == "rotation" and np.abs(v - v[0]).max() > 1e-4})
    quats, hip_local = {k: [] for k in rot_joints}, []
    par = rig.parent[hip]
    for i, t in enumerate(times):
        T, R, Sc = rig.sample(ch, t)
        for k in rot_joints:
            quats[k].append(R[k])
        Wd = rig.world(T, R, Sc)
        target = hipw[i] - [0, 0, vz * (t - times[0])]
        loc = np.linalg.inv(Wd[par]) @ np.append(target, 1)
        hip_local.append(loc[:3] * S)
    # foot contacts (for phase alignment and slide metrics): heights of the foot joints over the clip
    lf, rf = names.index("L_Foot"), names.index("R_Foot")
    fy = np.array([[rig.world(*rig.sample(ch, t))[k][1, 3] for k in (lf, rf)] for t in times]) * S
    fz = np.array([[rig.world(*rig.sample(ch, t))[k][2, 3] - (vz * (t - times[0])) for k in (lf, rf)] for t in times]) * S
    loop_err = max(min(np.abs(q[0] - q[-1]).max(), np.abs(q[0] + q[-1]).max()) for q in quats.values())
    W0 = rig.world(rig.rest_t, rig.rest_r, rig.rest_s)
    ibm = rig.ibm.copy()
    ibm[:, :3, 3] *= S
    out = {
        "version": 1,
        "units": "metres",
        "front": "+Z",
        "heightM": HEIGHT_M,
        "joints": [{"name": names[k], "parent": rig.parent[k], "t": r5(rig.rest_t[k] * S, 6), "r": r5(rig.rest_r[k], 6), "s": r5(rig.rest_s[k], 6)} for k in range(len(names))],
        "order": rig.order,
        "matrixLayout": "column-major (glTF / WebGL; identical in memory to Babylon Matrix.m)",
        "ibm": [r5(ibm[k].T.reshape(-1), 6) for k in range(len(names))],
        "bindWorld": [r5((W0[k] * np.array([[1, 1, 1, S]] * 3 + [[1, 1, 1, 1]])).T.reshape(-1), 6) for k in range(len(names))],
        "walk": {
            "name": "walk.001",
            "source": "CHR-001_Adventurer_RIG.glb (Tripo auto-rig animation)",
            "times": r5(times - times[0], 5),
            "duration": round(float(dur), 5),
            "rootSpeed": round(float(vz * S), 4),
            "joints": rot_joints,
            "quats": {str(k): r5(np.array(v), 5) for k, v in quats.items()},
            "hipLocal": r5(np.array(hip_local), 5),
            "footY": r5(fy, 4),
            "footZ": r5(fz, 4),
            "loopError": round(float(loop_err), 6),
        },
    }
    jdump(out, os.path.join(PUB, "characters", "CHR-001_rig.json"))
    print("rig json: joints", len(names), "walk keys", len(times), "root speed m/s", out["walk"]["rootSpeed"], "loop err", out["walk"]["loopError"], "bytes", os.path.getsize(os.path.join(PUB, "characters", "CHR-001_rig.json")))
    return out


# ------------------------------------------------------------------------------------------------ weapons
def station_profile(L, n=64):
    a = L[:, 1]
    lo, hi = a.min(), a.max()
    out = []
    for k in range(n):
        m = (a >= lo + (hi - lo) * k / n) & (a <= lo + (hi - lo) * (k + 1) / n)
        out.append([lo + (hi - lo) * (k + 0.5) / n, *( [L[m, 0].min(), L[m, 0].max(), L[m, 2].min(), L[m, 2].max()] if m.any() else [0, 0, 0, 0])])
    return np.array(out)


def align_weapon(P, N, which):
    """Rotate the diagonal Tripo model into a canonical frame: +Y = long axis, X = width, Z = thickness."""
    c = (P.max(0) + P.min(0)) / 2
    _, _, vt = np.linalg.svd(P - P.mean(0), full_matrices=False)
    y = vt[0]
    if which == "sword":
        z = np.array([0, 0, 1.0])  # the blade is flat in the model's XY plane
    else:
        z = np.array([0, 0, 1.0])  # decorated face of the scabbard looks towards +Z in the source
    z = z - y * (z @ y)
    z /= np.linalg.norm(z)
    x = np.cross(y, z)
    R = np.stack([x, y, z])  # rows → new axes
    L = (P - c) @ R.T
    # orient +Y: sword → towards the tip (the long thin end); scabbard → towards the mouth (the wide end)
    prof = station_profile(L, 16)
    wlo = (prof[:3, 2] - prof[:3, 1]).mean()
    whi = (prof[-3:, 2] - prof[-3:, 1]).mean()
    flip = (wlo < whi) if which == "sword" else (wlo > whi)
    if flip:
        R = np.stack([-x, -y, z])
        L = (P - c) @ R.T
    return L, N @ R.T, R, c


def build_weapon(which):
    fn = {"sword": "WPN-001_Azure_Sword", "scabbard": "WPN-002_Azure_Scabbard"}[which]
    j, b = load_glb(os.path.join(SRC, "weapons", fn + "_MASTER.glb"))
    m = primitive(j, b)
    L, N, R, c = align_weapon(m["POSITION"], m["NORMAL"], which)
    info = {}
    if which == "sword":
        ln = L[:, 1].max() - L[:, 1].min()
        sy = SWORD_LEN_M / ln
        sc = np.array([sy * 0.90, sy, sy * 0.65])  # width 0.90, thickness 0.65 of the uniform scale (see STAGE4_EQUIPMENT_ALIGNMENT)
        P = L * sc
        prof = station_profile(P, 80)
        wid = prof[:, 2] - prof[:, 1]
        y0 = P[:, 1].min()
        # grip = the long narrow run right after the pommel; guard = widest stations; blade = after the guard
        gi = int(np.argmax(wid[: len(wid) // 2]))
        guard_y = prof[gi, 0]
        narrow = np.where((prof[:, 0] < guard_y) & (wid < np.percentile(wid[:gi], 45) * 1.15))[0]
        grip_lo, grip_hi = prof[narrow.min(), 0], prof[narrow.max(), 0]
        after = np.where((prof[:, 0] > guard_y) & (wid < wid[gi] * 0.45))[0]
        blade_y = prof[after.min(), 0]
        grip_c = (grip_lo + grip_hi) / 2
        P = P - [0, grip_c, 0]  # origin at the grip centre, +Y to the tip
        info = {"totalLengthM": round(float(SWORD_LEN_M), 4), "gripLengthM": round(float(grip_hi - grip_lo), 4), "gripCentreFromPommelM": round(float(grip_c - y0), 4), "guardY": round(float(guard_y - grip_c), 4), "bladeStartY": round(float(blade_y - grip_c), 4), "tipY": round(float(P[:, 1].max()), 4), "bladeLengthM": round(float(P[:, 1].max() - (blade_y - grip_c)), 4), "guardWidthM": round(float(wid[gi]), 4), "scale": r5(sc, 5)}
        bl = P[P[:, 1] > info["bladeStartY"]]
        pr = station_profile(bl, 24)
        info["bladeProfile"] = r5(np.stack([pr[:, 0], pr[:, 2] - pr[:, 1], pr[:, 4] - pr[:, 3]], 1), 4)
        info["gripDiameterM"] = [round(float(np.median((prof[narrow, 2] - prof[narrow, 1]))), 4), round(float(np.median((prof[narrow, 4] - prof[narrow, 3]))), 4)]
    else:
        sw = json.load(open(os.path.join(DATA, "sword.json")))
        ln = L[:, 1].max() - L[:, 1].min()
        # the body must hold the whole blade: body length = blade length + 6 cm clearance at the chape
        body = sw["bladeLengthM"] + 0.06
        sy = body / ln
        sc = np.array([sy * 1.38, sy, sy * 0.82])
        P = L * sc
        P = P - [0, P[:, 1].max(), 0]  # origin at the mouth, −Y towards the chape
        # the straps bias the PCA axis and the bbox centre: fit the body centre line on the strap-free lower half and
        # shear it onto the Y axis (≈ 3° — the blade then runs down the middle of the body)
        pr = station_profile(P, 48)
        sel = (pr[:, 0] > P[:, 1].min() + 0.08 * body) & (pr[:, 0] < P[:, 1].min() + 0.5 * body)
        fx = np.polyfit(pr[sel, 0], (pr[sel, 1] + pr[sel, 2]) / 2, 1)
        fz = np.polyfit(pr[sel, 0], (pr[sel, 3] + pr[sel, 4]) / 2, 1)
        P = P - np.stack([np.polyval(fx, P[:, 1]), np.zeros(len(P)), np.polyval(fz, P[:, 1])], 1)
        info_fit = {"centreLineShearDeg": [round(float(np.degrees(np.arctan(fx[0]))), 2), round(float(np.degrees(np.arctan(fz[0]))), 2)]}
        # body cross-section without the straps: median half extents of the central 60 % of the stations
        pr = station_profile(P, 48)
        info = {**info_fit, "lengthM": round(float(body), 4), "scale": r5(sc, 5), "profile": r5(np.stack([pr[:, 0], pr[:, 2] - pr[:, 1], pr[:, 4] - pr[:, 3]], 1), 4)}
    Nn = N / sc[None]
    Nn /= np.maximum(np.linalg.norm(Nn, axis=1, keepdims=True), 1e-20)
    high = {"P": P, "N": Nn, "UV": m["TEXCOORD_0"], "F": m["F"]}
    tex = {"col": image(j, b, 1), "nor": image(j, b, 0), "mr": image(j, b, 2)}
    lods, (col, nor, orm), stats = build_lods(high, tex, BUDGET[which], 1024, None, tile=0.07)
    orm = weapon_orm(col, orm, which)
    w = GlbWriter()
    w.j["materials"].append({"name": fn, "pbrMetallicRoughness": {"metallicFactor": 1, "roughnessFactor": 1}})
    kids = []
    for li, lod in enumerate(lods):
        mi = w.mesh(f"{fn}_LOD{li}", {k: lod[k] for k in ("P", "N", "UV", "F")}, 0)
        w.j["nodes"].append({"name": f"{fn}_LOD{li}", "mesh": mi})
        kids.append(len(w.j["nodes"]) - 1)
        stats["lods"][li]["deviationM"] = deviation(high, lod)
    w.j["nodes"].append({"name": fn, "children": kids})
    w.j["scenes"][0]["nodes"] = [len(w.j["nodes"]) - 1]
    out = os.path.join(PUB, "weapons", fn + ".glb")
    w.save(out)
    texs = save_tex(os.path.join(PUB, "weapons", fn), col, nor, orm, {"albedo": 1024, "normal": 512, "orm": 512})
    stats.update({"glb": {"file": f"assets/weapons/{fn}.glb", "bytes": os.path.getsize(out), "sha256": sha(out)}, "textures": texs, "bbox": [r5(P.min(0), 4), r5(P.max(0), 4)], **info})
    jdump(stats, os.path.join(DATA, which + ".json"))
    rows = [np.asarray(render(high["P"], high["UV"], high["F"], tex["col"].resize((1024, 1024)), [0, 90, 180], size=360))] + [np.asarray(render(l["P"], l["UV"], l["F"], col, [0, 90, 180], size=360)) for l in lods]
    Image.fromarray(np.concatenate(rows, 0)).save(os.path.join(PREV, which + "_lods.png"))
    print(which, json.dumps(stats["lods"]), {k: v for k, v in info.items() if not isinstance(v, np.ndarray)})
    return stats


def weapon_orm(col, orm, which):
    c = np.asarray(col)
    o = np.asarray(orm).astype(float) / 255
    h, s, v = hsv(c)
    metal_src, rough_src = smooth(o[..., 2], 1.0), o[..., 1]
    gem = (h > 195) & (h < 250) & (s > 0.55) & (v > 0.35) & (metal_src < 0.6 if which == "sword" else s > 0.75)
    metal = np.clip((metal_src - 0.3) / 0.3, 0, 1)
    rough = np.clip(rough_src, 0.22, 0.9)
    if which == "scabbard":
        leather = metal < 0.5
        rough = np.where(leather, np.clip(0.45 + 0.6 * rough_src, 0.55, 0.85), np.clip(rough_src, 0.3, 0.6))
    else:
        leather = (metal < 0.5) & ~gem
        rough = np.where(leather, np.clip(0.5 + 0.5 * rough_src, 0.6, 0.9), np.clip(rough_src, 0.24, 0.6))
    metal = np.where(gem, 0.0, metal)
    rough = np.where(gem, 0.12, rough)  # faceted sapphire: dielectric, glossy, not emissive
    out = np.stack([np.ones_like(rough), smooth(rough, 0.6), smooth(metal, 0.6)], 2)
    return Image.fromarray(np.clip(out * 255 + 0.5, 0, 255).astype(np.uint8))


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    if what in ("character", "all"):
        build_character()
    if what in ("rig", "all"):
        build_rig_json()
    if what in ("sword", "all"):
        build_weapon("sword")
    if what in ("scabbard", "all"):
        build_weapon("scabbard")
    if what in ("cape", "fit", "all"):
        import build_fit

        build_fit.main(what)
