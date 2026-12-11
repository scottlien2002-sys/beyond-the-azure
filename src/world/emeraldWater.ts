/**
 * Stage 3.1 — stream, mill race and small waterfall (pure, engine-independent).
 *
 * Water level along the stream follows the carved bed in "step-pool" reaches: inside a reach the
 * surface falls at half the bed slope (pools deepen downstream), then drops at a rock lip.
 *   - rapids: s 0–20 m (the steep reach under the north cliff), thin fast water over the bed
 *   - drops at s ≈ 31 m (near (28, 30)), 64 m (just below the stone bridge, REF-001 cascade) and
 *     106 m (south reach)
 * Everything a character, the mill wheel or the renderer needs comes from here:
 *   waterAt(x, z) → surface height, depth, flow direction / speed, foam
 *   buildStreamMesh / buildRaceMesh / buildFallMesh → vertex data with per-vertex water attributes
 */
import { STREAM, MILL_RACE, RACE_HALF, RACE_LEVEL, MAIN_ROAD, MAIN_ROAD_HALF, resample, polyDistance, type TerrainQuery, type P2 } from "./emeraldTerrain.ts";

export const RAPIDS_END = 20;
/** drop lips (x, z): near (28, 30) (WORLD_LAYOUT), just below the stone bridge (REF-001 cascade under
 * the arch) and in the south reach; converted to stations on the resampled centre line */
export const DROP_POINTS: readonly P2[] = [[28.1, 30], [28.7, 1.0], [24.2, -39]];
export let DROPS: number[] = [];
export const REACH_DEPTH = 0.3;
export const RAPIDS_DEPTH = 0.14;
/** fraction of the bed slope kept by the water surface inside a reach */
export const SURFACE_SLOPE = 0.5;

export interface WaterSample {
  y: number;
  depth: number;
  /** unit flow direction (x, z) and speed (m/s) */
  flow: [number, number];
  speed: number;
  foam: number;
  body: "stream" | "race";
}

