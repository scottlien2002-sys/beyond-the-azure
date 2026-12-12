"""Stage 4 asset pipeline helpers (numpy + the small C tools in this folder; no Blender required).

GLB read / write, position welding, QEM decimation (qem.c), box-projection UV atlas, texture bake
(bake.c), closest-point queries (closest.c), skin-weight transfer and a software preview renderer.
"""
import json
import os
import struct
import subprocess
import tempfile

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__))
BIN = os.environ.get("BTA_PIPE_BIN", os.path.join(tempfile.gettempdir(), "bta-pipe-bin"))
TMP = os.path.join(tempfile.gettempdir(), "bta-pipe-tmp")
os.makedirs(BIN, exist_ok=True)
os.makedirs(TMP, exist_ok=True)


def tool(name):
    exe = os.path.join(BIN, name)
    src = os.path.join(HERE, name + ".c")
    if not os.path.exists(exe) or os.path.getmtime(exe) < os.path.getmtime(src):
        subprocess.run(["gcc", "-O3", "-march=native", src, "-o", exe, "-lm"], check=True, stderr=subprocess.DEVNULL)
    return exe


# ---------------------------------------------------------------- GLB
CT = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load_glb(path):
    b = open(path, "rb").read()
    magic, ver, ln = struct.unpack("<III", b[:12])
    assert magic == 0x46546C67, "not a GLB"
    o, chunks = 12, []
    while o < ln:
        l, t = struct.unpack("<II", b[o : o + 8])
        chunks.append((t, b[o + 8 : o + 8 + l]))
        o += 8 + l
    return json.loads(chunks[0][1]), (chunks[1][1] if len(chunks) > 1 else b"")


def accessor(j, bin_, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    n = NC[a["type"]]
    dt = np.dtype("<" + CT[a["componentType"]])
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    st = bv.get("byteStride", 0)
    if st and st != dt.itemsize * n:
        raw = np.frombuffer(bin_, np.uint8, st * a["count"], off).reshape(a["count"], st)[:, : dt.itemsize * n].copy()
        return raw.view(dt).reshape(a["count"], n)
    return np.frombuffer(bin_, dt, a["count"] * n, off).reshape(a["count"], n)


def image(j, bin_, i):
    import io

    bv = j["bufferViews"][j["images"][i]["bufferView"]]
    return Image.open(io.BytesIO(bin_[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]))


def primitive(j, bin_, mesh=0):
    pr = j["meshes"][mesh]["primitives"][0]
    out = {k: accessor(j, bin_, v).astype(np.float64 if k not in ("JOINTS_0",) else np.int64) for k, v in pr["attributes"].items()}
    out["F"] = accessor(j, bin_, pr["indices"]).ravel().astype(np.int64).reshape(-1, 3)
    return out


class GlbWriter:
    def __init__(self):
        self.j = {"asset": {"version": "2.0", "generator": "beyond-the-azure tools/asset-pipeline"}, "buffers": [{}], "bufferViews": [], "accessors": [], "meshes": [], "nodes": [], "scenes": [{"nodes": []}], "scene": 0, "materials": []}
        self.bin = bytearray()

    def acc(self, arr, type_, ctype, target=None, minmax=False):
        dt = np.dtype("<" + CT[ctype])
        a = np.ascontiguousarray(arr, dt)
        while len(self.bin) % 4:
            self.bin += b"\0"
        bv = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": a.nbytes}
        if target:
            bv["target"] = target
        self.bin += a.tobytes()
        self.j["bufferViews"].append(bv)
        ac = {"bufferView": len(self.j["bufferViews"]) - 1, "componentType": ctype, "count": int(a.shape[0]) if a.ndim > 1 else int(a.size), "type": type_}
        if minmax:
            ac["min"] = a.reshape(len(a), -1).min(0).astype(float).tolist()
            ac["max"] = a.reshape(len(a), -1).max(0).astype(float).tolist()
        self.j["accessors"].append(ac)
        return len(self.j["accessors"]) - 1

    def mesh(self, name, m, material):
        at = {"POSITION": self.acc(m["P"], "VEC3", 5126, 34962, True), "NORMAL": self.acc(m["N"], "VEC3", 5126, 34962), "TEXCOORD_0": self.acc(m["UV"], "VEC2", 5126, 34962)}
        if "T" in m:
            at["TANGENT"] = self.acc(m["T"], "VEC4", 5126, 34962)
        if "J" in m:
            at["JOINTS_0"] = self.acc(m["J"], "VEC4", 5121, 34962)
            at["WEIGHTS_0"] = self.acc(m["W"], "VEC4", 5126, 34962)
        idx = self.acc(m["F"].ravel(), "SCALAR", 5123 if len(m["P"]) < 65536 else 5125, 34963)
        self.j["meshes"].append({"name": name, "primitives": [{"attributes": at, "indices": idx, "material": material}]})
        return len(self.j["meshes"]) - 1

    def save(self, path):
        while len(self.bin) % 4:
            self.bin += b"\0"
        self.j["buffers"][0]["byteLength"] = len(self.bin)
        js = json.dumps(self.j, separators=(",", ":")).encode()
        while len(js) % 4:
            js += b" "
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin)))
            f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942) + bytes(self.bin))


