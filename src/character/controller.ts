/**
 * Stage 4.8 — third-person character controller and follow camera (pure; world space = Babylon world,
 * left-handed, +Y up; heading yaw: forward = (sin yaw, 0, cos yaw)).
 *
 * The world is queried through WorldQuery (terrain height / normal, walkable bridge deck, water depth,
 * circular obstacles = tree trunks and rocks, oriented boxes = buildings and bridge parapets). No physics
 * engine: a capsule footprint (circle) is moved with sub-steps, pushed out of obstacles and slides along them.
 */
import { type V3, clamp, damp, lerp, wrapAngle } from "./mathx.ts";
import type { PlanarFrame } from "./animator.ts";

export interface Circle { x: number; z: number; r: number; h: number }
export interface Box { c: V3; h: V3; yaw: number }
export interface WorldQuery {
  /** terrain height (m) */
  height(x: number, z: number): number;
  normal(x: number, z: number): V3;
  /** walkable deck (bridge) height at a point, or null */
  deck(x: number, z: number): number | null;
  /** water depth (m, 0 = dry) */
  waterDepth(x: number, z: number): number;
  /** obstacles near a point (trees, rocks) */
  circles(x: number, z: number, radius: number): Circle[];
  boxes(): Box[];
  /** half extent of the playable square (m) */
  bound: number;
}

export const MOVE = {
  radius: 0.3,
  walk: 1.6,
  run: 4.0,
  /** stick deflection below which the character walks even with run on */
  runStick: 0.6,
  accel: 9,
  decel: 12,
  turnRate: 9.5, // rad/s cap for turning towards the move direction
  maxSlopeDeg: 40,
  maxWade: 0.28,
  stepUp: 0.38,
} as const;

export interface MoveInput {
  /** stick −1..1 (x = right, y = forward on screen) */
  x: number;
  y: number;
  run: boolean;
  /** camera yaw the stick is relative to */
  camYaw: number;
}

export interface CharState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  speed: number;
  /** rad/s */
  turnRate: number;
  /** m/s² along the travel direction */
  accel: number;
  grounded: boolean;
  onDeck: boolean;
  blocked: "" | "slope" | "water" | "bound" | "obstacle";
  stuckTime: number;
}

/** planar model ↔ world mapping for a character at (x, z) with heading yaw. Model: +Z front, +X = character's left. */
export function planarFrame(x: number, z: number, yaw: number): PlanarFrame {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return {
    // model left (+X) is world (−cos, 0, sin) in a left-handed +Y-up world; model front (+Z) is (sin, 0, cos)
    toWorld: (mx, mz) => [x - mx * c + mz * s, z + mx * s + mz * c],
    toModel: (wx, wz) => {
      const dx = wx - x, dz = wz - z;
      return [-dx * c + dz * s, dx * s + dz * c];
    },
  };
}

