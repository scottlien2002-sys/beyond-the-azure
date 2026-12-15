/**
 * Stage 4.6 — cape cloth (pure). Position-based dynamics on a small particle grid (cols × rows):
 *   · collar / upper-back rows are pinned to skin-bound targets (they follow the skeleton exactly),
 *   · every other particle has a weak attraction to its hanging rest target (rest-pose attraction), growing
 *     weaker towards the hem, so the cape settles against the back when the character stands still,
 *   · structural / shear / bend distance constraints, a long-range attachment per column (no unbounded stretch),
 *   · capsule proxies of the body (shoulders, back, pelvis, legs, arms, scabbard) push the cloth out,
 *   · gravity + quadratic air drag along the cloth normal: walking barely lifts it, running streams it back.
 * Fixed time step with an accumulator, clamped frame time, automatic reset on teleports / NaN.
 * World space, metres. No Babylon imports — unit-tested in node; the view only uploads positions / normals.
 */
import { type V3, clamp } from "./mathx.ts";

export interface CapeJson {
  cols: number;
  rows: number;
  thickness: number;
  rest: V3[];
  bindJoints: number[][];
  bindWeights: number[][];
  pin: number[];
  uvOuter: [number, number, number, number];
  uvLining: [number, number, number, number];
  lods: Record<string, { subdiv: number; triangles: number; vertices: number }>;
  textures: Record<string, { file: string; bytes: number; size: number; sha256: string }>;
}
export interface Capsule { a: V3; b: V3; r: number; core?: boolean }
export type CapeTierId = "low" | "medium" | "high";
export interface CapeTier { hz: number; iterations: number; coreOnly: boolean }
export const CAPE_TIERS: Record<CapeTierId, CapeTier> = {
  high: { hz: 60, iterations: 6, coreOnly: false },
  medium: { hz: 60, iterations: 3, coreOnly: false },
  // low keeps real cloth motion: half the update rate, fewer iterations, core body proxies only
  low: { hz: 30, iterations: 3, coreOnly: true },
};
export const CAPE = { gravity: 9.81, damping: 0.018, drag: 0.72, skin: 0.35, margin: 0.014, maxStretch: 1.045, maxSubSteps: 4, maxFrameDt: 0.1, teleportM: 0.9, airFollow: 0.15 } as const;

export interface CapeStats {
  steps: number;
  resets: number;
  nanResets: number;
  teleportResets: number;
  /** longest structural constraint / rest length after the last step */
  maxStretch: number;
  /** deepest penetration into a proxy after the last step (m, 0 = none) */
  maxPenetration: number;
  /** mean particle speed (m/s) — settling metric */
  meanSpeed: number;
  lastStepMs: number;
}

export class CapeSim {
  readonly n: number;
  readonly pos: Float64Array;
  readonly prev: Float64Array;
  private readonly tgt: Float64Array;
  private readonly tgtPrev: Float64Array;
  private readonly nrm: Float64Array;
  private readonly ci: Int32Array;
  private readonly cj: Int32Array;
  private readonly cr: Float64Array;
  private readonly ck: Float64Array;
  private readonly structural: number;
  private readonly lraAnchor: Int32Array;
  private readonly lraMax: Float64Array;
  private readonly pin: Float64Array;
  private acc = 0;
  private hasState = false;
  enabled = true;
  /** multiplies the aerodynamic term (Character Lab wind slider) */
  windScale = 1;
  /** Stage 4-R2: the character is in the air. The pull of the free cloth towards its hanging rest shape (meant to let
   * the cape settle while standing) is weakened while airborne so the hem lags behind the body by inertia instead of
   * being carried along as one piece; it comes back over ≈ 0.3 s after landing (no snap). Collisions, stretch limits
   * and the sub-step limits are unchanged. */
  airborne = false;
  /** current share of the rest-shape pull (1 on the ground) */
  follow = 1;
  readonly stats: CapeStats = { steps: 0, resets: 0, nanResets: 0, teleportResets: 0, maxStretch: 1, maxPenetration: 0, meanSpeed: 0, lastStepMs: 0 };

