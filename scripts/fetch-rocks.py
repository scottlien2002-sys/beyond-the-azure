"""Stage 2.3 — rocks and natural objects pipeline (CI; the sandbox has no network).

Source: Poly Haven models (CC0 1.0, https://polyhaven.com/license) — photogrammetry scans:
  rock_moss_set_01 / rock_moss_set_02  mossy forest rocks (pine_forest collection)
  boulder_01                           large boulder (verdant_trail collection)
  tree_stump_01                        mossy tree stump (pine_forest collection)

The scans are split into single rocks (connected components), re-pivoted to their base,
decimated with texture-preserving quadric edge collapse (pymeshlab) into LOD0 / LOD1 / LOD2 and
written as compact binary meshes. Textures (diffuse, OpenGL normal, AO-roughness-metal) are
encoded to KTX2 (UASTC) with explicit mip chains; PNG fallbacks are kept.

Outputs: public/assets/forest/rocks/** and public/assets/forest/rocks.json (provenance: source URL,
authors, licence, original file SHA-256, original / LOD triangle counts, texture resolution),
reports/stage2/rocks_lods.png (wireframe-free LOD contact sheet rendered with PIL).
Usage: python3 scripts/fetch-rocks.py
"""
import hashlib
import json
import os
import struct
import subprocess
import time
import urllib.request

import numpy as np
from PIL import Image

UA = "beyond-the-azure-asset-pipeline/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"
API = "https://api.polyhaven.com"
OUT = "public/assets/forest/rocks"
CACHE = ".lab-cache/rocks"
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)
os.makedirs("reports/stage2", exist_ok=True)

# id → (texture resolution, kind, LOD0 triangle target per piece by size class)
ASSETS = {
    "rock_moss_set_01": ("1k", "mossRock"),
    "rock_moss_set_02": ("1k", "mossRock"),
    "boulder_01": ("1k", "boulder"),
    "tree_stump_01": ("1k", "stump"),
    # fern_02 removed (Stage 2-R1): its glTF says MASK but ships no alpha; ferns are cards now
}
# per-kind LOD0 budget override and LOD ratios (ferns are ground cover: many instances, alpha cards)
FERN_LOD0, FERN_RATIO = 700, (1.0, 0.32, 0.1)
LOD_RATIO = (1.0, 0.25, 0.06)


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    return data if binary else json.loads(data)


def download(aid, res):
    files = get(f"{API}/files/{aid}")
    g = files["gltf"][res]["gltf"]
    d = f"{CACHE}/{aid}_{res}"
    os.makedirs(d, exist_ok=True)
    rec = {"gltf": g["url"], "files": {}}
    main = f"{d}/{os.path.basename(g['url'])}"
    if not os.path.exists(main):
        open(main, "wb").write(get(g["url"], True))
    rec["files"][os.path.basename(main)] = hashlib.sha256(open(main, "rb").read()).hexdigest()
    for rel, inc in g.get("include", {}).items():
        p = f"{d}/{rel}"
        os.makedirs(os.path.dirname(p), exist_ok=True)
        if not os.path.exists(p):
            open(p, "wb").write(get(inc["url"], True))
        rec["files"][rel] = hashlib.sha256(open(p, "rb").read()).hexdigest()
    info = get(f"{API}/info/{aid}")
    return main, d, rec, info


def lod0_target(extent):
    """LOD0 triangle budget by the piece's largest dimension (metres)."""
    if extent > 2.5:
        return 2400
    if extent > 1.2:
        return 1600
    if extent > 0.5:
        return 900
    return 400


class SkipAsset(Exception):
    pass


def ml_filter(ms, *keywords):
    """pymeshlab renamed its filters between releases: find one by keywords."""
    names = [n for n in dir(ms) if not n.startswith("_") and all(k in n for k in keywords)]
    if not names:
        avail = [n for n in dir(ms) if "quadric" in n or "texcoord" in n or "normal" in n]
        raise RuntimeError(f"pymeshlab filter {keywords} not found; candidates: {avail}")
    names.sort(key=len)
    return getattr(ms, names[0])


