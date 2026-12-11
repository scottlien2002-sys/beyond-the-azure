/**
 * Stage 2.1 — Emerald Forest (翡翠森林) formal terrain and world layout. Engine-independent.
 *
 * 1 Babylon unit = 1 m; origin = map centre; +X east, +Z north (docs/WORLD_LAYOUT.md).
 * Explorable area X, Z ∈ [-75, 75]. Heights come from a fixed seed and a fixed recipe, so the
 * whole field is reproducible (a hash of the grid is unit-tested); the grid can also be exported.
 *
 * Recipe: low-frequency hills (fBm) + authored landforms (spawn plateau, giant-tree hill, rising
 * north cliffs with the small-waterfall drop, west ridge, enclosing map edges) → stream valley
 * carved along its centre line (bed reserved for Stage 3 water) → roads graded into the terrain:
 * each road has a smoothed, slope-clamped longitudinal profile and the ground is cut / filled to
 * it with an embankment falloff, so roads follow the relief instead of lying on it like decals.
 * Reserved pads (bridge, water mill) are levelled. Stage 3 builds the water, bridge, mill, etc.
 */
import { makeNoise, smoothstep } from "../lab/groundLayout.ts";

export const MAP = { half: 75, size: 150, res: 257, seed: 20261210 } as const;
export const CELL = MAP.size / (MAP.res - 1);

export type P2 = readonly [number, number];

/** Main road: ancient stone slabs, spawn → past the mill (west bank) → bridge → east. */
export const MAIN_ROAD: readonly P2[] = [
  [-51, -63], [-46, -53], [-40, -46.5], [-28, -40], [-13, -34], [1, -28], [10, -22], [20, -12], [24.5, -3], [26.5, 4], [33, 7], [48, 9], [62, 11], [78, 12],
];
export const MAIN_ROAD_HALF = 1.5; // 3 m wide (spec 2.5–3.5 m)

/** Dirt trails (branches): spawn → giant tree; main road → south-east stream bank. */
export const TRAILS: readonly (readonly P2[])[] = [
  [[-46, -53], [-52, -42], [-51, -26], [-45, -12], [-39, 2], [-35, 13], [-31, 20]],
  [[-13, -34], [-4, -44], [6, -51], [12, -54.5], [15, -55.8]],
];
export const TRAIL_HALF = 0.65; // 1.3 m wide (spec 1–1.5 m)

/** Stream centre line north → south; bed reserved for Stage 3 water (not built here). */
export const STREAM: readonly P2[] = [
  [32, 65], [31, 56], [30, 46], [28, 34], [28.5, 22], [29, 13], [28, 4], [29.5, -4], [28, -20], [24, -40], [21, -58], [20, -78],
];

/**
 * Stage 3.1 mill race (引水渠): a stone-walled channel along the mill house's north wall, through
 * the undershot wheel, under the stone road (culvert) and into the stream just below the bridge.
 * Water levels (m) at the two ends; the bed sits RACE_DEPTH below the water.
 */
export const MILL_RACE: readonly P2[] = [[12.2, -3.8], [17.0, -3.8], [22.0, -3.9], [25.6, -4.9], [27.6, -6.0]];
export const RACE_HALF = 0.75;
export const RACE_LEVEL = { start: 2.55, end: 1.86 } as const;
export const RACE_DEPTH = 0.5;

export const LANDMARKS = {
  spawn: { x: -55, z: -55, label: "出生區", h: 6 },
  giantTree: { x: -30, z: 24, label: "巨型古樹（Stage 3 資產，位置預留）", h: 8 },
  rocks: { x: -45, z: -5, label: "岩石區" },
  smallWaterfall: { x: 32, z: 66, label: "小型瀑布（Stage 3，落差 6–8 m 預留）" },
  bridge: { x: 26, z: 4, label: "單拱石橋（Stage 3，位置預留）" },
  millHouse: { x: 14, z: -6, label: "水車木屋（Stage 3，位置預留）" },
  millWheel: { x: 19, z: -4, label: "水車（Stage 3，位置預留）" },
  refView: { x: 10, z: -22, label: "REF-001 參考視點" },
  /** distant landmarks outside the map (bearings only; Stage 2.4 / Stage 3) */
  castleBearingDeg: 45,
  castleDistanceM: 1500,
} as const;