  constructor(readonly json: CapeJson) {
    const nc = json.cols, nr = json.rows;
    this.n = nc * nr;
    this.pos = new Float64Array(this.n * 3);
    this.prev = new Float64Array(this.n * 3);
    this.tgt = new Float64Array(this.n * 3);
    this.tgtPrev = new Float64Array(this.n * 3);
    this.nrm = new Float64Array(this.n * 3);
    this.pin = Float64Array.from(json.pin);
    const R = json.rest;
    const I: number[] = [], J: number[] = [], L: number[] = [], K: number[] = [];
    const id = (r: number, c: number) => r * nc + c;
    const link = (a: number, b: number, k: number) => {
      I.push(a); J.push(b); K.push(k);
      const p = R[a]!, q = R[b]!;
      L.push(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    };
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      if (c + 1 < nc) link(id(r, c), id(r, c + 1), 1);
      if (r + 1 < nr) link(id(r, c), id(r + 1, c), 1);
    }
    this.structural = I.length;
    for (let r = 0; r + 1 < nr; r++) for (let c = 0; c + 1 < nc; c++) {
      link(id(r, c), id(r + 1, c + 1), 0.55);
      link(id(r, c + 1), id(r + 1, c), 0.55);
    }
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      if (c + 2 < nc) link(id(r, c), id(r, c + 2), 0.18);
      if (r + 2 < nr) link(id(r, c), id(r + 2, c), 0.22);
    }
    this.ci = Int32Array.from(I);
    this.cj = Int32Array.from(J);
    this.cr = Float64Array.from(L);
    this.ck = Float64Array.from(K);
    // long-range attachment: distance to the last fully pinned particle of the column ≤ rest path · maxStretch
    this.lraAnchor = new Int32Array(this.n).fill(-1);
    this.lraMax = new Float64Array(this.n);
    for (let c = 0; c < nc; c++) {
      let anchor = -1, path = 0;
      for (let r = 0; r < nr; r++) {
        const i = id(r, c);
        if (this.pin[i]! >= 1) { anchor = i; path = 0; continue; }
        if (anchor < 0) continue;
        const p = R[i]!, q = R[id(r - 1, c)]!;
        path += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        this.lraAnchor[i] = anchor;
        this.lraMax[i] = path * CAPE.maxStretch;
      }
    }
  }

  /** snap the cloth onto its targets (respawn, teleport, context restore, physics switched back on) */
  reset(targets: ArrayLike<number>): void {
    for (let i = 0; i < this.n * 3; i++) {
      const v = targets[i]!;
      this.pos[i] = v; this.prev[i] = v; this.tgt[i] = v; this.tgtPrev[i] = v;
    }
    this.acc = 0;
    this.hasState = true;
    this.stats.resets++;
  }

  /**
   * Advance by frame time dt. `targets` = world-space skin-bound rest target of every particle (3n),
   * `caps` = body proxies in world space, `wind` = air velocity in world space (m/s).
   */
  update(dt: number, targets: ArrayLike<number>, caps: Capsule[], wind: V3, tier: CapeTier): void {
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    if (!this.hasState) this.reset(targets);
    // teleport: the anchors jumped further than cloth could follow in one frame
    let jump = 0;
    for (let i = 0; i < this.n * 3; i += 3) jump = Math.max(jump, Math.abs(targets[i]! - this.tgt[i]!) + Math.abs(targets[i + 1]! - this.tgt[i + 1]!) + Math.abs(targets[i + 2]! - this.tgt[i + 2]!));
    if (!(jump < CAPE.teleportM)) {
      this.reset(targets);
      this.stats.teleportResets++;
      return;
    }
    if (!this.enabled) {
      // physics off (Character Lab): the cape is rigidly skinned to its rest targets
      for (let i = 0; i < this.n * 3; i++) { const v = targets[i]!; this.pos[i] = v; this.prev[i] = v; this.tgt[i] = v; this.tgtPrev[i] = v; }
      return;
    }
    const h = 1 / tier.hz;
    this.acc += clamp(dt, 0, CAPE.maxFrameDt);
    let steps = Math.floor(this.acc / h + 1e-9);
    if (steps > CAPE.maxSubSteps) {
      // low frame rate: drop the backlog instead of spiralling (the cloth runs slightly slow, never explodes)
      steps = CAPE.maxSubSteps;
      this.acc = steps * h;
    }
    if (steps === 0) return;
    this.follow += ((this.airborne ? CAPE.airFollow : 1) - this.follow) * (1 - Math.exp(-(this.airborne ? 14 : 4) * steps * h));
    this.tgtPrev.set(this.tgt);
    for (let i = 0; i < this.n * 3; i++) this.tgt[i] = targets[i]!;
    for (let s = 1; s <= steps; s++) this.step(h, s / steps, caps, wind, tier);
    this.acc -= steps * h;
    this.stats.steps += steps;
    this.measure(caps, tier, h);
    if (t0) this.stats.lastStepMs = performance.now() - t0;
  }

  private normals(): void {
    const nc = this.json.cols, nr = this.json.rows, p = this.pos, N = this.nrm;
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      const i = (r * nc + c) * 3;
      const a = (r * nc + Math.max(c - 1, 0)) * 3, b = (r * nc + Math.min(c + 1, nc - 1)) * 3;
      const u = (Math.max(r - 1, 0) * nc + c) * 3, d = (Math.min(r + 1, nr - 1) * nc + c) * 3;
      const ex = p[b]! - p[a]!, ey = p[b + 1]! - p[a + 1]!, ez = p[b + 2]! - p[a + 2]!;
      const fx = p[d]! - p[u]!, fy = p[d + 1]! - p[u + 1]!, fz = p[d + 2]! - p[u + 2]!;
      let x = ey * fz - ez * fy, y = ez * fx - ex * fz, z = ex * fy - ey * fx;
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      N[i] = x; N[i + 1] = y; N[i + 2] = z;
    }
  }

  private step(h: number, f: number, caps: Capsule[], wind: V3, tier: CapeTier): void {
    const n = this.n, p = this.pos, q = this.prev, pin = this.pin;
    this.normals();
    const N = this.nrm;
    const g = CAPE.gravity * h * h;
    const kd = 1 - CAPE.damping * (h * 60);
    const drag = CAPE.drag * this.windScale;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      if (pin[i]! >= 1) continue;
      const vx = (p[k]! - q[k]!) * kd, vy = (p[k + 1]! - q[k + 1]!) * kd, vz = (p[k + 2]! - q[k + 2]!) * kd;
      // air relative to the cloth (m/s); pressure acts along the normal, quadratic in the normal component
      const rx = wind[0] - vx / h, ry = wind[1] - vy / h, rz = wind[2] - vz / h;
      const rn = rx * N[k]! + ry * N[k + 1]! + rz * N[k + 2]!;
      const a = clamp(drag * rn * Math.abs(rn), -40, 40) * h * h;
      const s = CAPE.skin * h * h; // light linear friction with the air
      q[k] = p[k]!; q[k + 1] = p[k + 1]!; q[k + 2] = p[k + 2]!;
      p[k] = p[k]! + vx + a * N[k]! + s * rx;
      p[k + 1] = p[k + 1]! + vy - g + a * N[k + 1]! + s * ry;
      p[k + 2] = p[k + 2]! + vz + a * N[k + 2]! + s * rz;
    }
    // targets interpolated across the sub-steps so the pinned rows move smoothly at low frame rates
    const T = this.tgt, T0 = this.tgtPrev;
    const attract = h * 60;
    for (let i = 0; i < n; i++) {
      const k = i * 3, w = pin[i]! >= 1 ? 1 : pin[i]! * this.follow;
      const tx = T0[k]! + (T[k]! - T0[k]!) * f, ty = T0[k + 1]! + (T[k + 1]! - T0[k + 1]!) * f, tz = T0[k + 2]! + (T[k + 2]! - T0[k + 2]!) * f;
      if (w >= 1) { p[k] = tx; p[k + 1] = ty; p[k + 2] = tz; q[k] = tx; q[k + 1] = ty; q[k + 2] = tz; }
      else {
        const a = 1 - Math.pow(1 - w, attract);
        p[k] = p[k]! + (tx - p[k]!) * a; p[k + 1] = p[k + 1]! + (ty - p[k + 1]!) * a; p[k + 2] = p[k + 2]! + (tz - p[k + 2]!) * a;
      }
    }
    const ci = this.ci, cj = this.cj, cr = this.cr, ck = this.ck, m = ci.length;
    for (let it = 0; it < tier.iterations; it++) {
      for (let c = 0; c < m; c++) {
        const i = ci[c]!, j = cj[c]!, a = i * 3, b = j * 3;
        const dx = p[b]! - p[a]!, dy = p[b + 1]! - p[a + 1]!, dz = p[b + 2]! - p[a + 2]!;
        const l = Math.hypot(dx, dy, dz);
        if (l < 1e-9) continue;
        const wi = pin[i]! >= 1 ? 0 : 1, wj = pin[j]! >= 1 ? 0 : 1, ws = wi + wj;
        if (ws === 0) continue;
        const s = ((l - cr[c]!) / l) * ck[c]! / ws;
        p[a] = p[a]! + dx * s * wi; p[a + 1] = p[a + 1]! + dy * s * wi; p[a + 2] = p[a + 2]! + dz * s * wi;
        p[b] = p[b]! - dx * s * wj; p[b + 1] = p[b + 1]! - dy * s * wj; p[b + 2] = p[b + 2]! - dz * s * wj;
      }
      this.collide(caps, tier, true);
    }
    // long-range attachment: no column may stretch beyond its rest length (+4.5 %)
    const la = this.lraAnchor, lm = this.lraMax;
    for (let i = 0; i < n; i++) {
      const a = la[i]!;
      if (a < 0) continue;
      const k = i * 3, o = a * 3;
      const dx = p[k]! - p[o]!, dy = p[k + 1]! - p[o + 1]!, dz = p[k + 2]! - p[o + 2]!;
      const l = Math.hypot(dx, dy, dz);
      if (l > lm[i]!) { const s = lm[i]! / l; p[k] = p[o]! + dx * s; p[k + 1] = p[o + 1]! + dy * s; p[k + 2] = p[o + 2]! + dz * s; }
    }
    this.collide(caps, tier, false);
    for (let round = 0; round < 3; round++) {
      if (round) this.collide(caps, tier, false);
      // strain limiting: after the contacts, no structural link stays longer than +6 % (2 sweeps, top → hem)
      for (let sweep = 0; sweep < 2; sweep++) for (let c = 0; c < this.structural; c++) {
        const i = ci[c]!, j = cj[c]!, a = i * 3, b = j * 3;
        const dx = p[b]! - p[a]!, dy = p[b + 1]! - p[a + 1]!, dz = p[b + 2]! - p[a + 2]!;
        const l = Math.hypot(dx, dy, dz), lim = cr[c]! * 1.06;
        if (l <= lim) continue;
        const wi = pin[i]! >= 1 ? 0 : 1, wj = pin[j]! >= 1 ? 0 : 1;
        if (wi + wj === 0) continue;
        // the particle further down the cloth (larger index) gives way first so the correction propagates to the hem
        const s = (l - lim) / l, fi = wj === 0 ? 1 : wi === 0 ? 0 : 0.25, fj = 1 - fi;
        p[a] = p[a]! + dx * s * fi; p[a + 1] = p[a + 1]! + dy * s * fi; p[a + 2] = p[a + 2]! + dz * s * fi;
        p[b] = p[b]! - dx * s * fj; p[b + 1] = p[b + 1]! - dy * s * fj; p[b + 2] = p[b + 2]! - dz * s * fj;
      }
    }
    // numerical guard
    for (let i = 0; i < n * 3; i++) if (!Number.isFinite(p[i]!)) {
      this.reset(this.tgt);
      this.stats.nanResets++;
      return;
    }
  }

  private collide(caps: Capsule[], tier: CapeTier, friction: boolean): void {
    const n = this.n, p = this.pos, q = this.prev, pin = this.pin;
    for (const c of caps) {
      if (tier.coreOnly && !c.core) continue;
      const ax = c.a[0], ay = c.a[1], az = c.a[2];
      const bx = c.b[0] - ax, by = c.b[1] - ay, bz = c.b[2] - az;
      const bb = bx * bx + by * by + bz * bz || 1e-12;
      const R = c.r + CAPE.margin;
      for (let i = 0; i < n; i++) {
        if (pin[i]! >= 1) continue;
        const k = i * 3;
        const px = p[k]! - ax, py = p[k + 1]! - ay, pz = p[k + 2]! - az;
        const t = clamp((px * bx + py * by + pz * bz) / bb, 0, 1);
        const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2) || 1e-9;
        const s = R / d;
        p[k] = ax + bx * t + dx * s; p[k + 1] = ay + by * t + dy * s; p[k + 2] = az + bz * t + dz * s;
        if (friction) {
          // contact friction: bleed tangential velocity so the cloth rests on the body instead of sliding / jittering
          q[k] = q[k]! + (p[k]! - q[k]!) * 0.25; q[k + 1] = q[k + 1]! + (p[k + 1]! - q[k + 1]!) * 0.25; q[k + 2] = q[k + 2]! + (p[k + 2]! - q[k + 2]!) * 0.25;
        }
      }
    }
  }

  private measure(caps: Capsule[], tier: CapeTier, h: number): void {
    const p = this.pos, q = this.prev;
    let ms = 1;
    for (let c = 0; c < this.structural; c++) {
      const a = this.ci[c]! * 3, b = this.cj[c]! * 3;
      ms = Math.max(ms, Math.hypot(p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!) / this.cr[c]!);
    }
    this.stats.maxStretch = ms;
    let pen = 0, sp = 0;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      sp += Math.hypot(p[k]! - q[k]!, p[k + 1]! - q[k + 1]!, p[k + 2]! - q[k + 2]!) / h;
      if (this.pin[i]! >= 1) continue;
      for (const c of caps) {
        if (tier.coreOnly && !c.core) continue;
        const bx = c.b[0] - c.a[0], by = c.b[1] - c.a[1], bz = c.b[2] - c.a[2];
        const px = p[k]! - c.a[0], py = p[k + 1]! - c.a[1], pz = p[k + 2]! - c.a[2];
        const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz || 1e-12), 0, 1);
        const d = Math.hypot(px - bx * t, py - by * t, pz - bz * t);
        pen = Math.max(pen, c.r - d);
      }
    }
    this.stats.maxPenetration = Math.max(0, pen);
    this.stats.meanSpeed = sp / this.n;
  }
}

