/**
 * Stage 2.2 — procedural tree geometry (engine-independent, deterministic per seed).
 *
 * Built like SpeedTree-style game trees: a branch skeleton (trunk → limbs → branches) swept into
 * tapered bark tubes (photo bark, real-world UV scale), with foliage CARDS (composed from scanned
 * CC0 leaves / needle sprigs) attached along the outer branches. No primitive crowns: the silhouette
 * comes from the branch structure (whorls for conifers, forking limbs for broadleaf trees).
 *
 * Per-vertex wind data (4 floats): x = sway weight (0 at the trunk base → 1 at branch tips; rigid
 * trunk), y = phase, z = flutter (cards only), w = branch-level bend weight.
 * LOD0 full; LOD1 fewer tube sides / no twigs / fewer, larger cards; LOD2 a few large cards around
 * a 3-sided trunk (distant forest, still the same textures → no colour pop between LODs).
 */
export type Species = "tallConifer" | "midConifer" | "tallBroadleaf" | "midBroadleaf" | "sapling";
export type CardKind = "conifer" | "broadleaf" | "oak";

export interface TreeParams {
  species: Species;
  label: string;
  height: [number, number];
  trunkRadius: [number, number];
  card: CardKind;
  bark: "Bark014" | "Bark012" | "Bark016";
}

export const SPECIES: Record<Species, TreeParams> = {
  tallConifer: { species: "tallConifer", label: "高大針葉樹（冷杉型）", height: [17, 23], trunkRadius: [0.28, 0.38], card: "conifer", bark: "Bark014" },
  midConifer: { species: "midConifer", label: "中型針葉樹", height: [8, 12], trunkRadius: [0.15, 0.22], card: "conifer", bark: "Bark014" },
  tallBroadleaf: { species: "tallBroadleaf", label: "高大闊葉樹（山毛櫸型）", height: [15, 20], trunkRadius: [0.3, 0.42], card: "broadleaf", bark: "Bark012" },
  midBroadleaf: { species: "midBroadleaf", label: "中型闊葉樹（橡樹型）", height: [8, 12], trunkRadius: [0.2, 0.3], card: "oak", bark: "Bark012" },
  sapling: { species: "sapling", label: "幼樹", height: [2.5, 4.5], trunkRadius: [0.04, 0.07], card: "broadleaf", bark: "Bark016" },
};

export interface TreeMesh {
  positions: number[];
  normals: number[];
  uvs: number[];
  wind: number[];
  indices: number[];
  /** index ranges: [0, barkIndexCount) bark, the rest foliage cards */
  barkIndexCount: number;
  triangles: number;
  height: number;
  crownRadius: number;
}

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    s ^= s >>> 13;
    return (s >>> 0) / 4294967296;
  };
}

interface Branch {
  pts: V3[];
  radii: number[];
  /** sway weight at each point */
  sway: number[];
  level: number;
}

