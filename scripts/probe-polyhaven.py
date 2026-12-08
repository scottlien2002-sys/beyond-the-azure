"""Stage 1.4 material re-selection support (CI only; the sandbox has no network).

Lists Poly Haven texture candidates for the five ground slots with measured colour statistics of
each asset's thumbnail, so the choice is made on data (green grass, dark forest soil, neutral
stones, visibly mossy rock) instead of on asset names. Writes reports/stage1-4/polyhaven-probe.json.
Usage: python3 scripts/probe-polyhaven.py
"""
import io
import json
import os
import sys
import time
import urllib.request

from PIL import Image

UA = "beyond-the-azure-asset-probe/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"
API = "https://api.polyhaven.com"
KEYS = ["grass", "moss", "dirt", "soil", "forest", "ground", "mud", "leaves", "cobble", "path", "pav", "stone", "rock", "gravel"]


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    return data if binary else json.loads(data)


def stats(img):
    im = img.convert("RGB")
    w, h = im.size
    im = im.crop((w // 8, h // 8, w - w // 8, h - h // 8)).resize((96, 96))
    px = list(im.getdata())
    n = len(px)
    r = sum(p[0] for p in px) / n
    g = sum(p[1] for p in px) / n
    b = sum(p[2] for p in px) / n
    sat = sum((max(p) - min(p)) / max(1, max(p)) for p in px) / n
    greenish = sum(1 for p in px if p[1] > p[0] * 1.04 and p[1] > p[2] * 1.15) / n
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return {"mean": [round(r, 1), round(g, 1), round(b, 1)], "lum": round(lum, 1), "sat": round(sat, 3), "greenFrac": round(greenish, 3)}


def main():
    cat = get(f"{API}/assets?t=textures")
    out = {"fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "catalogueSize": len(cat), "candidates": []}
    ids = []
    for aid, a in cat.items():
        words = " ".join([aid] + [str(x) for x in a.get("tags", []) + a.get("categories", [])]).lower()
        if any(k in words for k in KEYS) and "brick" not in words and "tile" not in words and "wood" not in aid:
            ids.append(aid)
    ids.sort(key=lambda i: -(cat[i].get("download_count") or 0))
    # everything explicitly grass / moss / lichen / forest is kept regardless of popularity
    must = [i for i in cat if any(k in i for k in ("grass", "moss", "lichen", "forest", "forrest", "leaves", "cobble", "path"))]
    ids = list(dict.fromkeys(ids[:260] + must))
    thumbs = {}
    for aid in ids:
        a = cat[aid]
        rec = {"id": aid, "name": a.get("name"), "downloads": a.get("download_count"), "categories": a.get("categories"), "tags": a.get("tags"), "dimensions": a.get("dimensions")}
        try:
            th = a.get("thumbnail_url")
            if th:
                img = Image.open(io.BytesIO(get(th, binary=True)))
                rec.update(stats(img))
                thumbs[aid] = img.convert("RGB")
        except Exception as e:  # noqa: BLE001 — a probe: record and continue
            rec["error"] = str(e)[:200]
        out["candidates"].append(rec)
    os.makedirs("reports/stage1-4", exist_ok=True)
    # contact sheets of the slot-relevant candidates, for visual selection
    from PIL import ImageDraw
    groups = {
        "grass_moss": [i for i in thumbs if any(k in i for k in ("grass", "moss", "lichen", "leaves", "forest", "forrest"))],
        "path_rock": [i for i in thumbs if any(k in i for k in ("cobble", "path", "pav", "flagstone", "medieval_blocks", "monastery", "stone_floor", "rock_0", "gray_rocks", "rock_boulder", "rocks_ground", "dry_riverbed", "rock_face", "mossy_rock"))],
    }
    for g, lst in groups.items():
        lst = lst[:48]
        cols, cell = 8, 160
        rows = (len(lst) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * cell, rows * (cell + 14)), (20, 20, 24))
        d = ImageDraw.Draw(sheet)
        for k, aid in enumerate(lst):
            t = thumbs[aid].copy()
            t.thumbnail((cell, cell))
            x, y = (k % cols) * cell, (k // cols) * (cell + 14)
            sheet.paste(t, (x, y))
            d.text((x + 2, y + cell), aid[:26], fill=(230, 230, 230))
        sheet.save(f"reports/stage1-4/probe_{g}.png")
    with open("reports/stage1-4/polyhaven-probe.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"probe: {len(out['candidates'])} candidates of {len(cat)}")


if __name__ == "__main__":
    sys.exit(main())