export interface StreamProfile {
  pts: [number, number][];
  s: number[];
  tan: [number, number][];
  bed: number[];
  level: number[];
  halfL: number[];
  halfR: number[];
  speed: number[];
  foam: number[];
  length: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** planned drop height at the end of a reach a → b (m) */
export function dropHeight(bedA: number, bedB: number, d0: number): number {
  const delta = bedA - bedB;
  return Math.max(0, Math.min(Math.max(0.32, 0.55 * delta), 0.9, delta + d0 - REACH_DEPTH - 0.02));
}

/** water level at station s (step-pool reaches: linear surface between the lips, a planned drop at
 * each lip, never below bed + 0.12) */
export function levelAt(s: number, bedAtS: (s: number) => number, length: number, drops: readonly number[] = DROPS): number {
  if (s < RAPIDS_END) return bedAtS(s) + RAPIDS_DEPTH;
  const ds = drops.filter((d) => d < length && d > RAPIDS_END);
  const starts = [RAPIDS_END, ...ds];
  let i = 0;
  for (let k = 0; k < starts.length; k++) if (s >= starts[k]!) i = k;
  const a = starts[i]!, b = i + 1 < starts.length ? starts[i + 1]! : length;
  const d0 = i === 0 ? RAPIDS_DEPTH : REACH_DEPTH;
  const wa = bedAtS(a) + d0;
  const wb = i + 1 < starts.length ? bedAtS(b) + REACH_DEPTH + dropHeight(bedAtS(a), bedAtS(b), d0) : bedAtS(b) + REACH_DEPTH;
  const lin = wa + (Math.min(wa, wb) - wa) * ((s - a) / Math.max(1e-6, b - a));
  return Math.max(lin, bedAtS(s) + 0.12);
}

export function streamProfile(q: TerrainQuery): StreamProfile {
  const pts = resample(STREAM, 1);
  const s: number[] = [0];
  for (let k = 1; k < pts.length; k++) s.push(s[k - 1]! + Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]));
  const tan = pts.map((p, k) => {
    const a = pts[Math.max(0, k - 1)]!, b = pts[Math.min(pts.length - 1, k + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as [number, number];
  });
  // bed = lowest ground across the channel, never rising downstream
  const bed = pts.map(([x, z], k) => {
    const [tx, tz] = tan[k]!;
    let m = Infinity;
    for (let o = -1.5; o <= 1.5; o += 0.5) m = Math.min(m, q.heightAt(x - tz * o, z + tx * o));
    return m;
  });
  for (let k = 1; k < bed.length; k++) bed[k] = Math.min(bed[k]!, bed[k - 1]!);
  const length = s.at(-1)!;
  DROPS = DROP_POINTS.map(([x, z]) => {
    let best = 0, bd = Infinity;
    pts.forEach(([px, pz], k) => {
      const d = Math.hypot(px - x, pz - z);
      if (d < bd) {
        bd = d;
        best = s[k]!;
      }
    });
    return Math.round(best * 4) / 4;
  });
  const bedAtS = (ss: number) => {
    // stations are not 1 m apart (resample splits each segment evenly): binary search
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid]! <= ss) lo = mid;
      else hi = mid;
    }
    const t = clamp((ss - s[lo]!) / (s[hi]! - s[lo]! || 1), 0, 1);
    return bed[lo]! + (bed[hi]! - bed[lo]!) * t;
  };
  const level = s.map((ss) => levelAt(ss, bedAtS, length));
  // banks: first point across where the ground rises above the water
  const halfL: number[] = [], halfR: number[] = [];
  pts.forEach(([x, z], k) => {
    const [tx, tz] = tan[k]!;
    const w = level[k]!;
    const march = (sign: number) => {
      for (let o = 0.2; o <= 8; o += 0.2) if (q.heightAt(x - tz * o * sign, z + tx * o * sign) > w) return o;
      return 8;
    };
    halfL.push(clamp(march(1), 0.6, 8));
    halfR.push(clamp(march(-1), 0.6, 8));
  });
  const speed = s.map((ss, k) => {
    if (ss < RAPIDS_END) return 1.5;
    const depth = level[k]! - bed[k]!;
    let v = 0.3 + 0.5 * clamp(1 - depth, 0, 1);
    for (const d of DROPS) if (ss > d && ss < d + 6) v += 0.8 * (1 - (ss - d) / 6);
    return v;
  });
  const foam = s.map((ss) => {
    if (ss < RAPIDS_END) return 0.75;
    let f = 0;
    for (const d of DROPS) {
      if (ss >= d - 1 && ss < d) f = Math.max(f, 0.5 * (ss - (d - 1)));
      if (ss >= d && ss < d + 7) f = Math.max(f, Math.exp(-(ss - d) / 2.2));
    }
    return f;
  });
  return { pts, s, tan, bed, level, halfL, halfR, speed, foam, length };
}

const raceLen = (() => {
  let l = 0;
  for (let k = 1; k < MILL_RACE.length; k++) l += Math.hypot(MILL_RACE[k]![0] - MILL_RACE[k - 1]![0], MILL_RACE[k]![1] - MILL_RACE[k - 1]![1]);
  return l;
})();
function raceAlong(pd: { seg: number; t: number }): number {
  let a = 0;
  for (let k = 0; k < pd.seg; k++) a += Math.hypot(MILL_RACE[k + 1]![0] - MILL_RACE[k]![0], MILL_RACE[k + 1]![1] - MILL_RACE[k]![1]);
  return a + Math.hypot(MILL_RACE[pd.seg + 1]![0] - MILL_RACE[pd.seg]![0], MILL_RACE[pd.seg + 1]![1] - MILL_RACE[pd.seg]![1]) * pd.t;
}
export const raceLevelAt = (along: number) => RACE_LEVEL.start + (RACE_LEVEL.end - RACE_LEVEL.start) * clamp(along / raceLen, 0, 1);
export const RACE_SPEED = 0.9;

/** Water query for characters, the mill wheel and effects. null = dry ground. */
export class WaterQuery {
  readonly p: StreamProfile;
  constructor(readonly q: TerrainQuery) {
    this.p = streamProfile(q);
  }

  /** station interpolation (s in metres) */
  private at(k: number, t: number) {
    const P = this.p, k1 = Math.min(P.pts.length - 1, k + 1);
    const L = (a: number[]) => a[k]! + (a[k1]! - a[k]!) * t;
    return { level: L(P.level), bed: L(P.bed), halfL: L(P.halfL), halfR: L(P.halfR), speed: L(P.speed), foam: L(P.foam), tan: P.tan[k]! };
  }

