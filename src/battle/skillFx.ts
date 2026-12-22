/**
 * Stage 6 — skill effects (pure geometry; the Babylon side only uploads the buffers). Everything that glows — light
 * blades, shock rings, rune circles, pillars, motes — is written into one additive triangle batch per frame, so the
 * whole show costs one draw call and no textures. Colours fade to black, which is invisible under additive blending.
 */
import type { V3 } from "../character/mathx.ts";
import type { BattleSim } from "./battleCore.ts";
import { JUDGE, NOVA_RADIUS, WAVE } from "./battleCore.ts";
import type { SkillId } from "./skills.ts";

export type Col = readonly [number, number, number];
export const FX_COL = {
  azure: [0.22, 0.62, 1.0], ice: [0.62, 0.9, 1.0], wind: [0.3, 1.0, 0.78], star: [0.62, 0.46, 1.0], gold: [1.0, 0.72, 0.28], pale: [1.0, 0.94, 0.78], ember: [1.0, 0.34, 0.1], thorn: [0.95, 0.16, 0.34],
} as const satisfies Record<string, Col>;

export const FX_MAX_QUADS = 900;

interface Mote { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; dur: number; size: number; c: Col; g: number; drag: number }
interface Anim { t: number; dur: number; draw: (k: number, t: number) => void }

const smooth = (k: number): number => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };
const easeOut = (k: number): number => 1 - Math.pow(1 - Math.max(0, Math.min(1, k)), 3);

export class FxBatch {
  readonly pos = new Float32Array(FX_MAX_QUADS * 12);
  readonly col = new Float32Array(FX_MAX_QUADS * 16);
  quads = 0;
  dropped = 0;
  private readonly motes: Mote[] = [];
  private readonly anims: Anim[] = [];
  private cam: V3 = [0, 0, 0];
  private right: V3 = [1, 0, 0];
  private up: V3 = [0, 1, 0];
  private seed = 9176;
  constructor(private readonly ground: (x: number, z: number) => number) { for (let i = 3; i < this.col.length; i += 4) this.col[i] = 1; }