# ---------------------------------------------------------------- geometry
def weld(P, F, tol=1e-6):
    u, inv = np.unique(np.round(P / tol).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.ravel()
    Vw = np.zeros((len(u), 3))
    Vw[inv] = P
    Fw = inv[F]
    ok = (Fw[:, 0] != Fw[:, 1]) & (Fw[:, 1] != Fw[:, 2]) & (Fw[:, 0] != Fw[:, 2])
    return Vw, Fw[ok], inv


def face_normals(V, F):
    n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    return n


def vertex_normals(V, F):
    fn = face_normals(V, F)
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-20)


def qem(V, F, target, weight=None):
    w = np.ones(len(V)) if weight is None else weight
    p = lambda n: os.path.join(TMP, n)
    V.astype("<f8").tofile(p("qv"))
    F.astype("<i4").tofile(p("qf"))
    w.astype("<f8").tofile(p("qw"))
    out = subprocess.run([tool("qem"), str(len(V)), str(len(F)), str(int(target)), p("qv"), p("qf"), p("qw"), p("qov"), p("qof")], check=True, capture_output=True, text=True).stdout.split()
    return np.fromfile(p("qov"), "<f8").reshape(int(out[0]), 3), np.fromfile(p("qof"), "<i4").reshape(int(out[1]), 3).astype(np.int64)


def closest(V, F, Q, QN=None):
    p = lambda n: os.path.join(TMP, n)
    V.astype("<f4").tofile(p("cv"))
    F.astype("<u4").tofile(p("cf"))
    Q.astype("<f4").tofile(p("cq"))
    if QN is not None:
        QN.astype("<f4").tofile(p("cn"))
    subprocess.run([tool("closest"), str(len(V)), str(len(F)), str(len(Q)), p("cv"), p("cf"), p("cq"), p("cn") if QN is not None else "-", p("co")], check=True)
    r = np.fromfile(p("co"), np.dtype([("tri", "<i4"), ("bc", "<f4", 3), ("d", "<f4")]))
    return r["tri"].astype(np.int64), r["bc"].astype(np.float64), r["d"].astype(np.float64)


def face_adjacency(F):
    """pairs of faces sharing an edge (welded indices)"""
    e = np.sort(np.stack([F, np.roll(F, -1, 1)], -1).reshape(-1, 2), 1)
    fi = np.repeat(np.arange(len(F)), 3)
    key = e[:, 0] * (F.max() + 1) + e[:, 1]
    o = np.argsort(key, kind="stable")
    k, f = key[o], fi[o]
    same = k[1:] == k[:-1]
    return np.stack([f[:-1][same], f[1:][same]], 1)


AX = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
# (u axis, v axis) of each projection
UVAX = [(2, 1), (2, 1), (0, 2), (0, 2), (0, 1), (0, 1)]