  waterAt(x: number, z: number): WaterSample | null {
    const h = this.q.heightAt(x, z);
    // mill race (the road crossing is a culvert: water continues underneath)
    const pr = polyDistance(x, z, MILL_RACE);
    if (pr.d <= RACE_HALF) {
      const y = raceLevelAt(raceAlong(pr));
      if (h < y) {
        const [ax, az] = MILL_RACE[pr.seg]!, [bx, bz] = MILL_RACE[pr.seg + 1]!;
        const l = Math.hypot(bx - ax, bz - az);
        return { y, depth: y - h, flow: [(bx - ax) / l, (bz - az) / l], speed: RACE_SPEED, foam: 0, body: "race" };
      }
    }
    const pd = polyDistance(x, z, this.p.pts);
    if (pd.d > 8.5) return null;
    const w = this.at(pd.seg, pd.t);
    const [tx, tz] = w.tan;
    const [ax, az] = this.p.pts[pd.seg]!;
    // signed lateral offset (+ = left of the flow)
    const lat = -(x - ax) * tz + (z - az) * tx;
    if (lat > w.halfL + 0.05 || -lat > w.halfR + 0.05) return null;
    if (h >= w.level) return null;
    return { y: w.level, depth: w.level - h, flow: [tx, tz], speed: w.speed, foam: w.foam, body: "stream" };
  }

  /** surface height or null (dry) */
  surfaceY(x: number, z: number): number | null {
    return this.waterAt(x, z)?.y ?? null;
  }

  /** drop heights at the step lips (m) */
  drops(): { s: number; x: number; z: number; height: number }[] {
    return DROPS.filter((d) => d < this.p.length).map((d) => {
      const k = this.p.s.findIndex((ss) => ss > d);
      const up = this.p.level[Math.max(0, k - 2)]!, down = this.p.level[Math.min(this.p.level.length - 1, k)]!;
      return { s: d, x: this.p.pts[k - 1]![0], z: this.p.pts[k - 1]![1], height: up - down };
    });
  }
}

export interface WaterMesh {
  positions: number[];
  normals: number[];
  indices: number[];
  /** per vertex: depth, foam, flowX, flowZ */
  water: number[];
  /** per vertex: along (m), across (m), speed (m/s), fall (0 / 1) */
  waterUV: number[];
}

const emptyMesh = (): WaterMesh => ({ positions: [], normals: [], indices: [], water: [], waterUV: [] });

/** Stream surface ribbon: rows every metre plus tight rows around each drop lip (steep chute). */
export function buildStreamMesh(w: WaterQuery, cols = 7): WaterMesh {
  const P = w.p, q = w.q;
  const m = emptyMesh();
  const rows: number[] = [];
  for (let s = 0; s <= P.length; s += 1) rows.push(s);
  for (const d of DROPS) if (d < P.length) rows.push(d - 0.12, d + 0.12);
  rows.sort((a, b) => a - b);
  const stationOf = (s: number) => {
    let k = 0;
    while (k < P.s.length - 2 && P.s[k + 1]! <= s) k++;
    return { k, t: clamp((s - P.s[k]!) / (P.s[k + 1]! - P.s[k]! || 1), 0, 1) };
  };
  const bedAtS = (s: number) => {
    const { k, t } = stationOf(s);
    return P.bed[k]! + (P.bed[k + 1]! - P.bed[k]!) * t;
  };
  for (const s of rows) {
    const { k, t } = stationOf(s);
    const lerp = (a: number[]) => a[k]! + (a[k + 1]! - a[k]!) * t;
    const x0 = P.pts[k]![0] + (P.pts[k + 1]![0] - P.pts[k]![0]) * t;
    const z0 = P.pts[k]![1] + (P.pts[k + 1]![1] - P.pts[k]![1]) * t;
    const [tx, tz] = P.tan[k]!;
    const y = levelAt(s, bedAtS, P.length);
    // overlap 0.7 m into the banks: hidden by the terrain, no gap at the waterline
    const hl = lerp(P.halfL) + 0.7, hr = lerp(P.halfR) + 0.7;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const lat = -hr + (hl + hr) * u;
      const x = x0 - tz * lat, z = z0 + tx * lat;
      const depth = Math.max(0, y - q.heightAt(x, z));
      m.positions.push(x, y, z);
      m.normals.push(0, 1, 0);
      m.water.push(depth, lerp(P.foam), tx, tz);
      m.waterUV.push(s, lat, lerp(P.speed), 0);
    }
  }
  for (let r = 0; r < rows.length - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      // front faces point up (Babylon winding: (p1−p2)×(p3−p2) up)
      m.indices.push(a, d, b, b, d, e);
    }
  return m;
}