export class CharacterController {
  readonly s: CharState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, speed: 0, turnRate: 0, accel: 0, grounded: true, onDeck: false, blocked: "", stuckTime: 0 };
  travelled = 0;
  constructor(private readonly world: WorldQuery) {}

  teleport(x: number, z: number, yaw: number): void {
    const s = this.s;
    s.x = x; s.z = z; s.yaw = yaw; s.vx = 0; s.vz = 0; s.speed = 0; s.turnRate = 0; s.accel = 0; s.stuckTime = 0; s.blocked = "";
    s.y = this.groundAt(x, z, 1e9).y;
  }

  /** standing height at a point: the bridge deck wins when the character is close to its level */
  private groundAt(x: number, z: number, fromY: number): { y: number; deck: boolean } {
    const t = this.world.height(x, z);
    const d = this.world.deck(x, z);
    if (d !== null && d > t && (fromY > d - MOVE.stepUp - 0.25 || fromY > 1e8)) return { y: d, deck: true };
    return { y: t, deck: false };
  }

  private walkable(x: number, z: number, fromX: number, fromZ: number, fromY: number): "" | "slope" | "water" | "bound" {
    const w = this.world;
    if (Math.abs(x) > w.bound || Math.abs(z) > w.bound) return "bound";
    const g = this.groundAt(x, z, fromY);
    if (!g.deck) {
      if (w.waterDepth(x, z) > MOVE.maxWade) return "water";
      const d = Math.hypot(x - fromX, z - fromZ);
      const rise = g.y - fromY;
      // uphill steeper than the limit is refused; downhill is allowed up to a steeper bound so the character can always leave a slope
      // (tested per sub-step whatever its length: a slowed-down character must not creep up a wall)
      if (d > 1e-5 && rise > 0.003 && rise / d > Math.tan((MOVE.maxSlopeDeg * Math.PI) / 180)) return "slope";
      const n = w.normal(x, z);
      if (rise > 0.003 && n[1] < Math.cos(((MOVE.maxSlopeDeg + 6) * Math.PI) / 180)) return "slope";
    }
    return "";
  }

  private pushOut(p: { x: number; z: number }, y: number): boolean {
    const w = this.world;
    let hit = false;
    for (const c of w.circles(p.x, p.z, 3)) {
      if (y > c.h) continue;
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), R = c.r + MOVE.radius;
      if (d < R) {
        hit = true;
        if (d < 1e-6) { p.x += R; continue; }
        p.x = c.x + (dx / d) * R; p.z = c.z + (dz / d) * R;
      }
    }
    for (const b of w.boxes()) {
      if (y > b.c[1] + b.h[1] || y + 1.8 < b.c[1] - b.h[1]) continue;
      const dx = p.x - b.c[0], dz = p.z - b.c[2];
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const ex = b.h[0] + MOVE.radius, ez = b.h[2] + MOVE.radius;
      if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
        hit = true;
        const px = ex - Math.abs(lx), pz = ez - Math.abs(lz);
        let nx = lx, nz = lz;
        if (px < pz) nx = Math.sign(lx || 1) * ex;
        else nz = Math.sign(lz || 1) * ez;
        p.x = b.c[0] + nx * c + nz * s; p.z = b.c[2] - nx * s + nz * c;
      }
    }
    return hit;
  }

  update(dt: number, inp: MoveInput): void {
    const s = this.s;
    dt = clamp(dt, 0, 0.1);
    if (dt <= 0) return;
    // ---- desired velocity: camera-relative, analogue
    let mag = Math.hypot(inp.x, inp.y);
    let dx = 0, dz = 0;
    if (mag > 0.08) {
      const nx = inp.x / mag, ny = inp.y / mag;
      mag = Math.min(1, mag);
      const c = Math.cos(inp.camYaw), sn = Math.sin(inp.camYaw);
      // camera forward = (sin yaw, cos yaw), camera right = (cos yaw, −sin yaw)
      dx = nx * c + ny * sn; dz = -nx * sn + ny * c;
    } else mag = 0;
    const top = inp.run && mag > MOVE.runStick ? lerp(MOVE.walk, MOVE.run, (mag - MOVE.runStick) / (1 - MOVE.runStick)) : MOVE.walk * Math.min(1, mag / (inp.run ? MOVE.runStick : 0.85));
    const tvx = dx * top, tvz = dz * top;
    const sp0 = s.speed;
    const rate = mag > 0 ? MOVE.accel : MOVE.decel;
    const ddx = tvx - s.vx, ddz = tvz - s.vz, dl = Math.hypot(ddx, ddz), maxD = rate * dt;
    if (dl <= maxD) { s.vx = tvx; s.vz = tvz; } else { s.vx += (ddx / dl) * maxD; s.vz += (ddz / dl) * maxD; }
    // ---- heading turns towards the travel direction
    const sp = Math.hypot(s.vx, s.vz);
    let turn = 0;
    if (sp > 0.15 && mag > 0) {
      const want = Math.atan2(s.vx, s.vz);
      const d = wrapAngle(want - s.yaw);
      const step = clamp(d * damp(12, dt), -MOVE.turnRate * dt, MOVE.turnRate * dt);
      s.yaw = wrapAngle(s.yaw + step);
      turn = step / dt;
    }
    s.turnRate = lerp(s.turnRate, turn, damp(14, dt));
    // ---- move with sub-steps, slide along whatever blocks
    const dist = sp * dt;
    const n = Math.max(1, Math.ceil(dist / 0.12));
    s.blocked = "";
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const sx = (s.vx * dt) / n, sz = (s.vz * dt) / n;
      const tryMove = (mx: number, mz: number): boolean => {
        const p = { x: s.x + mx, z: s.z + mz };
        const hit = this.pushOut(p, s.y);
        const why = this.walkable(p.x, p.z, s.x, s.z, s.y);
        if (why) { s.blocked = why; return false; }
        if (hit) s.blocked = "obstacle";
        moved += Math.hypot(p.x - s.x, p.z - s.z);
        s.x = p.x; s.z = p.z;
        const g = this.groundAt(s.x, s.z, s.y);
        s.onDeck = g.deck;
        // follow the ground: snap down small drops, ease over larger ones
        s.y = g.y > s.y ? g.y : lerp(s.y, g.y, 0.6);
        return true;
      };
      if (!tryMove(sx, sz)) {
        // slide: try each axis on its own (keeps the character moving along walls, banks and steep slopes)
        if (!(Math.abs(sx) > 1e-6 && tryMove(sx, 0)) && !(Math.abs(sz) > 1e-6 && tryMove(0, sz))) {
          s.vx *= 0.5; s.vz *= 0.5;
          break;
        }
      }
    }
    const g = this.groundAt(s.x, s.z, s.y);
    s.y = lerp(s.y, g.y, damp(22, dt));
    s.onDeck = g.deck;
    // actual speed (after collision) drives the animation, so blocked characters do not run on the spot
    const real = moved / dt;
    s.speed = lerp(s.speed, Math.min(real, sp), damp(18, dt));
    if (mag === 0 && sp < 0.02) { s.speed = 0; s.vx = 0; s.vz = 0; }
    s.accel = lerp(s.accel, (s.speed - sp0) / dt, damp(10, dt));
    this.travelled += moved;
    // ---- anti-stuck: input held but no progress → nudge out along the terrain normal / away from obstacles
    if (mag > 0.3 && real < 0.05) s.stuckTime += dt;
    else s.stuckTime = 0;
    if (s.stuckTime > 0.8) {
      const p = { x: s.x, z: s.z };
      this.pushOut(p, s.y);
      const nrm = this.world.normal(s.x, s.z);
      p.x += nrm[0] * 0.15; p.z += nrm[2] * 0.15;
      if (!this.walkable(p.x, p.z, s.x, s.z, 1e9 - 1)) { s.x = p.x; s.z = p.z; }
      s.stuckTime = 0.4;
    }
  }

  /** unit travel direction in model space (forward = [0,0,1]) for the animator */
  moveLocal(): V3 {
    const s = this.s, sp = Math.hypot(s.vx, s.vz);
    if (sp < 0.05) return [0, 0, 1];
    const f = planarFrame(0, 0, s.yaw).toModel(s.vx / sp, s.vz / sp);
    return [f[0], 0, f[1]];
  }
}