  private rnd(): number { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  get busy(): boolean { return this.motes.length > 0 || this.anims.length > 0; }
  clear(): void { this.motes.length = 0; this.anims.length = 0; this.quads = 0; }

  /** four corners, a colour and a brightness for each */
  private quad(a: V3, b: V3, c: V3, d: V3, col: Col, ia: number, ib: number, ic: number, id: number): void {
    if (this.quads >= FX_MAX_QUADS) { this.dropped++; return; }
    const p = this.pos, q = this.col, i = this.quads * 12, j = this.quads * 16;
    p[i] = a[0]; p[i + 1] = a[1]; p[i + 2] = a[2]; p[i + 3] = b[0]; p[i + 4] = b[1]; p[i + 5] = b[2];
    p[i + 6] = c[0]; p[i + 7] = c[1]; p[i + 8] = c[2]; p[i + 9] = d[0]; p[i + 10] = d[1]; p[i + 11] = d[2];
    const I = [ia, ib, ic, id];
    for (let k = 0; k < 4; k++) {
      const v = Math.max(0, I[k]!), o = j + k * 4;
      // above 1 the colour runs towards white: a hot core instead of a flat tint
      const w = Math.max(0, v - 1) * 0.5;
      q[o] = Math.min(1, col[0] * v + w); q[o + 1] = Math.min(1, col[1] * v + w); q[o + 2] = Math.min(1, col[2] * v + w);
    }
    this.quads++;
  }

  /** a vertical beam that always turns its flat side to the camera: hot in the middle, black at the edges */
  private beam(x: number, y0: number, y1: number, z: number, w: number, col: Col, lo: number, hi: number): void {
    const dx = this.cam[0] - x, dz = this.cam[2] - z, l = Math.hypot(dx, dz) || 1, rx = dz / l, rz = -dx / l;
    const P = (s: number, y: number): V3 => [x + rx * w * s, y, z + rz * w * s];
    this.quad(P(-1, y0), P(0, y0), P(0, y1), P(-1, y1), col, 0, lo, hi, 0);
    this.quad(P(0, y0), P(1, y0), P(1, y1), P(0, y1), col, lo, 0, 0, hi);
  }

  /** ring lying on the ground (follows its shape): brightest at `r`, fading over `inner` inwards and `outer` outwards */
  private ring(x: number, z: number, r: number, inner: number, outer: number, col: Col, v: number, seg = 40, lift = 0.09): void {
    const at = (a: number, q: number): V3 => { const px = x + Math.sin(a) * q, pz = z + Math.cos(a) * q; return [px, this.ground(px, pz) + lift, pz]; };
    const r0 = Math.max(0, r - inner), r2 = r + outer;
    let A = at(0, r0), B = at(0, r), C = at(0, r2);
    for (let i = 1; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, a1 = at(a, r0), b1 = at(a, r), c1 = at(a, r2);
      this.quad(A, B, b1, a1, col, 0, v, v, 0);
      this.quad(B, C, c1, b1, col, v, 0, 0, v);
      A = a1; B = b1; C = c1;
    }
  }

  /** a glowing line on the ground, in short steps so that it follows the slope */
  private line(x0: number, z0: number, x1: number, z1: number, w: number, col: Col, v0: number, v1: number, lift = 0.1, steps = 4): void {
    const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1, nx = (dz / l) * w, nz = (-dx / l) * w;
    for (let i = 0; i < steps; i++) {
      const p = i / steps, q = (i + 1) / steps, vp = v0 + (v1 - v0) * p, vq = v0 + (v1 - v0) * q;
      const ax = x0 + dx * p, az = z0 + dz * p, bx = x0 + dx * q, bz = z0 + dz * q, ay = this.ground(ax, az) + lift, by = this.ground(bx, bz) + lift;
      this.quad([ax - nx, ay, az - nz], [ax, ay, az], [bx, by, bz], [bx - nx, by, bz - nz], col, 0, vp, vq, 0);
      this.quad([ax, ay, az], [ax + nx, ay, az + nz], [bx + nx, by, bz + nz], [bx, by, bz], col, vp, 0, 0, vq);
    }
  }

  /** wall of light standing on a circle, fading upwards */
  private wall(x: number, z: number, r: number, h: number, col: Col, v: number, seg = 32): void {
    let px = x, pz = z + r, py = this.ground(px, pz);
    for (let i = 1; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, qx = x + Math.sin(a) * r, qz = z + Math.cos(a) * r, qy = this.ground(qx, qz);
      // uneven height: licks of light instead of a pipe
      const h0 = h * (0.65 + 0.35 * Math.sin((i - 1) * 2.7)), h1 = h * (0.65 + 0.35 * Math.sin(i * 2.7));
      this.quad([px, py, pz], [qx, qy, qz], [qx, qy + h1, qz], [px, py + h0, pz], col, v, v, 0, 0);
      px = qx; pz = qz; py = qy;
    }
  }

  /** crescent blade: a curved strip, sharp and bright on the leading edge; `tilt` leans it out of the horizontal */
  private crescent(x: number, y: number, z: number, yaw: number, half: number, depth: number, tilt: number, col: Col, v: number): void {
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = fz, rz = -fx, N = 16;
    const P = (s: number, back: number): V3 => {
      const side = s * half, fwd = (1 - s * s) * depth - back;
      return [x + rx * side * Math.cos(tilt) + fx * fwd, y + side * Math.sin(tilt), z + rz * side * Math.cos(tilt) + fz * fwd];
    };
    for (let i = 0; i < N; i++) {
      const s0 = (i / N) * 2 - 1, s1 = ((i + 1) / N) * 2 - 1, t0 = 1 - s0 * s0, t1 = 1 - s1 * s1;
      this.quad(P(s0, 0), P(s1, 0), P(s1, 0.22 * t1), P(s0, 0.22 * t0), col, v * 1.9 * t0, v * 1.9 * t1, v * 0.9 * t1, v * 0.9 * t0);
      this.quad(P(s0, 0.22 * t0), P(s1, 0.22 * t1), P(s1, 1.5 * t1), P(s0, 1.5 * t0), col, v * 0.7 * t0, v * 0.7 * t1, 0, 0);
    }
  }

  /** star-shaped light sprite facing the camera */
  private glow(x: number, y: number, z: number, size: number, col: Col, v: number, stretch = 1): void {
    const r = this.right, u = this.up, c: V3 = [x, y, z];
    const P = (a: number, b: number): V3 => [x + (r[0] * a + u[0] * b) * size, y + (r[1] * a + u[1] * b) * size, z + (r[2] * a + u[2] * b) * size];
    const s = stretch, w = 0.3;
    this.quad(c, P(w, w), P(0, s), P(-w, w), col, v, 0, 0, 0);
    this.quad(c, P(-w, -w), P(0, -s), P(w, -w), col, v, 0, 0, 0);
    this.quad(c, P(w, -w), P(1, 0), P(w, w), col, v, 0, 0, 0);
    this.quad(c, P(-w, w), P(-1, 0), P(-w, -w), col, v, 0, 0, 0);
  }

  private mote(x: number, y: number, z: number, vx: number, vy: number, vz: number, dur: number, size: number, c: Col, g = 0, drag = 2): void {
    if (this.motes.length >= 170) this.motes.shift();
    this.motes.push({ x, y, z, vx, vy, vz, t: 0, dur, size, c, g, drag });
  }
  private burst(x: number, y: number, z: number, n: number, speed: number, up: number, c: Col, size = 0.12, dur = 0.8, g = 5): void {
    for (let i = 0; i < n; i++) {
      const a = this.rnd() * Math.PI * 2, s = speed * (0.35 + 0.65 * this.rnd());
      this.mote(x, y, z, Math.sin(a) * s, up * (0.3 + this.rnd()), Math.cos(a) * s, dur * (0.6 + 0.6 * this.rnd()), size * (0.6 + 0.8 * this.rnd()), i % 4 === 0 ? FX_COL.pale : c, g, 1.6);
    }
  }
  private add(dur: number, draw: Anim["draw"]): void { if (this.anims.length < 110) this.anims.push({ t: 0, dur, draw }); }

  // ---------------------------------------------------------------------------------------------- what happens when
  /** a skill starts: light gathers on the character */
  cast(id: SkillId, at: () => V3): void {
    const c = id === "moon" ? FX_COL.azure : id === "dash" ? FX_COL.wind : id === "nova" ? FX_COL.star : FX_COL.gold;
    this.add(0.42, (k) => {
      const p = at(), v = Math.sin(Math.PI * k);
      this.ring(p[0], p[2], 1.5 * (1 - 0.6 * k), 0.25, 0.12, c, 0.9 * v, 28);
      this.glow(p[0], p[1] + 1.25, p[2], 0.75 * v, c, 0.8 * v, 1.5);
    });
    if (id === "dash") return;
    const p = at();
    for (let i = 0; i < 14; i++) { const a = this.rnd() * 6.283, r = 1.2 + this.rnd(); this.mote(p[0] + Math.sin(a) * r, p[1] + 0.3 + this.rnd() * 1.4, p[2] + Math.cos(a) * r, -Math.sin(a) * r * 3, 0.8, -Math.cos(a) * r * 3, 0.36, 0.1, c, 0, 0); }
  }

  /** the effect itself */
  skill(id: SkillId, p: V3, yaw: number): void {
    const [x, y, z] = p, fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (id === "moon") this.burst(x + fx, y + 1.1, z + fz, 12, 4, 1.5, FX_COL.ice, 0.1, 0.45, 2);
    else if (id === "nova") {
      this.add(0.75, (k) => {
        const e = easeOut(k), v = 1 - k;
        this.ring(x, z, NOVA_RADIUS * e, 0.7, 0.25, FX_COL.star, 1.15 * v, 44);
        this.ring(x, z, NOVA_RADIUS * 0.72 * easeOut(k * 0.9), 0.35, 0.2, FX_COL.ice, 0.6 * v, 32);
        this.wall(x, z, NOVA_RADIUS * e, 1.5 * v, FX_COL.star, 0.8 * v);
      });
      this.add(1.1, (k) => {
        // eight-pointed star burnt into the ground
        const v = 1 - smooth(k), n = 8, R = NOVA_RADIUS * 0.8 * easeOut(k * 3);
        for (let i = 0; i < n; i++) { const a = yaw + (i / n) * Math.PI * 2, r = i % 2 ? R * 0.6 : R; this.line(x, z, x + Math.sin(a) * r, z + Math.cos(a) * r, 0.16, FX_COL.star, 1.0 * v, 0, 0.1, 3); }
      });
      this.add(0.3, (k) => this.glow(x, y + 0.9, z, 2.6 * easeOut(k), FX_COL.star, 1.5 * (1 - k)));
      this.burst(x, y + 0.5, z, 34, 9, 4, FX_COL.star, 0.13, 0.8);
    } else if (id === "judge") this.burst(x, y + 1.4, z, 18, 3, 6, FX_COL.gold, 0.1, 0.9, -1);
  }

  /** the dash leaves streaks of wind behind it */
  dashTrail(x0: number, z0: number, x1: number, z1: number, y: number): void {
    const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz);
    if (l < 0.02) return;
    const nx = dz / l, nz = -dx / l;
    for (let i = 0; i < 4; i++) {
      const s = (this.rnd() - 0.5) * 1.1, h = 0.25 + this.rnd() * 1.4, a: V3 = [x0 - dx * 0.7 + nx * s, y + h, z0 - dz * 0.7 + nz * s], b: V3 = [x1 + nx * s, y + h, z1 + nz * s], t = 0.02 + this.rnd() * 0.035;
      this.add(0.32, (k) => { const v = (1 - k) * 1.3; this.quad(a, [a[0], a[1] + t, a[2]], [b[0], b[1] + t, b[2]], b, FX_COL.wind, 0, 0, v, v); });
    }
    this.mote(x1, y + 0.3 + this.rnd() * 1.2, z1, nx * (this.rnd() - 0.5) * 3, 0.6, nz * (this.rnd() - 0.5) * 3, 0.5, 0.09, FX_COL.wind, 0, 3);
  }

