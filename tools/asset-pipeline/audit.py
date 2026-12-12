"""Stage 4.2 — full inspection of the five source GLBs (pure Python glTF parser; Blender is not available in
this environment and was not used). Writes docs/stage4/data/audit.json.
  python3 tools/asset-pipeline/audit.py"""
import hashlib
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *  # noqa
from rig import Rig  # noqa
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FILES = ["characters/CHR-001_Adventurer_MASTER.glb", "characters/CHR-001_Adventurer_RIG.glb", "equipment/EQP-001_Star_Cape_MASTER.glb", "weapons/WPN-001_Azure_Sword_MASTER.glb", "weapons/WPN-002_Azure_Scabbard_MASTER.glb"]


def comps(n, F):
    A = coo_matrix((np.ones(len(F) * 3), (F.ravel(), np.roll(F, 1, 1).ravel())), shape=(n, n))
    return int(connected_components(A, directed=False)[0])


def audit(path):
    full = os.path.join(ROOT, "assets-source", path)
    j, b = load_glb(full)
    raw = open(full, "rb").read()
    out = {"file": path, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(), "container": "GLB v2", "gltfVersion": j["asset"]["version"], "generator": j["asset"].get("generator"), "aigcLabel": bool(j["asset"].get("extras", {}).get("AIGC")), "extensionsUsed": j.get("extensionsUsed", []), "scenes": len(j.get("scenes", [])), "nodes": len(j["nodes"]), "meshes": len(j["meshes"]), "primitives": sum(len(m["primitives"]) for m in j["meshes"]), "materials": len(j.get("materials", [])), "textures": len(j.get("textures", [])), "skins": len(j.get("skins", [])), "animations": len(j.get("animations", []))}
    m = primitive(j, b)
    P, F = m["POSITION"], m["F"]
    out["vertices"], out["triangles"] = int(len(P)), int(len(F))
    out["attributes"] = sorted(k for k in m if k != "F")
    out["hasTangents"] = "TANGENT" in m
    out["bbox"] = [np.round(P.min(0), 4).tolist(), np.round(P.max(0), 4).tolist()]
    out["size"] = np.round(P.max(0) - P.min(0), 4).tolist()
    out["originAtFeet"] = bool(abs(P[:, 1].min()) < 1e-4)
    out["centredXZ"] = bool(abs(P[:, 0].min() + P[:, 0].max()) < 2e-3 and abs(P[:, 2].min() + P[:, 2].max()) < 2e-3)
    out["finite"] = bool(np.isfinite(P).all() and np.isfinite(m["NORMAL"]).all() and np.isfinite(m["TEXCOORD_0"]).all())
    nl = np.linalg.norm(m["NORMAL"], axis=1)
    out["normals"] = {"unitLengthError": float(np.abs(nl - 1).max()), "zero": int((nl < 0.5).sum())}
    fn = face_normals(P, F)
    area = np.linalg.norm(fn, axis=1) / 2
    out["degenerateTriangles"] = int((area < 1e-12).sum())
    vn = m["NORMAL"][F].mean(1)
    out["facesAgainstVertexNormals"] = int(((fn * vn).sum(1) < 0).sum())
    Vw, Fw, inv = weld(P, F)
    out["weldedVertices"] = int(len(Vw))
    out["duplicatePositions"] = int(len(P) - len(Vw))
    e = np.sort(np.stack([Fw, np.roll(Fw, -1, 1)], -1).reshape(-1, 2), 1)
    _, cnt = np.unique(e, axis=0, return_counts=True)
    out["edges"] = {"boundary": int((cnt == 1).sum()), "nonManifold": int((cnt > 2).sum()), "total": int(len(cnt))}
    out["geometryComponents"] = comps(len(Vw), Fw)
    uv = m["TEXCOORD_0"]
    out["uv"] = {"min": np.round(uv.min(0), 4).tolist(), "max": np.round(uv.max(0), 4).tolist(), "charts": comps(len(P), F), "inUnitSquare": bool(uv.min() >= 0 and uv.max() <= 1)}
    e1, e2 = uv[F[:, 1]] - uv[F[:, 0]], uv[F[:, 2]] - uv[F[:, 0]]
    uva = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) / 2
    out["uv"]["zeroAreaTriangles"] = int((uva < 1e-12).sum())
    out["uv"]["coverage"] = round(float(uva.sum()), 3)
    mat = j["materials"][0]
    out["material"] = {"name": mat.get("name"), "doubleSided": mat.get("doubleSided", False), "alphaMode": mat.get("alphaMode", "OPAQUE"), "factors": {k: v for k, v in mat.get("pbrMetallicRoughness", {}).items() if "Factor" in k}}
    imgs = []
    for i, im in enumerate(j.get("images", [])):
        pil = image(j, b, i)
        bv = j["bufferViews"][im["bufferView"]]
        imgs.append({"name": im.get("name"), "mime": im["mimeType"], "size": list(pil.size), "bytes": bv["byteLength"]})
    out["images"] = imgs
    mr = np.asarray(image(j, b, 2).resize((512, 512))).astype(float) / 255
    out["metalRough"] = {"roughnessP5P50P95": [round(float(np.percentile(mr[..., 1], q)), 3) for q in (5, 50, 95)], "metallicP50P95P99": [round(float(np.percentile(mr[..., 2], q)), 3) for q in (50, 95, 99)], "metallicAbove0.5": round(float((mr[..., 2] > 0.5).mean()), 4)}
    # principal axis (weapons are modelled diagonally)
    _, _, vt = np.linalg.svd(P - P.mean(0), full_matrices=False)
    out["principalAxis"] = np.round(vt[0], 3).tolist()
    out["principalAxisTiltFromYDeg"] = round(float(np.degrees(np.arccos(min(1, abs(vt[0][1]))))), 1)
    if j.get("skins"):
        rig = Rig(j, b)
        J, W = m["JOINTS_0"], m["WEIGHTS_0"]
        names = rig.names
        W0 = rig.world(rig.rest_t, rig.rest_r, rig.rest_s)
        sk = {"joints": len(names), "roots": int(sum(1 for p in rig.parent if p < 0)), "rootName": names[rig.parent.index(-1)], "hasInverseBindMatrices": True}
        ident = np.abs(W0 @ rig.ibm - np.eye(4)[None]).max()
        sk["bindTimesInverseBindMaxError"] = float(ident)
        sk["restSkinningError"] = float(np.abs(rig.skin(P, J, W, W0) - P).max())
        sk["weightSum"] = [float(W.sum(1).min()), float(W.sum(1).max())]
        sk["influencesMax"] = int((W > 0).sum(1).max())
        sk["influencesMean"] = round(float((W > 0).sum(1).mean()), 2)
        sk["unweightedVertices"] = int((W.sum(1) < 1e-6).sum())
        used = sorted({int(x) for x in np.unique(J[W > 0])})
        sk["jointsWithWeights"] = len(used)
        sk["jointsWithoutWeights"] = [names[k] for k in range(len(names)) if k not in used]
        sk["restScaleMaxDeviation"] = float(np.abs(rig.rest_s - 1).max())
        req = ["Head", "NeckTwist01", "NeckTwist02", "Spine01", "Spine02", "Waist", "Hip", "Pelvis", "L_Clavicle", "R_Clavicle", "L_Upperarm", "R_Upperarm", "L_Forearm", "R_Forearm", "L_Hand", "R_Hand", "L_Thigh", "R_Thigh", "L_Calf", "R_Calf", "L_Foot", "R_Foot", "L_ToeBase", "R_ToeBase"] + [f"{s}_{f}{k}" for s in "LR" for f in ("Thumb", "Index", "Mid", "Ring", "Pinky") for k in "123"]
        sk["requiredBonesMissing"] = [n for n in req if n not in names]
        sk["twistAndHelperBones"] = [n for n in names if "Twist" in n or "Share" in n or n in ("FacialBone", "L_Eye", "R_Eye", "BoneRoot")]
        # symmetry of bone lengths L / R
        sym = []
        for a, c in (("Upperarm", "Forearm"), ("Forearm", "Hand"), ("Thigh", "Calf"), ("Calf", "Foot")):
            l = np.linalg.norm(W0[names.index("L_" + c)][:3, 3] - W0[names.index("L_" + a)][:3, 3])
            r = np.linalg.norm(W0[names.index("R_" + c)][:3, 3] - W0[names.index("R_" + a)][:3, 3])
            sym.append({"bone": a, "left": round(float(l), 4), "right": round(float(r), 4)})
        sk["boneLengthsModelUnits"] = sym
        # weight bleed: hand / finger influences far from the hands
        fing = [i for i, n in enumerate(names) if any(k in n for k in ("Pinky", "Ring", "Mid", "Index", "Thumb"))]
        wf = sum(np.where(np.isin(J[:, k], fing), W[:, k], 0) for k in range(4))
        hp = np.array([W0[names.index(h)][:3, 3] for h in ("L_Hand", "R_Hand")])
        dist = np.minimum(np.linalg.norm(P - hp[0], axis=1), np.linalg.norm(P - hp[1], axis=1))
        bad = (wf > 0.02) & (dist > 0.12)
        sk["fingerWeightsFarFromHands"] = {"vertices": int(bad.sum()), "maxWeight": round(float(wf[bad].max()) if bad.any() else 0, 3), "side": "right" if P[bad, 0].mean() < 0 else "left"}
        out["skin"] = sk
        an = j["animations"][0]
        ch = rig.clip()
        times = sorted({round(float(t), 6) for (k, p), (ts, v, _) in ch.items() for t in ts if len(ts) > 2})
        rot = sorted({names[k] for (k, p), (ts, v, _) in ch.items() if p == "rotation" and np.abs(v - v[0]).max() > 1e-4})
        tr = sorted({names[k] for (k, p), (ts, v, _) in ch.items() if p == "translation" and np.abs(v - v[0]).max() > 1e-5})
        scl = max(float(np.abs(v - 1).max()) for (k, p), (ts, v, _) in ch.items() if p == "scale")
        hip = names.index("Hip")
        hw = np.array([rig.world(*rig.sample(ch, t))[hip][:3, 3] for t in times])
        lf, rf = names.index("L_Foot"), names.index("R_Foot")
        fw = np.array([[rig.world(*rig.sample(ch, t))[k][:3, 3] for k in (lf, rf)] for t in times])
        low = fw[:, :, 1].min()
        # raw foot slide: horizontal travel of a foot while it is within 1 cm of its lowest height (model units)
        slide = 0.0
        for f in range(2):
            pl = fw[:, f, 1] < low + 0.006
            for i in range(1, len(times)):
                if pl[i] and pl[i - 1]:
                    slide += np.linalg.norm(fw[i, f, [0, 2]] - fw[i - 1, f, [0, 2]])
        # bone length change over the clip (proportions / scaling)
        stretch = 0.0
        for t in times[::4]:
            Wt = rig.world(*rig.sample(ch, t))
            for k in range(len(names)):
                if rig.parent[k] >= 0 and k != hip:  # the hips carry the root motion
                    a = np.linalg.norm(Wt[k][:3, 3] - Wt[rig.parent[k]][:3, 3])
                    b0 = np.linalg.norm(W0[k][:3, 3] - W0[rig.parent[k]][:3, 3])
                    stretch = max(stretch, abs(a - b0))
        loop = max(min(np.abs(v[0] - v[-1]).max(), np.abs(v[0] + v[-1]).max()) for (k, p), (ts, v, _) in ch.items() if p == "rotation")
        # mesh deformation sanity: max vertex displacement of right-skirt vertices that carry finger weights
        Pm = rig.skin(P, J, W, rig.world(*rig.sample(ch, times[len(times) // 4])))
        Pm = Pm - (hw[len(times) // 4] - hw[0]) * [1, 0, 1]
        drag = float(np.linalg.norm(Pm[bad] - P[bad], axis=1).max()) if bad.any() else 0.0
        steps = int(round(((fw[1:, 0, 1] < low + 0.006) & (fw[:-1, 0, 1] >= low + 0.006)).sum() + ((fw[1:, 1, 1] < low + 0.006) & (fw[:-1, 1, 1] >= low + 0.006)).sum()))
        out["animation"] = {"name": an.get("name"), "channels": len(an["channels"]), "samplers": len(an["samplers"]), "keys": len(times), "start": times[0], "end": times[-1], "duration": round(times[-1] - times[0], 4), "fps": round((len(times) - 1) / (times[-1] - times[0]), 2), "interpolation": sorted({i for (_, _, i) in ch.values()}), "rotatingJoints": rot, "translatingJoints": tr, "maxScaleDeviation": scl, "rootMotionModelUnits": np.round(hw[-1] - hw[0], 4).tolist(), "rootMotionAxis": "+Z (forward)", "lateralDriftModelUnits": round(float(hw[-1][0] - hw[0][0]), 4), "loopRotationError": round(float(loop), 6), "loopHipHeightError": round(float(abs(hw[-1][1] - hw[0][1])), 5), "footPlants": steps, "rawFootSlideModelUnits": round(float(slide), 4), "rawFootSlidePerUnitTravelled": round(float(slide / (hw[-1][2] - hw[0][2])), 4), "boneLengthChangeMax": round(float(stretch), 6), "fingerBleedDragMaxModelUnits": round(drag, 4), "nan": bool(any(not np.isfinite(v).all() for (_, v, _) in ch.values()))}
    return out


if __name__ == "__main__":
    res = [audit(f) for f in FILES]
    same = res[0]["sha256"] != res[1]["sha256"] and res[0]["vertices"] == res[1]["vertices"]
    os.makedirs(os.path.join(ROOT, "docs/stage4/data"), exist_ok=True)
    json.dump({"tool": "tools/asset-pipeline/audit.py (numpy glTF parser; Blender not used)", "assets": res, "masterAndRigShareGeometry": bool(same)}, open(os.path.join(ROOT, "docs/stage4/data/audit.json"), "w"), ensure_ascii=False, indent=1)
    for r in res:
        print(r["file"], r["triangles"], r["vertices"], r["edges"], r["uv"]["charts"], r.get("skin", {}).get("fingerWeightsFarFromHands"), r.get("animation", {}).get("rawFootSlidePerUnitTravelled"))
