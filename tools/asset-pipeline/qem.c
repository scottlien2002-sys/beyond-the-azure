// Stage 4.3 — quadric-error-metric edge-collapse decimation on a position-welded triangle mesh.
// usage: qem nv nf target V.f64 F.i32 W.f64 outV.f64 outF.i32   (W = per-vertex importance multiplier, >= 1 keeps detail)
// Preserves boundaries (perpendicular boundary quadrics), rejects collapses that flip a face normal or
// break the link condition (keeps the mesh manifold where it was manifold). Prints "nv nf" of the result.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
typedef struct { int *d; int n, c; } IA;
static void ia_push(IA *a, int v) { if (a->n == a->c) { a->c = a->c ? a->c * 2 : 8; a->d = realloc(a->d, a->c * sizeof(int)); } a->d[a->n++] = v; }
typedef struct { double c; int a, b, sa, sb; } HE;
static HE *heap; static int hn, hc;
static void hpush(HE e) { if (hn == hc) { hc = hc ? hc * 2 : 1 << 16; heap = realloc(heap, hc * sizeof(HE)); } int i = hn++; while (i > 0) { int p = (i - 1) / 2; if (heap[p].c <= e.c) break; heap[i] = heap[p]; i = p; } heap[i] = e; }
static HE hpop(void) { HE top = heap[0], e = heap[--hn]; int i = 0; for (;;) { int l = 2 * i + 1, r = l + 1, m = i; double mc = e.c; if (l < hn && heap[l].c < mc) { m = l; mc = heap[l].c; } if (r < hn && heap[r].c < mc) m = r; if (m == i) break; heap[i] = heap[m]; i = m; } heap[i] = e; return top; }
static int nv, nf; static double *V, *Q, *Wt; static int *F; static char *fdead, *vdead; static IA *vf; static int *stamp;
static void addq(double *q, double a, double b, double c, double d, double w) { q[0] += w*a*a; q[1] += w*a*b; q[2] += w*a*c; q[3] += w*a*d; q[4] += w*b*b; q[5] += w*b*c; q[6] += w*b*d; q[7] += w*c*c; q[8] += w*c*d; q[9] += w*d*d; }
static double qerr(const double *q, const double *p) { double x = p[0], y = p[1], z = p[2]; return q[0]*x*x + 2*q[1]*x*y + 2*q[2]*x*z + 2*q[3]*x + q[4]*y*y + 2*q[5]*y*z + 2*q[6]*y + q[7]*z*z + 2*q[8]*z + q[9]; }
static void fnormal(const double *a, const double *b, const double *c, double *n) { double u[3] = {b[0]-a[0], b[1]-a[1], b[2]-a[2]}, w[3] = {c[0]-a[0], c[1]-a[1], c[2]-a[2]}; n[0] = u[1]*w[2]-u[2]*w[1]; n[1] = u[2]*w[0]-u[0]*w[2]; n[2] = u[0]*w[1]-u[1]*w[0]; }
static double best(int a, int b, double *p) {
  double q[10]; for (int i = 0; i < 10; i++) q[i] = Q[a*10+i] + Q[b*10+i];
  double A[3][3] = {{q[0], q[1], q[2]}, {q[1], q[4], q[5]}, {q[2], q[5], q[7]}}, r[3] = {-q[3], -q[6], -q[8]};
  double det = A[0][0]*(A[1][1]*A[2][2]-A[1][2]*A[2][1]) - A[0][1]*(A[1][0]*A[2][2]-A[1][2]*A[2][0]) + A[0][2]*(A[1][0]*A[2][1]-A[1][1]*A[2][0]);
  double bc = 1e300; const double *pa = V + a*3, *pb = V + b*3;
  double cand[4][3]; int nc = 0;
  double sc = fabs(A[0][0]) + fabs(A[1][1]) + fabs(A[2][2]);
  if (fabs(det) > 1e-10 * sc * sc * sc && sc > 0) {
    double x = (r[0]*(A[1][1]*A[2][2]-A[1][2]*A[2][1]) - A[0][1]*(r[1]*A[2][2]-A[1][2]*r[2]) + A[0][2]*(r[1]*A[2][1]-A[1][1]*r[2])) / det;
    double y = (A[0][0]*(r[1]*A[2][2]-A[1][2]*r[2]) - r[0]*(A[1][0]*A[2][2]-A[1][2]*A[2][0]) + A[0][2]*(A[1][0]*r[2]-r[1]*A[2][0])) / det;
    double z = (A[0][0]*(A[1][1]*r[2]-r[1]*A[2][1]) - A[0][1]*(A[1][0]*r[2]-r[1]*A[2][0]) + r[0]*(A[1][0]*A[2][1]-A[1][1]*A[2][0])) / det;
    double el = sqrt((pa[0]-pb[0])*(pa[0]-pb[0]) + (pa[1]-pb[1])*(pa[1]-pb[1]) + (pa[2]-pb[2])*(pa[2]-pb[2]));
    double mx = (pa[0]+pb[0])/2 - x, my = (pa[1]+pb[1])/2 - y, mz = (pa[2]+pb[2])/2 - z;
    if (sqrt(mx*mx + my*my + mz*mz) < 2 * el) { cand[nc][0] = x; cand[nc][1] = y; cand[nc][2] = z; nc++; }
  }
  for (int k = 0; k < 3; k++) { cand[nc][k] = (pa[k] + pb[k]) / 2; } nc++;
  memcpy(cand[nc++], pa, 24); memcpy(cand[nc++], pb, 24);
  for (int i = 0; i < nc; i++) { double e = qerr(q, cand[i]); if (e < bc) { bc = e; memcpy(p, cand[i], 24); } }
  if (bc < 0) bc = 0;
  double w = Wt[a] > Wt[b] ? Wt[a] : Wt[b];
  return bc * w;
}
static void pushedge(int a, int b) { if (a > b) { int t = a; a = b; b = t; } double p[3]; HE e = {best(a, b, p), a, b, stamp[a], stamp[b]}; hpush(e); }
static int has(int f, int v) { return F[f*3] == v || F[f*3+1] == v || F[f*3+2] == v; }
int main(int argc, char **argv) {
  nv = atoi(argv[1]); nf = atoi(argv[2]); int target = atoi(argv[3]);
  V = malloc(nv * 24); F = malloc(nf * 12); Wt = malloc(nv * 8);
  FILE *f = fopen(argv[4], "rb"); if (fread(V, 24, nv, f) != (size_t)nv) return 2; fclose(f);
  f = fopen(argv[5], "rb"); if (fread(F, 12, nf, f) != (size_t)nf) return 2; fclose(f);
  f = fopen(argv[6], "rb"); if (fread(Wt, 8, nv, f) != (size_t)nv) return 2; fclose(f);
  Q = calloc(nv * 10, 8); vf = calloc(nv, sizeof(IA)); fdead = calloc(nf, 1); vdead = calloc(nv, 1); stamp = calloc(nv, sizeof(int));
  for (int i = 0; i < nf; i++) {
    double n[3]; fnormal(V + F[i*3]*3, V + F[i*3+1]*3, V + F[i*3+2]*3, n); double l = sqrt(n[0]*n[0] + n[1]*n[1] + n[2]*n[2]);
    if (l < 1e-30) { fdead[i] = 1; continue; }
    double a = n[0]/l, b = n[1]/l, c = n[2]/l, *p = V + F[i*3]*3, d = -(a*p[0] + b*p[1] + c*p[2]);
    for (int k = 0; k < 3; k++) { addq(Q + F[i*3+k]*10, a, b, c, d, l / 2); ia_push(&vf[F[i*3+k]], i); }
  }
  // boundary quadrics: an edge used by exactly one face gets a plane through the edge, perpendicular to the face
  for (int i = 0; i < nf; i++) if (!fdead[i]) for (int k = 0; k < 3; k++) {
    int a = F[i*3+k], b = F[i*3+(k+1)%3], cnt = 0;
    for (int j = 0; j < vf[a].n; j++) if (has(vf[a].d[j], b)) cnt++;
    if (cnt != 1) continue;
    double n[3]; fnormal(V + F[i*3]*3, V + F[i*3+1]*3, V + F[i*3+2]*3, n);
    double e[3] = {V[b*3]-V[a*3], V[b*3+1]-V[a*3+1], V[b*3+2]-V[a*3+2]};
    double m[3] = {e[1]*n[2]-e[2]*n[1], e[2]*n[0]-e[0]*n[2], e[0]*n[1]-e[1]*n[0]}; double l = sqrt(m[0]*m[0] + m[1]*m[1] + m[2]*m[2]); if (l < 1e-30) continue;
    double el2 = e[0]*e[0] + e[1]*e[1] + e[2]*e[2];
    m[0] /= l; m[1] /= l; m[2] /= l; double d = -(m[0]*V[a*3] + m[1]*V[a*3+1] + m[2]*V[a*3+2]);
    addq(Q + a*10, m[0], m[1], m[2], d, el2 * 10); addq(Q + b*10, m[0], m[1], m[2], d, el2 * 10);
  }
  for (int i = 0; i < nf; i++) if (!fdead[i]) for (int k = 0; k < 3; k++) { int a = F[i*3+k], b = F[i*3+(k+1)%3]; if (a < b) pushedge(a, b); else { int cnt = 0; for (int j = 0; j < vf[b].n; j++) { int g = vf[b].d[j]; for (int q = 0; q < 3; q++) if (F[g*3+q] == b && F[g*3+(q+1)%3] == a) cnt++; } if (!cnt) pushedge(a, b); } }
  int live = 0; for (int i = 0; i < nf; i++) if (!fdead[i]) live++;
  int *nb = malloc(nv * sizeof(int)); int *mark = calloc(nv, sizeof(int)); int mk = 0;
  while (live > target && hn > 0) {
    HE e = hpop(); int a = e.a, b = e.b;
    if (vdead[a] || vdead[b] || stamp[a] != e.sa || stamp[b] != e.sb) continue;
    double p[3]; best(a, b, p);
    // link condition: common neighbours of a and b must equal the number of faces on the edge (and that must be 1 or 2)
    int shared = 0; mk++;
    for (int j = 0; j < vf[a].n; j++) { int g = vf[a].d[j]; if (fdead[g]) continue; if (has(g, b)) shared++; for (int q = 0; q < 3; q++) mark[F[g*3+q]] = mk; }
    int common = 0, nn = 0;
    for (int j = 0; j < vf[b].n; j++) { int g = vf[b].d[j]; if (fdead[g]) continue; for (int q = 0; q < 3; q++) { int v = F[g*3+q]; if (v != a && v != b && mark[v] == mk) { mark[v] = -mk; common++; } } }
    (void)nn;
    if (shared < 1 || shared > 2 || common != shared) continue;
    // normal flip test on the faces that survive
    int ok = 1;
    for (int s = 0; s < 2 && ok; s++) { int v = s ? b : a; for (int j = 0; j < vf[v].n && ok; j++) { int g = vf[v].d[j]; if (fdead[g] || (has(g, a) && has(g, b))) continue;
      const double *P[3]; double n0[3], n1[3]; for (int q = 0; q < 3; q++) P[q] = V + F[g*3+q]*3; fnormal(P[0], P[1], P[2], n0);
      for (int q = 0; q < 3; q++) if (F[g*3+q] == v) P[q] = p; fnormal(P[0], P[1], P[2], n1);
      double l0 = sqrt(n0[0]*n0[0] + n0[1]*n0[1] + n0[2]*n0[2]), l1 = sqrt(n1[0]*n1[0] + n1[1]*n1[1] + n1[2]*n1[2]);
      if (l1 < 1e-30 || (n0[0]*n1[0] + n0[1]*n1[1] + n0[2]*n1[2]) < 0.25 * l0 * l1) ok = 0; } }
    if (!ok) continue;
    memcpy(V + a*3, p, 24); for (int i = 0; i < 10; i++) Q[a*10+i] += Q[b*10+i]; if (Wt[b] > Wt[a]) Wt[a] = Wt[b];
    for (int j = 0; j < vf[b].n; j++) { int g = vf[b].d[j]; if (fdead[g]) continue; if (has(g, a)) { fdead[g] = 1; live--; continue; } for (int q = 0; q < 3; q++) if (F[g*3+q] == b) F[g*3+q] = a; ia_push(&vf[a], g); }
    vdead[b] = 1; stamp[a]++;
    // compact a's face list and refresh the edges around a
    int w = 0; for (int j = 0; j < vf[a].n; j++) if (!fdead[vf[a].d[j]]) vf[a].d[w++] = vf[a].d[j]; vf[a].n = w;
    int cn = 0; mk++;
    for (int j = 0; j < vf[a].n; j++) { int g = vf[a].d[j]; for (int q = 0; q < 3; q++) { int v = F[g*3+q]; if (v != a && mark[v] != mk) { mark[v] = mk; nb[cn++] = v; } } }
    for (int j = 0; j < cn; j++) pushedge(a, nb[j]);
  }
  int *map = malloc(nv * sizeof(int)); int on = 0; for (int i = 0; i < nv; i++) map[i] = -1;
  for (int i = 0; i < nf; i++) if (!fdead[i]) for (int k = 0; k < 3; k++) if (map[F[i*3+k]] < 0) map[F[i*3+k]] = on++;
  double *OV = malloc(on * 24); for (int i = 0; i < nv; i++) if (map[i] >= 0) memcpy(OV + map[i]*3, V + i*3, 24);
  f = fopen(argv[7], "wb"); fwrite(OV, 24, on, f); fclose(f);
  f = fopen(argv[8], "wb"); int of = 0; for (int i = 0; i < nf; i++) if (!fdead[i]) { int t[3] = {map[F[i*3]], map[F[i*3+1]], map[F[i*3+2]]}; fwrite(t, 4, 3, f); of++; } fclose(f);
  printf("%d %d\n", on, of); return 0;
}