/** Mill race: narrow straight channel; under the road it continues (hidden by the culvert). */
export function buildRaceMesh(w: WaterQuery): WaterMesh {
  const m = emptyMesh();
  const pts = resample(MILL_RACE, 0.5);
  let along = 0;
  pts.forEach(([x, z], k) => {
    if (k) along += Math.hypot(x - pts[k - 1]![0], z - pts[k - 1]![1]);
    const a = pts[Math.max(0, k - 1)]!, b = pts[Math.min(pts.length - 1, k + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
    const y = raceLevelAt(along);
    for (const lat of [-RACE_HALF - 0.3, 0, RACE_HALF + 0.3]) {
      const px = x - tz * lat, pz = z + tx * lat;
      const depth = Math.max(0, y - w.q.heightAt(px, pz));
      m.positions.push(px, y, pz);
      m.normals.push(0, 1, 0);
      m.water.push(Math.min(depth, 0.5), 0.05, tx, tz);
      m.waterUV.push(along, lat, RACE_SPEED, 0);
    }
  });
  for (let r = 0; r < pts.length - 1; r++)
    for (let c = 0; c < 2; c++) {
      const a = r * 3 + c, b = a + 1, d = a + 3, e = d + 1;
      m.indices.push(a, d, b, b, d, e);
    }
  return m;
}

/** Small waterfall over the north cliff into the stream head (vertical curtain, foam). */
export const FALL = { x: 32, zTop: 72.0, zFoot: 65.4, width: 3.2 } as const;
export function buildFallMesh(w: WaterQuery): WaterMesh {
  // a cascading fall over the north cliff face: the curtain follows the rock 0.14 m above it
  const m = emptyMesh();
  const rows = 14, cols = 5;
  let along = 0, prev: [number, number] | null = null;
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const z = FALL.zTop - (FALL.zTop - FALL.zFoot) * t;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      // narrower at the lip, spreading towards the pool
      const half = FALL.width * (0.32 + 0.18 * t);
      const x = FALL.x - half + 2 * half * u + Math.sin(u * 9 + t * 4) * 0.1;
      const y = Math.max(w.q.heightAt(x, z) + 0.14, w.p.level[0]!);
      if (c === 2) {
        if (prev) along += Math.hypot(z - prev[0], y - prev[1]);
        prev = [z, y];
      }
      m.positions.push(x, y, z);
      m.normals.push(0, 0.6, 0.8);
      m.water.push(1, 1, 0, -1);
      m.waterUV.push(0, (u - 0.5) * 2 * half, 3.0, 1);
    }
    for (let c = 0; c < cols; c++) m.waterUV[(r * cols + c) * 4] = along;
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      m.indices.push(a, d, b, b, d, e);
    }
  return m;
}

/** Splash emitters (position, strength) for the particle systems: drop lips, fall foot. */
export function splashPoints(w: WaterQuery): { x: number; y: number; z: number; strength: number; kind: "drop" | "fall" }[] {
  const out: { x: number; y: number; z: number; strength: number; kind: "drop" | "fall" }[] = w.drops().map((d) => {
    const k = Math.min(w.p.pts.length - 1, w.p.s.findIndex((ss) => ss > d.s) + 1);
    return { x: w.p.pts[k]![0], y: w.p.level[k]!, z: w.p.pts[k]![1], strength: clamp(d.height / 0.8, 0.4, 1), kind: "drop" };
  });
  out.push({ x: FALL.x, y: w.p.level[0]!, z: FALL.zFoot - 0.6, strength: 1, kind: "fall" });
  return out;
}

/** is (x, z) under the stone road where the race passes in its culvert */
export const raceUnderRoad = (x: number, z: number) => polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.5 && polyDistance(x, z, MILL_RACE).d < RACE_HALF + 0.5;
export type { P2 };
