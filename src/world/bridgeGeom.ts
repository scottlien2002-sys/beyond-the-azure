/**
 * Stage 3.2 — the old single-arch stone bridge (pure geometry + walkable data).
 * Axis = the stone road's direction across the stream (a slightly skewed crossing, like many old
 * bridges); the deck humps 0.6 m over the arch and meets the graded road at both ends.
 * Construction, all real blocks (no single textured box):
 *   - arch ring: 21 voussoirs, alternating long / short tails, 1 cm joints, through the barrel
 *   - spandrel + wing walls: coursed masonry, every block its own trapezoid clipped to the arch
 *     extrados and the deck line, mortar joints read through a dark backing wall
 *   - footings into the water at the springings, deck slabs, kerb stones, four end pillars
 *   - timber railing (posts, top and mid rails) on the kerbs
 * Vertex colour: per-block tone, moss on the lower courses and on top of kerbs / caps.
 */
import { MeshKit, rng, type V3, type RGB } from "./meshKit.ts";
import { PADS, type TerrainQuery } from "./emeraldTerrain.ts";
import type { WaterQuery } from "./emeraldWater.ts";

export const BRIDGE = {
  /** half length of the deck along the axis (m): pad centre to pad centre */
  halfLen: 5.6,
  halfWidth: 1.8,
  springHalf: 3.6,
  hump: 0.6,
  ring: 0.5,
  fill: 0.18,
  kerbW: 0.3,
  kerbH: 0.26,
  railH: 1.0,
} as const;

export interface BridgeFrame {
  cx: number;
  cz: number;
  /** unit axis along the road (u) and across (v) in world xz */
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  endY: [number, number];
  water: number;
  springY: number;
  crownY: number;
  R: number;
  /** arch circle centre height */
  cy: number;
}

/** The bridge spans between the two levelled bridge-head pads (Stage 2.1 reserve); the stone road
 * bends onto each head (the road's own curve over the stream is too tight for a straight span). */
export const BRIDGE_HEADS: readonly [[number, number], [number, number]] = [[PADS[2]![0], PADS[2]![1]], [PADS[3]![0], PADS[3]![1]]];

export function bridgeFrame(q: TerrainQuery, w: WaterQuery): BridgeFrame {
  const [[ax, az], [bx, bz]] = BRIDGE_HEADS;
  const L = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  const cx = (ax + bx) / 2, cz = (az + bz) / 2;
  const P = (u: number): [number, number] => [cx + ux * u, cz + uz * u];
  const endY: [number, number] = [q.heightAt(...P(-BRIDGE.halfLen)), q.heightAt(...P(BRIDGE.halfLen))];
  const water = w.waterAt(cx, cz)?.y ?? q.heightAt(cx, cz) + 0.5;
  const springY = water - 0.12;
  const deck0 = (endY[0] + endY[1]) / 2 + BRIDGE.hump;
  const crownY = deck0 - BRIDGE.fill - BRIDGE.ring;
  const rise = crownY - springY;
  const s = BRIDGE.springHalf;
  const R = (s * s + rise * rise) / (2 * rise);
  return { cx, cz, ux, uz, vx: -uz, vz: ux, endY, water, springY, crownY, R, cy: crownY - R };
}

/** deck surface height at axis coordinate u (m) */
export function deckY(f: BridgeFrame, u: number): number {
  const t = Math.max(-1, Math.min(1, u / BRIDGE.halfLen));
  const lin = f.endY[0] + (f.endY[1] - f.endY[0]) * (t * 0.5 + 0.5);
  return lin + BRIDGE.hump * Math.cos((t * Math.PI) / 2) ** 2;
}

/** arch intrados height at u (inside the span) */
export function intradosY(f: BridgeFrame, u: number): number {
  return f.cy + Math.sqrt(Math.max(0, f.R * f.R - u * u));
}

/** walkable deck height at a world point, or null outside the deck */
export function bridgeDeckHeightAt(f: BridgeFrame, x: number, z: number): number | null {
  const u = (x - f.cx) * f.ux + (z - f.cz) * f.uz;
  const v = (x - f.cx) * f.vx + (z - f.cz) * f.vz;
  if (Math.abs(u) > BRIDGE.halfLen || Math.abs(v) > BRIDGE.halfWidth - BRIDGE.kerbW) return null;
  return deckY(f, u);
}

