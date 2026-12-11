/**
 * Stage 3.5 — environment details (pure): rope fences along the stream's west bank and at the bridge
 * heads, banner poles with hanging cloth, light-shaft placements, bank / lip rocks for the stream.
 */
import { MeshKit, rng, type V3 } from "./meshKit.ts";
import { STREAM, MAIN_ROAD, MAIN_ROAD_HALF, polyDistance, resample, type TerrainQuery } from "./emeraldTerrain.ts";
import type { WaterQuery } from "./emeraldWater.ts";
import type { BridgeFrame } from "./bridgeGeom.ts";
import { BRIDGE } from "./bridgeGeom.ts";
import { footprintMin, ROCK_SINK, type RockPlacement } from "./emeraldScatter.ts";

/** fence runs (world xz polylines): west bank south of the bridge (WORLD_LAYOUT §2-10) and the bridge heads */
export function fenceRuns(w: WaterQuery, f: BridgeFrame): [number, number][][] {
  const bank: [number, number][] = [];
  for (let k = 0; k < w.p.pts.length; k++) {
    const [x, z] = w.p.pts[k]!;
    if (z > -12 || z < -33) continue;
    const [tx, tz] = w.p.tan[k]!;
    // west bank = right of the southward flow; stand 1.4 m back from the waterline
    const off = w.p.halfR[k]! + 1.4;
    bank.push([x + tz * off, z - tx * off]);
  }
  const heads: [number, number][][] = [];
  for (const su of [-1, 1])
    for (const sv of [-1, 1]) {
      const u0 = su * (BRIDGE.halfLen + 0.4), u1 = su * (BRIDGE.halfLen + 3.2);
      const v = sv * (BRIDGE.halfWidth + 0.25);
      const P = (u: number, vv: number): [number, number] => [f.cx + f.ux * u + f.vx * vv, f.cz + f.uz * u + f.vz * vv];
      heads.push([P(u0, v), P(u1, v + sv * 0.8)]);
    }
  return [resample(bank, 2.2), ...heads];
}

/** posts + sagging rope (catenary approximation) along each run */
export function buildFences(q: TerrainQuery, runs: [number, number][][], lod: 0 | 1 = 0): { wood: MeshKit; rope: MeshKit; posts: V3[] } {
  const wood = new MeshKit(0.6), rope = new MeshKit(0.4);
  const r = rng(808);
  const posts: V3[] = [];
  for (const run of runs) {
    // posts every ~2.2 m along the run
    const pts: [number, number][] = [];
    for (let i = 0; i < run.length - 1; i++) {
      const [ax, az] = run[i]!, [bx, bz] = run[i + 1]!;
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(L / 2.2));
      for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
    }
    pts.push(run.at(-1)!);
    const tops: V3[] = [];
    for (const [x, z] of pts) {
      if (polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.3) continue;
      const g = q.heightAt(x, z);
      const h = 0.95 + r() * 0.15;
      const lean: V3 = [(r() - 0.5) * 0.08, 0, (r() - 0.5) * 0.08];
      const top: V3 = [x + lean[0], g + h, z + lean[2]];
      wood.cylinder([x, g - 0.3, z], top, 0.085, 0.075, lod === 0 ? 6 : 4, [0.5 + r() * 0.08, 0.42, 0.33]);
      posts.push([x, g, z]);
      tops.push([top[0], top[1] - 0.18, top[2]]);
    }
    for (let i = 0; i < tops.length - 1; i++) {
      const a = tops[i]!, b = tops[i + 1]!;
      const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (span > 3.5) continue;
      const segs = lod === 0 ? 5 : 2;
      const sag = 0.08 * span;
      let prev = a;
      for (let k = 1; k <= segs; k++) {
        const t = k / segs;
        const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
        rope.cylinder(prev, p, 0.028, 0.028, lod === 0 ? 5 : 3, [0.72, 0.62, 0.46], false);
        prev = p;
      }
    }
  }
  return { wood, rope, posts };
}

