/**
 * Stage 3 — small geometry kit for authored structures (bridge, mill, castle, props). Pure and
 * engine-independent: builds flat-shaded triangle lists with box-projected world-scale UVs (texture
 * density stays constant across blocks of any size) and per-vertex colour (tint / moss / wear).
 * Winding follows Babylon's front-face rule: (p1 − p2) × (p3 − p2) points out of the surface.
 */
export type V3 = [number, number, number];
export type RGB = [number, number, number];

export class MeshKit {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  /** texture metres per UV unit (world-scale box mapping) */
  constructor(public uvScale = 1) {}

  get vertexCount(): number {
    return this.positions.length / 3;
  }
  get triangles(): number {
    return this.indices.length / 3;
  }

  /** planar quad a-b-c-d (counter-clockwise seen from the front), flat normal, box UVs */
  quad(a: V3, b: V3, c: V3, d: V3, col: RGB, uvOverride?: [number, number][]): void {
    const n = norm(cross(sub(a, b), sub(c, b)));
    // Babylon front face for triangle (p1, p2, p3) is (p1 − p2) × (p3 − p2): emit (a, b, c) when
    // that points along the face normal we want → we computed n from that rule; flip if needed so
    // n points "outward" = the caller's ordering defines it (counter-clockwise from the front).
    const base = this.vertexCount;
    const nn: V3 = [-n[0], -n[1], -n[2]];
    for (const [k, p] of [a, b, c, d].entries()) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(nn[0], nn[1], nn[2]);
      const uv = uvOverride ? uvOverride[k]! : boxUV(p, nn, this.uvScale);
      this.uvs.push(uv[0], uv[1]);
      this.colors.push(col[0], col[1], col[2], 1);
    }
    // (a, c, b) / (a, d, c): with a-b-c-d counter-clockwise seen from the front this satisfies
    // Babylon's rule (checked in tests via faceNormalBabylon)
    this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  tri(a: V3, b: V3, c: V3, col: RGB): void {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const base = this.vertexCount;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0], n[1], n[2]);
      const uv = boxUV(p, n, this.uvScale);
      this.uvs.push(uv[0], uv[1]);
      this.colors.push(col[0], col[1], col[2], 1);
    }
    this.indices.push(base, base + 2, base + 1);
  }

  /** 8-corner hexahedron (any convex block: box, wedge voussoir). Corner order: bottom 0-3 going
   * (−x,−z) → (+x,−z) → (+x,+z) → (−x,+z) in the block's own frame, top 4-7 above them
   * (checked by tests: every face's Babylon front normal points out of the block). */
  hexa(c: V3[], col: RGB, skip: Partial<Record<"bottom" | "top" | "f0" | "f1" | "f2" | "f3", boolean>> = {}): void {
    const [b0, b1, b2, b3, t0, t1, t2, t3] = c as [V3, V3, V3, V3, V3, V3, V3, V3];
    if (!skip.top) this.quad(t3, t2, t1, t0, col);
    if (!skip.bottom) this.quad(b0, b1, b2, b3, col);
    if (!skip.f0) this.quad(t0, t1, b1, b0, col);
    if (!skip.f1) this.quad(t1, t2, b2, b1, col);
    if (!skip.f2) this.quad(t2, t3, b3, b2, col);
    if (!skip.f3) this.quad(t3, t0, b0, b3, col);
  }

  /** oriented box: centre, half sizes, yaw (rad about +Y) */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number, col: RGB, skip: Parameters<MeshKit["hexa"]>[2] = {}): void {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x: number, y: number, z: number): V3 => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
    this.hexa([P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), P(-hx, hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), P(-hx, hy, hz)], col, skip);
  }

  /** cylinder / tapered tube between two points (radial segments), capped */
  cylinder(a: V3, b: V3, ra: number, rb: number, seg: number, col: RGB, caps = true): void {
    const axis = sub(b, a);
    const len = Math.hypot(...axis);
    const w = norm(axis);
    const u = norm(Math.abs(w[1]) < 0.9 ? cross(w, [0, 1, 0]) : cross(w, [1, 0, 0]));
    const v = cross(u, w);
    const ring = (o: V3, r: number, k: number): V3 => {
      const t = (k / seg) * Math.PI * 2;
      return [o[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r, o[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r, o[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r];
    };
    for (let k = 0; k < seg; k++) {
      const a0 = ring(a, ra, k), a1 = ring(a, ra, k + 1), b0 = ring(b, rb, k), b1 = ring(b, rb, k + 1);
      // smooth-ish side: per-vertex radial normals, UV u around, v along (metres)
      const base = this.vertexCount;
      const circ = 2 * Math.PI * Math.max(ra, rb);
      for (const [p, kk, vv] of [[a0, k, 0], [a1, k + 1, 0], [b1, k + 1, len], [b0, k, len]] as [V3, number, number][]) {
        const t = (kk / seg) * Math.PI * 2;
        const n: V3 = norm([u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)]);
        this.positions.push(...p);
        this.normals.push(...n);
        this.uvs.push(((kk / seg) * circ) / this.uvScale, vv / this.uvScale);
        this.colors.push(col[0], col[1], col[2], 1);
      }
      // cones: skip the zero-area half at a point end
      if (ra > 0.001) this.indices.push(base, base + 1, base + 2);
      if (rb > 0.001) this.indices.push(base, base + 2, base + 3);
    }
    if (caps) {
      for (let k = 0; k < seg; k++) {
        if (ra > 0.001) this.tri(a, ring(a, ra, k), ring(a, ra, k + 1), col);
        if (rb > 0.001) this.tri(b, ring(b, rb, k + 1), ring(b, rb, k), col);
      }
    }
  }

  append(o: MeshKit): void {
    const base = this.vertexCount;
    this.positions.push(...o.positions);
    this.normals.push(...o.normals);
    this.uvs.push(...o.uvs);
    this.colors.push(...o.colors);
    for (const i of o.indices) this.indices.push(i + base);
  }

  bounds(): { min: V3; max: V3 } {
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, this.positions[i + k]!);
        max[k] = Math.max(max[k]!, this.positions[i + k]!);
      }
    return { min, max };
  }

  finite(): boolean {
    return [this.positions, this.normals, this.uvs, this.colors].every((a) => a.every(Number.isFinite));
  }
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** world-scale box projection by dominant normal axis */
export function boxUV(p: V3, n: V3, s: number): [number, number] {
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  if (ay >= ax && ay >= az) return [p[0] / s, p[2] / s];
  if (ax >= az) return [p[2] / s, p[1] / s];
  return [p[0] / s, p[1] / s];
}

/** Babylon front-face normal of triangle i: (p1 − p2) × (p3 − p2) */
export function faceNormalBabylon(k: MeshKit, i: number): V3 {
  const P = (v: number): V3 => [k.positions[v * 3]!, k.positions[v * 3 + 1]!, k.positions[v * 3 + 2]!];
  const a = P(k.indices[i * 3]!), b = P(k.indices[i * 3 + 1]!), c = P(k.indices[i * 3 + 2]!);
  return cross(sub(a, b), sub(c, b));
}

/** deterministic RNG (mulberry-style) for block jitter */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