  /** a blade of light lands */
  strike(p: V3, r: number, big: boolean): void {
    const [x, y, z] = p, c = FX_COL.gold;
    this.add(big ? 1.0 : 0.42, (k) => {
      const v = Math.pow(1 - k, 1.5), w = (big ? 1.5 : 0.36) * (1 - 0.55 * k), top = y + (big ? 26 : 15);
      this.beam(x, y, y + 1.6, z, w * 2.2, c, big ? 0 : 0.55 * v, 0.5 * v); // the halo fades in above the ground (no hard edge)
      this.beam(x, y + 1.6, top, z, w * 2.2, c, 0.5 * v, 0.1 * v);
      this.beam(x, y, top, z, w * 0.8, FX_COL.pale, 1.9 * v, 0.5 * v);
    });
    this.add(big ? 0.9 : 0.5, (k) => { this.ring(x, z, r * easeOut(k), big ? 1.6 : 0.6, 0.25, c, (big ? 1.8 : 1.2) * (1 - k), big ? 48 : 22); if (big) this.wall(x, z, r * 0.9 * easeOut(k), 3 * (1 - k), c, 0.9 * (1 - k)); });
    this.burst(x, y + 0.3, z, big ? 46 : 7, big ? 11 : 4, big ? 8 : 3.5, c, big ? 0.17 : 0.1, big ? 1.1 : 0.6);
  }