def unwrap(V, F, res, boost=None, pad=3, tile=0.0):
    """Box-projection atlas. Returns per-corner split mesh: P index map, UV (glTF, v down), tangents, chart ids."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    fn = face_normals(V, F)
    area = np.linalg.norm(fn, axis=1) / 2
    fnu = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-20)
    lab = np.argmax(fnu @ AX.T, 1)
    adj = face_adjacency(F)
    for _ in range(4):  # majority smoothing
        votes = np.zeros((len(F), 6))
        np.add.at(votes, (adj[:, 0], lab[adj[:, 1]]), 1)
        np.add.at(votes, (adj[:, 1], lab[adj[:, 0]]), 1)
        best = np.argmax(votes, 1)
        sw = (votes[np.arange(len(F)), best] >= 2) & (best != lab) & ((fnu * AX[best]).sum(1) > 0.3)
        lab[sw] = best[sw]

    cen = V[F].mean(1)

    def charts_of(lab):
        key = lab.copy()
        if tile > 0:  # cut large charts into tiles so the atlas packs tightly
            for a in range(6):
                m = lab == a
                c = np.floor(cen[m][:, list(UVAX[a])] / tile).astype(np.int64)
                key[m] = a + 6 * (c[:, 0] * 4096 + c[:, 1] + 2048 * 4097)
        same = key[adj[:, 0]] == key[adj[:, 1]]
        A = coo_matrix((np.ones(same.sum()), (adj[same, 0], adj[same, 1])), shape=(len(F), len(F)))
        return connected_components(A, directed=False)

    for _ in range(3):  # dissolve tiny charts into a neighbour
        nc, ch = charts_of(lab)
        ca = np.bincount(ch, area, nc)
        small = ca[ch] < np.percentile(ca, 50) * 0.5 + 1e-12
        cross_ = ch[adj[:, 0]] != ch[adj[:, 1]]
        for a, b in ((0, 1), (1, 0)):
            fa, fb = adj[cross_, a], adj[cross_, b]
            ok = small[fa] & (ca[ch[fb]] > ca[ch[fa]]) & ((fnu[fa] * AX[lab[fb]]).sum(1) > 0.1)
            lab[fa[ok]] = lab[fb[ok]]
    nc, ch = charts_of(lab)
    cl = np.zeros(nc, int)
    cl[ch] = lab
    # split vertices per chart
    key = F * nc + ch[:, None]
    uq, inv = np.unique(key.ravel(), return_inverse=True)
    F2 = inv.reshape(-1, 3)
    vsrc = uq // nc
    vch = uq % nc
    P = V[vsrc]
    uv = np.zeros((len(P), 2))
    for a in range(6):
        m = cl[vch] == a
        uv[m] = P[m][:, list(UVAX[a])]
    sc = np.ones(nc) if boost is None else np.maximum(1, np.bincount(ch, boost * area, nc) / np.maximum(np.bincount(ch, area, nc), 1e-20))
    mn = np.full((nc, 2), 1e9)
    mx = np.full((nc, 2), -1e9)
    np.minimum.at(mn, vch, uv)
    np.maximum.at(mx, vch, uv)
    size = (mx - mn) * sc[:, None]
    order = np.argsort(-size[:, 1])
    padf = pad / res

    def pack(s):
        x = y = rowh = 0.0
        pos = np.zeros((nc, 2))
        for c in order:
            w, h = size[c] * s + 2 * padf
            if x + w > 1:
                x = 0
                y += rowh
                rowh = 0
            pos[c] = (x + padf, y + padf)
            x += w
            rowh = max(rowh, h)
        return pos, y + rowh

    lo, hi = 0.0, 1.0 / max(size.max(), 1e-9)
    for _ in range(40):
        mid = (lo + hi) / 2
        if pack(mid)[1] <= 1:
            lo = mid
        else:
            hi = mid
    pos, _ = pack(lo)
    atlas = {"cl": cl, "pos": pos, "mn": mn, "k": sc * lo, "scale": lo, "fch": ch}
    return F2, vsrc, chart_uv(atlas, vch, P), vch, atlas


def chart_uv(atlas, c, P):
    """glTF UV (v down) of 3D points P in charts c — every chart is an affine planar projection"""
    uv = np.zeros((len(P), 2))
    for a in range(6):
        m = atlas["cl"][c] == a
        uv[m] = P[m][:, list(UVAX[a])]
    UVp = atlas["pos"][c] + (uv - atlas["mn"][c]) * atlas["k"][c][:, None]
    return np.stack([UVp[:, 0], 1 - UVp[:, 1]], 1)


def lod_from(V0, F0, atlas, target, weight=None):
    """decimate the welded LOD0 further and re-use LOD0's atlas: each face takes the chart of the nearest LOD0 face"""
    V, F = qem(V0, F0, target, weight)
    N = vertex_normals(V, F)
    tri, _, _ = closest(V0, F0, V[F].mean(1), face_normals(V, F))
    fch = atlas["fch"][tri]
    nc = len(atlas["cl"])
    key = F * nc + fch[:, None]
    uq, inv = np.unique(key.ravel(), return_inverse=True)
    vsrc, vch = uq // nc, uq % nc
    P = V[vsrc]
    return {"P": P, "N": N[vsrc], "UV": chart_uv(atlas, vch, P), "T": tangents(N[vsrc], vch, atlas["cl"]), "F": inv.reshape(-1, 3), "vsrc": vsrc, "Vw": V, "Fw": F}


