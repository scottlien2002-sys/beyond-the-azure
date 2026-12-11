/**
 * Stage 3.4 — distant castle on its crag and the great waterfall (pure geometry, far-view only).
 * Outside the 150 × 150 m playable map (bearing 45°, 1.5 km): no textures, vertex colour only,
 * a few thousand triangles, never collides. The crag is a rocky massif with a south-west cliff facing
 * the forest; the castle stands on its plateau (white-grey stone, slate-blue spires); the waterfall
 * leaves the plateau lip beside the castle and drops ~120 m down the cliff into the valley.
 */
import { MeshKit, rng, type V3, type RGB } from "./meshKit.ts";
import { LANDMARKS } from "./emeraldTerrain.ts";
import { landscapeHeight } from "./emeraldLandscape.ts";

const bearing = (LANDMARKS.castleBearingDeg * Math.PI) / 180;
export const CASTLE_SITE = {
  x: Math.sin(bearing) * LANDMARKS.castleDistanceM,
  z: Math.cos(bearing) * LANDMARKS.castleDistanceM,
  plateau: 225,
  radius: 150,
} as const;
/** unit vector from the castle site towards the forest (the cliff face) */
export const TO_FOREST: [number, number] = [-Math.sin(bearing), -Math.cos(bearing)];

export const CASTLE_SCALE = 1.5;
const STONE: RGB = [0.86, 0.85, 0.82];
const ROOF: RGB = [0.33, 0.38, 0.48];
const ROCK: RGB = [0.36, 0.35, 0.32];
const ROCK_DARK: RGB = [0.25, 0.25, 0.24];
const GRASS: RGB = [0.24, 0.32, 0.16];

/** crag height at a polar offset from the site (r metres, angle a from +X) */
export function cragHeight(r: number, a: number): number {
  const n = rng(Math.floor(a * 1000) + 17)();
  const lip = CASTLE_SITE.radius * (0.92 + 0.12 * Math.sin(a * 5) + 0.05 * n);
  const base = landscapeHeight(CASTLE_SITE.x + Math.cos(a) * r, CASTLE_SITE.z + Math.sin(a) * r);
  if (r <= lip) return CASTLE_SITE.plateau + 6 * Math.sin(a * 3) * (r / lip) - 0.0004 * r * r * 0.2;
  // cliff: near-vertical for 35 m, then a talus slope down to the landscape
  const t = (r - lip) / 38;
  const cliff = CASTLE_SITE.plateau - (CASTLE_SITE.plateau - base) * Math.min(1, t ** 0.6);
  return Math.max(base - 4, cliff);
}

export function buildCrag(angles = 48, rings = 16): MeshKit {
  const k = new MeshKit(10);
  const R = (i: number) => (CASTLE_SITE.radius + 140) * (i / rings) ** 0.8;
  const P = (i: number, j: number): V3 => {
    const a = (j / angles) * Math.PI * 2, r = R(i);
    // gentle jitter only (strong jitter on the cliff read as crystal spikes from the forest)
    const jitter = i > 0 && i < rings ? (rng(i * 97 + j)() - 0.5) * 3 : 0;
    return [CASTLE_SITE.x + Math.cos(a) * (r + jitter), cragHeight(r, a) + (i > 0 && i < rings ? (rng(i * 131 + j)() - 0.5) * 2 : 0), CASTLE_SITE.z + Math.sin(a) * (r + jitter)];
  };
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < angles; j++) {
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
      // colour: grassy plateau, grey cliff with darker streaks
      const steep = Math.abs(a[1] - d[1]) / Math.max(1, R(i + 1) - R(i));
      const col: RGB = steep > 1.2 ? (rng(i * 7 + j)() < 0.35 ? ROCK_DARK : ROCK) : steep > 0.5 ? [0.3, 0.33, 0.25] : GRASS;
      // seen from above / outside: ring i inner → i+1 outer, angle increasing counter-clockwise
      k.quad(a, b, c, d, col);
    }
  return k;
}