  /** sparks where a skill cuts into a body */
  impact(p: V3, id: SkillId): void {
    const c = id === "moon" ? FX_COL.ice : id === "dash" ? FX_COL.wind : id === "nova" ? FX_COL.star : FX_COL.gold;
    this.burst(p[0], p[1], p[2], 6, 5, 3, c, 0.09, 0.45);
    this.add(0.18, (k) => this.glow(p[0], p[1], p[2], 0.5 + 1.1 * easeOut(k), c, 1.5 * (1 - k)));
  }

  slam(p: V3, r: number): void {
    const [x, y, z] = p;
    this.add(0.7, (k) => { this.ring(x, z, r * easeOut(k), 1.2, 0.3, FX_COL.ember, 1.6 * (1 - k), 44); this.wall(x, z, r * easeOut(k), 1.3 * (1 - k), FX_COL.ember, 0.9 * (1 - k)); });
    this.burst(x, y + 0.3, z, 30, 8, 5, FX_COL.ember, 0.13, 0.8, 9);
  }
  howl(p: V3): void { for (let i = 0; i < 3; i++) this.add(0.5 + i * 0.3, (k) => this.ring(p[0], p[2], 1 + 8 * k, 0.5, 0.2, FX_COL.thorn, 1.1 * (1 - k))); }
  summon(p: V3): void {
    this.add(0.7, (k) => { const v = 1 - k; this.beam(p[0], p[1], p[1] + 3.2 * v, p[2], 0.8 * v, FX_COL.thorn, 1.2 * v, 0); this.ring(p[0], p[2], 1.3 * easeOut(k), 0.6, 0.2, FX_COL.thorn, 1.3 * v, 24); });
    this.burst(p[0], p[1] + 0.2, p[2], 10, 2.5, 4, FX_COL.thorn, 0.1, 0.7, 2);
  }
  guardBreak(p: V3): void {
    this.add(0.35, (k) => this.glow(p[0], p[1], p[2], 3 * easeOut(k), FX_COL.pale, 1.8 * (1 - k)));
    this.add(0.6, (k) => this.ring(p[0], p[2], 3.4 * easeOut(k), 0.7, 0.2, FX_COL.pale, 1.4 * (1 - k)));
    this.burst(p[0], p[1], p[2], 26, 8, 5, FX_COL.pale, 0.12, 0.8);
  }
  levelUp(at: () => V3): void {
    this.add(1.3, (k) => { const p = at(), v = Math.sin(Math.PI * Math.min(1, k * 1.2)) * (1 - k * 0.5); this.beam(p[0], p[1], p[1] + 5, p[2], 0.9, FX_COL.gold, 0.7 * v, 0); this.ring(p[0], p[2], 0.6 + 1.3 * easeOut(k), 0.5, 0.15, FX_COL.gold, 1.2 * v, 28); });
    const p = at();
    this.burst(p[0], p[1] + 0.2, p[2], 24, 1.6, 4.5, FX_COL.gold, 0.1, 1.2, -0.5);
  }