def tangents(N, vch, cl):
    """per-vertex tangent (xyz, w) for the box-projection charts: T follows +u, B follows +v (up in the image)"""
    T = np.zeros((len(N), 4))
    for a in range(6):
        m = cl[vch] == a
        ua, va = UVAX[a]
        t = np.zeros(3)
        t[ua] = 1
        b = np.zeros(3)
        b[va] = 1
        tt = t[None] - N[m] * (N[m] @ t)[:, None]
        tt /= np.maximum(np.linalg.norm(tt, axis=1, keepdims=True), 1e-20)
        w = np.where((np.cross(N[m], tt) @ b) >= 0, 1.0, -1.0)
        T[m, :3] = tt
        T[m, 3] = w
    return T


def bake(high, tex, low, res):
    """high: P,N,UV,F (+ textures col/nor/mr as PIL of one size); low: P,N,T,UV,F → (col, nor, orm) PIL images"""
    from scipy import ndimage

    p = lambda n: os.path.join(TMP, n)
    S = tex["col"].size[0]
    for k, im in tex.items():
        np.asarray(im.convert("RGB").resize((S, S))).tofile(p("t_" + k))
    for k, d in (("P", "<f4"), ("N", "<f4"), ("UV", "<f4"), ("F", "<u4")):
        high[k].astype(d).tofile(p("h" + k))
    for k, d in (("P", "<f4"), ("N", "<f4"), ("T", "<f4"), ("UV", "<f4"), ("F", "<u4")):
        low[k].astype(d).tofile(p("l" + k))
    subprocess.run([tool("bake"), str(len(high["P"])), str(len(high["F"])), str(len(low["P"])), str(len(low["F"])), str(S), str(res), p("hP"), p("hN"), p("hUV"), p("hF"), p("lP"), p("lN"), p("lT"), p("lUV"), p("lF"), p("t_col"), p("t_nor"), p("t_mr"), p("oc"), p("on"), p("om"), p("ok")], check=True, stderr=subprocess.DEVNULL)
    mask = np.fromfile(p("ok"), np.uint8).reshape(res, res) > 0
    idx = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    out = []
    for n in ("oc", "on", "om"):
        a = np.fromfile(p(n), np.uint8).reshape(res, res, 3)
        out.append(Image.fromarray(a[idx[0], idx[1]]))
    return out[0], out[1], out[2], mask.mean()


def transfer_skin(hV, hF, hJ, hW, nj, Q, QN):
    """dense (n, nj) weights at the query points by barycentric interpolation on the source mesh, top-4 renormalised"""
    tri, bc, d = closest(hV, hF, Q, QN)
    dense = np.zeros((len(Q), nj))
    for c in range(3):
        v = hF[tri, c]
        for k in range(4):
            np.add.at(dense, (np.arange(len(Q)), hJ[v, k]), hW[v, k] * bc[:, c])
    top = np.argsort(-dense, 1)[:, :4]
    w = np.take_along_axis(dense, top, 1)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-20)
    top[w == 0] = 0
    return top, w, d


