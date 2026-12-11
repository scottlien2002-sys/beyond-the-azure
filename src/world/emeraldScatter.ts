/**
 * Stage 2.2 — vegetation distribution for the Emerald Forest (engine-independent, deterministic).
 *
 * Dart-throwing with per-region spacing on the 150 m map: dense forest, open forest, clearings,
 * road edges, rocky ground and the stream reserve each get their own density and species mix.
 * Hard rules (unit-tested): nothing on the stone road or trails, nothing in the stream reserve or
 * on Stage 3 pads, nothing around the giant-tree site, every plant sits on the terrain surface.
 */
import { makeNoise } from "../lab/groundLayout.ts";
import { MAP, MAIN_ROAD, MAIN_ROAD_HALF, TRAILS, TRAIL_HALF, STREAM, PADS, LANDMARKS, polyDistance, regionAt, type TerrainQuery, type Region } from "./emeraldTerrain.ts";
import type { Species } from "./treeGen.ts";
import { FOREST_VIEWS, STAGE2_VIEW_IDS, alphaForBearing } from "./emeraldViews.ts";

export type PlantKind = Species | "grassTuft" | "fern" | "shrub" | "flowers";
export const TREE_VARIANTS = 2;

export interface Plant {
  kind: PlantKind;
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  variant: number;
}

const SPACING: Record<Region, number> = { denseForest: 5.2, openForest: 10, clearing: 22, roadside: 9, rocky: 12, streamReserve: 0, reserved: 0 };
const MIX: Record<Region, [Species, number][]> = {
  denseForest: [["tallConifer", 0.4], ["midConifer", 0.25], ["tallBroadleaf", 0.15], ["midBroadleaf", 0.1], ["sapling", 0.1]],
  openForest: [["tallBroadleaf", 0.35], ["midBroadleaf", 0.3], ["tallConifer", 0.15], ["midConifer", 0.1], ["sapling", 0.1]],
  clearing: [["sapling", 0.6], ["midBroadleaf", 0.4]],
  roadside: [["midBroadleaf", 0.4], ["tallBroadleaf", 0.3], ["sapling", 0.3]],
  rocky: [["midConifer", 0.6], ["tallConifer", 0.3], ["sapling", 0.1]],
  streamReserve: [],
  reserved: [],
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    s ^= s >>> 13;
    return (s >>> 0) / 4294967296;
  };
}

/** Clearance from paths, water reserve and Stage 3 sites (metres); negative = inside. */
export function clearance(x: number, z: number): number {
  const road = polyDistance(x, z, MAIN_ROAD).d - MAIN_ROAD_HALF;
  const trail = Math.min(...TRAILS.map((t) => polyDistance(x, z, t).d)) - TRAIL_HALF;
  const stream = polyDistance(x, z, STREAM).d - 5;
  const pad = Math.min(...PADS.map(([px, pz, r]) => Math.hypot(x - px, z - pz) - r));
  const tree = Math.hypot(x - LANDMARKS.giantTree.x, z - LANDMARKS.giantTree.z) - 12;
  return Math.min(road, trail, stream, pad, tree);
}

/**
 * Fixed art viewpoints (Stage 2.6) must not start inside a tree crown or a bush: the sight line from
 * each close viewpoint's target to its camera position (ArcRotate pose) is kept clear.
 */