// ---------------------------------------------------------------- follow camera
export const CAM = {
  /** field of view in degrees, measured HORIZONTALLY in landscape (the main platform): 70° horizontal ≈ 36° vertical
   * on a 19.5:9 iPhone. In portrait the same value is applied vertically. */
  fovDeg: 70,
  dist: 4.8,
  minDist: 0.9,
  maxDist: 5.0,
  targetHeight: 1.42,
  /** pitch: 0 = level, + = camera above looking down */
  pitchMin: -0.75,
  pitchMax: 1.15,
  pitchDefault: 0.2,
  pad: 0.3,
  headClear: 0.55,
} as const;

export interface CamState { yaw: number; pitch: number; dist: number; tx: number; ty: number; tz: number; px: number; py: number; pz: number; hit: "" | "terrain" | "obstacle" | "box" }

export class FollowCamera {
  readonly s: CamState = { yaw: 0, pitch: CAM.pitchDefault, dist: CAM.dist, tx: 0, ty: 0, tz: 0, px: 0, py: 0, pz: 0, hit: "" };
  /** distance the player asked for (pinch / wheel) */
  wantDist: number = CAM.dist;
  constructor(private readonly world: WorldQuery) {}

  snap(ch: CharState): void {
    const s = this.s;
    s.yaw = ch.yaw;
    s.pitch = CAM.pitchDefault;
    s.tx = ch.x; s.ty = ch.y + CAM.targetHeight; s.tz = ch.z;
    s.dist = this.wantDist;
    this.place(this.wantDist);
  }