/** a round tower with a conical spire (or crenellated top) */
function tower(k: MeshKit, x: number, z: number, y0: number, r: number, h: number, spire: number, seg: number, rnd: () => number): void {
  const t = 1 + (rnd() - 0.5) * 0.06;
  const col: RGB = [STONE[0] * t, STONE[1] * t, STONE[2] * t];
  k.cylinder([x, y0, z], [x, y0 + h, z], r, r * 0.97, seg, col, false);
  // corbelled parapet ring
  k.cylinder([x, y0 + h - 0.5, z], [x, y0 + h + 1.2, z], r * 1.12, r * 1.12, seg, col, true);
  if (spire > 0) k.cylinder([x, y0 + h + 1.2, z], [x, y0 + h + 1.2 + spire, z], r * 1.08, 0, seg, ROOF, true);
  // a few dark window slits
  for (let w = 0; w < 3; w++) {
    const a = rnd() * Math.PI * 2, wy = y0 + h * (0.45 + 0.15 * w);
    k.box(x + Math.cos(a) * (r + 0.02), wy, z + Math.sin(a) * (r + 0.02), 0.25, 1.1, 0.6, -a, [0.12, 0.12, 0.14]);
  }
}

export function buildCastle(lod: 0 | 1 = 0): MeshKit {
  const k = new MeshKit(5);
  const rnd = rng(1066);
  const seg = lod === 0 ? 14 : 8;
  const cx = CASTLE_SITE.x - TO_FOREST[0] * 30, cz = CASTLE_SITE.z - TO_FOREST[1] * 30;
  const y0 = CASTLE_SITE.plateau - 2;
  // local frame: f = towards the forest (front), s = sideways
  const f = TO_FOREST, s: [number, number] = [-f[1], f[0]];
  const L = (fx: number, sx: number): [number, number] => [cx + f[0] * fx + s[0] * sx, cz + f[1] * fx + s[1] * sx];
  const yaw = -Math.atan2(s[1], s[0]);
  // curtain wall ring (polygon of wall segments with a crenellated top)
  const ring: [number, number][] = [[48, -52], [55, 0], [48, 50], [5, 62], [-40, 45], [-52, -5], [-35, -55], [5, -64]];
  for (let i = 0; i < ring.length; i++) {
    const [af, as] = ring[i]!, [bf, bs] = ring[(i + 1) % ring.length]!;
    const [ax, az] = L(af, as), [bx, bz] = L(bf, bs);
    const len = Math.hypot(bx - ax, bz - az);
    const wyaw = -Math.atan2(bz - az, bx - ax);
    k.box((ax + bx) / 2, y0 + 7, (az + bz) / 2, len / 2, 9, 1.6, wyaw, STONE);
    // crenellations
    const n = Math.floor(len / 3.2);
    if (lod === 0) for (let c = 0; c < n; c++) {
      const t = (c + 0.5) / n;
      k.box(ax + (bx - ax) * t, y0 + 16.8, az + (bz - az) * t, 0.8, 0.9, 1.7, wyaw, STONE);
    }
    tower(k, ax, az, y0 - 2, 5.5 + rnd() * 1.5, 22 + rnd() * 8, i % 2 === 0 ? 9 + rnd() * 5 : 0, seg, rnd);
  }
  // gatehouse facing the forest
  const [gx, gz] = L(55, 0);
  k.box(gx, y0 + 10, gz, 9, 12, 6, yaw + Math.PI / 2, STONE);
  k.box(gx + f[0] * 6.05, y0 + 4, gz + f[1] * 6.05, 3.2, 5, 0.1, yaw + Math.PI / 2, [0.1, 0.1, 0.12]);
  for (const d of [-1, 1]) {
    const [tx, tz] = L(57, d * 10);
    tower(k, tx, tz, y0, 4.5, 26, 12, seg, rnd);
  }
  // palace / keep block with roofs and the main spired towers (the silhouette in REF-001)
  const [kx, kz] = L(5, 0);
  k.box(kx, y0 + 18, kz, 30, 20, 16, yaw, STONE);
  // steep gabled roof (ridge along the side axis) over the palace block
  {
    const top = y0 + 38, ridge = y0 + 56;
    const P = (fx: number, sx: number, y: number): V3 => {
      const [x, z] = [kx + f[0] * fx + s[0] * sx, kz + f[1] * fx + s[1] * sx];
      return [x, y, z];
    };
    const hw = 31, hd = 17;
    // front slope faces +f, back slope −f, gables ±s (winding checked in tests)
    k.quad(P(hd, -hw, top), P(hd, hw, top), P(0, hw, ridge), P(0, -hw, ridge), ROOF);
    k.quad(P(-hd, hw, top), P(-hd, -hw, top), P(0, -hw, ridge), P(0, hw, ridge), ROOF);
    k.tri(P(hd, hw, top), P(-hd, hw, top), P(0, hw, ridge), STONE);
    k.tri(P(-hd, -hw, top), P(hd, -hw, top), P(0, -hw, ridge), STONE);
  }
  tower(k, ...L(0, 0), y0, 8, 52, 30, seg, rnd);
  tower(k, ...L(18, -22), y0, 6, 40, 22, seg, rnd);
  tower(k, ...L(18, 22), y0, 6, 40, 22, seg, rnd);
  tower(k, ...L(-12, -18), y0, 5.5, 34, 18, seg, rnd);
  tower(k, ...L(-14, 20), y0, 5, 30, 16, seg, rnd);
  tower(k, ...L(-30, 0), y0, 6.5, 44, 24, seg, rnd);
  // Stage 3 art review: at 1.5 km the silhouette was ~20 px high — scale the whole castle 1.5× about
  // its footprint centre (uniform scale keeps the normals valid)
  const S = CASTLE_SCALE;
  for (let i = 0; i < k.positions.length; i += 3) {
    k.positions[i] = cx + (k.positions[i]! - cx) * S;
    k.positions[i + 1] = y0 + (k.positions[i + 1]! - y0) * S;
    k.positions[i + 2] = cz + (k.positions[i + 2]! - cz) * S;
  }
  return k;
}