/** banner poles at the bridge heads and the mill (xz, facing yaw) */
export function bannerSites(f: BridgeFrame): { x: number; z: number; yaw: number }[] {
  const yaw = -Math.atan2(f.uz, f.ux);
  const P = (u: number, v: number) => ({ x: f.cx + f.ux * u + f.vx * v, z: f.cz + f.uz * u + f.vz * v, yaw });
  return [P(-(BRIDGE.halfLen + 1.4), -(BRIDGE.halfWidth + 1.2)), P(BRIDGE.halfLen + 1.4, BRIDGE.halfWidth + 1.2), { x: 20.6, z: -11.6, yaw: 0.4 }];
}

/** banner cloth grid hanging from a crossbar: per-vertex wind weight (0 at the bar → 1 at the hem) */
export function buildBanner(width = 0.8, length = 1.8, cols = 4, rows = 8): { positions: number[]; normals: number[]; uvs: number[]; wind: number[]; indices: number[] } {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], wind: number[] = [], indices: number[] = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      const u = c / cols, v = r / rows;
      // swallow-tail hem: the middle column is shorter
      const hem = r === rows ? 1 - 0.18 * (1 - Math.abs(u - 0.5) * 2) : 1;
      positions.push((u - 0.5) * width, -v * length * hem, 0);
      normals.push(0, 0, -1);
      uvs.push(u, 1 - v * hem);
      wind.push(v, 0.3 + u * 0.2, v * 0.8, 0);
    }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  return { positions, normals, uvs, wind, indices };
}

/** light shafts: canopy gaps along the road and around the giant-tree clearing (xz, height) */
export const SHAFT_SITES: readonly [number, number][] = [[2, -27], [16, -15], [-24, -38], [-36, 14], [-24, 30], [40, 9], [-47, -20]];

/** Stage 3.5 bank rocks: mossy stones along the stream's waterline and a few lip stones in the water */
export function scatterBankRocks(q: TerrainQuery, w: WaterQuery, f: BridgeFrame, seed = 909): RockPlacement[] {
  const r = rng(seed);
  const out: RockPlacement[] = [];
  const stream = w.p;
  const clearOfBridge = (x: number, z: number) => Math.abs((x - f.cx) * f.ux + (z - f.cz) * f.uz) > BRIDGE.halfLen + 0.8 || Math.abs((x - f.cx) * f.vx + (z - f.cz) * f.vz) > BRIDGE.halfWidth + 1.2;
  for (let k = 6; k < stream.pts.length - 2; k += 2) {
    const [x, z] = stream.pts[k]!;
    const [tx, tz] = stream.tan[k]!;
    for (const side of [-1, 1]) {
      if (r() > 0.55) continue;
      const half = side > 0 ? stream.halfL[k]! : stream.halfR[k]!;
      const off = half + (r() - 0.35) * 0.9;
      const px = x - tz * off * side, pz = z + tx * off * side;
      if (!clearOfBridge(px, pz) || polyDistance(px, pz, MAIN_ROAD).d < MAIN_ROAD_HALF + 1) continue;
      const size = r() < 0.25 ? 1.0 + r() * 0.9 : 0.35 + r() * 0.5;
      const rad = size * 0.5;
      if (out.some((o) => Math.hypot(o.x - px, o.z - pz) < (o.size + size) * 0.5 + 0.2)) continue;
      out.push({ cls: size > 0.9 ? "rockM" : "rockS", x: px, y: footprintMin(q, px, pz, rad) - ROCK_SINK * Math.min(1.5, size), z: pz, rot: r() * Math.PI * 2, size, variant: Math.floor(r() * 64) });
    }
  }
  // lip stones across each drop (the water spills between them)
  for (const d of w.drops()) {
    const k = stream.s.findIndex((s) => s >= d.s);
    const [x, z] = stream.pts[k]!;
    const [tx, tz] = stream.tan[k]!;
    for (const lat of [-1.6, -0.5, 0.7, 1.7]) {
      const px = x - tz * lat, pz = z + tx * lat;
      if (!clearOfBridge(px, pz)) continue;
      const size = 0.55 + r() * 0.35;
      out.push({ cls: "rockS", x: px, y: footprintMin(q, px, pz, size * 0.5) - 0.05, z: pz, rot: r() * Math.PI * 2, size, variant: Math.floor(r() * 64) });
    }
  }
  return out;
}

export { STREAM };
