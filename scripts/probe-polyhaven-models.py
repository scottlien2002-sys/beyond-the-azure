"""Stage 2.2 vegetation / nature-object availability probe (CI only; the sandbox has no network).

Lists Poly Haven CC0 models in nature categories with polycount, dimensions, authors, available
glTF resolutions and download sizes, plus a thumbnail contact sheet, so the vegetation choice is
made on data (triangle budget, LOD needs) before anything is downloaded into the game.
Writes reports/stage2/polyhaven-models.json and reports/stage2/probe_models_*.png.
"""
import io
import json
import os
import time
import urllib.request

from PIL import Image, ImageDraw

UA = "beyond-the-azure-asset-probe/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"
API = "https://api.polyhaven.com"
NATURE = ("nature", "plant", "plants", "tree", "trees", "rock", "rocks", "flower", "flowers", "grass", "shrub", "fern", "branch", "log", "stump", "moss", "foliage", "vegetation")


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=40) as r:
        data = r.read()
    return data if binary else json.loads(data)


def main():
    cat = get(f"{API}/assets?t=models")
    ids = []
    for aid, a in cat.items():
        words = " ".join([aid] + [str(x) for x in a.get("tags", []) + a.get("categories", [])]).lower()
        if any(k in words for k in NATURE):
            ids.append(aid)
    ids.sort()
    out = {"fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "modelCatalogueSize": len(cat), "candidates": []}
    thumbs = {}
    for aid in ids:
        a = cat[aid]
        rec = {"id": aid, "name": a.get("name"), "categories": a.get("categories"), "tags": a.get("tags"), "downloads": a.get("download_count"), "authors": a.get("authors")}
        try:
            info = get(f"{API}/info/{aid}")
            for k in ("polycount", "dimensions", "lods", "max_resolution", "date_published"):
                if k in info:
                    rec[k] = info[k]
            files = get(f"{API}/files/{aid}")
            g = files.get("gltf", {})
            rec["gltfResolutions"] = sorted(g.keys())
            for res in ("1k", "2k"):
                if res in g and "gltf" in g[res]:
                    e = g[res]["gltf"]
                    inc = e.get("include", {})
                    rec[f"gltf_{res}_bytes"] = e.get("size", 0) + sum(v.get("size", 0) for v in inc.values())
                    rec[f"gltf_{res}_files"] = len(inc) + 1
            th = a.get("thumbnail_url")
            if th:
                thumbs[aid] = Image.open(io.BytesIO(get(th, binary=True))).convert("RGB")
        except Exception as e:  # noqa: BLE001 — probe: record and continue
            rec["error"] = str(e)[:200]
        out["candidates"].append(rec)
    os.makedirs("reports/stage2", exist_ok=True)
    with open("reports/stage2/polyhaven-models.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    lst = list(thumbs)
    for part in range(0, len(lst), 48):
        chunk = lst[part : part + 48]
        cols, cell = 8, 160
        rows = (len(chunk) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * cell, rows * (cell + 14)), (20, 20, 24))
        d = ImageDraw.Draw(sheet)
        for k, aid in enumerate(chunk):
            t = thumbs[aid].copy()
            t.thumbnail((cell, cell))
            x, y = (k % cols) * cell, (k // cols) * (cell + 14)
            sheet.paste(t, (x, y))
            d.text((x + 2, y + cell), aid[:26], fill=(230, 230, 230))
        sheet.save(f"reports/stage2/probe_models_{part // 48}.png")
    print(f"models: {len(out['candidates'])} nature candidates of {len(cat)}")


if __name__ == "__main__":
    main()
