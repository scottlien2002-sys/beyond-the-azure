"""Stage 1.4 — per-asset channel statistics for the ground materials (CI, after the fetch).

Writes channelStats into public/assets/ground/ground-assets.json and flags an ORM whose AO channel
is (almost) empty: cobblestone_floor_001's Poly Haven ARM map has AO ≈ 0, which rendered the path
pitch black. A flagged material does not read AO from the ORM red channel (aoMissing = true);
the albedo already carries baked cavity shading in Poly Haven scans.
Usage: python3 scripts/ground-channel-stats.py [manifest]
"""
import json
import sys

from PIL import Image

path = sys.argv[1] if len(sys.argv) > 1 else "public/assets/ground/ground-assets.json"
m = json.load(open(path, encoding="utf-8"))
for a in m["assets"]:
    st = {}
    for f in a["files"]:
        im = Image.open("public/" + f["committedPath"]).convert("RGB").resize((128, 128))
        px = list(im.getdata())
        n = len(px)
        st[f["role"]] = [round(sum(p[i] for p in px) / n / 255, 4) for i in range(3)]
    a["channelStats"] = st
    a["aoMissing"] = bool(st.get("orm") and st["orm"][0] < 0.08)
    print(a["labId"], a["polyhavenId"], st, "aoMissing" if a["aoMissing"] else "")
json.dump(m, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