def decimate(V, F, UVV, target):
    """Geometric QEM on the POSITION-WELDED mesh (UV seams must not become boundaries — that
    blocked any reduction on boulder_01 / tree_stump_01), then UVs are re-projected from the
    original scan: every output face takes the UV chart (island) of the original triangle nearest
    its centroid; each corner gets the UV of its closest original point when that point lies in
    the same chart, otherwise the UV extrapolated on the chart triangle's plane. Vertices are
    split per chart, so seams stay sharp."""
    import pymeshlab
    import trimesh

    M = trimesh.Trimesh(V, F, process=False)
    chart = trimesh.graph.connected_component_labels(M.face_adjacency, node_count=len(F))
    W = M.copy()
    W.merge_vertices()
    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(vertex_matrix=np.asarray(W.vertices, np.float64), face_matrix=np.asarray(W.faces, np.int32)))
    if len(W.faces) > target:
        names = [n for n in dir(ms) if "quadric" in n and "texture" not in n and not n.startswith("_")]
        getattr(ms, sorted(names, key=len)[0])(targetfacenum=int(target), qualitythr=0.4, preserveboundary=False, optimalplacement=True, preservenormal=True, preservetopology=True, planarquadric=True, autoclean=True)
    ml_filter(ms, "normal", "per_vertex")()
    m = ms.current_mesh()
    v, f, n = m.vertex_matrix(), m.face_matrix(), m.vertex_normal_matrix()
    q = trimesh.proximity.ProximityQuery(M)
    cen = v[f].mean(1)
    _, _, tc = q.on_surface(cen)
    pv, _, tv = q.on_surface(v)
    tri = M.triangles

    def uv_at(tids, pts):
        bc = trimesh.triangles.points_to_barycentric(tri[tids], pts)
        return np.einsum("ij,ijk->ik", bc, UVV[F[tids]])

    uv_v = uv_at(tv, pv)
    key = {}
    P, N, T, I = [], [], [], []
    for fi in range(len(f)):
        ch = chart[tc[fi]]
        for c in range(3):
            vi = int(f[fi, c])
            k = (vi, int(ch))
            if k not in key:
                uv = uv_v[vi] if chart[tv[vi]] == ch else uv_at(np.array([tc[fi]]), v[vi][None])[0]
                key[k] = len(P)
                P.append(v[vi])
                N.append(n[vi] / (np.linalg.norm(n[vi]) or 1))
                T.append(uv)
            I.append(key[k])
    return np.array(P, np.float32), np.array(N, np.float32), np.array(T, np.float32), np.array(I, np.uint32)


def pieces(mesh_list):
    """Split loaded meshes into single objects (connected components on welded positions)."""
    import trimesh

    out = []
    for m in mesh_list:
        w = m.copy()
        w.merge_vertices(merge_tex=True, merge_norm=True)
        labels = trimesh.graph.connected_component_labels(w.face_adjacency, node_count=len(w.faces))
        for lab in np.unique(labels):
            faces = np.nonzero(labels == lab)[0]
            if len(faces) < 400:
                continue
            sub = m.submesh([faces], append=True)
            out.append(sub)
    return out


