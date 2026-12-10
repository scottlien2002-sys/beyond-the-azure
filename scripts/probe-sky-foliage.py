"""Stage 2.2 / 2.4 availability probe (CI only).

1. Poly Haven HDRIs usable as a clean formal sky ("puresky" / skies category, no buildings): ids,
   tags, max resolution, and a contact sheet of their thumbnails.
2. ambientCG (CC0) leaf / bark / foliage / grass atlases for tree and plant cards: asset ids,
   categories, downloadable zips, and a contact sheet of previews.
Writes reports/stage2/sky-candidates.json, foliage-candidates.json and probe_sky.png / probe_foliage.png.
"""
import io
import json
import os
import time
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw

UA = "beyond-the-azure-asset-probe/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=40) as r:
        data = r.read()
    return data if binary else json.loads(data)


def sheet(items, path, cell=180):
    cols = 6
    rows = (len(items) + cols - 1) // cols
    img = Image.new("RGB", (cols * cell, max(1, rows) * (cell + 14)), (20, 20, 24))
    d = ImageDraw.Draw(img)
    for k, (name, im) in enumerate(items):
        t = im.copy()
        t.thumbnail((cell, cell))
        x, y = (k % cols) * cell, (k // cols) * (cell + 14)
        img.paste(t, (x, y))
        d.text((x + 2, y + cell), name[:28], fill=(230, 230, 230))
    img.save(path)


def main():
    os.makedirs("reports/stage2", exist_ok=True)
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    # ---- Poly Haven skies ----
    cat = get("https://api.polyhaven.com/assets?t=hdris")
    skies = []
    for aid, a in cat.items():
        cats = [c.lower() for c in a.get("categories", [])]
        tags = [t.lower() for t in a.get("tags", [])]
        if "puresky" in aid or "skies" in cats or "pure skies" in cats:
            skies.append({"id": aid, "name": a.get("name"), "categories": a.get("categories"), "tags": a.get("tags"), "downloads": a.get("download_count"), "evs": a.get("evs_cap"), "thumb": a.get("thumbnail_url"), "authors": a.get("authors")})
    skies.sort(key=lambda s: -(s["downloads"] or 0))
    thumbs = []
    for s in skies[:36]:
        try:
            thumbs.append((s["id"], Image.open(io.BytesIO(get(s["thumb"], binary=True))).convert("RGB")))
        except Exception as e:  # noqa: BLE001
            s["error"] = str(e)[:120]
    json.dump({"fetchedAt": now, "count": len(skies), "skies": skies}, open("reports/stage2/sky-candidates.json", "w"), ensure_ascii=False, indent=1)
    sheet(thumbs, "reports/stage2/probe_sky.png")
    # ---- ambientCG foliage / bark ----
    found = {}
    for q in ["leaf", "leaves", "foliage", "bark", "grass", "fern", "branch", "needles", "pine"]:
        url = "https://ambientcg.com/api/v2/full_json?" + urllib.parse.urlencode({"q": q, "limit": 60, "include": "displayData,downloadData,tagData,previewData"})
        try:
            data = get(url)
        except Exception as e:  # noqa: BLE001
            found[f"__error_{q}"] = str(e)[:200]
            continue
        for a in data.get("foundAssets", []):
            aid = a.get("assetId")
            if aid in found:
                continue
            dl = []
            for cat2 in a.get("downloadFolders", {}).values():
                for dt in cat2.get("downloadFiletypeCategories", {}).values():
                    for d in dt.get("downloads", []):
                        dl.append({"attribute": d.get("attribute"), "size": d.get("size"), "link": d.get("downloadLink"), "fileName": d.get("fileName")})
            found[aid] = {"id": aid, "type": a.get("dataType"), "name": a.get("displayName"), "category": a.get("displayCategory"), "tags": a.get("tags"), "downloads": dl[:12], "preview": (a.get("previewImage") or {}).get("256-PNG") or (a.get("previewImage") or {}).get("256-JPG-FFFFFF")}
    items = [v for k, v in found.items() if not k.startswith("__")]
    pv = []
    for v in items[:72]:
        try:
            if v["preview"]:
                pv.append((v["id"], Image.open(io.BytesIO(get(v["preview"], binary=True))).convert("RGB")))
        except Exception as e:  # noqa: BLE001
            v["previewError"] = str(e)[:120]
    json.dump({"fetchedAt": now, "license": "ambientCG assets are CC0 1.0 (https://docs.ambientcg.com/license/)", "assets": items, "errors": {k: v for k, v in found.items() if k.startswith("__")}}, open("reports/stage2/foliage-candidates.json", "w"), ensure_ascii=False, indent=1)
    sheet(pv, "reports/stage2/probe_foliage.png")
    print(f"skies {len(skies)}, ambientCG foliage/bark {len(items)}")


if __name__ == "__main__":
    main()
