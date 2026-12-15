"""Software preview of animator poses dumped by scripts/stage4-dump-poses.ts (character LOD0 + sword + scabbard + cape).
   python3 tools/asset-pipeline/render_poses.py poses.json out_prefix [yaw ...]"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *  # noqa
import build_fit as bf  # noqa


def cape_mesh_from(X, cols, rows, sub=3):
    return bf.cape_mesh(np.array(X).reshape(rows, cols, 3), sub)


# Stage 4-R2: framing for jumps (RP_CY, RP_ZOOM, RP_SIZE) and an optional ground plate (RP_GROUND=1) so the height
# above the ground is visible in the pictures
SIZE = int(os.environ.get("RP_SIZE", "360"))
ZOOM = float(os.environ.get("RP_ZOOM", "1.25"))
CY = float(os.environ.get("RP_CY", "0.95"))
PITCH = float(os.environ.get("RP_PITCH", "0"))
GROUND = None
if os.environ.get("RP_GROUND") == "1":
    g = np.array([[-0.9, 0.0, -0.9], [0.9, 0.0, -0.9], [0.9, 0.0, 0.9], [-0.9, 0.0, 0.9]], float)
    gt = Image.new("RGB", (8, 8), (96, 104, 96))
    GROUND = (g, np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float), np.array([[0, 1, 2], [0, 2, 3]]), gt)


def main():
    shots = json.load(open(sys.argv[1]))
    prefix = sys.argv[2]
    yaws = [float(a) for a in sys.argv[3:]] or [60]
    B = bf.Body()
    sw, swt = bf.weapon("WPN-001_Azure_Sword")
    sc, sct = bf.weapon("WPN-002_Azure_Scabbard")
    calb = Image.open(os.path.join(bf.PUB, "equipment", "EQP-001_albedo.jpg"))
    cj = json.load(open(os.path.join(bf.PUB, "equipment", "EQP-001_Star_Cape.json")))
    groups = {}
    for s in shots:
        groups.setdefault(s["name"].split("@")[0], []).append(s)
    for g, items in groups.items():
        rows = []
        for yaw in yaws:
            tiles = []
            for s in items:
                W = np.array(s["world"]).reshape(-1, 4, 4).transpose(0, 2, 1)
                P = B.skin(W)
                parts = [(P, B.m["TEXCOORD_0"], B.m["F"], B.col)]
                M = np.array(s["scabbard"]).reshape(4, 4).T
                parts.append((bf.xf(M, sc["POSITION"]), sc["TEXCOORD_0"], sc["F"], sct))
                M = np.array(s["sword"]).reshape(4, 4).T
                parts.append((bf.xf(M, sw["POSITION"]), sw["TEXCOORD_0"], sw["F"], swt))
                cP, cUV, cF = cape_mesh_from(s["cape"], cj["cols"], cj["rows"])
                parts.append((cP, cUV, cF, calb))
                if GROUND:
                    parts.append(GROUND)
                tiles.append(np.asarray(bf.composite(parts, [yaw], size=SIZE, zoom=ZOOM, center=(0, CY, 0.1), pitch=PITCH)))
            rows.append(np.concatenate(tiles, 1))
        Image.fromarray(np.concatenate(rows, 0)).save(f"{prefix}_{g}.png")
        print("wrote", f"{prefix}_{g}.png", len(items))


if __name__ == "__main__":
    main()