const VIEW_SEGMENTS: [number, number, number, number][] = FOREST_VIEWS.filter((v) => v.r <= 20 && STAGE2_VIEW_IDS.includes(v.id)).map((v) => {
  const a = alphaForBearing(v.bearingDeg);
  const h = v.r * Math.sin(v.beta);
  return [v.x, v.z, v.x + Math.cos(a) * h, v.z + Math.sin(a) * h];
});
export function viewCorridorDist(x: number, z: number): number {
  let m = Infinity;
  for (const [ax, az, bx, bz] of VIEW_SEGMENTS) {
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    m = Math.min(m, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return m;
}

export function scatterTrees(q: TerrainQuery, seed: number = MAP.seed): Plant[] {
  const r = rng(seed + 101);
  const out: Plant[] = [];
  const grid = new Map<string, Plant[]>();
  const key = (x: number, z: number) => `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
  const nz = makeNoise(seed + 41);
  for (let attempt = 0; attempt < 60000; attempt++) {
    const x = (r() * 2 - 1) * (MAP.half - 1), z = (r() * 2 - 1) * (MAP.half - 1);
    const region = regionAt(q, x, z, seed);
    const sp = SPACING[region];
    if (!sp) continue;
    // canopy edge: trees may stand 3 m from the road (crowns overhang), never on it
    const c = clearance(x, z);
    if (c < (region === "roadside" ? 3 : 2.2)) continue;
    if (viewCorridorDist(x, z) < 5.5) continue;
    const local = sp * (0.8 + 0.5 * nz(x / 20, z / 20));
    let ok = true;
    for (let gx = -2; gx <= 2 && ok; gx++)
      for (let gz = -2; gz <= 2 && ok; gz++)
        for (const p of grid.get(`${Math.floor(x / 6) + gx},${Math.floor(z / 6) + gz}`) ?? []) if (Math.hypot(p.x - x, p.z - z) < local) ok = false;
    if (!ok) continue;
    const mix = MIX[region];
    let u = r(), kind: Species = mix[0]![0];
    for (const [s, w] of mix) {
      if ((u -= w) <= 0) {
        kind = s;
        break;
      }
    }
    if (q.slopeDeg(x, z) > 32) continue;
    // sink slightly so the root flare meets sloped ground (no floating trunks)
    const y = Math.min(q.heightAt(x - 0.4, z), q.heightAt(x + 0.4, z), q.heightAt(x, z - 0.4), q.heightAt(x, z + 0.4)) - 0.05;
    const p: Plant = { kind, x, y, z, rot: r() * Math.PI * 2, scale: 0.85 + r() * 0.3, variant: Math.floor(r() * TREE_VARIANTS) };
    out.push(p);
    const k = key(x, z);
    grid.set(k, [...(grid.get(k) ?? []), p]);
  }
  return out;
}

/** Grass tufts / ferns / shrubs / flowers by region (ground cover; tests check clearance and height). */
export function scatterGround(q: TerrainQuery, trees: Plant[], seed: number = MAP.seed): Plant[] {
  const r = rng(seed + 202);
  const out: Plant[] = [];
  const nz = makeNoise(seed + 43), nf = makeNoise(seed + 44);
  for (let k = 0; k < 26000; k++) {
    const x = (r() * 2 - 1) * (MAP.half - 1), z = (r() * 2 - 1) * (MAP.half - 1);
    const c = clearance(x, z);
    const region = regionAt(q, x, z, seed);
    if (region === "reserved") continue;
    if (polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.4 || polyDistance(x, z, STREAM).d < 3) continue;
    const n = nz(x / 9, z / 9);
    let kind: PlantKind | null = null;
    if (c < 0.3) {
      // only short grass may creep to the very edge of the dirt trail (not onto the stone road)
      if (polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.4 || polyDistance(x, z, STREAM).d < 3) continue;
      if (r() < 0.3) kind = "grassTuft";
    } else if (region === "denseForest") kind = r() < 0.45 ? "fern" : r() < 0.4 ? "shrub" : n > 0.5 ? "grassTuft" : null;
    else if (region === "openForest") kind = r() < 0.55 ? "grassTuft" : r() < 0.35 ? "fern" : r() < 0.3 ? "shrub" : nf(x / 7, z / 7) > 0.62 ? "flowers" : null;
    else if (region === "clearing" || region === "roadside") kind = r() < 0.7 ? "grassTuft" : nf(x / 6, z / 6) > 0.55 ? "flowers" : r() < 0.2 ? "shrub" : null;
    else if (region === "rocky") kind = r() < 0.35 ? "grassTuft" : r() < 0.25 ? "fern" : null;
    else if (region === "streamReserve") kind = r() < 0.5 ? "grassTuft" : r() < 0.3 ? "fern" : null;
    if (!kind) continue;
    if ((kind === "shrub" || kind === "fern") && viewCorridorDist(x, z) < 1.6) continue;
    if (kind !== "grassTuft" && trees.some((t) => Math.abs(t.x - x) < 0.7 && Math.abs(t.z - z) < 0.7)) continue;
    out.push({ kind, x, y: q.heightAt(x, z) - 0.02, z, rot: r() * Math.PI * 2, scale: 0.7 + r() * 0.6, variant: 0 });
  }
  return out;
}

/** Binary layout: per plant 6 float32 [kindIndex, x, y, z, rot, scale + variant * 10]. */
export const PLANT_KINDS: PlantKind[] = ["tallConifer", "midConifer", "tallBroadleaf", "midBroadleaf", "sapling", "grassTuft", "fern", "shrub", "flowers"];
export function packPlants(ps: Plant[]): Float32Array {
  const a = new Float32Array(ps.length * 6);
  ps.forEach((p, i) => a.set([PLANT_KINDS.indexOf(p.kind), p.x, p.y, p.z, p.rot, p.scale + p.variant * 10], i * 6));
  return a;
}
export function unpackPlants(a: Float32Array): Plant[] {
  const out: Plant[] = [];
  for (let i = 0; i < a.length; i += 6) {
    const sv = a[i + 5]!;
    const variant = Math.floor(sv / 10);
    out.push({ kind: PLANT_KINDS[a[i]!]!, x: a[i + 1]!, y: a[i + 2]!, z: a[i + 3]!, rot: a[i + 4]!, scale: sv - variant * 10, variant });
  }
  return out;
}

/**
 * Stage 2.3 — rocks and stumps. A placement gives the target horizontal size (metres); the runtime
 * scales the chosen scanned piece to it. Grounding: the piece's base (pivot = lowest point) is set
 * to the LOWEST terrain height under its footprint minus a sink, so no edge floats on a slope.
 */
export type RockClass = "rockL" | "rockM" | "rockS" | "stump";
export interface RockPlacement {
  cls: RockClass;
  x: number;
  y: number;
  z: number;
  rot: number;
  /** target largest horizontal extent (m) */
  size: number;
  /** picks a piece among the scanned pieces of that class */
  variant: number;
}
export const ROCK_SINK = 0.12;

/** lowest terrain height under a footprint of radius rad (centre + 2 rings of 8 samples) */
export function footprintMin(q: TerrainQuery, x: number, z: number, rad: number): number {
  let m = q.heightAt(x, z);
  for (const f of [0.5, 1])
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      m = Math.min(m, q.heightAt(x + Math.cos(a) * rad * f, z + Math.sin(a) * rad * f));
    }
  return m;
}

export function scatterRocks(q: TerrainQuery, trees: Plant[], seed: number = MAP.seed): RockPlacement[] {
  const r = rng(seed + 303);
  const out: RockPlacement[] = [];
  const free = (x: number, z: number, rad: number) => {
    if (Math.abs(x) > MAP.half - rad - 1 || Math.abs(z) > MAP.half - rad - 1) return false;
    // paths, stream reserve, Stage 3 pads and the giant-tree site stay clear (+ the rock radius)
    if (clearance(x, z) < rad + 0.6) return false;
    for (const t of trees) if (Math.abs(t.x - x) < rad + 1.2 && Math.abs(t.z - z) < rad + 1.2 && Math.hypot(t.x - x, t.z - z) < rad + 0.9) return false;
    for (const o of out) if (Math.hypot(o.x - x, o.z - z) < (o.size + rad * 2) * 0.5 + 0.15) return false;
    return true;
  };
  const place = (cls: RockClass, x: number, z: number, size: number) => {
    const rad = size * 0.5;
    if (!free(x, z, rad) || viewCorridorDist(x, z) < rad + 0.8) return false;
    const s = q.slopeDeg(x, z);
    if (s > (cls === "rockL" ? 38 : 32)) return false;
    const fm = footprintMin(q, x, z, rad);
    // too much fall across the footprint → the rock would bury its uphill side
    if (q.heightAt(x, z) - fm > size * 0.35 + 0.1) return false;
    out.push({ cls, x, y: fm - ROCK_SINK * Math.min(1.5, size), z, rot: r() * Math.PI * 2, size, variant: Math.floor(r() * 64) });
    return true;
  };
  const nz = makeNoise(seed + 47);
  // 1) rock outcrops: clusters of one large rock with mediums and smalls around it
  for (let k = 0; k < 4000 && out.filter((o) => o.cls === "rockL").length < 26; k++) {
    const x = (r() * 2 - 1) * (MAP.half - 4), z = (r() * 2 - 1) * (MAP.half - 4);
    const region = regionAt(q, x, z, seed);
    const want = region === "rocky" ? 0.5 : region === "denseForest" ? 0.05 : region === "openForest" ? 0.04 : 0;
    if (r() > want) continue;
    const big = 2.6 + r() * 2.2;
    if (!place("rockL", x, z, big)) continue;
    const n = 2 + Math.floor(r() * 3);
    for (let j = 0; j < n; j++) {
      const a = r() * Math.PI * 2, d = big * 0.55 + 0.6 + r() * 1.8;
      place("rockM", x + Math.cos(a) * d, z + Math.sin(a) * d, 0.8 + r() * 0.9);
    }
    for (let j = 0; j < 5; j++) {
      const a = r() * Math.PI * 2, d = big * 0.6 + r() * 3.5;
      place("rockS", x + Math.cos(a) * d, z + Math.sin(a) * d, 0.25 + r() * 0.35);
    }
  }
  // 2) scattered mossy rocks, small stones and stumps through the forest
  for (let k = 0; k < 9000; k++) {
    const x = (r() * 2 - 1) * (MAP.half - 2), z = (r() * 2 - 1) * (MAP.half - 2);
    const region = regionAt(q, x, z, seed);
    const n = nz(x / 14, z / 14);
    const u = r();
    if (region === "denseForest") {
      if (u < 0.012) place("stump", x, z, 0.7 + r() * 0.5);
      else if (u < 0.045 && n > 0.45) place("rockM", x, z, 0.7 + r() * 1.1);
      else if (u < 0.09) place("rockS", x, z, 0.2 + r() * 0.35);
    } else if (region === "openForest") {
      if (u < 0.008) place("stump", x, z, 0.7 + r() * 0.5);
      else if (u < 0.03 && n > 0.5) place("rockM", x, z, 0.7 + r() * 0.9);
      else if (u < 0.06) place("rockS", x, z, 0.2 + r() * 0.3);
    } else if (region === "rocky") {
      if (u < 0.12) place("rockM", x, z, 0.7 + r() * 1.2);
      else if (u < 0.3) place("rockS", x, z, 0.25 + r() * 0.4);
    } else if (region === "roadside" || region === "clearing") {
      if (u < 0.025) place("rockS", x, z, 0.2 + r() * 0.3);
      else if (u < 0.03) place("rockM", x, z, 0.6 + r() * 0.6);
    }
  }
  return out;
}

/**
 * Stage 2-R1 — wildflowers and bank / rock ferns (runtime, deterministic; the accepted ground
 * layout in emerald-plants.bin is untouched). Flower variant: 0 white, 1 yellow, 2 pale violet.
 * Placed where REF-001 shows them: stone-road and trail edges, around rocks, clearings and the
 * stream banks (outside the water reserve).
 */
export const FLOWER_SHARE = { white: 0.45, yellow: 0.4, violet: 0.15 } as const;
export function scatterFlowers(q: TerrainQuery, trees: Plant[], rocks: RockPlacement[], seed: number = MAP.seed): Plant[] {
  const r = rng(seed + 404);
  const out: Plant[] = [];
  const nf = makeNoise(seed + 45);
  const colour = () => {
    const u = r();
    return u < FLOWER_SHARE.white ? 0 : u < FLOWER_SHARE.white + FLOWER_SHARE.yellow ? 1 : 2;
  };
  const ok = (x: number, z: number) => {
    if (Math.abs(x) > MAP.half - 1.5 || Math.abs(z) > MAP.half - 1.5) return false;
    if (polyDistance(x, z, MAIN_ROAD).d < MAIN_ROAD_HALF + 0.35) return false;
    for (const t of TRAILS) if (polyDistance(x, z, t).d < TRAIL_HALF + 0.25) return false;
    if (polyDistance(x, z, STREAM).d < 3.4) return false; // water + wet bed (Stage 3.1)
    // Stage 3 building / bridge footprints stay clear (spawn and giant-tree pads may bloom)
    if (PADS.slice(0, 4).some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr)) return false;
    if (q.slopeDeg(x, z) > 30) return false;
    if (trees.some((t) => Math.abs(t.x - x) < 0.6 && Math.abs(t.z - z) < 0.6)) return false;
    if (rocks.some((k) => Math.hypot(k.x - x, k.z - z) < k.size * 0.5 + 0.1)) return false;
    return viewCorridorDist(x, z) >= 1.2;
  };
  const push = (kind: PlantKind, x: number, z: number, variant: number) => {
    if (!ok(x, z)) return;
    out.push({ kind, x, y: q.heightAt(x, z) - 0.02, z, rot: r() * Math.PI * 2, scale: 0.75 + r() * 0.5, variant });
  };
  // 1) road / trail edges: patches every few metres (both sides)
  for (const path of [MAIN_ROAD, ...TRAILS]) {
    const half = path === MAIN_ROAD ? MAIN_ROAD_HALF : TRAIL_HALF;
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i]!, [bx, bz] = path[i + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let d = 0; d < len; d += 1.6) {
        if (nf((ax + (bx - ax) * (d / len)) / 8, (az + (bz - az) * (d / len)) / 8) < 0.42) continue;
        const side = r() < 0.5 ? -1 : 1;
        const off = half + 0.5 + r() * 2.2;
        const c = colour();
        const cx = ax + (bx - ax) * (d / len) + nx * side * off, cz = az + (bz - az) * (d / len) + nz * side * off;
        for (let k = 0; k < 2 + Math.floor(r() * 3); k++) push("flowers", cx + (r() - 0.5) * 1.6, cz + (r() - 0.5) * 1.6, c);
      }
    }
  }
  // 2) around rocks: flowers and ferns tucked against the stone
  for (const k of rocks) {
    if (k.cls === "rockS" && r() > 0.3) continue;
    const n = k.cls === "rockL" ? 5 : 2;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, d = k.size * 0.5 + 0.25 + r() * 0.8;
      push(r() < 0.45 ? "fern" : "flowers", k.x + Math.cos(a) * d, k.z + Math.sin(a) * d, colour());
    }
  }
  // 3) stream banks: ferns with some flowers, 3.5–7 m from the centre line
  for (let i = 0; i < STREAM.length - 1; i++) {
    const [ax, az] = STREAM[i]!, [bx, bz] = STREAM[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const nx = -(bz - az) / len, nz = (bx - ax) / len;
    for (let d = 0; d < len; d += 1.1) {
      const side = r() < 0.5 ? -1 : 1;
      const off = 3.6 + r() * 3.4;
      const x = ax + (bx - ax) * (d / len) + nx * side * off, z = az + (bz - az) * (d / len) + nz * side * off;
      push(r() < 0.6 ? "fern" : "flowers", x, z, colour());
    }
  }
  // 4) clearings and open forest: loose drifts
  for (let k = 0; k < 2600; k++) {
    const x = (r() * 2 - 1) * (MAP.half - 2), z = (r() * 2 - 1) * (MAP.half - 2);
    const region = regionAt(q, x, z, seed);
    if (region !== "clearing" && region !== "openForest") continue;
    if (nf(x / 10, z / 10) < 0.55) continue;
    const c = colour();
    for (let i = 0; i < 3; i++) push("flowers", x + (r() - 0.5) * 2, z + (r() - 0.5) * 2, c);
  }
  return out;
}
