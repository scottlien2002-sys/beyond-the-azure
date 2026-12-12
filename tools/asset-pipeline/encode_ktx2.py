"""Stage 4.3 — KTX2 (UASTC + full mip chain) for the character / equipment textures and the runtime manifest.

Same encoder settings as the Stage 2 / 3 pipelines (scripts/fetch-rocks.py): sRGB transfer for base colour, linear
for normal / ORM. Without `toktx` (local sandbox) only the manifest is written and the runtime uses the JPG / PNG
fallbacks; CI installs toktx and commits the .ktx2 files.
  python3 tools/asset-pipeline/encode_ktx2.py
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
PUB = os.path.join(ROOT, "public")
SETS = {
    "character": ("assets/characters/CHR-001", "docs/stage4/data/character_optimization.json"),
    "sword": ("assets/weapons/WPN-001_Azure_Sword", "docs/stage4/data/sword.json"),
    "scabbard": ("assets/weapons/WPN-002_Azure_Scabbard", "docs/stage4/data/scabbard.json"),
    "cape": ("assets/equipment/EQP-001", None),
}
EXT = {"albedo": "jpg", "normal": "png", "orm": "png"}


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def encode(src, out, srgb):
    tmp = tempfile.mkdtemp()
    cur = Image.open(src).convert("RGB")
    levels = []
    k = 0
    while True:
        p = os.path.join(tmp, f"m{k}.png")
        cur.save(p)
        levels.append(p)
        if max(cur.size) <= 1:
            break
        cur = cur.resize((max(1, cur.size[0] // 2), max(1, cur.size[1] // 2)), Image.BOX)
        k += 1
    args = ["toktx", "--t2", "--encode", "uastc", "--uastc_quality", "3", "--zcmp", "19", "--mipmap"]
    args += ["--assign_oetf", "srgb", "--assign_primaries", "bt709"] if srgb else ["--assign_oetf", "linear", "--assign_primaries", "none"]
    r = subprocess.run(args + [out] + levels, capture_output=True, text=True)
    shutil.rmtree(tmp, ignore_errors=True)
    if r.returncode != 0:
        raise RuntimeError(f"toktx failed for {out}: {r.stderr.strip()[:300]}")
    return len(levels)


def main():
    have = shutil.which("toktx") is not None
    force = "--force" in sys.argv
    man = {"version": 1, "generatedBy": "tools/asset-pipeline/encode_ktx2.py", "ktx2": have}
    for name, (prefix, data) in SETS.items():
        tex = {}
        for kind, ext in EXT.items():
            src = os.path.join(PUB, f"{prefix}_{kind}.{ext}")
            out = os.path.join(PUB, f"{prefix}_{kind}.ktx2")
            w, h = Image.open(src).size
            e = {"fallback": f"{prefix}_{kind}.{ext}", "width": w, "height": h, "fallbackBytes": os.path.getsize(src), "fallbackSha256": sha(src)}
            stamp = out + ".src"
            fresh = os.path.exists(out) and os.path.exists(stamp) and open(stamp).read().strip() == e["fallbackSha256"]
            if have and (force or not fresh):
                encode(src, out, kind == "albedo")
                open(stamp, "w").write(e["fallbackSha256"])
                fresh = True
            if os.path.exists(out) and fresh:
                e.update({"ktx2": f"{prefix}_{kind}.ktx2", "bytes": os.path.getsize(out), "levels": max(w, h).bit_length(), "sha256": sha(out)})
            tex[kind] = e
        entry = {"textures": tex}
        if data:
            d = json.load(open(os.path.join(ROOT, data)))
            entry["glb"] = d["glb"]["file"]
            entry["triangles"] = [l["triangles"] for l in d["lods"]]
        man[name] = entry
    man["character"]["rig"] = "assets/characters/CHR-001_rig.json"
    man["character"]["fit"] = "assets/characters/CHR-001_fit.json"
    man["cape"]["json"] = "assets/equipment/EQP-001_Star_Cape.json"
    # spawn: on the stone road inside the forest entrance, looking up the road towards the bridge
    man["spawn"] = {"x": -13.0, "z": -34.0, "yawDeg": 67.0}
    json.dump(man, open(os.path.join(PUB, "assets/characters/character-manifest.json"), "w"), ensure_ascii=False, indent=1)
    print("character manifest written; toktx", "available" if have else "NOT available (fallback textures only)")
    for n in SETS:
        print(" ", n, {k: ("ktx2 " + str(v.get("bytes")) if "ktx2" in v else "fallback") for k, v in man[n]["textures"].items()})


if __name__ == "__main__":
    main()