/** Levelled pads [x, z, radius, falloff] for Stage 3 structures. */
export const PADS: readonly [number, number, number, number][] = [
  [14, -6, 6.5, 5], // mill house
  [19.5, -4.5, 3.5, 3], // wheel (sits a little lower, next to the canal reserve)
  [22.5, 2.5, 3, 4], // west bridge head
  [33, 6.5, 3, 4], // east bridge head
  [-55, -55, 9, 10], // spawn clearing
  [-30, 24, 6, 6], // giant tree crown of the hill
];

export interface Terrain {
  res: number;
  cell: number;
  heights: Float32Array;
  /** longitudinal road profiles (for tests / props): samples every metre */
  roadProfile: { d: number; x: number; z: number; h: number }[];
  hash: string;
}

/** Distance from (x, z) to a polyline + parameter info. */
export function polyDistance(x: number, z: number, pts: readonly P2[]): { d: number; seg: number; t: number } {
  let best = { d: Infinity, seg: 0, t: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i]!, [bx, bz] = pts[i + 1]!;
    const dx = bx - ax, dz = bz - az;
    const L2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
    if (d < best.d) best = { d, seg: i, t };
  }
  return best;
}

/** Catmull-Rom-ish resample of a polyline every `step` metres (smooth curves, no kinks). */
export function resample(pts: readonly P2[], step = 1): [number, number][] {
  const out: [number, number][] = [];
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))]!;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push([pts.at(-1)![0], pts.at(-1)![1]]);
  return out;
}

const gauss = (x: number, z: number, cx: number, cz: number, r: number) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));

/** Natural ground before streams / roads (the authored landforms). Defined everywhere, also outside the map. */
export function baseHeight(x: number, z: number, seed: number = MAP.seed): number {
  const n1 = makeNoise(seed), n2 = makeNoise(seed + 1), n3 = makeNoise(seed + 2);
  let h = 4.2;
  h += (n1(x / 38 + 100, z / 38 + 100) - 0.5) * 6.5; // rolling hills
  h += (n2(x / 13 + 50, z / 13 + 50) - 0.5) * 1.6; // small undulation
  h += (n3(x / 5.5, z / 5.5) - 0.5) * 0.35; // micro relief
  h += 2.0 * gauss(x, z, -55, -55, 16); // spawn upland
  h += 4.5 * gauss(x, z, -30, 24, 13); // giant-tree hill
  h += 3.0 * gauss(x, z, -45, -5, 12) * (0.6 + n2(x / 4, z / 4) * 0.8); // rocky knoll
  h += 7.5 * smoothstep(38, 74, z) * (0.7 + 0.3 * n1(x / 20, 3)); // rising north (cliffs at the waterfall)
  h += 3.5 * smoothstep(-40, -78, x); // west ridge
  // north cliff behind the small waterfall (drop 6–8 m to the pool at (32, 66))
  h += 7.5 * smoothstep(66, 69.5, z) * smoothstep(8, 20, x) * (1 - smoothstep(48, 62, x));
  // enclosing edges: steep rise in the last metres (no visible walls), lower towards the east road exit
  // rounded (p-norm 6) and noise-perturbed rim so the enclosure reads as natural slopes, not a frame
  const edge = (Math.abs(x) ** 6 + Math.abs(z) ** 6) ** (1 / 6);
  const exitEast = gauss(x, z, 75, 12, 9);
  const exitSouth = gauss(x, z, 20, -75, 9);
  const rimStart = 58 + 8 * n2(x / 17 + 9, z / 17 + 9);
  h += (4 + 6 * n1(x / 23 + 31, z / 23 + 31)) * smoothstep(rimStart, 78, edge) * (1 - 0.8 * Math.max(exitEast, exitSouth));
  return h;
}


