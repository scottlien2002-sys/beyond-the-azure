"""Stage 2.2 — foliage / bark asset pipeline (CI; the sandbox has no network).

Sources: ambientCG (CC0 1.0, https://docs.ambientcg.com/license/) leaf atlases, grass atlases and
bark materials. Leaf atlases contain single scanned leaves; this script cuts the leaves out
(opacity → connected components) and composes them into game foliage cards the way SpeedTree-style
pipelines do: broadleaf branchlets, oak branchlets, conifer sprays and grass tufts. Mip levels are
built with alpha-coverage preservation so canopies do not thin out with distance, then encoded to
KTX2 (UASTC) with toktx. Bark textures are encoded as tiling KTX2.

Outputs: public/assets/forest/** (KTX2 + PNG fallbacks), public/assets/forest/forest-assets.json
(provenance: source URL, author, licence, zip SHA-256, file hashes, sizes), reports/stage2/cards_*.png.
Usage: python3 scripts/fetch-foliage.py
"""
import hashlib
import io
import json
import math
import os
import random
import subprocess
import time
import urllib.request
import zipfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

UA = "beyond-the-azure-asset-pipeline/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)"
OUT = "public/assets/forest"
CACHE = ".lab-cache/foliage"
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)
os.makedirs("reports/stage2", exist_ok=True)

SOURCES = {
    "LeafSet024": "2K-JPG",  # ovate green leaves (beech-like) — tall broadleaf
    "LeafSet016": "2K-JPG",  # oak leaves — medium broadleaf / young trees
    "LeafSet019": "2K-JPG",  # green needle sprigs — conifers
    "Foliage001": "1K-JPG",  # grass strands
    "Foliage006": "1K-JPG",  # grass strands
    "Foliage008": "1K-JPG",  # grass blades
    "Bark014": "1K-JPG",  # fir bark
    "Bark012": "1K-JPG",  # oak bark
    "Bark016": "1K-JPG",  # mossy bark (young trees / roots)
}


