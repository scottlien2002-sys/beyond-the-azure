"""Offline flat-shaded preview of posed triangle dumps (painter's algorithm). Not a game render.
   python3 preview_tris.py <in.json> <out.png> [yaw deg ...]"""
import json, sys, math, subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont
d = json.load(open(sys.argv[1])); out = sys.argv[2]; yaws = [float(a) for a in sys.argv[3:]] or [60.0]
idx = np.array(d['indices']).reshape(-1, 3); col = np.array(d['colors']).reshape(-1, 4)[:, :3]
import os
S = 260; Z = float(os.environ.get('PZ', '1.25'))
try: F = ImageFont.truetype(subprocess.check_output(['fc-match', '-f', '%{file}', 'Noto Sans CJK TC']).decode(), 16)
except Exception: F = None
img = Image.new('RGB', (S * len(d['shots']), S * len(yaws)), (38, 44, 52)); dr = ImageDraw.Draw(img)
L = np.array([0.4, 0.8, 0.45]); L = L / np.linalg.norm(L)
for si, sh in enumerate(d['shots']):
    P = np.array(sh['pos']).reshape(-1, 3)
    for yi, yaw in enumerate(yaws):
        a = math.radians(yaw); c, s = math.cos(a), math.sin(a)
        X = P[:, 0] * c - P[:, 2] * s; Zd = P[:, 0] * s + P[:, 2] * c; Y = P[:, 1]
        pitch = math.radians(12); Y2 = Y * math.cos(pitch) - Zd * math.sin(pitch); Z2 = Y * math.sin(pitch) + Zd * math.cos(pitch)
        V = np.stack([X, Y2, Z2], 1); T = V[idx]
        n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); ln = np.linalg.norm(n, axis=1) + 1e-9; n = n / ln[:, None]
        Lr = np.array([L[0] * c - L[2] * s, L[1], L[0] * s + L[2] * c])
        sh_ = 0.35 + 0.65 * np.abs(n @ Lr)
        order = np.argsort(T[:, :, 2].mean(1))
        ox, oy = si * S, yi * S
        dr.line([(ox + 10, oy + S - 30 - 0), (ox + S - 10, oy + S - 30)], fill=(70, 80, 70))
        for t in order:
            cc = (col[idx[t]].mean(0) ** 0.5) * sh_[t]
            pts = [(ox + S / 2 + T[t, k, 0] * S / (2 * Z), oy + S - 30 - T[t, k, 1] * S / (2 * Z)) for k in range(3)]
            dr.polygon(pts, fill=tuple(int(min(255, v * 255)) for v in cc))
        if yi == 0: dr.text((ox + 6, oy + 4), sh['name'], fill=(230, 230, 200), font=F)
img.save(out)