  // ---------------------------------------------------------------------------------------------- one frame
  build(dt: number, sim: BattleSim, cam: V3, right: V3, up: V3): number {
    this.quads = 0;
    this.cam = cam; this.right = right; this.up = up;
    // 蒼月斬: two crossed crescents and the light they shed
    for (const w of sim.waves) {
      const k = w.dist / WAVE.range, v = Math.min(1, w.dist / 0.8) * (k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1), y = w.y + 1.05;
      this.crescent(w.x, y, w.z, w.yaw, WAVE.half * 1.4, 1.0, 0.5, FX_COL.azure, 1.25 * v);
      this.crescent(w.x, y, w.z, w.yaw, WAVE.half * 1.05, 0.8, -0.75, FX_COL.ice, 0.8 * v);
      this.ring(w.x, w.z, 0.9, 0.9, 0.5, FX_COL.azure, 0.35 * v, 16);
      if (dt > 0) for (let i = 0; i < 2; i++) { const s = (this.rnd() - 0.5) * 2.4; this.mote(w.x + Math.cos(w.yaw) * s, y + (this.rnd() - 0.5) * 0.6, w.z - Math.sin(w.yaw) * s, 0, 0.7, 0, 0.5, 0.09, FX_COL.ice, 0, 1); }
    }
    // 天穹裁決: the seal on the ground while the blades fall
    const j = sim.judgeAt;
    if (j) {
      const v = Math.min(1, j.t / 0.25) * Math.max(0, Math.min(1, (JUDGE.bigAt + 0.7 - j.t) / 0.5)), R = JUDGE.bigR * easeOut(Math.min(1, j.t / 0.35));
      this.ring(j.x, j.z, R, 0.35, 0.12, FX_COL.gold, 1.3 * v, 48);
      this.ring(j.x, j.z, R * 0.66, 0.18, 0.1, FX_COL.pale, 0.8 * v, 36);
      for (let t = 0; t < 2; t++) for (let i = 0; i < 3; i++) {
        const a = j.t * (t ? -0.9 : 0.9) + t * 0.5236 * 2 + (i * Math.PI * 2) / 3, b = a + (Math.PI * 2) / 3, q = R * 0.97;
        this.line(j.x + Math.sin(a) * q, j.z + Math.cos(a) * q, j.x + Math.sin(b) * q, j.z + Math.cos(b) * q, 0.09, FX_COL.gold, 0.95 * v, 0.95 * v, 0.1, 5);
      }
      // the last blade announces itself: a thread of light that swells
      const pre = smooth((j.t - JUDGE.bigAt + 0.55) / 0.55);
      if (pre > 0 && j.t < JUDGE.bigAt) { const y = this.ground(j.x, j.z); this.beam(j.x, y, y + 26, j.z, 0.12 + 0.35 * pre, FX_COL.pale, 0.8 * pre, 0.5 * pre); }
      if (dt > 0) { const a = this.rnd() * 6.283, r = R * Math.sqrt(this.rnd()), px = j.x + Math.sin(a) * r, pz = j.z + Math.cos(a) * r; this.mote(px, this.ground(px, pz) + 0.1, pz, 0, 2.5 + this.rnd() * 2, 0, 0.9, 0.09, FX_COL.gold, 0, 0.5); }
    }
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i]!;
      a.t += dt;
      if (a.t >= a.dur) { this.anims.splice(i, 1); continue; }
      a.draw(a.t / a.dur, a.t);
    }
    for (let i = this.motes.length - 1; i >= 0; i--) {
      const m = this.motes[i]!;
      m.t += dt;
      if (m.t >= m.dur) { this.motes.splice(i, 1); continue; }
      const dr = Math.exp(-m.drag * dt);
      m.vx *= dr; m.vz *= dr; m.vy -= m.g * dt;
      m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt;
      // sparks: a thin sliver drawn out along its flight, hot at the head, dark at the tail
      const k = m.t / m.dur, s = m.size * 0.3 * (1 - 0.6 * k), v = 1.5 * (1 - k * k), sp = Math.hypot(m.vx, m.vy, m.vz) || 1;
      const len = s * 1.4 + Math.min(0.55, sp * 0.045), ax = m.vx / sp, ay = m.vy / sp, az = m.vz / sp;
      const cx = this.cam[0] - m.x, cy = this.cam[1] - m.y, cz = this.cam[2] - m.z;
      let sx = ay * cz - az * cy, sy = az * cx - ax * cz, sz = ax * cy - ay * cx;
      const sl = Math.hypot(sx, sy, sz) || 1; sx *= s / sl; sy *= s / sl; sz *= s / sl;
      this.quad([m.x + ax * s * 1.4, m.y + ay * s * 1.4, m.z + az * s * 1.4], [m.x + sx, m.y + sy, m.z + sz], [m.x - ax * len, m.y - ay * len, m.z - az * len], [m.x - sx, m.y - sy, m.z - sz], m.c, v * 1.2, v, 0, v);
    }
    return this.quads;
  }
}