def fetch(asset, res):
    name = f"{asset}_{res}.zip"
    path = f"{CACHE}/{name}"
    if not os.path.exists(path):
        req = urllib.request.Request(f"https://ambientcg.com/get?file={name}", headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r:
            open(path, "wb").write(r.read())
    data = open(path, "rb").read()
    z = zipfile.ZipFile(io.BytesIO(data))
    maps = {}
    for n in z.namelist():
        low = n.lower()
        for key in ("color", "opacity", "normalgl", "roughness", "ambientocclusion"):
            if low.endswith(f"_{key}.jpg") or low.endswith(f"_{key}.png"):
                maps[key] = Image.open(io.BytesIO(z.read(n)))
    return {"zip": name, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "maps": maps, "files": z.namelist()}


def sprites(src, min_px=900):
    """Cut single leaves / strands out of an atlas: RGBA colour + RGB normal crops."""
    col = np.asarray(src["maps"]["color"].convert("RGB"), dtype=np.float32)
    op = np.asarray(src["maps"]["opacity"].convert("L"), dtype=np.float32) / 255.0
    nor = np.asarray(src["maps"]["normalgl"].convert("RGB"), dtype=np.float32) if "normalgl" in src["maps"] else None
    lab, n = ndimage.label(op > 0.35)
    out = []
    for k, sl in enumerate(ndimage.find_objects(lab)):
        if sl is None:
            continue
        mask = (lab[sl] == k + 1)
        if mask.sum() < min_px:
            continue
        a = op[sl] * mask
        rgba = np.dstack([col[sl], a * 255]).astype(np.uint8)
        nrm = nor[sl].astype(np.uint8) if nor is not None else None
        out.append((Image.fromarray(rgba, "RGBA"), Image.fromarray(nrm, "RGB") if nrm is not None else None))
    out.sort(key=lambda s: -s[0].size[0] * s[0].size[1])
    return out


class Card:
    """RGBA albedo + tangent-space normal canvas."""

    def __init__(self, w, h):
        self.w, self.h = w, h
        self.col = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        self.nor = Image.new("RGB", (w, h), (128, 128, 255))
        self.mask = Image.new("L", (w, h), 0)

    def paste(self, spr, cx, cy, angle_deg, scale, shade=1.0):
        rgba, nrm = spr
        w, h = max(2, int(rgba.size[0] * scale)), max(2, int(rgba.size[1] * scale))
        c = rgba.resize((w, h), Image.LANCZOS).rotate(angle_deg, Image.BICUBIC, expand=True)
        if shade != 1.0:
            r, g, b, a = c.split()
            r, g, b = (ch.point(lambda v: min(255, int(v * shade))) for ch in (r, g, b))
            c = Image.merge("RGBA", (r, g, b, a))
        pos = (int(cx - c.size[0] / 2), int(cy - c.size[1] / 2))
        self.col.alpha_composite(c, pos)
        a = c.split()[3]
        self.mask.paste(255, pos, a.point(lambda v: 255 if v > 90 else 0))
        if nrm is not None:
            # rotate the normal map's xy with the sprite so lighting stays consistent
            n = np.asarray(nrm.resize((w, h), Image.LANCZOS), dtype=np.float32) / 127.5 - 1.0
            t = math.radians(angle_deg)
            x = n[..., 0] * math.cos(t) - n[..., 1] * math.sin(t)
            y = n[..., 0] * math.sin(t) + n[..., 1] * math.cos(t)
            nr = Image.fromarray(np.clip(np.dstack([x, y, n[..., 2]]) * 127.5 + 127.5, 0, 255).astype(np.uint8), "RGB").rotate(angle_deg, Image.BICUBIC, expand=True)
            self.nor.paste(nr, pos, a)

    def twig(self, pts, width, color=(78, 60, 42, 255)):
        d = ImageDraw.Draw(self.col)
        for i in range(len(pts) - 1):
            w = max(1, int(width * (1 - i / len(pts)) + 1))
            d.line([pts[i], pts[i + 1]], fill=color, width=w)
        dm = ImageDraw.Draw(self.mask)
        for i in range(len(pts) - 1):
            dm.line([pts[i], pts[i + 1]], fill=255, width=max(1, int(width * (1 - i / len(pts)) + 1)))


def coverage_mips(rgba, cutoff=0.45):
    """Mip chain whose alpha-test coverage matches level 0 (no thinning canopies at distance)."""
    levels = [rgba]
    a0 = np.asarray(rgba.split()[3], dtype=np.float32) / 255.0
    cov0 = float((a0 > cutoff).mean())
    cur = rgba
    while max(cur.size) > 1:
        nxt = cur.resize((max(1, cur.size[0] // 2), max(1, cur.size[1] // 2)), Image.BOX)
        a = np.asarray(nxt.split()[3], dtype=np.float32) / 255.0
        lo, hi = 0.25, 8.0
        for _ in range(18):
            mid = (lo + hi) / 2
            if float((np.clip(a * mid, 0, 1) > cutoff).mean()) < cov0:
                lo = mid
            else:
                hi = mid
        a2 = Image.fromarray((np.clip(a * hi, 0, 1) * 255).astype(np.uint8), "L")
        r, g, b, _ = nxt.split()
        nxt = Image.merge("RGBA", (r, g, b, a2))
        levels.append(nxt)
        cur = nxt
    return levels, cov0


def bleed(rgba, iters=24):
    """Spread leaf colours into transparent texels (no dark fringes when filtering)."""
    arr = np.asarray(rgba, dtype=np.float32)
    rgb, a = arr[..., :3], arr[..., 3] > 8
    filled = a.copy()
    for _ in range(iters):
        if filled.all():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(a.shape, dtype=np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(filled, (dy, dx), (0, 1))
            acc += np.roll(rgb, (dy, dx), (0, 1)) * sh[..., None]
            cnt += sh
        new = (~filled) & (cnt > 0)
        rgb[new] = acc[new] / cnt[new][..., None]
        filled |= new
    return Image.fromarray(np.dstack([rgb, arr[..., 3]]).astype(np.uint8), "RGBA")


def toktx(out, inputs, srgb, mipmap_inputs=True):
    args = ["toktx", "--t2", "--encode", "uastc", "--uastc_quality", "3", "--zcmp", "19"]
    args += ["--assign_oetf", "srgb", "--assign_primaries", "bt709"] if srgb else ["--assign_oetf", "linear", "--assign_primaries", "none"]
    if mipmap_inputs and len(inputs) > 1:
        args += ["--mipmap"]
    elif not mipmap_inputs:
        args += ["--genmipmap", "--wmode", "wrap"]
    r = subprocess.run(args + [out] + inputs, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"toktx failed for {out}: {r.stderr.strip()[:400]} {r.stdout.strip()[:200]}")


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def write_card(name, card, cutoff=0.45):
    d = f"{OUT}/cards/{name}"
    os.makedirs(d, exist_ok=True)
    col = bleed(card.col)
    levels, cov = coverage_mips(col, cutoff)
    paths = []
    for i, lv in enumerate(levels):
        p = f"{CACHE}/{name}_albedo_{i}.png"
        lv.save(p)
        paths.append(p)
    col.save(f"{d}/{name}_albedo.png")
    card.nor.save(f"{d}/{name}_normal.png")
    nl = [card.nor]
    while max(nl[-1].size) > 1:
        nl.append(nl[-1].resize((max(1, nl[-1].size[0] // 2), max(1, nl[-1].size[1] // 2)), Image.BOX))
    npaths = []
    for i, lv in enumerate(nl):
        p = f"{CACHE}/{name}_normal_{i}.png"
        lv.save(p)
        npaths.append(p)
    toktx(f"{d}/{name}_albedo.ktx2", paths, True)
    toktx(f"{d}/{name}_normal.ktx2", npaths, False)
    prev = Image.new("RGBA", col.size, (40, 44, 52, 255))
    prev.alpha_composite(col)
    prev.convert("RGB").resize((col.size[0] // 2, col.size[1] // 2)).save(f"reports/stage2/cards_{name}.png")
    files = {}
    for role, fn in (("albedo", f"{name}_albedo"), ("normal", f"{name}_normal")):
        files[role] = {"ktx2": f"assets/forest/cards/{name}/{fn}.ktx2", "png": f"assets/forest/cards/{name}/{fn}.png", "ktx2Bytes": os.path.getsize(f"{d}/{fn}.ktx2"), "pngBytes": os.path.getsize(f"{d}/{fn}.png"), "sha256": sha(f"{d}/{fn}.ktx2"), "levels": len(levels)}
    return {"name": name, "size": list(col.size), "alphaCoverage": round(cov, 4), "cutoff": cutoff, "files": files}


def main():
    t0 = time.time()
    rnd = random.Random(20261210)
    src = {k: fetch(k, v) for k, v in SOURCES.items()}
    provenance = {k: {"source": f"https://ambientcg.com/view?id={k}", "download": f"https://ambientcg.com/get?file={v['zip']}", "author": "ambientCG (Lennart Demes)", "license": "CC0 1.0", "licenseUrl": "https://docs.ambientcg.com/license/", "commercialUse": True, "modification": True, "attributionRequired": False, "zipSha256": v["sha256"], "zipBytes": v["bytes"], "maps": sorted(v["maps"].keys())} for k, v in src.items()}
    cards = []

    # ---- broadleaf branchlet (LeafSet024) — 1024², twig from bottom centre ----
    # real leaf size on a ~2.2 m card: 8–12 cm ≈ 40–55 px → many small leaves, not a few big ones
    for name, sid, nleaves, scale in (("broadleaf", "LeafSet024", 190, 0.115), ("oak", "LeafSet016", 170, 0.13)):
        sp = sprites(src[sid])
        c = Card(1024, 1024)
        main = [(512 + rnd.uniform(-20, 20) * (i / 10) ** 1.5, 1010 - i * 95) for i in range(11)]
        c.twig(main, 14)
        tips = []
        for b in range(7):
            t = 0.18 + b * 0.11
            bx, by = main[int(t * 10)]
            side = -1 if b % 2 else 1
            ang = math.radians(90 - side * rnd.uniform(35, 60))
            pts = [(bx, by)]
            for k in range(1, 6):
                pts.append((bx + math.cos(ang) * k * 52 * (1 - t * 0.4), by - math.sin(ang) * k * 52 * (1 - t * 0.4) + k * k * 2))
            c.twig(pts, 7)
            tips.append(pts)
        tips.append(main[4:])
        for i in range(nleaves):
            br = tips[i % len(tips)]
            p = br[rnd.randint(1, len(br) - 1)]
            shade = rnd.uniform(0.72, 1.08) * (0.88 if i < nleaves // 3 else 1.0)
            c.paste(sp[rnd.randint(0, max(0, min(len(sp), 9) - 1))], p[0] + rnd.uniform(-55, 55), p[1] + rnd.uniform(-55, 55), rnd.uniform(-160, 160), scale * rnd.uniform(0.75, 1.2), shade)
        cards.append(write_card(name, c))

    # ---- conifer spray (LeafSet019 sprigs) — 1024², fan from the bottom ----
    sp = sprites(src["LeafSet019"], 1500)
    c = Card(1024, 1024)
    main = [(512, 1015 - i * 98) for i in range(11)]
    c.twig(main, 12, (70, 52, 38, 255))
    for i in range(34):
        t = rnd.uniform(0.05, 0.95)
        bx, by = main[int(t * 10)]
        side = -1 if i % 2 else 1
        ang = side * rnd.uniform(40, 75) + (0 if side > 0 else 0)
        s = sp[rnd.randint(0, max(0, min(len(sp), 6) - 1))]
        c.paste(s, bx + side * rnd.uniform(60, 200) * (1.05 - t * 0.5), by - rnd.uniform(0, 60), -ang + 90 * 0 + rnd.uniform(-12, 12), 0.42 * (1.1 - t * 0.45), rnd.uniform(0.75, 1.05))
    for i in range(6):
        bx, by = main[min(10, 6 + i // 2)]
        c.paste(sp[rnd.randint(0, max(0, min(len(sp), 6) - 1))], bx + rnd.uniform(-30, 30), by - 40, rnd.uniform(-20, 20), 0.36, 1.0)
    cards.append(write_card("conifer", c, 0.5))

    # ---- grass tuft (Foliage001 / 006 / 008 strands) — 1024×512 ----
    strands = sprites(src["Foliage001"], 400) + sprites(src["Foliage006"], 400) + sprites(src["Foliage008"], 400)
    c = Card(1024, 512)
    for i in range(70):
        s = strands[rnd.randint(0, len(strands) - 1)]
        rgba = s[0]
        # strands are stored vertically in the atlases; stand them on the bottom edge
        if rgba.size[0] > rgba.size[1]:
            s = (rgba.rotate(90, expand=True), s[1].rotate(90, expand=True) if s[1] else None)
        h = s[0].size[1]
        sc = rnd.uniform(0.5, 1.0) * 470 / max(1, h)
        x = rnd.uniform(60, 964)
        c.paste(s, x, 512 - h * sc / 2 + 4, rnd.uniform(-14, 14), sc, rnd.uniform(0.7, 1.05))
    cards.append(write_card("grass", c, 0.4))

    # ---- Stage 2-R1: fern frond (pinnate, scanned LeafSet024 leaves as pinnules) — 512×1024 ----
    # appended AFTER the accepted cards so their random sequence (and pixels) stay identical
    rf = random.Random(20261211)
    sp = sprites(src["LeafSet024"])
    c = Card(512, 1024)
    n_seg = 40
    rachis = []
    for i in range(n_seg + 1):
        t = i / n_seg
        # gentle arch: the frond leans to one side and droops at the tip
        rachis.append((256 + 70 * math.sin(t * 1.4) - 40 * t * t, 1015 - t * 960))
    c.twig(rachis, 5, (64, 78, 40, 255))
    for i in range(3, n_seg - 1):
        t = i / n_seg
        x, y = rachis[i]
        nx, ny = rachis[i + 1]
        ang = math.degrees(math.atan2(-(ny - y), nx - x))  # rachis direction
        length = 230 * math.sin(math.pi * min(1.0, t * 1.08)) ** 0.8 * (1.0 - 0.25 * t)
        for side in (-1, 1):
            # each pinna: a row of shrinking pinnules along a line ~70° off the rachis
            pa = math.radians(ang + side * rf.uniform(62, 78))
            steps = max(2, int(length / 22))
            for k in range(steps):
                u = (k + 0.6) / steps
                px = x + math.cos(pa) * length * u
                py = y - math.sin(pa) * length * u + u * u * 18
                spr = sp[rf.randint(0, max(0, min(len(sp), 9) - 1))]
                rgba, nrm = spr
                sq = (rgba.resize((max(2, int(rgba.size[0] * 0.42)), rgba.size[1])), nrm.resize((max(2, int(nrm.size[0] * 0.42)), nrm.size[1])) if nrm else None)
                c.paste(sq, px, py, math.degrees(pa) - 90 + rf.uniform(-12, 12), 0.085 * (1.1 - 0.6 * u) * (1.0 - 0.35 * t), rf.uniform(0.78, 1.02))
    cards.append(write_card("fern", c, 0.42))

    # ---- Stage 2-R1: wildflower clumps — white / yellow / pale violet (512×512) ----
    # stems + grass strands from the Foliage scans; flower heads painted per petal with shading
    def flower_card(name, petal, centre, seed, n_heads):
        fr = random.Random(seed)
        c = Card(512, 512)
        for i in range(16):
            s = strands[fr.randint(0, len(strands) - 1)]
            rgba = s[0]
            if rgba.size[0] > rgba.size[1]:
                s = (rgba.rotate(90, expand=True), s[1].rotate(90, expand=True) if s[1] else None)
            h = s[0].size[1]
            sc = fr.uniform(0.35, 0.7) * 420 / max(1, h)
            c.paste(s, fr.uniform(40, 472), 512 - h * sc / 2 + 4, fr.uniform(-12, 12), sc, fr.uniform(0.7, 0.95))
        d = ImageDraw.Draw(c.col)
        dm = ImageDraw.Draw(c.mask)
        for i in range(n_heads):
            bx = fr.uniform(60, 452)
            top = fr.uniform(110, 330)
            sway = fr.uniform(-30, 30)
            stem = [(bx + sway * (k / 6) ** 2, 512 - (512 - top) * k / 6) for k in range(7)]
            for a, b in zip(stem, stem[1:]):
                d.line([a, b], fill=(70, 98, 44, 255), width=3)
                dm.line([a, b], fill=255, width=3)
            cx, cy = stem[-1]
            r = fr.uniform(13, 22)
            npet = fr.choice((5, 5, 6, 8))
            rot = fr.uniform(0, math.pi)
            for k in range(npet):
                a = rot + k * 2 * math.pi / npet
                px, py = cx + math.cos(a) * r * 0.62, cy + math.sin(a) * r * 0.62 * 0.8
                pr = r * 0.5
                shade = fr.uniform(0.86, 1.0)
                col = tuple(int(v * shade) for v in petal)
                d.ellipse([px - pr, py - pr * 0.72, px + pr, py + pr * 0.72], fill=col + (255,))
                # darker vein towards the centre for a petal read at a distance
                d.line([(cx, cy), (px, py)], fill=tuple(int(v * 0.8) for v in petal) + (255,), width=1)
                dm.ellipse([px - pr, py - pr * 0.72, px + pr, py + pr * 0.72], fill=255)
            d.ellipse([cx - r * 0.3, cy - r * 0.26, cx + r * 0.3, cy + r * 0.26], fill=centre + (255,))
        return write_card(name, c, 0.45)

    cards.append(flower_card("flowersWhite", (236, 234, 224), (214, 170, 40), 31, 22))
    cards.append(flower_card("flowersYellow", (238, 196, 52), (176, 112, 24), 32, 22))
    cards.append(flower_card("flowersViolet", (176, 150, 214), (226, 196, 80), 33, 18))

    # ---- bark (tiling) ----
    bark = []
    for bid in ("Bark014", "Bark012", "Bark016"):
        d = f"{OUT}/bark/{bid}"
        os.makedirs(d, exist_ok=True)
        files = {}
        for role, key, srgb in (("albedo", "color", True), ("normal", "normalgl", False), ("roughness", "roughness", False)):
            if key not in src[bid]["maps"]:
                continue
            im = src[bid]["maps"][key].convert("RGB")
            if im.size[0] > 1024:
                im = im.resize((1024, 1024), Image.LANCZOS)
            jpg = f"{d}/{bid}_{role}.jpg"
            im.save(jpg, quality=92)
            # explicit mip chain (box filter; the bark tiles, so edges wrap naturally at these sizes)
            levels, lv = [], im
            while True:
                pth = f"{CACHE}/{bid}_{role}_{len(levels)}.png"
                lv.save(pth)
                levels.append(pth)
                if max(lv.size) <= 1:
                    break
                lv = lv.resize((max(1, lv.size[0] // 2), max(1, lv.size[1] // 2)), Image.BOX)
            k = f"{d}/{bid}_{role}.ktx2"
            toktx(k, levels, srgb)
            files[role] = {"ktx2": k.replace("public/", ""), "jpg": jpg.replace("public/", ""), "ktx2Bytes": os.path.getsize(k), "jpgBytes": os.path.getsize(jpg), "sha256": sha(k), "levels": len(levels)}
        bark.append({"id": bid, "files": files})

    manifest = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "generatedBy": "scripts/fetch-foliage.py (deterministic seed 20261210)",
        "sources": provenance,
        "cards": cards,
        "bark": bark,
        "notes": "Cards are composed from scanned single leaves / strands (CC0). Mips preserve alpha-test coverage.",
    }
    json.dump(manifest, open(f"{OUT}/forest-assets.json", "w"), ensure_ascii=False, indent=2)
    print(f"foliage pipeline: {len(cards)} cards, {len(bark)} barks in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