/** the great waterfall: lip on the plateau edge beside the castle, ~120 m drop down the cliff */
export function greatFallLip(): { x: number; y: number; z: number } {
  const a = Math.atan2(TO_FOREST[1], TO_FOREST[0]) + 0.42;
  const r = CASTLE_SITE.radius * 0.95;
  return { x: CASTLE_SITE.x + Math.cos(a) * r, y: CASTLE_SITE.plateau + 2, z: CASTLE_SITE.z + Math.sin(a) * r };
}

/** curtain mesh (positions + per-vertex water attributes, same layout as emeraldWater meshes) */
export function buildGreatFall(): { positions: number[]; normals: number[]; indices: number[]; water: number[]; waterUV: number[]; height: number } {
  const lip = greatFallLip();
  const out: [number, number] = [lip.x - CASTLE_SITE.x, lip.z - CASTLE_SITE.z];
  const ol = Math.hypot(...out);
  const ox = out[0] / ol, oz = out[1] / ol;
  const sx = -oz, sz = ox;
  const a = Math.atan2(oz, ox);
  const baseY = cragHeight(CASTLE_SITE.radius + 60, a) + 2;
  const height = lip.y - baseY;
  const positions: number[] = [], normals: number[] = [], water: number[] = [], waterUV: number[] = [], indices: number[] = [];
  const rows = 16, cols = 5;
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const y = lip.y - height * t;
    // leaves the lip, then hugs the cliff a few metres out (wider at the bottom)
    const off = 3 + 10 * Math.sqrt(t) + 22 * Math.max(0, t - 0.75);
    const half = 7 + 6 * t;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const lat = -half + 2 * half * u;
      positions.push(lip.x + ox * off + sx * lat, y, lip.z + oz * off + sz * lat);
      normals.push(ox, 0.2, oz);
      water.push(1, 1, 0, -1);
      waterUV.push(t * height * 0.2, lat * 0.2, 1.4, 1);
    }
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols - 1; c++) {
      const i0 = r * cols + c, i1 = i0 + 1, i2 = i0 + cols, i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  return { positions, normals, indices, water, waterUV, height };
}