export interface BridgeCollider {
  /** oriented box: centre, half extents (u, y, v), yaw */
  c: V3;
  h: V3;
  yaw: number;
  kind: "rail" | "pillar" | "kerb";
}

export interface BridgeModel {
  frame: BridgeFrame;
  stone: MeshKit;
  deck: MeshKit;
  wood: MeshKit;
  /** dark mortar backing (behind block joints) */
  mortar: MeshKit;
  colliders: BridgeCollider[];
  /** walkable polygon (world xz, counter-clockwise) for future navigation */
  walkable: [number, number][];
}

const STONE: RGB = [0.84, 0.83, 0.8];
const MOSS: RGB = [0.5, 0.6, 0.38];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function buildBridge(q: TerrainQuery, w: WaterQuery, lod: 0 | 1 = 0): BridgeModel {
  const f = bridgeFrame(q, w);
  const r = rng(20261211);
  const stone = new MeshKit(1.4), deck = new MeshKit(2.2), wood = new MeshKit(0.9), mortar = new MeshKit(1.4);
  const W = (u: number, y: number, v: number): V3 => [f.cx + f.ux * u + f.vx * v, y, f.cz + f.uz * u + f.vz * v];
  const tone = (moss: number) => mix(mix(STONE, [0.95, 0.94, 0.9], r() * 0.5 - 0.1), MOSS, Math.max(0, Math.min(1, moss)));
  const groundAt = (u: number, v: number) => q.heightAt(f.cx + f.ux * u + f.vx * v, f.cz + f.uz * u + f.vz * v);
  const H = BRIDGE.halfWidth, S = BRIDGE.springHalf;
  const extrados = (u: number) => (Math.abs(u) < S + BRIDGE.ring ? f.cy + Math.sqrt(Math.max(0, (f.R + BRIDGE.ring) ** 2 - u * u)) : -Infinity);

  // --- arch ring: voussoirs through the barrel (v from −H to +H) ---
  const theta0 = Math.asin(S / f.R);
  const n = lod === 0 ? 21 : 11;
  const gap = 0.012 / f.R;
  for (let i = 0; i < n; i++) {
    const a0 = -theta0 + (2 * theta0 * i) / n + gap, a1 = -theta0 + (2 * theta0 * (i + 1)) / n - gap;
    const tail = BRIDGE.ring + (i % 2 ? 0.1 : -0.04);
    const out = lod === 0 ? (r() - 0.5) * 0.025 : 0;
    const P = (a: number, rad: number, v: number): V3 => W(Math.sin(a) * rad, f.cy + Math.cos(a) * rad, v);
    // corners: bottom = intrados (inner), top = extrados (outer); f0 faces −v
    const vA = -H - out, vB = H + out;
    stone.hexa([P(a0, f.R, vA), P(a1, f.R, vA), P(a1, f.R, vB), P(a0, f.R, vB), P(a0, f.R + tail, vA), P(a1, f.R + tail, vA), P(a1, f.R + tail, vB), P(a0, f.R + tail, vB)], tone(Math.abs(i - n / 2) > n * 0.38 ? 0.45 : 0.08));
  }

  // --- coursed spandrel / wing walls on both faces ---
  const course = lod === 0 ? 0.3 : 0.6;
  const yBase = Math.min(f.springY - 0.25, groundAt(-BRIDGE.halfLen, 0) - 0.6, groundAt(BRIDGE.halfLen, 0) - 0.6);
  for (const side of [-1, 1] as const) {
    const vOut = side * H, vIn = side * (H - 0.36);
    for (let y = yBase, row = 0; y < deckY(f, 0); y += course, row++) {
      let u = -BRIDGE.halfLen - 0.05 + (row % 2) * 0.35;
      while (u < BRIDGE.halfLen) {
        const len = Math.min((0.5 + r() * 0.45) * (lod === 0 ? 1 : 2.2), BRIDGE.halfLen + 0.05 - u);
        const u0 = u + 0.006, u1 = u + len - 0.006;
        u += len;
        if (u1 - u0 < 0.08) continue;
        // clip to the arch (block sits on the extrados), the ground (wings) and the deck line
        const bot = (uu: number) => Math.max(y + 0.006, extrados(uu), Math.abs(uu) > S ? Math.min(groundAt(uu, vOut) - 0.35, y + 0.006) : -Infinity);
        const top = (uu: number) => Math.min(y + course - 0.006, deckY(f, uu) - BRIDGE.fill * 0.5);
        const b0 = bot(u0), b1 = bot(u1), t0 = top(u0), t1 = top(u1);
        if (t0 - b0 < 0.04 || t1 - b1 < 0.04) continue;
        // under the arch opening there is no wall
        if (Math.abs(u0) < S && Math.abs(u1) < S && y + course < intradosY(f, Math.min(Math.abs(u0), Math.abs(u1)))) continue;
        const o = (r() - 0.5) * 0.02;
        const vo = vOut + side * o;
        const moss = (f.water + 0.9 - y) / 1.2 + (r() < 0.12 ? 0.3 : 0);
        // f0 must face outward (−v on side −1); corner order follows the block frame
        const c: V3[] = side < 0
          ? [W(u0, b0, vo), W(u1, b1, vo), W(u1, b1, vIn), W(u0, b0, vIn), W(u0, t0, vo), W(u1, t1, vo), W(u1, t1, vIn), W(u0, t0, vIn)]
          : [W(u1, b1, vo), W(u0, b0, vo), W(u0, b0, vIn), W(u1, b1, vIn), W(u1, t1, vo), W(u0, t0, vo), W(u0, t0, vIn), W(u1, t1, vIn)];
        stone.hexa(c, tone(moss), { f2: true });
      }
    }
    // mortar backing just behind the face: joints read dark instead of see-through
    const segs = 26;
    for (let k = 0; k < segs; k++) {
      const ua = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * k) / segs, ub = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * (k + 1)) / segs;
      const lo = (uu: number) => (Math.abs(uu) < S ? Math.max(extrados(uu) - 0.02, f.springY) : Math.min(groundAt(uu, vOut) - 0.4, yBase));
      const vb = side * (H - 0.03);
      const a = W(ua, lo(ua), vb), b = W(ub, lo(ub), vb), c = W(ub, deckY(f, ub) - 0.02, vb), d = W(ua, deckY(f, ua) - 0.02, vb);
      if (side < 0) mortar.quad(b, a, d, c, [0.28, 0.27, 0.25]);
      else mortar.quad(a, b, c, d, [0.28, 0.27, 0.25]);
    }
  }

  // --- footings at the springings (into the stream bed) ---
  for (const su of [-1, 1]) {
    const uc = su * (S + 0.15);
    const bedY = Math.min(groundAt(uc, 0), f.springY) - 0.5;
    stone.box(...W(uc, (bedY + f.springY + 0.05) / 2, 0), 0.5, (f.springY + 0.05 - bedY) / 2, H + 0.1, -Math.atan2(f.uz, f.ux), tone(0.8));
  }

  // --- deck slabs (stone path texture), kerbs, pillars ---
  const dn = lod === 0 ? 30 : 12;
  for (let k = 0; k < dn; k++) {
    const ua = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * k) / dn, ub = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * (k + 1)) / dn;
    const vv = H - BRIDGE.kerbW;
    deck.quad(W(ua, deckY(f, ua), vv), W(ub, deckY(f, ub), vv), W(ub, deckY(f, ub), -vv), W(ua, deckY(f, ua), -vv), [0.95, 0.95, 0.93]);
    // barrel soffit fill between the springings is the voussoirs; under the deck ends: fill top
  }
  const kerbs = lod === 0 ? 16 : 8;
  const colliders: BridgeCollider[] = [];
  const yaw = -Math.atan2(f.uz, f.ux);
  for (const side of [-1, 1] as const) {
    const vc = side * (H - BRIDGE.kerbW / 2);
    for (let k = 0; k < kerbs; k++) {
      const ua = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * k) / kerbs + 0.008, ub = -BRIDGE.halfLen + (2 * BRIDGE.halfLen * (k + 1)) / kerbs - 0.008;
      const ya = deckY(f, ua), yb = deckY(f, ub);
      const hw = BRIDGE.kerbW / 2;
      const c: V3[] = side < 0
        ? [W(ua, ya - 0.1, vc - hw), W(ub, yb - 0.1, vc - hw), W(ub, yb - 0.1, vc + hw), W(ua, ya - 0.1, vc + hw), W(ua, ya + BRIDGE.kerbH, vc - hw), W(ub, yb + BRIDGE.kerbH, vc - hw), W(ub, yb + BRIDGE.kerbH, vc + hw), W(ua, ya + BRIDGE.kerbH, vc + hw)]
        : [W(ub, yb - 0.1, vc + hw), W(ua, ya - 0.1, vc + hw), W(ua, ya - 0.1, vc - hw), W(ub, yb - 0.1, vc - hw), W(ub, yb + BRIDGE.kerbH, vc + hw), W(ua, ya + BRIDGE.kerbH, vc + hw), W(ua, ya + BRIDGE.kerbH, vc - hw), W(ub, yb + BRIDGE.kerbH, vc - hw)];
      stone.hexa(c, tone(r() < 0.35 ? 0.55 : 0.15), { bottom: true });
    }
    colliders.push({ c: W(0, deckY(f, 0) + BRIDGE.kerbH / 2, vc), h: [BRIDGE.halfLen, BRIDGE.kerbH / 2 + 0.1, BRIDGE.kerbW / 2], yaw, kind: "kerb" });
    // end pillars with cap stones
    for (const su of [-1, 1]) {
      const up = su * (BRIDGE.halfLen + 0.05);
      const gy = Math.min(deckY(f, up), groundAt(up, vc)) - 0.25;
      const top = deckY(f, up) + 1.25;
      stone.box(...W(up, (gy + top) / 2, side * (H + 0.02)), 0.29, (top - gy) / 2, 0.29, yaw, tone(0.3));
      stone.box(...W(up, top + 0.07, side * (H + 0.02)), 0.34, 0.07, 0.34, yaw, tone(0.6));
      colliders.push({ c: W(up, (gy + top) / 2, side * (H + 0.02)), h: [0.3, (top - gy) / 2, 0.3], yaw, kind: "pillar" });
    }
    // timber railing on the kerb: posts + top and mid rails
    const posts = lod === 0 ? 9 : 5;
    const ys: number[] = [];
    for (let k = 0; k < posts; k++) {
      const up = -BRIDGE.halfLen + 0.55 + ((2 * BRIDGE.halfLen - 1.1) * k) / (posts - 1);
      const y0 = deckY(f, up) + BRIDGE.kerbH;
      ys.push(up);
      wood.box(...W(up, y0 + BRIDGE.railH / 2, vc), 0.065, BRIDGE.railH / 2, 0.065, yaw + (r() - 0.5) * 0.04, [0.62 + r() * 0.1, 0.55, 0.46]);
    }
    for (let k = 0; k < posts - 1; k++)
      for (const hh of [BRIDGE.railH - 0.06, BRIDGE.railH * 0.5]) {
        const ua = ys[k]!, ub = ys[k + 1]!;
        const ya = deckY(f, ua) + BRIDGE.kerbH + hh, yb = deckY(f, ub) + BRIDGE.kerbH + hh;
        const t = 0.045;
        const c: V3[] = [W(ua, ya - t, vc - t), W(ub, yb - t, vc - t), W(ub, yb - t, vc + t), W(ua, ya - t, vc + t), W(ua, ya + t, vc - t), W(ub, yb + t, vc - t), W(ub, yb + t, vc + t), W(ua, ya + t, vc + t)];
        wood.hexa(c, [0.6, 0.53, 0.44]);
      }
    colliders.push({ c: W(0, deckY(f, 0) + BRIDGE.kerbH + BRIDGE.railH / 2, vc), h: [BRIDGE.halfLen, BRIDGE.railH / 2, 0.08], yaw, kind: "rail" });
  }
  const walkable: [number, number][] = [W(-BRIDGE.halfLen, 0, -(H - BRIDGE.kerbW)), W(BRIDGE.halfLen, 0, -(H - BRIDGE.kerbW)), W(BRIDGE.halfLen, 0, H - BRIDGE.kerbW), W(-BRIDGE.halfLen, 0, H - BRIDGE.kerbW)].map((p) => [p[0], p[2]]);
  return { frame: f, stone, deck, wood, mortar, colliders, walkable };
}