export function buildTerrain(seed: number = MAP.seed): Terrain {
  const res = MAP.res, cell = CELL;
  const H = new Float32Array(res * res);
  const X = (i: number) => -MAP.half + i * cell;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) H[j * res + i] = baseHeight(X(i), X(j), seed);

  // --- stream valley (bed + banks); upstream of the waterfall the ground stays high (cliff) ---
  const stream = resample(STREAM, 1);
  const cum: number[] = [0];
  for (let k = 1; k < stream.length; k++) cum.push(cum[k - 1]! + Math.hypot(stream[k]![0] - stream[k - 1]![0], stream[k]![1] - stream[k - 1]![1]));
  // bed follows the valley floor: lateral ground average − 2.2 m, never rising downstream
  const bedAt: number[] = stream.map(([x, z]) => {
    let s2 = 0;
    // the stream runs roughly north–south: sample the valley sides across it
    for (const o of [-10, -6, 6, 10]) s2 += baseHeight(x + o, z, seed);
    return s2 / 4 - 2.2;
  });
  for (let k = 1; k < bedAt.length; k++) bedAt[k] = Math.min(bedAt[k]!, bedAt[k - 1]! - 0.01);
  const nzw = makeNoise(seed + 7);
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const x = X(i), z = X(j);
      let bi = 0, bd = Infinity;
      for (let k = 0; k < stream.length; k += 1) {
        const d = Math.hypot(x - stream[k]![0], z - stream[k]![1]);
        if (d < bd) {
          bd = d;
          bi = k;
        }
      }
      if (bd > 16) continue;
      const half = 2.2 + 1.6 * nzw(cum[bi]! / 12, 1); // 4.4–7.6 m wide bed
      const bed = bedAt[bi]!;
      const bank = bed + 2.0; // banks about 2 m above the bed (spec 1.5–3 m)
      const idx = j * res + i;
      // valley: blend the ground towards the bank height near the stream, bed inside
      const toBank = 1 - smoothstep(half + 1.2, half + 11, bd);
      let h = H[idx]! * (1 - toBank) + Math.min(H[idx]!, bank + Math.max(0, bd - half) * 0.32) * toBank;
      const inBed = 1 - smoothstep(half - 0.6, half + 1.2, bd);
      h = h * (1 - inBed) + bed * inBed;
      H[idx] = h;
    }

  const sample = (x: number, z: number) => {
    const fi = (x + MAP.half) / cell, fj = (z + MAP.half) / cell;
    const i0 = Math.max(0, Math.min(res - 2, Math.floor(fi))), j0 = Math.max(0, Math.min(res - 2, Math.floor(fj)));
    const tx = Math.max(0, Math.min(1, fi - i0)), tz = Math.max(0, Math.min(1, fj - j0));
    const a = H[j0 * res + i0]!, b = H[j0 * res + i0 + 1]!, c = H[(j0 + 1) * res + i0]!, d = H[(j0 + 1) * res + i0 + 1]!;
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  };
  // --- roads: smoothed, slope-clamped profiles; cut / fill with embankment falloff ---
  const roadProfile: Terrain["roadProfile"] = [];
  const grade = (pts: readonly P2[], half: number, maxSlopeDeg: number, smoothM: number, isMain: boolean) => {
    const line = resample(pts, 1);
    const raw = line.map(([x, z]) => (Math.abs(x) <= MAP.half && Math.abs(z) <= MAP.half ? sample(x, z) : baseHeight(x, z, seed)));
    // moving average (follow the relief, drop the bumps)
    const w = Math.round(smoothM / 2);
    let prof = raw.map((_, k) => {
      let s = 0, n = 0;
      for (let q = Math.max(0, k - w); q <= Math.min(raw.length - 1, k + w); q++) {
        s += raw[q]!;
        n++;
      }
      return s / n;
    });
    // bridge: the road must clear the stream bed (deck ~2.4 m above the bed at the crossing)
    const bridgeDeck = sample(28, 4) + 2.4;
    if (isMain) {
      prof = prof.map((h, k) => {
        const [x, z] = line[k]!;
        const db = Math.hypot(x - LANDMARKS.bridge.x - 2, z - LANDMARKS.bridge.z - 1.5);
        const t = 1 - smoothstep(4, 14, db);
        return h * (1 - t) + Math.max(h, bridgeDeck) * t;
      });
    }
    // slope clamp (forward + backward passes)
    // a trail starts at the main road's surface (pinned), the slope clamp then eases it out
    const pinned = line.map(([x, z]) => !isMain && polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 1.2);
    prof = prof.map((h, k) => (pinned[k] ? raw[k]! : h));
    const tanMax = Math.tan(((maxSlopeDeg - 0.5) * Math.PI) / 180);
    const seg = line.map((p, k) => (k === 0 ? 0 : Math.hypot(p[0] - line[k - 1]![0], p[1] - line[k - 1]![1])));
    for (let pass = 0; pass < 4; pass++) {
      for (let k = 1; k < prof.length; k++) if (!pinned[k]) prof[k] = Math.max(prof[k - 1]! - tanMax * seg[k]!, Math.min(prof[k - 1]! + tanMax * seg[k]!, prof[k]!));
      for (let k = prof.length - 2; k >= 0; k--) if (!pinned[k]) prof[k] = Math.max(prof[k + 1]! - tanMax * seg[k + 1]!, Math.min(prof[k + 1]! + tanMax * seg[k + 1]!, prof[k]!));
    }
    if (isMain) line.forEach(([x, z], k) => roadProfile.push({ d: k, x, z, h: prof[k]! }));
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const x = X(i), z = X(j);
        let bk = -1, bd = Infinity;
        for (let k = 0; k < line.length; k++) {
          const d = Math.abs(x - line[k]![0]) + Math.abs(z - line[k]![1]);
          if (d < bd) {
            bd = d;
            bk = k;
          }
        }
        if (bd > half + 12) continue;
        // the bridge spans the stream: never fill the bed (Stage 3 builds the bridge)
        if (polyDistance(x, z, STREAM).d < 4.2) continue;
        // trails join the main road without re-grading its surface
        if (!isMain && polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 1.2) continue;
        const d = Math.hypot(x - line[bk]![0], z - line[bk]![1]);
        const target = prof[bk]!;
        const idx = j * res + i;
        // flat road surface + slight crown, embankment ~1:2.5 slope to the natural ground
        const core = 1 - smoothstep(half + 0.3, half + 0.9, d);
        const emb = 1 - smoothstep(half + 0.9, half + 0.9 + Math.min(12, 1.5 + Math.abs(H[idx]! - target) * 4), d);
        const crown = isMain ? -0.03 * (d / half) ** 2 : 0;
        H[idx] = H[idx]! * (1 - Math.max(core, emb * 0.85)) + (target + crown) * Math.max(core, emb * 0.85);
      }
  };
  grade(MAIN_ROAD, MAIN_ROAD_HALF, 10, 10, true);
  for (const t of TRAILS) grade(t, TRAIL_HALF, 12, 10, false);

  // --- levelled pads for Stage 3 structures ---
  for (const [px, pz, r, f] of PADS) {
    const target = sample(px, pz);
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const d = Math.hypot(X(i) - px, X(j) - pz);
        if (d > r + f || polyDistance(X(i), X(j), STREAM).d < 4.2) continue;
        // the road surface stays as graded; only the ground beside it is levelled
        const dr = Math.min(polyDistance(X(i), X(j), MAIN_ROAD).d - MAIN_ROAD_HALF, ...TRAILS.map((t) => polyDistance(X(i), X(j), t).d - TRAIL_HALF));
        const keep = smoothstep(0.4, 2.0, dr);
        const t = (1 - smoothstep(r, r + f, d)) * keep;
        const idx = j * res + i;
        H[idx] = H[idx]! * (1 - t) + target * t;
      }
  }

  // --- Stage 3.1: mill race channel (stone walls are part of the mill model); the road stays on
  // top where it crosses (culvert), so cells under the road core + 0.5 m are not cut ---
  {
    const segLen = MILL_RACE.slice(1).map((p, k) => Math.hypot(p[0] - MILL_RACE[k]![0], p[1] - MILL_RACE[k]![1]));
    const total = segLen.reduce((a, b) => a + b, 0);
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const x = X(i), z = X(j);
        const pd = polyDistance(x, z, MILL_RACE);
        if (pd.d > RACE_HALF + 0.45) continue;
        if (polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.5) continue;
        const along = segLen.slice(0, pd.seg).reduce((a, b) => a + b, 0) + segLen[pd.seg]! * pd.t;
        const level = RACE_LEVEL.start + (RACE_LEVEL.end - RACE_LEVEL.start) * (along / total);
        const bed = level - RACE_DEPTH;
        const idx = j * res + i;
        // near-vertical cut: bed inside, a 0.45 m ramp at the wall line (covered by the stone walls)
        const w = smoothstep(RACE_HALF, RACE_HALF + 0.45, pd.d);
        H[idx] = Math.min(H[idx]!, bed * (1 - w) + H[idx]! * w);
      }
  }

  // reproducibility fingerprint
  let hsh = 2166136261;
  for (let k = 0; k < H.length; k += 7) {
    hsh ^= Math.round(H[k]! * 1000);
    hsh = Math.imul(hsh, 16777619);
  }
  return { res, cell, heights: H, roadProfile, hash: (hsh >>> 0).toString(16) };
}

