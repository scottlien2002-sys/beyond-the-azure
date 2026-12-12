// Stage 4.3 — closest point on a triangle mesh for a list of query points (optionally preferring
// triangles whose normal agrees with the query normal).
// usage: closest nv nf nq P.f32 F.u32 Q.f32 QN.f32|- out.bin   out: per query {int tri; float bc[3]; float dist}
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
typedef float f3[3];
static void *rd(const char *p, size_t n) { void *b = malloc(n); FILE *f = fopen(p, "rb"); if (!f || fread(b, 1, n, f) != n) { fprintf(stderr, "read %s failed\n", p); exit(2); } fclose(f); return b; }
static float dot(const float *a, const float *b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
static void sub(const float *a, const float *b, float *o) { o[0] = a[0]-b[0]; o[1] = a[1]-b[1]; o[2] = a[2]-b[2]; }
static float cpt(const float *p, const float *a, const float *b, const float *c, float *bc) {
  f3 ab, ac, ap; sub(b, a, ab); sub(c, a, ac); sub(p, a, ap);
  float d1 = dot(ab, ap), d2 = dot(ac, ap), v, w;
  if (d1 <= 0 && d2 <= 0) { v = 0; w = 0; goto done; }
  f3 bp; sub(p, b, bp); float d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) { v = 1; w = 0; goto done; }
  float vc = d1*d4 - d3*d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); w = 0; goto done; }
  f3 cp; sub(p, c, cp); float d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) { v = 0; w = 1; goto done; }
  float vb = d5*d2 - d1*d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { v = 0; w = d2 / (d2 - d6); goto done; }
  float va = d3*d6 - d5*d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); v = 1 - w; goto done; }
  { float den = 1 / (va + vb + vc); v = vb * den; w = vc * den; }
done:;
  bc[0] = 1 - v - w; bc[1] = v; bc[2] = w;
  f3 q = {a[0] + ab[0]*v + ac[0]*w - p[0], a[1] + ab[1]*v + ac[1]*w - p[1], a[2] + ab[2]*v + ac[2]*w - p[2]};
  return dot(q, q);
}
int main(int c, char **v) {
  int nv = atoi(v[1]), nf = atoi(v[2]), nq = atoi(v[3]);
  float *P = rd(v[4], nv * 12); unsigned *F = rd(v[5], nf * 12); float *Qp = rd(v[6], nq * 12); float *QN = strcmp(v[7], "-") ? rd(v[7], nq * 12) : NULL;
  f3 lo = {1e9, 1e9, 1e9}, hi = {-1e9, -1e9, -1e9};
  for (int i = 0; i < nv; i++) for (int k = 0; k < 3; k++) { if (P[i*3+k] < lo[k]) lo[k] = P[i*3+k]; if (P[i*3+k] > hi[k]) hi[k] = P[i*3+k]; }
  float diag = sqrtf((hi[0]-lo[0])*(hi[0]-lo[0]) + (hi[1]-lo[1])*(hi[1]-lo[1]) + (hi[2]-lo[2])*(hi[2]-lo[2])), h = diag / 120; int G[3];
  for (int k = 0; k < 3; k++) { lo[k] -= h; G[k] = (int)((hi[k] - lo[k]) / h) + 2; }
  size_t nc = (size_t)G[0] * G[1] * G[2]; int *cnt = calloc(nc + 1, sizeof(int)), *fill = calloc(nc, sizeof(int)), *items = NULL;
  #define CELL(x, y, z) (((size_t)(z) * G[1] + (y)) * G[0] + (x))
  for (int pass = 0; pass < 2; pass++) {
    if (pass) { int s = 0; for (size_t i = 0; i <= nc; i++) { int t = cnt[i]; cnt[i] = s; s += t; } items = malloc(sizeof(int) * (cnt[nc] + 1)); }
    for (int i = 0; i < nf; i++) { int mn[3], mx[3]; for (int k = 0; k < 3; k++) { float a = P[F[i*3]*3+k], b = P[F[i*3+1]*3+k], d = P[F[i*3+2]*3+k]; mn[k] = (int)((fminf(a, fminf(b, d)) - lo[k]) / h); mx[k] = (int)((fmaxf(a, fmaxf(b, d)) - lo[k]) / h); }
      for (int z = mn[2]; z <= mx[2]; z++) for (int y = mn[1]; y <= mx[1]; y++) for (int x = mn[0]; x <= mx[0]; x++) { size_t ci = CELL(x, y, z); if (!pass) cnt[ci]++; else items[cnt[ci] + fill[ci]++] = i; } }
  }
  FILE *o = fopen(v[8], "wb");
  for (int qi = 0; qi < nq; qi++) {
    const float *p = Qp + qi*3; int cc[3]; for (int i = 0; i < 3; i++) { cc[i] = (int)((p[i] - lo[i]) / h); if (cc[i] < 0) cc[i] = 0; if (cc[i] >= G[i]) cc[i] = G[i] - 1; }
    float bestS = 1e30f, bestD = 0; int bt = -1; f3 bbc = {1, 0, 0};
    for (int ring = 0; ring < 130; ring++) {
      for (int z = cc[2] - ring; z <= cc[2] + ring; z++) { if (z < 0 || z >= G[2]) continue; for (int y = cc[1] - ring; y <= cc[1] + ring; y++) { if (y < 0 || y >= G[1]) continue; for (int x = cc[0] - ring; x <= cc[0] + ring; x++) { if (x < 0 || x >= G[0]) continue;
        if (abs(z - cc[2]) != ring && abs(y - cc[1]) != ring && abs(x - cc[0]) != ring) continue; size_t ci = CELL(x, y, z);
        for (int e = cnt[ci]; e < cnt[ci+1]; e++) { int g = items[e]; f3 bc; float dd = sqrtf(cpt(p, P + F[g*3]*3, P + F[g*3+1]*3, P + F[g*3+2]*3, bc)), sc = dd;
          if (QN) { f3 e1, e2, n; sub(P + F[g*3+1]*3, P + F[g*3]*3, e1); sub(P + F[g*3+2]*3, P + F[g*3]*3, e2); n[0] = e1[1]*e2[2]-e1[2]*e2[1]; n[1] = e1[2]*e2[0]-e1[0]*e2[2]; n[2] = e1[0]*e2[1]-e1[1]*e2[0]; float l = sqrtf(dot(n, n)); if (l > 0 && dot(n, QN + qi*3) < 0.1f * l) sc = dd * 4 + 0.002f * diag; }
          if (sc < bestS) { bestS = sc; bestD = dd; bt = g; memcpy(bbc, bc, 12); } } } } }
      if (bt >= 0 && bestS < ring * h) break;
    }
    fwrite(&bt, 4, 1, o); fwrite(bbc, 4, 3, o); fwrite(&bestD, 4, 1, o);
  }
  fclose(o); return 0;
}