  rotate(dYaw: number, dPitch: number): void {
    const s = this.s;
    s.yaw = wrapAngle(s.yaw + dYaw);
    s.pitch = clamp(s.pitch + dPitch, CAM.pitchMin, CAM.pitchMax);
  }

  zoom(delta: number): void {
    this.wantDist = clamp(this.wantDist + delta, 3.5, CAM.maxDist);
  }

  private at(d: number): V3 {
    const s = this.s, cp = Math.cos(s.pitch);
    return [s.tx - Math.sin(s.yaw) * cp * d, s.ty + Math.sin(s.pitch) * d, s.tz - Math.cos(s.yaw) * cp * d];
  }

  private blockedAt(p: V3): "" | "terrain" | "obstacle" | "box" {
    const w = this.world;
    const cx = clamp(p[0], -w.bound - 1.5, w.bound + 1.5), cz = clamp(p[2], -w.bound - 1.5, w.bound + 1.5);
    const g = Math.max(w.height(cx, cz), w.deck(cx, cz) ?? -1e9);
    if (p[1] < g + CAM.pad) return "terrain";
    for (const c of w.circles(p[0], p[2], 2)) if (p[1] < c.h + 0.1 && Math.hypot(p[0] - c.x, p[2] - c.z) < c.r + CAM.pad) return "obstacle";
    for (const b of w.boxes()) {
      const dx = p[0] - b.c[0], dy = p[1] - b.c[1], dz = p[2] - b.c[2];
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) < b.h[0] + CAM.pad && Math.abs(dy) < b.h[1] + CAM.pad && Math.abs(lz) < b.h[2] + CAM.pad) return "box";
    }
    return "";
  }

  /** free distance along the boom (≤ want): the first blocked sample pulls the camera in front of the obstacle */
  private clearDist(want: number): { d: number; hit: CamState["hit"] } {
    const N = 14;
    for (let i = 1; i <= N; i++) {
      const d = (want * i) / N;
      if (d < CAM.headClear) continue;
      const hit = this.blockedAt(this.at(d));
      if (hit) return { d: Math.max(CAM.minDist, (want * (i - 1)) / N - 0.1), hit };
    }
    return { d: want, hit: "" };
  }

  private place(d: number): void {
    const s = this.s;
    const p = this.at(d);
    // last line of defence: never below the ground even when pulled in to the minimum distance
    const w = this.world, b = w.bound + 1.5;
    const g = Math.max(w.height(clamp(p[0], -b, b), clamp(p[2], -b, b)), w.deck(p[0], p[2]) ?? -1e9);
    s.px = p[0]; s.py = Math.max(p[1], g + CAM.pad * 0.8); s.pz = p[2];
  }

  update(dt: number, ch: CharState): void {
    const s = this.s;
    dt = clamp(dt, 0, 0.1);
    // smooth follow of the look-at point (faster vertically on stairs / slopes would bob: keep it gentle)
    const k = damp(14, dt), ky = damp(7, dt);
    s.tx = lerp(s.tx, ch.x, k); s.tz = lerp(s.tz, ch.z, k);
    s.ty = lerp(s.ty, ch.y + CAM.targetHeight, ky);
    const c = this.clearDist(this.wantDist);
    s.hit = c.hit;
    // pull in immediately (never clip), ease back out slowly (no popping when the obstacle passes)
    s.dist = c.d < s.dist ? lerp(s.dist, c.d, damp(40, dt)) : lerp(s.dist, c.d, damp(2.5, dt));
    if (c.d < s.dist && this.blockedAt(this.at(s.dist))) s.dist = c.d;
    this.place(s.dist);
  }
}