def tex_levels(img, name, linear=False):
    levels = []
    cur = img
    k = 0
    while True:
        p = f"{CACHE}/{name}_mip{k}.png"
        cur.save(p)
        levels.append(p)
        if max(cur.size) <= 1:
            break
        cur = cur.resize((max(1, cur.size[0] // 2), max(1, cur.size[1] // 2)), Image.BOX)
        k += 1
    return levels


def toktx(out, levels, srgb):
    args = ["toktx", "--t2", "--encode", "uastc", "--uastc_quality", "3", "--zcmp", "19", "--mipmap"]
    args += ["--assign_oetf", "srgb", "--assign_primaries", "bt709"] if srgb else ["--assign_oetf", "linear", "--assign_primaries", "none"]
    r = subprocess.run(args + [out] + levels, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"toktx failed for {out}: {r.stderr.strip()[:400]}")


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def find_tex(d, suffixes):
    for root, _, fs in os.walk(d):
        for f in fs:
            low = f.lower()
            if any(low.endswith(s) for s in suffixes):
                return os.path.join(root, f)
    raise FileNotFoundError(f"{d}: {suffixes}")


def gltf_textures(main_path, d):
    """Texture files from the glTF material (base colour, normal, ORM). Poly Haven usually packs
    AO / roughness / metal into one "arm" map; if AO is separate it is merged into R here."""
    g = json.load(open(main_path, encoding="utf-8"))
    mat = g["materials"][0]
    def path(ti):
        img = g["images"][g["textures"][ti]["source"]]
        return os.path.join(os.path.dirname(main_path), img["uri"])
    pbr = mat.get("pbrMetallicRoughness", {})
    out = {"albedo": path(pbr["baseColorTexture"]["index"]), "normal": path(mat["normalTexture"]["index"])}
    mr = pbr.get("metallicRoughnessTexture")
    occ = mat.get("occlusionTexture")
    if mr and occ and mr["index"] == occ["index"]:
        out["orm"] = path(mr["index"])
    else:
        base = Image.open(path(mr["index"])).convert("RGB") if mr else None
        ao = Image.open(path(occ["index"])).convert("L") if occ else None
        size = (base or ao or Image.open(out["albedo"])).size
        r = ao.resize(size) if ao else Image.new("L", size, 255)
        gch = base.split()[1] if base else Image.new("L", size, 230)
        bch = base.split()[2] if base else Image.new("L", size, 0)
        p = os.path.join(d, "merged_orm.png")
        Image.merge("RGB", (r, gch, bch)).save(p)
        out["orm"] = p
    print(f"  textures: { {k: os.path.basename(v) for k, v in out.items()} }")
    return out


def main():
    import trimesh

    t0 = time.time()
    manifest = {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "licence": "CC0 1.0", "licenceUrl": "https://polyhaven.com/license", "assets": []}
    sheet_items = []
    def process(aid, res, kind):
        main_path, d, rec, info = download(aid, res)
        scene = trimesh.load(main_path, force="scene")
        meshes = []
        for node in scene.graph.nodes_geometry:
            T, gname = scene.graph[node]
            g = scene.geometry[gname].copy()
            g.apply_transform(T)
            meshes.append(g)
        # Poly Haven ships LODs as separate nodes (…_LOD0…_LOD3) for some models: keep LOD0 only
        lod0 = [m for m, n in zip(meshes, scene.graph.nodes_geometry) if "lod" not in n.lower() or "lod0" in n.lower()]
        src_tris = int(sum(len(m.faces) for m in lod0))
        parts = [trimesh.util.concatenate(lod0)] if kind == "fern" else pieces(lod0)
        parts.sort(key=lambda m: -float(np.max(m.extents)))
        parts = parts[:8]
        tex = gltf_textures(main_path, d)
        entry = {
            "id": aid,
            "kind": kind,
            "name": info.get("name", aid),
            "source": f"https://polyhaven.com/a/{aid}",
            "authors": list((info.get("authors") or {}).keys()),
            "licence": "CC0 1.0",
            "commercialUse": True,
            "modification": True,
            "originalGltf": rec["gltf"],
            "originalFilesSha256": rec["files"],
            "originalTriangles": src_tris,
            "textureResolution": res,
            "pieces": [],
            "textures": {},
        }
        gmat = json.load(open(main_path, encoding="utf-8"))["materials"][0]
        # fern_02 is modelled frond geometry (opaque textures, double-sided) — alpha only when the glTF says MASK
        alpha = gmat.get("alphaMode") == "MASK"
        entry["doubleSided"] = bool(gmat.get("doubleSided", kind == "fern"))
        if alpha:
            entry["alphaCutoff"] = float(gmat.get("alphaCutoff", 0.5))
        for key, p in tex.items():
            img = Image.open(p)
            img = img.convert("RGBA") if (key == "albedo" and alpha) else img.convert("RGB")
            if key == "albedo" and alpha:
                cov = float(np.mean(np.asarray(img)[..., 3] > 127))
                entry["alphaCoverage"] = round(cov, 4)
                print(f"  {aid} albedo alpha coverage {cov:.3f}")
                if cov > 0.98:
                    # alpha shipped as a separate map?
                    alt = [os.path.join(r_, f_) for r_, _, fs in os.walk(d) for f_ in fs if any(k in f_.lower() for k in ("alpha", "opacity", "mask"))]
                    if alt:
                        a_img = Image.open(alt[0]).convert("L").resize(img.size)
                        img.putalpha(a_img)
                        cov = float(np.mean(np.asarray(img)[..., 3] > 127))
                        entry["alphaCoverage"] = round(cov, 4)
                        print(f"  {aid}: alpha from {os.path.basename(alt[0])}, coverage {cov:.3f}")
                    if cov > 0.98:
                        raise SkipAsset(f"{aid}: no usable alpha (files: {sorted(os.listdir(d))[:12]})")
            base = f"{aid}_{key}"
            png_out = key != "albedo" or alpha
            img.save(f"{OUT}/{base}.png" if png_out else f"{OUT}/{base}.jpg", **({} if png_out else {"quality": 90}))
            toktx(f"{OUT}/{base}.ktx2", tex_levels(img, base), key == "albedo")
            fb = f"{base}.png" if png_out else f"{base}.jpg"
            entry["textures"][key] = {"ktx2": f"assets/forest/rocks/{base}.ktx2", "fallback": f"assets/forest/rocks/{fb}", "width": img.size[0], "height": img.size[1], "sha256": sha(f"{OUT}/{base}.ktx2"), "bytes": os.path.getsize(f"{OUT}/{base}.ktx2")}
        for pi, m in enumerate(parts):
            uv = getattr(m.visual, "uv", None)
            if uv is None or len(uv) != len(m.vertices):
                raise RuntimeError(f"{aid} piece {pi}: missing UVs")
            V = np.asarray(m.vertices, np.float64)
            F = np.asarray(m.faces, np.int64)
            UVV = np.asarray(uv, np.float64)
            # pivot: centre of the footprint, y = lowest point
            c = np.array([(V[:, 0].min() + V[:, 0].max()) / 2, V[:, 1].min(), (V[:, 2].min() + V[:, 2].max()) / 2])
            V = V - c
            ext = V.max(0) - V.min(0)
            t0n = min(len(F), FERN_LOD0 if kind == "fern" else lod0_target(float(ext.max())))
            lods = []
            blob = bytearray()
            for li, r in enumerate(FERN_RATIO if kind == "fern" else LOD_RATIO):
                tgt = max(60, int(t0n * r))
                P, N, UV, I = decimate(V, F, UVV, tgt)
                # glTF is right-handed; Babylon is left-handed: mirror z (keeps the index order valid)
                P[:, 2] *= -1
                N[:, 2] *= -1
                # UVs: trimesh already converts glTF (v down) to OpenGL (v up), which matches the
                # TextureCache (invertY=true for images; KTX2 behaves the same — Stage 1.1 parity test)
                off = len(blob)
                for arr in (P, N, UV):
                    blob += arr.astype("<f4").tobytes()
                blob += I.astype("<u4").tobytes()
                lods.append({"vertices": int(len(P)), "indices": int(len(I)), "triangles": int(len(I) // 3), "offset": off})
                if li == 0:
                    sheet_items.append((f"{aid}#{pi}", P, I))
            fn = f"{aid}_p{pi}.bin"
            open(f"{OUT}/{fn}", "wb").write(bytes(blob))
            entry["pieces"].append({
                "file": f"assets/forest/rocks/{fn}",
                "sha256": sha(f"{OUT}/{fn}"),
                "bytes": len(blob),
                "size": [round(float(x), 3) for x in ext],
                "sourceTriangles": int(len(F)),
                "lods": lods,
            })
            print(f"{aid} piece {pi}: {len(F)} → {[l['triangles'] for l in lods]} tris, size {ext.round(2).tolist()} m")
        manifest["assets"].append(entry)

    for aid, (res, kind) in ASSETS.items():
        try:
            process(aid, res, kind)
        except SkipAsset as e:
            print(f"SKIPPED {e}")
            manifest.setdefault("skipped", []).append(str(e)[:300])
    with open("public/assets/forest/rocks.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    # contact sheet: orthographic shaded silhouettes of every LOD0 piece (z-buffer-free painter's sort)
    from PIL import ImageDraw

    cell = 200
    cols = 6
    rows = (len(sheet_items) + cols - 1) // cols
    img = Image.new("RGB", (cols * cell, rows * (cell + 16)), (24, 26, 30))
    dr = ImageDraw.Draw(img)
    L = np.array([0.4, 0.8, 0.45])
    L = L / np.linalg.norm(L)
    for k, (name, P, I) in enumerate(sheet_items):
        ox, oy = (k % cols) * cell, (k // cols) * (cell + 16)
        tri = P[I.reshape(-1, 3)]
        s = (cell * 0.85) / max(1e-3, float(np.max(P[:, [0, 1]].max(0) - P[:, [0, 1]].min(0))))
        nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
        order = np.argsort(tri[:, :, 2].mean(1))
        for t in order:
            sh = int(40 + 180 * max(0.0, float(nrm[t] @ L)))
            pts = [(ox + cell / 2 + p[0] * s, oy + cell * 0.95 - p[1] * s) for p in tri[t]]
            dr.polygon(pts, fill=(sh, sh, int(sh * 0.95)))
        dr.text((ox + 3, oy + cell + 2), f"{name} {len(I) // 3} tris", fill=(230, 230, 230))
    img.save("reports/stage2/rocks_lods.png")
    print(f"rocks done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