// ---------------------------------------------------------------- render mesh (outer cloth + lining + rim)
export interface CapeMesh {
  sub: number;
  R: number;
  C: number;
  vertices: number;
  triangles: number;
  uvs: Float32Array;
  indices: Uint32Array;
  positions: Float32Array;
  normals: Float32Array;
}

export function capeMesh(json: CapeJson, sub: number): CapeMesh {
  const nc = json.cols, nr = json.rows;
  const R = (nr - 1) * sub + 1, C = (nc - 1) * sub + 1, nv = R * C * 2;
  const uvs = new Float32Array(nv * 2);
  const [uo0, uo1, vo0, vo1] = json.uvOuter, [ul0, ul1, vl0, vl1] = json.uvLining;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const u = c / (C - 1), v = r / (R - 1), i = r * C + c;
    // textures are loaded with the project's convention (v up): flip the atlas v
    uvs[i * 2] = uo0 + uo1 * u; uvs[i * 2 + 1] = 1 - (vo0 + vo1 * v);
    uvs[(i + R * C) * 2] = ul0 + ul1 * u; uvs[(i + R * C) * 2 + 1] = 1 - (vl0 + vl1 * v);
  }
  const idx: number[] = [];
  for (let r = 0; r + 1 < R; r++) for (let c = 0; c + 1 < C; c++) {
    const a = r * C + c, b = a + 1, d = a + C, e = d + 1;
    idx.push(a, b, e, a, e, d);
    idx.push(a + R * C, e + R * C, b + R * C, a + R * C, d + R * C, e + R * C);
  }
  const edge: number[] = [];
  for (let c = 0; c < C; c++) edge.push(c);
  for (let r = 1; r < R; r++) edge.push(r * C + C - 1);
  for (let c = C - 2; c >= 0; c--) edge.push((R - 1) * C + c);
  for (let r = R - 2; r > 0; r--) edge.push(r * C);
  for (let k = 0; k < edge.length; k++) {
    const a = edge[k]!, b = edge[(k + 1) % edge.length]!;
    idx.push(a, a + R * C, b + R * C, a, b + R * C, b);
  }
  return { sub, R, C, vertices: nv, triangles: idx.length / 3, uvs, indices: Uint32Array.from(idx), positions: new Float32Array(nv * 3), normals: new Float32Array(nv * 3) };
}

