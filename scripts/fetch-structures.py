"""Stage 3.2–3.3 — structure material textures (CI; the sandbox has no network).

Source: Poly Haven textures (CC0 1.0, https://polyhaven.com/license). For each role the first
available candidate is used (fallback: best name match in the API catalogue); the choice, authors,
real-world size and SHA-256 of every downloaded file are recorded.

Roles: stone (bridge masonry), rubble (mill plinth / race walls), wood (planks, frame, wheel,
fences), plaster (mill infill), roof (slates). 1k diffuse / OpenGL normal / AO-rough-metal, KTX2
UASTC with explicit mip chains + PNG / JPG fallbacks.
Outputs: public/assets/structures/** , public/assets/structures/structures.json,
reports/stage3/structure_textures.png
"""
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.request

from PIL import Image

UA = "beyond-the-azure-asset-pipeline/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"
API = "https://api.polyhaven.com"
OUT = "public/assets/structures"
CACHE = ".lab-cache/structures"
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)
os.makedirs("reports/stage3", exist_ok=True)

ROLES = {
    "stone": (["medieval_blocks_03", "stone_brick_wall_001", "stone_wall_04", "medieval_blocks_02"], r"(block|stone_brick|stone_wall)"),
    "rubble": (["rustic_stone_wall", "stone_wall", "rustic_stone_wall_02", "stone_wall_04"], r"(rustic_stone|stone_wall|rubble)"),
    "wood": (["weathered_planks", "wood_planks_grey", "old_planks_02", "brown_planks_05", "wood_planks", "plank_flooring_02"], r"(plank)"),
    "plaster": (["white_plaster_02", "painted_plaster_wall", "plastered_wall_02", "white_rough_plaster", "plastered_wall", "beige_wall_001"], r"(plaster|stucco)"),
    "roof": (["roof_slates_02", "roof_slates_03", "roof_slates_01", "slate_floor_02", "clay_roof_tiles_02"], r"(roof_slate|slate)"),
}


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    return data if binary else json.loads(data)


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def levels_of(img, name):
    out, cur, k = [], img, 0
    while True:
        p = f"{CACHE}/{name}_mip{k}.png"
        cur.save(p)
        out.append(p)
        if max(cur.size) <= 1:
            break
        cur = cur.resize((max(1, cur.size[0] // 2), max(1, cur.size[1] // 2)), Image.BOX)
        k += 1
    return out


def toktx(out, levels, srgb):
    args = ["toktx", "--t2", "--encode", "uastc", "--uastc_quality", "3", "--zcmp", "19", "--mipmap"]
    args += ["--assign_oetf", "srgb", "--assign_primaries", "bt709"] if srgb else ["--assign_oetf", "linear", "--assign_primaries", "none"]
    r = subprocess.run(args + [out] + levels, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"toktx failed for {out}: {r.stderr.strip()[:400]}")


def pick(catalogue, cands, pattern):
    for c in cands:
        if c in catalogue:
            return c
    rx = re.compile(pattern)
    found = sorted(k for k in catalogue if rx.search(k))
    if not found:
        raise RuntimeError(f"no texture for {pattern}")
    return found[0]


def find_map(files, keys):
    low = {k.lower(): k for k in files}
    for k in keys:
        if k.lower() in low:
            return files[low[k.lower()]]
    return None


def main():
    t0 = time.time()
    catalogue = get(f"{API}/assets?t=textures")
    manifest = {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "generatedBy": "scripts/fetch-structures.py", "licence": "CC0 1.0", "materials": {}}
    sheet = []
    for role, (cands, pattern) in ROLES.items():
        aid = pick(catalogue, cands, pattern)
        info = get(f"{API}/info/{aid}")
        files = get(f"{API}/files/{aid}")
        dims = info.get("dimensions") or [2000, 2000]
        size_m = round(max(dims) / 1000.0, 3)
        entry = {"id": aid, "name": info.get("name", aid), "source": f"https://polyhaven.com/a/{aid}", "authors": list((info.get("authors") or {}).keys()), "licence": "CC0 1.0", "commercialUse": True, "modification": True, "attribution": False, "sizeM": size_m, "files": {}}
        maps = {
            "albedo": find_map(files, ["Diffuse", "diff"]),
            "normal": find_map(files, ["nor_gl"]),
            "orm": find_map(files, ["arm"]),
        }
        if maps["albedo"] is None or maps["normal"] is None:
            raise RuntimeError(f"{aid}: missing diffuse / normal maps ({sorted(files)})")
        imgs = {}
        for key, m in maps.items():
            if m is None:
                continue
            fmt = "jpg" if "jpg" in m["1k"] else "png"
            url = m["1k"][fmt]["url"]
            p = f"{CACHE}/{aid}_{key}.{fmt}"
            if not os.path.exists(p):
                open(p, "wb").write(get(url, True))
            entry["files"][key] = {"url": url, "sha256": sha(p), "bytes": os.path.getsize(p)}
            imgs[key] = Image.open(p).convert("RGB")
        if "orm" not in imgs:
            # AO + roughness → ORM (metal 0)
            ao = find_map(files, ["AO"])
            ro = find_map(files, ["Rough", "rough"])
            if ro is None:
                raise RuntimeError(f"{aid}: no ARM and no roughness map")
            chans = []
            for m, fill in ((ao, 255), (ro, None)):
                if m is None:
                    chans.append(Image.new("L", imgs["albedo"].size, fill))
                    continue
                fmt = "jpg" if "jpg" in m["1k"] else "png"
                p = f"{CACHE}/{aid}_{'ao' if m is ao else 'rough'}.{fmt}"
                if not os.path.exists(p):
                    open(p, "wb").write(get(m["1k"][fmt]["url"], True))
                chans.append(Image.open(p).convert("L").resize(imgs["albedo"].size))
            imgs["orm"] = Image.merge("RGB", (chans[0], chans[1], Image.new("L", imgs["albedo"].size, 0)))
        out = {}
        for key, img in imgs.items():
            if img.size[0] > 1024:
                img = img.resize((1024, 1024), Image.LANCZOS)
            base = f"{role}_{key}"
            fb = f"{OUT}/{base}.{'jpg' if key == 'albedo' else 'png'}"
            img.save(fb, **({"quality": 90} if key == "albedo" else {}))
            lv = levels_of(img, base)
            toktx(f"{OUT}/{base}.ktx2", lv, key == "albedo")
            out[key] = {"ktx2": f"assets/structures/{base}.ktx2", "fallback": f"assets/structures/{os.path.basename(fb)}", "bytes": os.path.getsize(f"{OUT}/{base}.ktx2"), "levels": len(lv), "sha256": sha(f"{OUT}/{base}.ktx2"), "width": img.size[0], "height": img.size[1]}
            if key == "albedo":
                sheet.append((f"{role}: {aid}", img.resize((256, 256))))
        entry.update(out)
        manifest["materials"][role] = entry
        print(f"{role}: {aid} ({size_m} m) by {', '.join(entry['authors'])}")
    json.dump(manifest, open(f"{OUT}/structures.json", "w"), ensure_ascii=False, indent=1)
    from PIL import ImageDraw

    sh = Image.new("RGB", (256 * len(sheet), 280), (24, 26, 30))
    d = ImageDraw.Draw(sh)
    for i, (label, im) in enumerate(sheet):
        sh.paste(im, (256 * i, 0))
        d.text((256 * i + 4, 262), label, fill=(230, 230, 230))
    sh.save("reports/stage3/structure_textures.png")
    print(f"structures textures done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
