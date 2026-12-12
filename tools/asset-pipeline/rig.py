"""Skeleton helpers: rest pose, FK, linear-blend skinning, clip sampling (glTF space, right-handed, +Z front)."""
import numpy as np
from meshlib import accessor


def q2m(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def trs(t, r, s):
    M = np.eye(4)
    M[:3, :3] = q2m(r) * np.asarray(s)[None, :]
    M[:3, 3] = t
    return M


class Rig:
    def __init__(self, j, bin_):
        self.j, self.bin = j, bin_
        N = j["nodes"]
        sk = j["skins"][0]
        self.joints = sk["joints"]
        self.names = [N[i]["name"] for i in self.joints]
        par = {}
        for i, n in enumerate(N):
            for c in n.get("children", []):
                par[c] = i
        self.node_parent = par
        self.parent = [self.joints.index(par[i]) if par.get(i) in self.joints else -1 for i in self.joints]
        self.rest_t = np.array([N[i].get("translation", [0, 0, 0]) for i in self.joints], float)
        self.rest_r = np.array([N[i].get("rotation", [0, 0, 0, 1]) for i in self.joints], float)
        self.rest_s = np.array([N[i].get("scale", [1, 1, 1]) for i in self.joints], float)
        self.ibm = accessor(j, bin_, sk["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)  # column-major → row/col math
        # transform above the root joint (Armature etc.)
        self.pre = np.eye(4)
        i = self.joints[self.parent.index(-1)]
        while i in par:
            i = par[i]
            n = N[i]
            self.pre = trs(n.get("translation", [0, 0, 0]), n.get("rotation", [0, 0, 0, 1]), n.get("scale", [1, 1, 1])) @ self.pre
        self.order = []
        todo = [k for k, p in enumerate(self.parent) if p < 0]
        while todo:
            k = todo.pop(0)
            self.order.append(k)
            todo += [c for c, p in enumerate(self.parent) if p == k]

    def clip(self, ai=0):
        an = self.j["animations"][ai]
        ch = {}
        for c in an["channels"]:
            s = an["samplers"][c["sampler"]]
            if c["target"]["node"] in self.joints:
                ch[(self.joints.index(c["target"]["node"]), c["target"]["path"])] = (accessor(self.j, self.bin, s["input"]).ravel().astype(float), accessor(self.j, self.bin, s["output"]).astype(float), s.get("interpolation", "LINEAR"))
        return ch

    def sample(self, ch, t):
        T, R, S = self.rest_t.copy(), self.rest_r.copy(), self.rest_s.copy()
        for (k, path), (ts, v, interp) in ch.items():
            if len(ts) == 1 or t <= ts[0]:
                x = v[0]
            elif t >= ts[-1]:
                x = v[-1]
            else:
                i = np.searchsorted(ts, t) - 1
                f = (t - ts[i]) / (ts[i + 1] - ts[i])
                if interp == "STEP":
                    x = v[i]
                elif path == "rotation":
                    a, b = v[i], v[i + 1]
                    if a @ b < 0:
                        b = -b
                    x = a * (1 - f) + b * f
                    x = x / np.linalg.norm(x)
                else:
                    x = v[i] * (1 - f) + v[i + 1] * f
            (T if path == "translation" else R if path == "rotation" else S)[k] = x
        return T, R, S

    def world(self, T, R, S):
        W = [None] * len(self.joints)
        for k in self.order:
            L = trs(T[k], R[k], S[k])
            W[k] = (self.pre if self.parent[k] < 0 else W[self.parent[k]]) @ L
        return np.array(W)

    def skin(self, P, J, Wt, world):
        M = world @ self.ibm
        Ph = np.concatenate([P, np.ones((len(P), 1))], 1)
        out = np.zeros((len(P), 3))
        for k in range(4):
            out += Wt[:, k : k + 1] * np.einsum("nij,nj->ni", M[J[:, k]], Ph)[:, :3]
        return out
