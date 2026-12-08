#!/usr/bin/env python3
"""Generates the full mip chain for one PBR map, for toktx --mipmap (Stage 1.1-R1).

Why not toktx --genmipmap: toktx 4.3.0 in CI rejects --wmode, and its default edge mode is
clamp, which darkens/bleeds the borders of *tiling* textures in the small mips (visible seams
at distance). This script filters with wrap-around edges instead and handles each role correctly:

  albedo  sRGB -> linear, Lanczos (wrap), linear -> sRGB   (gamma-correct averaging)
  normal  decode to vectors, Lanczos (wrap) per component, renormalise, re-encode
  orm     linear data, Lanczos (wrap) per channel (R=AO, G=roughness, B=metallic; no swizzle)

Level 0 is the original image pixels, unchanged. Output: <prefix>_L00.png ... (8-bit RGB, no ICC).
Usage: ktx2-mips.py <src image> <out prefix> <albedo|normal|orm>
"""
import sys
import numpy as np
from PIL import Image

src, prefix, role = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(src).convert("RGB")
base = np.asarray(im, dtype=np.float64) / 255.0  # H x W x 3
H, W, _ = base.shape


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


if role == "albedo":
    work = to_linear(base)
elif role == "normal":
    work = base * 2.0 - 1.0
elif role == "orm":
    work = base
else:
    raise SystemExit(f"unknown role {role}")


def resize_wrap(chan, w, h):
    """Lanczos resize with wrap-around edges: tile 3x3, resize, keep the centre."""
    big = np.tile(chan, (3, 3)).astype(np.float32)
    r = Image.fromarray(big, mode="F").resize((w * 3, h * 3), Image.LANCZOS)
    a = np.asarray(r, dtype=np.float64)
    return a[h : 2 * h, w : 2 * w]


levels = int(np.floor(np.log2(max(W, H)))) + 1
written = []
for lvl in range(levels):
    w, h = max(1, W >> lvl), max(1, H >> lvl)
    if lvl == 0:
        out = base  # exact original pixels
    else:
        chans = np.stack([resize_wrap(work[:, :, c], w, h) for c in range(3)], axis=-1)
        if role == "albedo":
            out = to_srgb(chans)
        elif role == "normal":
            n = np.linalg.norm(chans, axis=-1, keepdims=True)
            n = np.where(n < 1e-6, 1.0, n)
            out = (chans / n) * 0.5 + 0.5
        else:
            out = chans
    px = np.clip(np.rint(out * 255.0), 0, 255).astype(np.uint8)
    path = f"{prefix}_L{lvl:02d}.png"
    Image.fromarray(px, mode="RGB").save(path)  # no icc_profile written
    written.append(path)
print("\n".join(written))
