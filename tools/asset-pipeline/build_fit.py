"""Stage 4.4 — fitting: equipment sockets, grip pose, collision proxies and the rebuilt cape sheet.

Everything is measured on the bind pose of the optimised character (metres, +Z front, +X = character's left)
and stored relative to joints, so it follows the skeleton at runtime:
  public/assets/characters/CHR-001_fit.json     sockets, finger grip poses, collision proxies
  public/assets/equipment/EQP-001_Star_Cape.json  cloth grid (rest shape, UVs, per-particle skin binding, pin weights)
  public/assets/equipment/EQP-001_{albedo,normal,orm}.*  texture re-projected from the master's back view
  reports/stage4/pipeline/fit_*.png             assembly previews (software render)
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshlib import *  # noqa: E402,F403
from build_stage4 import ROOT, SRC, PUB, DATA, PREV, jdump, r5, sha, hsv, smooth  # noqa: E402


def nrm(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def frame(x, y, z, o):
    M = np.eye(4)
    M[:3, 0], M[:3, 1], M[:3, 2], M[:3, 3] = x, y, z, o
    return M


def m2q(R):
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1) * 2
        q = [(R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, 0.25 * s]
    else:
        i = int(np.argmax(np.diag(R)))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = np.sqrt(1 + R[i, i] - R[j, j] - R[k, k]) * 2
        q = [0, 0, 0, 0]
        q[i] = 0.25 * s
        q[j] = (R[j, i] + R[i, j]) / s
        q[k] = (R[k, i] + R[i, k]) / s
        q[3] = (R[k, j] - R[j, k]) / s
    return np.array(q)


def axang(axis, deg):
    a = nrm(axis)
    h = np.radians(deg) / 2
    return np.array([*(a * np.sin(h)), np.cos(h)])


def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def q2m(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


class Body:
    def __init__(self):
        self.rig = json.load(open(os.path.join(PUB, "characters", "CHR-001_rig.json")))
        self.names = [j["name"] for j in self.rig["joints"]]
        self.parent = [j["parent"] for j in self.rig["joints"]]
        self.BW = np.array(self.rig["bindWorld"]).reshape(-1, 4, 4).transpose(0, 2, 1)  # stored column-major
        self.IBM = np.array(self.rig["ibm"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        j, b = load_glb(os.path.join(PUB, "characters", "CHR-001_Adventurer.glb"))
        self.m = primitive(j, b, 0)
        self.col = Image.open(os.path.join(PUB, "characters", "CHR-001_albedo.jpg"))

    def J(self, n):
        return self.names.index(n)

    def pos(self, n):
        return self.BW[self.J(n)][:3, 3]

    def local(self, n, M):
        """model-space matrix → matrix relative to joint n (bind pose)"""
        return np.linalg.inv(self.BW[self.J(n)]) @ M

    def world_pose(self, local_r=None):
        """FK with optional per-joint local rotation overrides {index: quat}"""
        W = [None] * len(self.names)
        for k in self.rig["order"]:
            jn = self.rig["joints"][k]
            L = np.eye(4)
            q = jn["r"] if local_r is None or k not in local_r else local_r[k]
            L[:3, :3] = q2m(q) * np.array(jn["s"])[None]
            L[:3, 3] = jn["t"]
            W[k] = L if self.parent[k] < 0 else W[self.parent[k]] @ L
        return np.array(W)

    def skin(self, W):
        M = W @ self.IBM
        P = self.m["POSITION"]
        Ph = np.concatenate([P, np.ones((len(P), 1))], 1)
        out = np.zeros((len(P), 3))
        for k in range(4):
            out += self.m["WEIGHTS_0"][:, k : k + 1] * np.einsum("nij,nj->ni", M[self.m["JOINTS_0"][:, k]], Ph)[:, :3]
        return out


# ------------------------------------------------------------------------------------------------ sockets + grip
def hand_socket(B, side):
    s = side
    wrist, mid, idx, pinky = B.pos(f"{s}_Hand"), B.pos(f"{s}_Mid1"), B.pos(f"{s}_Index1"), B.pos(f"{s}_Pinky1")
    fingers = nrm(mid - wrist)  # wrist → knuckles
    knuckle = nrm(idx - pinky)  # pinky → index (thumb side)
    palm = np.cross(idx - wrist, pinky - wrist)
    palm = nrm(palm) * (1 if s == "R" else -1)  # points out of the palm
    palm = nrm(palm - knuckle * (palm @ knuckle))
    y = knuckle  # sword +Y (tip) leaves the fist on the thumb side
    x = nrm(fingers - y * (fingers @ y))  # blade edge follows the forearm / finger direction
    z = np.cross(x, y)
    centre = mid * 0.72 + wrist * 0.28 + palm * 0.034 + fingers * 0.012
    return frame(x, y, z, centre), {"fingers": fingers, "knuckle": knuckle, "palm": palm}


def grip_pose(B, side, hf):
    """local quaternions of the finger joints closed around a 4 cm grip (rotation about the knuckle line)"""
    out = {}
    curl = {"1": 62, "2": 78, "3": 48}
    for f in ("Index", "Mid", "Ring", "Pinky"):
        for seg in "123":
            n = f"{side}_{f}{seg}"
            k = B.J(n)
            axis_model = np.cross(hf["fingers"], hf["palm"])  # rotates the finger direction towards the palm
            ax_local = B.BW[k][:3, :3].T @ axis_model
            ax_local = ax_local / np.linalg.norm(ax_local)
            extra = {"Index": -6, "Mid": 0, "Ring": 4, "Pinky": 8}[f]
            out[n] = qmul(np.array(B.rig["joints"][k]["r"]), axang(ax_local, curl[seg] + extra))
    # thumb: wraps over the fingers — rotate towards the palm about the finger direction, then curl
    t1, t2 = B.pos(f"{side}_Thumb1"), B.pos(f"{side}_Thumb2")
    td = nrm(t2 - t1)
    for seg, ang in (("1", 34), ("2", 30), ("3", 38)):
        n = f"{side}_Thumb{seg}"
        k = B.J(n)
        axis_model = np.cross(td, hf["palm"]) if seg != "1" else nrm(np.cross(td, hf["palm"]) + hf["fingers"] * (0.9 if side == "R" else 0.9))
        ax_local = B.BW[k][:3, :3].T @ nrm(axis_model)
        out[n] = qmul(np.array(B.rig["joints"][k]["r"]), axang(ax_local, ang))
    return out


def build_sockets(B):
    sw = json.load(open(os.path.join(DATA, "sword.json")))
    sc = json.load(open(os.path.join(DATA, "scabbard.json")))
    S = {}
    hr, hfr = hand_socket(B, "R")
    hl, hfl = hand_socket(B, "L")
    S["SOCKET_Hand_R"] = ("R_Hand", hr)
    S["SOCKET_Hand_L"] = ("L_Hand", hl)
    # left hip: scabbard mouth just outside the skirt at belt height, chape pointing down and back (25°)
    belt_y = B.pos("Hip")[1] - 0.005
    body = B.m["POSITION"]
    arm = [i for i, n in enumerate(B.names) if any(k in n for k in ("Upperarm", "Forearm", "Hand", "Pinky", "Ring", "Mid", "Index", "Thumb", "Elbow"))]
    wa = sum(np.where(np.isin(B.m["JOINTS_0"][:, k], arm), B.m["WEIGHTS_0"][:, k], 0) for k in range(4))
    torso = body[wa < 0.5]
    band = torso[(np.abs(torso[:, 1] - belt_y) < 0.05) & (np.abs(torso[:, 2] - 0.0) < 0.06)]
    hip_x = band[:, 0].max()
    half_t = float(np.median(np.array(sc["profile"])[10:30, 2])) / 2
    down = nrm([0.07, -0.905, -0.42])
    ys = -down
    zs = nrm(np.array([1.0, 0, 0]) - ys * ys[0])  # decorated face looks away from the body
    xs = np.cross(ys, zs)
    mouth = np.array([hip_x + half_t + 0.012, belt_y - 0.035, 0.035])
    hip = frame(xs, ys, zs, mouth)
    S["SOCKET_Hip_L"] = ("Pelvis", frame([1, 0, 0], [0, 1, 0], [0, 0, 1], [hip_x, belt_y, 0.0]))
    S["SOCKET_Scabbard"] = ("Pelvis", hip)
    # stored sword: tip down the scabbard (180° about the flat normal), blade root level with the mouth
    stored = hip @ frame([-1, 0, 0], [0, -1, 0], [0, 0, 1], [0, sw["bladeStartY"] + 0.006, 0])
    S["SOCKET_Sword_Stored"] = ("Pelvis", stored)
    # cape anchors on the trapezius / upper back
    sh_y = B.pos("L_Clavicle")[1] + 0.03
    for nm, x in (("SOCKET_Cape_L", 0.105), ("SOCKET_Cape_R", -0.105)):
        S[nm] = ("Spine02", frame([1, 0, 0], [0, 1, 0], [0, 0, 1], [x, sh_y, -0.06]))
    S["SOCKET_Cape_Back"] = ("Spine02", frame([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, sh_y - 0.03, -0.165]))
    grips = {"R": grip_pose(B, "R", hfr), "L": grip_pose(B, "L", hfl)}
    return S, grips, {"hipX": float(hip_x), "beltY": float(belt_y), "scabbardTiltDeg": round(float(np.degrees(np.arccos(-down[1]))), 1)}


# ------------------------------------------------------------------------------------------------ proxies
def build_proxies(B, S):
    def cap(name, joint, a, b, r):
        k = B.J(joint)
        inv = np.linalg.inv(B.BW[k])
        return {"name": name, "joint": joint, "a": r5((inv @ np.append(a, 1))[:3], 4), "b": r5((inv @ np.append(b, 1))[:3], 4), "r": r}

    P = []
    p = B.pos
    P.append(cap("upperBack", "Spine02", [-0.085, 1.405, -0.058], [0.085, 1.405, -0.058], 0.110))
    P.append(cap("midBack", "Spine01", [-0.07, 1.27, -0.03], [0.07, 1.27, -0.03], 0.105))
    P.append(cap("lowerBack", "Waist", [-0.075, 1.13, -0.035], [0.075, 1.13, -0.035], 0.118))
    P.append(cap("pelvis", "Hip", [-0.095, 0.93, -0.045], [0.095, 0.93, -0.045], 0.128))
    for s, sg in (("L", 1), ("R", -1)):
        P.append(cap(f"thigh{s}", f"{s}_Thigh", p(f"{s}_Thigh") + [0, -0.03, -0.02], p(f"{s}_Calf") + [0, 0.02, -0.01], 0.105))
        P.append(cap(f"calf{s}", f"{s}_Calf", p(f"{s}_Calf"), p(f"{s}_Foot") + [0, 0.02, 0], 0.075))
        P.append(cap(f"pauldron{s}", f"{s}_Upperarm", p(f"{s}_Upperarm") + [sg * 0.015, 0.02, 0], p(f"{s}_Upperarm") + [sg * 0.035, -0.07, 0], 0.098))
        P.append(cap(f"upperArm{s}", f"{s}_Upperarm", p(f"{s}_Upperarm") * 0.7 + p(f"{s}_Forearm") * 0.3, p(f"{s}_Forearm"), 0.058))
        P.append(cap(f"forearm{s}", f"{s}_Forearm", p(f"{s}_Forearm"), p(f"{s}_Hand"), 0.052))
    P.append(cap("head", "Head", p("Head") + [0, 0.02, 0.0], p("Head") + [0, 0.10, 0.0], 0.105))
    P.append(cap("neck", "NeckTwist01", p("NeckTwist01") + [0, -0.03, 0.01], p("NeckTwist02") + [0, 0.02, 0.01], 0.062))
    j, M = S["SOCKET_Scabbard"]
    a = (M @ [0, -0.04, 0, 1])[:3]
    b = (M @ [0, -0.74, 0, 1])[:3]
    P.append(cap("scabbard", j, a, b, 0.05))
    return P


def proxy_world(B, P, W=None):
    W = B.BW if W is None else W
    out = []
    for c in P:
        k = B.J(c["joint"])
        out.append(((W[k] @ np.append(c["a"], 1))[:3], (W[k] @ np.append(c["b"], 1))[:3], c["r"]))
    return out


def push_out(X, caps, margin):
    """project points out of the capsules (same rule as the runtime solver)"""
    X = X.copy()
    for a, b, r in caps:
        ab = b - a
        t = np.clip(((X - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
        c = a + t[:, None] * ab
        d = X - c
        l = np.linalg.norm(d, axis=1)
        m = l < r + margin
        X[m] = c[m] + d[m] / np.maximum(l[m], 1e-9)[:, None] * (r + margin)
    return X


# ------------------------------------------------------------------------------------------------ cape
CAPE = {"cols": 11, "rows": 15, "top": 1.522, "hem": 0.385}


def cape_rest(B):
    nc, nr = CAPE["cols"], CAPE["rows"]
    U = np.linspace(-1, 1, nc)
    V = np.linspace(0, 1, nr)
    X = np.zeros((nr, nc, 3))
    for i, v in enumerate(V):
        y = CAPE["top"] - v * (CAPE["top"] - CAPE["hem"])
        sm = np.clip((v - 0.06) / 0.94, 0, 1)
        w = 0.185 - 0.02 * np.exp(-((v - 0.1) / 0.06) ** 2) + 0.285 * sm**0.85  # half arc length (m)
        phi_max = 1.45 * np.exp(-v / 0.10) + 0.62
        R = w / phi_max
        zc = -0.150 - 0.045 * np.clip(v / 0.12, 0, 1)  # collar on the neck base, then hanging clear of the back
        for k, u in enumerate(U):
            ph = u * phi_max
            X[i, k] = [R * np.sin(ph), y - 0.012 * (1 - np.cos(ph)) * (1 - v), zc + R * (1 - np.cos(ph))]
    return X, U, V


def cape_binding(B, X, V):
    """skin binding of each particle's rest target: collar rows follow the body surface (torso joints only),
    lower rows hang from the torso (Spine02 → Spine01 → Waist → Hip by height)"""
    nj = len(B.names)
    torso = [B.J(n) for n in ("Spine02", "Spine01", "Waist", "Hip", "NeckTwist01", "L_Clavicle", "R_Clavicle")]
    P, F, J, W = B.m["POSITION"], B.m["F"], B.m["JOINTS_0"], B.m["WEIGHTS_0"]
    Q = X.reshape(-1, 3)
    tri, bc, d = closest(P, F, Q)
    dense = np.zeros((len(Q), nj))
    for c in range(3):
        v = F[tri, c]
        for k in range(4):
            np.add.at(dense, (np.arange(len(Q)), J[v, k]), W[v, k] * bc[:, c])
    surf = np.zeros_like(dense)
    surf[:, torso] = dense[:, torso]
    surf[surf.sum(1) < 0.05, B.J("Spine02")] = 1
    surf /= surf.sum(1, keepdims=True)
    hang = np.zeros_like(dense)
    ys = [(B.pos("Spine02")[1] + 0.10, "Spine02"), (B.pos("Spine01")[1], "Spine01"), (B.pos("Waist")[1], "Waist"), (B.pos("Hip")[1] - 0.08, "Hip")]
    for i, q in enumerate(Q):
        y = q[1]
        if y >= ys[0][0]:
            hang[i, B.J(ys[0][1])] = 1
        elif y <= ys[-1][0]:
            hang[i, B.J(ys[-1][1])] = 1
        else:
            for (y0, n0), (y1, n1) in zip(ys[:-1], ys[1:]):
                if y1 <= y <= y0:
                    f = (y0 - y) / (y0 - y1)
                    hang[i, B.J(n0)] += 1 - f
                    hang[i, B.J(n1)] += f
    vv = np.repeat(V, X.shape[1])
    mix = np.clip((vv - 0.05) / 0.15, 0, 1)[:, None]
    dense = surf * (1 - mix) + hang * mix
    top = np.argsort(-dense, 1)[:, :4]
    w = np.take_along_axis(dense, top, 1)
    w /= w.sum(1, keepdims=True)
    top[w == 0] = 0
    return top, w, d


def cape_texture():
    """Re-project the master's back view onto the sheet: per-row silhouette-normalised so the hem border, the
    eight-point star and the gold scroll work land where they are on the master; lining = clean velvet strip."""
    from scipy import ndimage

    j, b = load_glb(os.path.join(SRC, "equipment", "EQP-001_Star_Cape_MASTER.glb"))
    m = primitive(j, b)
    P = m["POSITION"]
    size = 2048
    img = np.asarray(render(P, m["TEXCOORD_0"], m["F"], image(j, b, 1), [180], size=size)).astype(float)
    # undo the previewer's shading as far as possible: it multiplies by 0.35 + 0.65·|n·l| — keep it (soft folds read as cloth)
    bg = np.array([40, 44, 52.0])
    mask = np.abs(img - bg).sum(2) > 6
    mask = ndimage.binary_erosion(mask, iterations=2)
    rows = np.where(mask.any(1))[0]
    r0, r1 = rows.min(), rows.max()
    H, Wd = 1024, 896
    out = np.zeros((H, Wd, 3))
    span = r1 - r0
    top_skip = 0.085  # the master's stand-up hood / collar roll is above the neck base
    for i in range(H):
        v = i / (H - 1)
        r = int(round(r0 + span * (top_skip + (1 - top_skip) * v)))
        r = min(r, r1)
        cols = np.where(mask[r])[0]
        if len(cols) < 4:
            cols = np.where(mask[max(r - 6, r0)])[0]
        c0, c1 = cols.min(), cols.max()
        cx, hw = (c0 + c1) / 2, (c1 - c0) / 2 * 0.955
        xs = cx + np.linspace(-1, 1, Wd) * hw
        x0 = np.clip(np.floor(xs).astype(int), 0, size - 2)
        f = (xs - x0)[:, None]
        out[i] = img[r, x0] * (1 - f) + img[r, x0 + 1] * f
    out = np.clip(out * 1.18, 0, 255)  # compensate the baked preview shading (mean factor ≈ 0.85)
    h, s, v = hsv(out.astype(np.uint8))
    gold = (h > 18) & (h < 55) & (s > 0.35) & (v > 0.42)
    red = (~gold) & (v > 0.12)
    lining_col = np.median(out[red], 0) * np.array([0.72, 0.66, 0.66])
    rng = np.random.default_rng(4601)
    lin = lining_col[None, None] * (0.92 + 0.16 * ndimage.gaussian_filter(rng.random((H, 128)), (6, 1.2))[..., None])
    alb = np.concatenate([out, np.clip(lin, 0, 255)], 1)  # 1024 × 1024: outer | lining strip
    g = np.concatenate([gold, np.zeros((H, 128), bool)], 1)
    gs = smooth(g, 1.2)
    orm = np.stack([np.ones_like(gs), 0.93 - 0.42 * gs, 0.32 * gs], 2)
    # relief: gold thread stands proud of the velvet; soft luminance folds add a little cloth grain
    lum = alb.mean(2) / 255
    height = smooth(g, 2.0) * 1.0 + smooth(lum, 3.0) * 0.6
    gy, gx = np.gradient(height)
    n = np.stack([-gx * 6, gy * 6, np.ones_like(gx)], 2)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return Image.fromarray(alb.astype(np.uint8)), Image.fromarray(np.clip((n * 0.5 + 0.5) * 255 + 0.5, 0, 255).astype(np.uint8)), Image.fromarray(np.clip(orm * 255 + 0.5, 0, 255).astype(np.uint8)), {"goldCoverage": round(float(gold.mean()), 4), "liningColour": [int(x) for x in lining_col]}


def cape_mesh(X, sub, thickness=0.006):
    """render mesh from the particle grid (bilinear subdivision): outer + lining layers + rim. Returns P, UV, F."""
    nr, nc, _ = X.shape
    R, C = (nr - 1) * sub + 1, (nc - 1) * sub + 1
    rr, cc = np.linspace(0, nr - 1, R), np.linspace(0, nc - 1, C)
    r0 = np.clip(np.floor(rr).astype(int), 0, nr - 2)
    c0 = np.clip(np.floor(cc).astype(int), 0, nc - 2)
    fr, fc = (rr - r0)[:, None, None], (cc - c0)[None, :, None]
    G = X[r0][:, c0] * (1 - fr) * (1 - fc) + X[r0 + 1][:, c0] * fr * (1 - fc) + X[r0][:, c0 + 1] * (1 - fr) * fc + X[r0 + 1][:, c0 + 1] * fr * fc
    dr = np.gradient(G, axis=0)
    dc = np.gradient(G, axis=1)
    N = np.cross(dc, dr)
    N /= np.linalg.norm(N, axis=2, keepdims=True)
    if N[R // 2, C // 2, 2] > 0:
        N = -N  # outward = away from the back (−Z at the centre)
    u, v = np.meshgrid(np.linspace(0, 1, C), np.linspace(0, 1, R))
    outer = (G + N * thickness / 2).reshape(-1, 3)
    inner = (G - N * thickness / 2).reshape(-1, 3)
    uv_o = np.stack([(0.012 + 0.976 * u) * 0.875, 0.004 + 0.992 * v], 2).reshape(-1, 2)
    uv_i = np.stack([0.885 + 0.105 * u, 0.004 + 0.992 * v], 2).reshape(-1, 2)
    idx = np.arange(R * C).reshape(R, C)
    a, b, c, d = idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel(), idx[1:, 1:].ravel(), idx[1:, :-1].ravel()
    Fo = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
    Fi = Fo[:, ::-1] + R * C
    edge = np.concatenate([idx[0, :], idx[1:, -1], idx[-1, -2::-1], idx[-2:0:-1, 0]])
    e0, e1 = edge, np.roll(edge, -1)
    Fr = np.concatenate([np.stack([e0, e0 + R * C, e1 + R * C], 1), np.stack([e0, e1 + R * C, e1], 1)])
    return np.concatenate([outer, inner]), np.concatenate([uv_o, uv_i]), np.concatenate([Fo, Fi, Fr])


def build_cape(B, P_caps):
    X, U, V = cape_rest(B)
    caps = proxy_world(B, P_caps)
    Xp = push_out(X.reshape(-1, 3), [c for c, p in zip(caps, P_caps) if p["name"] not in ("scabbard",)], 0.012).reshape(X.shape)
    moved = np.linalg.norm(Xp - X, axis=2)
    X = Xp
    top, w, d = cape_binding(B, X, V)
    nr, nc = X.shape[:2]
    # pin / attraction weight per row: collar + upper back fixed, freedom grows towards the hem
    pin = np.array([1.0, 1.0, 0.55, 0.22, 0.10] + [0.045] * (nr - 5))
    pin[5:] = np.linspace(0.045, 0.012, nr - 5)
    alb, nor, orm, tstats = cape_texture()
    prefix = os.path.join(PUB, "equipment", "EQP-001")
    alb.save(prefix + "_albedo.jpg", quality=92)
    nor.resize((512, 512), Image.LANCZOS).save(prefix + "_normal.png")
    orm.resize((512, 512), Image.LANCZOS).save(prefix + "_orm.png")
    lods = {}
    for name, sub in (("lod0", 3), ("lod1", 2), ("lod2", 1)):
        Pm, UVm, Fm = cape_mesh(X, sub)
        lods[name] = {"subdiv": sub, "triangles": int(len(Fm)), "vertices": int(len(Pm))}
    # binding in bind space: target = Σ w · (jointWorld · IBM · rest)
    out = {
        "version": 1,
        "id": "EQP-001_Star_Cape",
        "cols": nc,
        "rows": nr,
        "thickness": 0.006,
        "rest": r5(X.reshape(-1, 3), 4),
        "u": r5(U, 4),
        "v": r5(V, 4),
        "bindJoints": top,
        "bindWeights": r5(w, 4),
        "pin": r5(np.repeat(pin, nc), 4),
        "uvOuter": [0.012 * 0.875, 0.976 * 0.875, 0.004, 0.992],
        "uvLining": [0.885, 0.105, 0.004, 0.992],
        "lods": lods,
        "textures": {k: {"file": f"assets/equipment/EQP-001_{k}.{e}", "bytes": os.path.getsize(f"{prefix}_{k}.{e}"), "sha256": sha(f"{prefix}_{k}.{e}"), "size": s} for k, e, s in (("albedo", "jpg", 1024), ("normal", "png", 512), ("orm", "png", 512))},
    }
    jdump(out, os.path.join(PUB, "equipment", "EQP-001_Star_Cape.json"))
    # static rest-pose GLB of the rebuilt cape (reference / Character Lab comparison)
    Pm, UVm, Fm = cape_mesh(X, 3)
    Nm = vertex_normals(Pm, Fm)
    wr = GlbWriter()
    wr.j["materials"].append({"name": "EQP-001_Star_Cape", "doubleSided": False})
    mi = wr.mesh("EQP-001_Star_Cape_LOD0_rest", {"P": Pm, "N": Nm, "UV": UVm, "F": Fm}, 0)
    wr.j["nodes"].append({"name": "EQP-001_Star_Cape", "mesh": mi})
    wr.j["scenes"][0]["nodes"] = [0]
    wr.save(os.path.join(PUB, "equipment", "EQP-001_Star_Cape.glb"))
    stats = {"grid": [nc, nr], "particles": nc * nr, "lengthM": round(CAPE["top"] - CAPE["hem"], 3), "hemWidthM": round(float(np.linalg.norm(np.diff(X[-1], axis=0), axis=1).sum()), 3), "collarWidthM": round(float(np.linalg.norm(np.diff(X[0], axis=0), axis=1).sum()), 3), "restPushedOutMaxM": round(float(moved.max()), 4), "lods": lods, "texture": tstats, "sourceTriangles": 96816}
    jdump(stats, os.path.join(DATA, "cape.json"))
    return X, (Pm, UVm, Fm), alb, stats


# ------------------------------------------------------------------------------------------------ main
def weapon(fn, lod=0):
    j, b = load_glb(os.path.join(PUB, "weapons", fn + ".glb"))
    m = primitive(j, b, lod)
    return m, Image.open(os.path.join(PUB, "weapons", fn + "_albedo.jpg"))


def composite(parts, yaws, size=640, zoom=1.05, center=(0, 0.95, 0), pitch=0):
    """parts: list of (P, UV, F, tex). All textures go into one atlas strip for the single-texture previewer."""
    n = len(parts)
    T = np.concatenate([np.asarray(t.convert("RGB").resize((1024, 1024))) for _, _, _, t in parts], 1)
    P, UV, F, off = [], [], [], 0
    for i, (p, uv, f, _) in enumerate(parts):
        P.append(p)
        UV.append(np.stack([(np.clip(uv[:, 0], 0.001, 0.999) + i) / n, uv[:, 1]], 1))
        F.append(f + off)
        off += len(p)
    return render(np.concatenate(P), np.concatenate(UV), np.concatenate(F), Image.fromarray(T), yaws, size=size, zoom=zoom, center=center, pitch=pitch)


def xf(M, P):
    return P @ M[:3, :3].T + M[:3, 3]


def main(what="all"):
    B = Body()
    S, grips, hipinfo = build_sockets(B)
    prox = build_proxies(B, S)
    Xc, (cP, cUV, cF), calb, cstats = build_cape(B, prox)
    fit = {
        "version": 1,
        "sockets": {k: {"joint": j, "local": r5(B.local(j, M).T.reshape(-1), 5), "bindWorld": r5(M.T.reshape(-1), 5)} for k, (j, M) in S.items()},
        "grip": {side: {n: r5(q, 5) for n, q in g.items()} for side, g in grips.items()},
        "proxies": prox,
        "measure": hipinfo,
    }
    jdump(fit, os.path.join(PUB, "characters", "CHR-001_fit.json"))
    sw, swt = weapon("WPN-001_Azure_Sword")
    sc, sct = weapon("WPN-002_Azure_Scabbard")
    body = (B.m["POSITION"], B.m["TEXCOORD_0"], B.m["F"], B.col)
    scab = (xf(S["SOCKET_Scabbard"][1], sc["POSITION"]), sc["TEXCOORD_0"], sc["F"], sct)
    stored = (xf(S["SOCKET_Sword_Stored"][1], sw["POSITION"]), sw["TEXCOORD_0"], sw["F"], swt)
    cape = (cP, cUV, cF, calb)
    composite([body, scab, stored, cape], [0, 90, 180, 270], size=560).save(os.path.join(PREV, "fit_assembly.png"))
    composite([body, scab, stored], [90, 60, 120], size=640, zoom=0.5, center=(0.2, 0.85, -0.1)).save(os.path.join(PREV, "fit_scabbard.png"))
    composite([body, scab, stored, cape], [180, 135, 225], size=640, zoom=0.75, center=(0, 1.0, 0)).save(os.path.join(PREV, "fit_cape_back.png"))
    # sword in the right hand with the grip pose (fingers closed)
    lr = {B.J(n): q for n, q in grips["R"].items()}
    W = B.world_pose(lr)
    Pg = B.skin(W)
    hand = W[B.J("R_Hand")] @ B.local("R_Hand", S["SOCKET_Hand_R"][1])
    held = (xf(hand, sw["POSITION"]), sw["TEXCOORD_0"], sw["F"], swt)
    c = hand[:3, 3]
    composite([(Pg, B.m["TEXCOORD_0"], B.m["F"], B.col), held], [0, 270, 180, 90], size=560, zoom=0.22, center=c).save(os.path.join(PREV, "fit_grip.png"))
    composite([(Pg, B.m["TEXCOORD_0"], B.m["F"], B.col), held, scab], [0, 300], size=640).save(os.path.join(PREV, "fit_drawn.png"))
    # containment: blade stations inside the scabbard body (stored pose), metres of clearance per side
    swd = json.load(open(os.path.join(DATA, "sword.json")))
    scd = json.load(open(os.path.join(DATA, "scabbard.json")))
    bp, sp = np.array(swd["bladeProfile"]), np.array(scd["profile"])
    rows = []
    for y, wv, tv in bp:
        ys = swd["bladeStartY"] + 0.006 - y  # station in scabbard coordinates
        k = int(np.argmin(np.abs(sp[:, 0] - ys)))
        rows.append([round(float(ys), 3), round(float(wv), 4), round(float(sp[k, 1]), 4), round(float(tv), 4), round(float(sp[k, 2]), 4)])
    rows = np.array(rows)
    wall = 0.004
    fits_w = bool((rows[:, 1] <= rows[:, 2] - 2 * wall).all())
    fits_t = bool((rows[:, 3] <= rows[:, 4] - 2 * wall).all())
    jdump({"stations": rows, "wallM": wall, "widthFits": fits_w, "thicknessFits": fits_t, "minWidthClearanceM": round(float((rows[:, 2] - rows[:, 1]).min()), 4), "minThicknessClearanceM": round(float((rows[:, 4] - rows[:, 3]).min()), 4), "bladeHiddenM": swd["bladeLengthM"], "scabbardBodyM": scd["lengthM"]}, os.path.join(DATA, "sheath_fit.json"))
    print("fit:", hipinfo, "cape", {k: v for k, v in cstats.items() if k != "texture"}, "sheath width fits", fits_w, "thickness fits", fits_t)


if __name__ == "__main__":
    main()