export function generateTree(species: Species, seed: number, lod: 0 | 1 | 2): TreeMesh {
  const P = SPECIES[species];
  const r = rng(seed * 7919 + species.length * 104729);
  const H = P.height[0] + (P.height[1] - P.height[0]) * r();
  const R0 = P.trunkRadius[0] + (P.trunkRadius[1] - P.trunkRadius[0]) * r();
  const conifer = P.card === "conifer";
  const branches: Branch[] = [];
  const cards: { at: V3; dir: V3; size: number; sway: number; phase: number }[] = [];

  // ---- trunk: slight lean and wobble, tapering ----
  const trunkSegs = lod === 2 ? 3 : lod === 1 ? 6 : 10;
  const lean = mul(norm([r() - 0.5, 0, r() - 0.5]), 0.04 * H);
  const trunkTop = conifer ? H : H * (species === "sapling" ? 0.85 : 0.55);
  const trunk: Branch = { pts: [], radii: [], sway: [], level: 0 };
  for (let i = 0; i <= trunkSegs; i++) {
    const t = i / trunkSegs;
    const wob = mul([Math.sin(t * 5 + seed) * 0.08, 0, Math.cos(t * 4 + seed) * 0.08], H * 0.02);
    trunk.pts.push(add(add([0, t * trunkTop, 0], mul(lean, t * t)), wob));
    trunk.radii.push(R0 * (conifer ? 1 - 0.92 * t : 1 - 0.55 * t) * (i === 0 ? 1.25 : 1));
    trunk.sway.push(conifer ? 0.15 * t * t : 0.08 * t * t);
  }
  branches.push(trunk);
  const trunkAt = (t: number): V3 => {
    const f = t * trunkSegs, i = Math.min(trunkSegs - 1, Math.floor(f)), u = f - i;
    return add(mul(trunk.pts[i]!, 1 - u), mul(trunk.pts[i + 1]!, u));
  };

  const addBranch = (start: V3, dir: V3, length: number, radius: number, level: number, swayBase: number, droop: number, segs: number): Branch => {
    const b: Branch = { pts: [start], radii: [radius], sway: [swayBase], level };
    let d = norm(dir);
    let p = start;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      d = norm(add(d, [(r() - 0.5) * 0.25, -droop / segs + (r() - 0.5) * 0.1, (r() - 0.5) * 0.25]));
      p = add(p, mul(d, length / segs));
      b.pts.push(p);
      b.radii.push(radius * (1 - 0.85 * t));
      b.sway.push(Math.min(1, swayBase + (1 - swayBase) * t));
    }
    branches.push(b);
    return b;
  };

  const cardSize = (conifer ? 1.35 : 2.2) * (species === "sapling" ? 0.55 : 1) * (lod === 2 ? 2.4 : lod === 1 ? 1.45 : 1);
  if (conifer) {
    // whorls: branch length follows the conical envelope, drooping lower branches
    const whorls = lod === 2 ? 7 : lod === 1 ? 9 : Math.round(H * 0.9);
    for (let w = 0; w < whorls; w++) {
      const t = 0.18 + 0.78 * (w / whorls) + (r() - 0.5) * 0.02;
      const envelope = (1 - t) * H * 0.3 + 0.35;
      const n = lod === 2 ? 4 : lod === 1 ? 4 : 5 + Math.floor(r() * 2);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + w * 2.39 + r() * 0.5;
        const dir: V3 = [Math.cos(a), 0.15 - 0.35 * (1 - t), Math.sin(a)];
        const L = envelope * (0.8 + r() * 0.35);
        const b = addBranch(trunkAt(t), dir, L, R0 * 0.22 * (1 - t) + 0.015, 1, 0.15 * t * t, 0.35 * (1 - t) + 0.1, lod === 0 ? 3 : 2);
        // sprays along the outer two thirds of the branch, plus the tip
        const sprays = lod === 2 ? 1 : lod === 1 ? 2 : 3 + Math.floor(L / 1.2);
        for (let s = 0; s < sprays; s++) {
          const u = sprays === 1 ? 1 : 0.35 + 0.65 * (s / (sprays - 1));
          const idx = Math.min(b.pts.length - 1, Math.round(u * (b.pts.length - 1)));
          cards.push({ at: b.pts[idx]!, dir: norm(add(dir, [0, -0.2, 0])), size: cardSize * (0.75 + 0.5 * (1 - t)) * (0.85 + r() * 0.3), sway: b.sway[idx]!, phase: r() });
        }
      }
    }
    // leader tip
    cards.push({ at: trunkAt(0.97), dir: [0, 1, 0], size: cardSize * 0.8, sway: 0.3, phase: r() });
  } else {
    // broadleaf: 3–4 limbs fork from the trunk top, then branches, cards cluster at the ends
    const limbs = species === "sapling" ? 4 : lod === 2 ? 3 : 3 + Math.floor(r() * 2);
    const crown = H * (species === "tallBroadleaf" ? 0.36 : species === "sapling" ? 0.3 : 0.45);
    for (let l = 0; l < limbs; l++) {
      const a = (l / limbs) * Math.PI * 2 + r() * 0.8;
      const up = 0.9 + r() * 0.5;
      const start = trunkAt(0.85 + r() * 0.15);
      const limb = addBranch(start, [Math.cos(a), up, Math.sin(a)], crown * (0.8 + r() * 0.3), R0 * 0.55, 1, 0.08, -0.05, lod === 0 ? 4 : 2);
      const subs = lod === 2 ? 2 : lod === 1 ? 3 : 4 + Math.floor(r() * 3);
      for (let s = 0; s < subs; s++) {
        const u = 0.35 + 0.6 * (s / Math.max(1, subs - 1));
        const idx = Math.min(limb.pts.length - 1, Math.round(u * (limb.pts.length - 1)));
        const b2a = a + (r() - 0.5) * 2.2;
        const br = addBranch(limb.pts[idx]!, [Math.cos(b2a), 0.25 + r() * 0.6, Math.sin(b2a)], crown * (0.45 + r() * 0.3), limb.radii[idx]! * 0.55, 2, limb.sway[idx]!, 0.15, lod === 0 ? 3 : 2);
        const nCards = lod === 2 ? 2 : lod === 1 ? 5 : 9 + Math.floor(r() * 4);
        for (let c = 0; c < nCards; c++) {
          const ci = Math.min(br.pts.length - 1, 1 + Math.floor(r() * (br.pts.length - 1)));
          const dir = norm(add(sub(br.pts[ci]!, br.pts[Math.max(0, ci - 1)]!), [(r() - 0.5) * 0.8, 0.3, (r() - 0.5) * 0.8]));
          cards.push({ at: br.pts[ci]!, dir, size: cardSize * (0.8 + r() * 0.4), sway: br.sway[ci]!, phase: r() });
        }
      }
      cards.push({ at: limb.pts.at(-1)!, dir: [0, 1, 0], size: cardSize, sway: 1, phase: r() });
    }
  }

  // ---- mesh ----
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], wind: number[] = [], idx: number[] = [];
  const sides = (level: number) => (lod === 2 ? 3 : lod === 1 ? (level === 0 ? 6 : 3) : level === 0 ? 10 : level === 1 ? (conifer ? 4 : 6) : 4);
  for (const b of branches) {
    if (lod === 2 && b.level > 0) continue;
    const n = sides(b.level);
    const base = pos.length / 3;
    let vAcc = 0;
    for (let i = 0; i < b.pts.length; i++) {
      const p = b.pts[i]!;
      const dir = norm(i < b.pts.length - 1 ? sub(b.pts[i + 1]!, p) : sub(p, b.pts[i - 1]!));
      const ref: V3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const t1 = norm(cross(dir, ref)), t2 = cross(dir, t1);
      if (i > 0) vAcc += len(sub(p, b.pts[i - 1]!));
      for (let k = 0; k <= n; k++) {
        const a = (k / n) * Math.PI * 2;
        const nrm = add(mul(t1, Math.cos(a)), mul(t2, Math.sin(a)));
        const q = add(p, mul(nrm, b.radii[i]!));
        pos.push(...q);
        nor.push(...nrm);
        // bark tiles every ~1 m around and along (circumference-aware u)
        uv.push((k / n) * Math.max(1, Math.round(2 * Math.PI * b.radii[i]! * 1.2)), vAcc / 1.0);
        wind.push(b.sway[i]!, (seed * 0.137 + b.level * 0.31) % 1, 0, b.level > 0 ? 1 : 0);
      }
    }
    for (let i = 0; i < b.pts.length - 1; i++)
      for (let k = 0; k < n; k++) {
        const a = base + i * (n + 1) + k, c = a + n + 1;
        idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
  }
  const barkIndexCount = idx.length;
  let crownRadius = 0;
  for (const c of cards) {
    // two crossed quads per card; the card's base sits on the branch, it extends along dir
    const roll = c.phase * Math.PI;
    const side0 = norm(cross(c.dir, Math.abs(c.dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
    // crossed quads on every LOD (single quads went edge-on from above: sparse "stick" crowns)
    for (const rot of [0, Math.PI / 2]) {
      const ang = roll + rot;
      const s = norm(add(mul(side0, Math.cos(ang)), mul(cross(c.dir, side0), Math.sin(ang))));
      const up = c.dir;
      const half = c.size / 2;
      const base = pos.length / 3;
      const corners: [V3, number, number][] = [
        [add(c.at, mul(s, -half)), 0, 0],
        [add(c.at, mul(s, half)), 1, 0],
        [add(add(c.at, mul(s, half)), mul(up, c.size)), 1, 1],
        [add(add(c.at, mul(s, -half)), mul(up, c.size)), 0, 1],
      ];
      // foliage normals point outward from the crown centre (soft, volumetric shading)
      for (const [p, u, v] of corners) {
        const outward = norm(add(sub(p, [0, H * (conifer ? 0.5 : 0.7), 0]), [0, 0.5, 0]));
        pos.push(...p);
        nor.push(...outward);
        uv.push(u, v);
        wind.push(Math.min(1, c.sway + 0.15 * v), c.phase, 1, 1);
        crownRadius = Math.max(crownRadius, Math.hypot(p[0], p[2]));
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { positions: pos, normals: nor, uvs: uv, wind, indices: idx, barkIndexCount, triangles: idx.length / 3, height: H, crownRadius };
}

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