# ---------------------------------------------------------------- preview renderer (software, orthographic)
RAST_SRC = r"""
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
int main(int c,char**v){int W=atoi(v[1]),H=atoi(v[2]),nv=atoi(v[3]),nt=atoi(v[4]),tw=atoi(v[5]),th=atoi(v[6]);
float*P=malloc(nv*12),*U=malloc(nv*8);unsigned*I=malloc(nt*12);unsigned char*T=malloc((size_t)tw*th*3);
FILE*f=fopen(v[7],"rb");if(fread(P,12,nv,f)){}fclose(f);f=fopen(v[8],"rb");if(fread(U,8,nv,f)){}fclose(f);f=fopen(v[9],"rb");if(fread(I,12,nt,f)){}fclose(f);f=fopen(v[10],"rb");if(fread(T,3,(size_t)tw*th,f)){}fclose(f);
float*Z=malloc(W*H*4);unsigned char*O=malloc(W*H*3);for(int i=0;i<W*H;i++){Z[i]=-1e9;O[i*3]=40;O[i*3+1]=44;O[i*3+2]=52;}
for(int t=0;t<nt;t++){unsigned a=I[t*3],b=I[t*3+1],d=I[t*3+2];float*A=P+a*3,*B=P+b*3,*C=P+d*3;
float ux=B[0]-A[0],uy=B[1]-A[1],uz=B[2]-A[2],wx=C[0]-A[0],wy=C[1]-A[1],wz=C[2]-A[2];
float nx=uy*wz-uz*wy,ny=uz*wx-ux*wz,nz=ux*wy-uy*wx;float nl=sqrtf(nx*nx+ny*ny+nz*nz);if(nl<1e-12)continue;nx/=nl;ny/=nl;nz/=nl;
float sh=0.35f+0.65f*fabsf(nx*0.35f-ny*0.45f+nz*0.82f);
float area=ux*wy-uy*wx;if(fabsf(area)<1e-9)continue;
int x0=floorf(fminf(A[0],fminf(B[0],C[0]))),x1=ceilf(fmaxf(A[0],fmaxf(B[0],C[0]))),y0=floorf(fminf(A[1],fminf(B[1],C[1]))),y1=ceilf(fmaxf(A[1],fmaxf(B[1],C[1])));
if(x0<0)x0=0;if(y0<0)y0=0;if(x1>=W)x1=W-1;if(y1>=H)y1=H-1;
for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){float px=x+0.5f-A[0],py=y+0.5f-A[1];float s=(px*wy-py*wx)/area,r=(ux*py-uy*px)/area;if(s<0||r<0||s+r>1)continue;
float z=A[2]+s*uz+r*wz;int k=y*W+x;if(z<=Z[k])continue;Z[k]=z;float q=1-s-r;float uu=q*U[a*2]+s*U[b*2]+r*U[d*2],vv=q*U[a*2+1]+s*U[b*2+1]+r*U[d*2+1];
uu-=floorf(uu);vv-=floorf(vv);int tx=(int)(uu*tw)%tw,ty=(int)(vv*th)%th;unsigned char*p=T+((size_t)ty*tw+tx)*3;
for(int j=0;j<3;j++){float val=p[j]*sh;O[k*3+j]=val>255?255:val;}}}
f=fopen(v[11],"wb");fwrite(O,3,W*H,f);fclose(f);return 0;}
"""


def render(P, UV, F, tex, yaws, size=512, pitch=0, zoom=None, center=None):
    exe = os.path.join(BIN, "rast")
    if not os.path.exists(exe):
        open(os.path.join(TMP, "rast.c"), "w").write(RAST_SRC)
        subprocess.run(["gcc", "-O3", "-march=native", "-ffast-math", os.path.join(TMP, "rast.c"), "-o", exe, "-lm"], check=True)
    p = lambda n: os.path.join(TMP, n)
    t = np.asarray(tex.convert("RGB"))
    th, tw = t.shape[:2]
    t.tofile(p("rt"))
    UV.astype("<f4").tofile(p("ru"))
    F.astype("<u4").tofile(p("ri"))
    c = (P.min(0) + P.max(0)) / 2 if center is None else np.asarray(center, float)
    R = np.linalg.norm(P.max(0) - P.min(0)) / 2 if zoom is None else zoom
    tiles = []
    for yw in yaws:
        a, b = np.radians(yw), np.radians(pitch)
        Q = P - c
        x = Q[:, 0] * np.cos(a) + Q[:, 2] * np.sin(a)
        z = -Q[:, 0] * np.sin(a) + Q[:, 2] * np.cos(a)
        y2 = Q[:, 1] * np.cos(b) - z * np.sin(b)
        z2 = Q[:, 1] * np.sin(b) + z * np.cos(b)
        np.stack([size / 2 + x / R * size / 2 * 0.95, size / 2 - y2 / R * size / 2 * 0.95, z2], 1).astype("<f4").tofile(p("rp"))
        subprocess.run([exe, str(size), str(size), str(len(P)), str(len(F)), str(tw), str(th), p("rp"), p("ru"), p("ri"), p("rt"), p("ro")], check=True)
        tiles.append(np.fromfile(p("ro"), np.uint8).reshape(size, size, 3))
    return Image.fromarray(np.concatenate(tiles, 1))