/** Height / normal / slope queries for movement, collision, vegetation and buildings. */
export class TerrainQuery {
  constructor(readonly t: Terrain) {}

  inside(x: number, z: number): boolean {
    return Math.abs(x) <= MAP.half && Math.abs(z) <= MAP.half;
  }

  heightAt(x: number, z: number): number {
    const { res, cell, heights: H } = this.t;
    const fi = (Math.max(-MAP.half, Math.min(MAP.half, x)) + MAP.half) / cell;
    const fj = (Math.max(-MAP.half, Math.min(MAP.half, z)) + MAP.half) / cell;
    const i0 = Math.min(res - 2, Math.floor(fi)), j0 = Math.min(res - 2, Math.floor(fj));
    const tx = fi - i0, tz = fj - j0;
    const a = H[j0 * res + i0]!, b = H[j0 * res + i0 + 1]!, c = H[(j0 + 1) * res + i0]!, d = H[(j0 + 1) * res + i0 + 1]!;
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  normalAt(x: number, z: number): [number, number, number] {
    const e = this.t.cell;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    const l = Math.hypot(dx, 1, dz);
    return [-dx / l, 1 / l, -dz / l];
  }

  slopeDeg(x: number, z: number): number {
    return (Math.acos(Math.min(1, this.normalAt(x, z)[1])) * 180) / Math.PI;
  }

  /** Distance to the main road / trails / stream centre lines. */
  features(x: number, z: number): { road: number; trail: number; stream: number } {
    return {
      road: polyDistance(x, z, MAIN_ROAD).d,
      trail: Math.min(...TRAILS.map((t) => polyDistance(x, z, t).d)),
      stream: polyDistance(x, z, STREAM).d,
    };
  }
}

/** World regions (for vegetation density, tests and the self-test route). */
export type Region = "denseForest" | "openForest" | "clearing" | "roadside" | "rocky" | "streamReserve" | "reserved";
export function regionAt(q: TerrainQuery, x: number, z: number, seed: number = MAP.seed): Region {
  const f = q.features(x, z);
  if (f.stream < 7) return "streamReserve";
  if (PADS.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < r + 1)) return "reserved";
  if (f.road < MAIN_ROAD_HALF + 3.5 || f.trail < TRAIL_HALF + 2) return "roadside";
  const n = makeNoise(seed + 21)(x / 26, z / 26);
  const slope = q.slopeDeg(x, z);
  const rim = (Math.abs(x) ** 6 + Math.abs(z) ** 6) ** (1 / 6) > 56 + 9 * makeNoise(seed + 23)(x / 14, z / 14);
  // enclosing slopes read as dense forest with rock outcrops, not as a stone frame
  if (rim) return slope > 33 && n > 0.45 ? "rocky" : "denseForest";
  const knoll = Math.hypot(x + 45, z + 5) < 7 + 5 * makeNoise(seed + 22)(x / 6, z / 6);
  if (slope > 24 || knoll) return "rocky";
  if (Math.hypot(x + 30, z - 24) < 12 || n < 0.33) return "clearing";
  return n > 0.56 ? "denseForest" : "openForest";
}
