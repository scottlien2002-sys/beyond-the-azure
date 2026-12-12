// Stage 4.3 — texture bake from a high-poly source (own UV atlas + colour / normal / metal-rough maps)
// onto a decimated mesh with a new UV atlas. For every texel of the new atlas the closest point of the
// source surface (normal-agreeing candidate preferred) is sampled:
//   colour  -> copied            ORM -> copied (R = 255 occlusion, G roughness, B metallic)
//   normal  -> source shading normal (vertex normal + source normal map through the source UV tangent frame)
//              re-expressed in the low-poly tangent frame (glTF convention, +Y = up in the image).
// usage: bake hv hf lv lf S R HP HN HUV HF LP LN LT LUV LF col nor mr outCol outNor outOrm outMask
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
typedef float f3[3];
static void *rd(const char *p, size_t n) { void *b = malloc(n); FILE *f = fopen(p, "rb"); if (!f || fread(b, 1, n, f) != n) { fprintf(stderr, "read %s failed\n", p); exit(2); } fclose(f); return b; }
static float dot(const float *a, const float *b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
static void sub(const float *a, const float *b, float *o) { o[0] = a[0]-b[0]; o[1] = a[1]-b[1]; o[2] = a[2]-b[2]; }
static void cross(const float *a, const float *b, float *o) { o[0] = a[1]*b[2]-a[2]*b[1]; o[1] = a[2]*b[0]-a[0]*b[2]; o[2] = a[0]*b[1]-a[1]*b[0]; }
static void nrm(float *a) { float l = sqrtf(dot(a, a)); if (l > 1e-20f) { a[0] /= l; a[1] /= l; a[2] /= l; } }
// closest point on triangle (Ericson), returns squared distance and barycentrics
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
static void samp(const unsigned char *T, int S, float u, float v, float *o) {
  u = u * S - 0.5f; v = v * S - 0.5f; int x0 = (int)floorf(u), y0 = (int)floorf(v); float fx = u - x0, fy = v - y0;
  for (int k = 0; k < 3; k++) o[k] = 0;
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { int x = x0 + i, y = y0 + j; x = x < 0 ? 0 : x >= S ? S - 1 : x; y = y < 0 ? 0 : y >= S ? S - 1 : y; float w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); const unsigned char *p = T + ((size_t)y * S + x) * 3; for (int k = 0; k < 3; k++) o[k] += w * p[k]; }
}
int main(int c, char **v) {
  int hv = atoi(v[1]), hf = atoi(v[2]), lv = atoi(v[3]), lf = atoi(v[4]), S = atoi(v[5]), R = atoi(v[6]);
  float *HP = rd(v[7], hv * 12), *HN = rd(v[8], hv * 12), *HUV = rd(v[9], hv * 8); unsigned *HF = rd(v[10], hf * 12);
  float *LP = rd(v[11], lv * 12), *LN = rd(v[12], lv * 12), *LT = rd(v[13], lv * 16), *LUV = rd(v[14], lv * 8); unsigned *LF = rd(v[15], lf * 12);
  unsigned char *TC = rd(v[16], (size_t)S * S * 3), *TN = rd(v[17], (size_t)S * S * 3), *TM = rd(v[18], (size_t)S * S * 3);
  unsigned char *OC = calloc((size_t)R * R, 3), *ON = calloc((size_t)R * R, 3), *OM = calloc((size_t)R * R, 3), *MK = calloc((size_t)R * R, 1);
  // per-source-triangle tangent frame from UV derivatives (v flipped: +Y of the normal map points up in the image)
  float *HT = malloc(hf * 12), *HB = malloc(hf * 12);
  for (int i = 0; i < hf; i++) {
    unsigned a = HF[i*3], b = HF[i*3+1], d = HF[i*3+2]; f3 e1, e2; sub(HP + b*3, HP + a*3, e1); sub(HP + d*3, HP + a*3, e2);
    float du1 = HUV[b*2] - HUV[a*2], du2 = HUV[d*2] - HUV[a*2], dv1 = -(HUV[b*2+1] - HUV[a*2+1]), dv2 = -(HUV[d*2+1] - HUV[a*2+1]);
    float det = du1*dv2 - du2*dv1; if (fabsf(det) < 1e-20f) det = 1e-20f;
    for (int k = 0; k < 3; k++) { HT[i*3+k] = (e1[k]*dv2 - e2[k]*dv1) / det; HB[i*3+k] = (e2[k]*du1 - e1[k]*du2) / det; }
    nrm(HT + i*3); nrm(HB + i*3);
  }
  // uniform grid over the source triangles
  f3 lo = {1e9, 1e9, 1e9}, hi = {-1e9, -1e9, -1e9};
  for (int i = 0; i < hv; i++) for (int k = 0; k < 3; k++) { if (HP[i*3+k] < lo[k]) lo[k] = HP[i*3+k]; if (HP[i*3+k] > hi[k]) hi[k] = HP[i*3+k]; }
  float diag = sqrtf((hi[0]-lo[0])*(hi[0]-lo[0]) + (hi[1]-lo[1])*(hi[1]-lo[1]) + (hi[2]-lo[2])*(hi[2]-lo[2])), h = diag / 160; int G[3];
  for (int k = 0; k < 3; k++) { lo[k] -= h; G[k] = (int)((hi[k] - lo[k]) / h) + 2; }
  size_t nc = (size_t)G[0] * G[1] * G[2]; int *cnt = calloc(nc + 1, sizeof(int));
  #define CELL(x, y, z) (((size_t)(z) * G[1] + (y)) * G[0] + (x))
  for (int pass = 0; pass < 2; pass++) {
    int *fill = NULL, *items = NULL;
    if (pass) { int s = 0; for (size_t i = 0; i <= nc; i++) { int t = cnt[i]; cnt[i] = s; s += t; } items = malloc(sizeof(int) * (cnt[nc] ? cnt[nc] : 1)); fill = calloc(nc, sizeof(int)); }
    for (int i = 0; i < hf; i++) {
      int mn[3], mx[3]; for (int k = 0; k < 3; k++) { float a = HP[HF[i*3]*3+k], b = HP[HF[i*3+1]*3+k], d = HP[HF[i*3+2]*3+k]; float l = fminf(a, fminf(b, d)), u = fmaxf(a, fmaxf(b, d)); mn[k] = (int)((l - lo[k]) / h); mx[k] = (int)((u - lo[k]) / h); }
      for (int z = mn[2]; z <= mx[2]; z++) for (int y = mn[1]; y <= mx[1]; y++) for (int x = mn[0]; x <= mx[0]; x++) { size_t ci = CELL(x, y, z); if (!pass) cnt[ci]++; else items[cnt[ci] + fill[ci]++] = i; }
    }
    if (pass) {
      long done = 0;
      for (int t = 0; t < lf; t++) {
        unsigned a = LF[t*3], b = LF[t*3+1], d = LF[t*3+2];
        float ax = LUV[a*2] * R, ay = LUV[a*2+1] * R, bx = LUV[b*2] * R, by = LUV[b*2+1] * R, cx = LUV[d*2] * R, cy = LUV[d*2+1] * R;
        float area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (fabsf(area) < 1e-12f) continue;
        int x0 = (int)floorf(fminf(ax, fminf(bx, cx)) - 1), x1 = (int)ceilf(fmaxf(ax, fmaxf(bx, cx)) + 1), y0 = (int)floorf(fminf(ay, fminf(by, cy)) - 1), y1 = (int)ceilf(fmaxf(ay, fmaxf(by, cy)) + 1);
        if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 >= R) x1 = R - 1; if (y1 >= R) y1 = R - 1;
        for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) {
          float px = x + 0.5f, py = y + 0.5f;
          float s = ((px - ax) * (cy - ay) - (py - ay) * (cx - ax)) / area, r = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / area, q = 1 - s - r;
          const float E = 0.6f / sqrtf(fabsf(area) + 1); // small guard band so seams get covered
          if (s < -E || r < -E || q < -E) continue;
          int inside = s >= 0 && r >= 0 && q >= 0; size_t k = (size_t)y * R + x; if (MK[k] == 2 || (MK[k] == 1 && !inside)) continue;
          f3 p, n, tg; float tw = LT[a*4+3];
          for (int i = 0; i < 3; i++) { p[i] = q * LP[a*3+i] + s * LP[b*3+i] + r * LP[d*3+i]; n[i] = q * LN[a*3+i] + s * LN[b*3+i] + r * LN[d*3+i]; tg[i] = q * LT[a*4+i] + s * LT[b*4+i] + r * LT[d*4+i]; }
          nrm(n);
          // nearest source triangle (expanding shells); candidates facing the other way are penalised
          int cc[3]; for (int i = 0; i < 3; i++) { cc[i] = (int)((p[i] - lo[i]) / h); if (cc[i] < 0) cc[i] = 0; if (cc[i] >= G[i]) cc[i] = G[i] - 1; }
          float bestS = 1e30f, bestD = 1e30f; int bt = -1; f3 bbc = {1, 0, 0};
          for (int ring = 0; ring < 40; ring++) {
            for (int z = cc[2] - ring; z <= cc[2] + ring; z++) { if (z < 0 || z >= G[2]) continue; for (int yy = cc[1] - ring; yy <= cc[1] + ring; yy++) { if (yy < 0 || yy >= G[1]) continue; for (int xx = cc[0] - ring; xx <= cc[0] + ring; xx++) { if (xx < 0 || xx >= G[0]) continue;
              if (abs(z - cc[2]) != ring && abs(yy - cc[1]) != ring && abs(xx - cc[0]) != ring) continue;
              size_t ci = CELL(xx, yy, z);
              for (int e = cnt[ci]; e < cnt[ci+1]; e++) { int g = items[e]; f3 bc; float d2 = cpt(p, HP + HF[g*3]*3, HP + HF[g*3+1]*3, HP + HF[g*3+2]*3, bc);
                f3 hn; for (int i = 0; i < 3; i++) hn[i] = bc[0] * HN[HF[g*3]*3+i] + bc[1] * HN[HF[g*3+1]*3+i] + bc[2] * HN[HF[g*3+2]*3+i];
                // prefer the outer layer: a candidate displaced outward along the low-poly normal beats one equally far inward
                // (hidden inner faces of layered clothing are black in the source atlas)
                f3 qp; for (int i = 0; i < 3; i++) qp[i] = bc[0] * HP[HF[g*3]*3+i] + bc[1] * HP[HF[g*3+1]*3+i] + bc[2] * HP[HF[g*3+2]*3+i] - p[i];
                float dd = sqrtf(d2), off = dot(qp, n), sc = dd - 0.6f * off; if (sc < 0.4f * dd) sc = 0.4f * dd;
                if (dot(hn, n) < 0.1f) sc = sc * 4 + 0.002f * diag;
                if (sc < bestS) { bestS = sc; bestD = dd; bt = g; memcpy(bbc, bc, 12); } } } } }
            if (bt >= 0 && bestS * 2.5f < ring * h) break;
          }
          if (bt < 0) continue; (void)bestD;
          unsigned A = HF[bt*3], B = HF[bt*3+1], C = HF[bt*3+2];
          float u = bbc[0] * HUV[A*2] + bbc[1] * HUV[B*2] + bbc[2] * HUV[C*2], vv = bbc[0] * HUV[A*2+1] + bbc[1] * HUV[B*2+1] + bbc[2] * HUV[C*2+1];
          f3 col, mr, nm; samp(TC, S, u, vv, col); samp(TM, S, u, vv, mr); samp(TN, S, u, vv, nm);
          f3 hn; for (int i = 0; i < 3; i++) hn[i] = bbc[0] * HN[A*3+i] + bbc[1] * HN[B*3+i] + bbc[2] * HN[C*3+i]; nrm(hn);
          f3 ht, hb; float dt = dot(HT + bt*3, hn); for (int i = 0; i < 3; i++) ht[i] = HT[bt*3+i] - hn[i] * dt; nrm(ht);
          cross(hn, ht, hb); if (dot(hb, HB + bt*3) < 0) { hb[0] = -hb[0]; hb[1] = -hb[1]; hb[2] = -hb[2]; }
          float nx = nm[0] / 127.5f - 1, ny = nm[1] / 127.5f - 1, nz = nm[2] / 127.5f - 1; f3 wn;
          for (int i = 0; i < 3; i++) wn[i] = ht[i] * nx + hb[i] * ny + hn[i] * nz; nrm(wn);
          float d2 = dot(tg, n); for (int i = 0; i < 3; i++) tg[i] -= n[i] * d2; nrm(tg); f3 bt3; cross(n, tg, bt3); for (int i = 0; i < 3; i++) bt3[i] *= tw;
          f3 ts = {dot(wn, tg), dot(wn, bt3), dot(wn, n)}; if (ts[2] < 0.05f) ts[2] = 0.05f; nrm(ts);
          for (int i = 0; i < 3; i++) { OC[k*3+i] = (unsigned char)(col[i] + 0.5f); ON[k*3+i] = (unsigned char)(fminf(255, fmaxf(0, (ts[i] * 0.5f + 0.5f) * 255 + 0.5f))); }
          OM[k*3] = 255; OM[k*3+1] = (unsigned char)(mr[1] + 0.5f); OM[k*3+2] = (unsigned char)(mr[2] + 0.5f);
          MK[k] = inside ? 2 : 1; done++;
        }
      }
      fprintf(stderr, "baked %ld texels\n", done);
    }
  }
  FILE *f = fopen(v[19], "wb"); fwrite(OC, 3, (size_t)R * R, f); fclose(f); f = fopen(v[20], "wb"); fwrite(ON, 3, (size_t)R * R, f); fclose(f);
  f = fopen(v[21], "wb"); fwrite(OM, 3, (size_t)R * R, f); fclose(f); f = fopen(v[22], "wb"); fwrite(MK, 1, (size_t)R * R, f); fclose(f);
  return 0;
}