/**
 * Fill positions / normals of the render mesh from the particles (bilinear subdivision; outer layer offset
 * +thickness/2 along the normal, lining −thickness/2). `outSign` = +1 / −1 selects which side of the grid normal
 * is the outside (decided once from the body position). Positions are written relative to `origin`.
 */
export function fillCapeMesh(m: CapeMesh, json: CapeJson, pos: ArrayLike<number>, outSign: number, origin: V3): void {
  const nc = json.cols, nr = json.rows, { R, C, sub } = m;
  const P = m.positions, N = m.normals, half = json.thickness / 2, off = R * C * 3;
  const G = new Float64Array(R * C * 3);
  for (let r = 0; r < R; r++) {
    const fr = r / sub, r0 = Math.min(Math.floor(fr), nr - 2), tr = fr - r0;
    for (let c = 0; c < C; c++) {
      const fc = c / sub, c0 = Math.min(Math.floor(fc), nc - 2), tc = fc - c0;
      const a = (r0 * nc + c0) * 3, b = a + 3, d = a + nc * 3, e = d + 3, o = (r * C + c) * 3;
      for (let k = 0; k < 3; k++) G[o + k] = (pos[a + k]! * (1 - tc) + pos[b + k]! * tc) * (1 - tr) + (pos[d + k]! * (1 - tc) + pos[e + k]! * tc) * tr;
    }
  }
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const o = (r * C + c) * 3;
    const a = (r * C + Math.max(c - 1, 0)) * 3, b = (r * C + Math.min(c + 1, C - 1)) * 3, u = (Math.max(r - 1, 0) * C + c) * 3, d = (Math.min(r + 1, R - 1) * C + c) * 3;
    const ex = G[b]! - G[a]!, ey = G[b + 1]! - G[a + 1]!, ez = G[b + 2]! - G[a + 2]!;
    const fx = G[d]! - G[u]!, fy = G[d + 1]! - G[u + 1]!, fz = G[d + 2]! - G[u + 2]!;
    let x = ey * fz - ez * fy, y = ez * fx - ex * fz, z = ex * fy - ey * fx;
    const l = (Math.hypot(x, y, z) || 1) * outSign;
    x /= l; y /= l; z /= l;
    P[o] = G[o]! + x * half - origin[0]; P[o + 1] = G[o + 1]! + y * half - origin[1]; P[o + 2] = G[o + 2]! + z * half - origin[2];
    N[o] = x; N[o + 1] = y; N[o + 2] = z;
    P[off + o] = G[o]! - x * half - origin[0]; P[off + o + 1] = G[o + 1]! - y * half - origin[1]; P[off + o + 2] = G[o + 2]! - z * half - origin[2];
    N[off + o] = -x; N[off + o + 1] = -y; N[off + o + 2] = -z;
  }
}
