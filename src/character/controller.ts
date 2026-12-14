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
export interface SoftOccluder { id: string; c: V3; r?: number; h?: V3; yaw?: number }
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
  /** Stage 4-R1 camera: things that may hide the character but must not push the camera — tree crowns, banners,
   * roof overhangs. Spheres (r) or boxes (h, yaw); `id` tells the renderer which single object to fade. */
  soft?(x: number, z: number, radius: number): SoftOccluder[];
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

/** Stage 4-R1.4 jump */
export const JUMP = {
  /** apex height above the take-off point (m) */
  height: 0.9,
  gravity: 9.81,
  /** a press this long before it becomes possible still jumps (s) */
  buffer: 0.1,
  /** a press this long after walking off an edge still jumps (s) */
  coyote: 0.08,
  /** crouch before the feet leave the ground (s) */
  start: 0.1,
  /** knee-bend after touch-down, movement slowed (s) */
  landing: 0.16,
  /** back to the normal stance (s) */
  recovery: 0.14,
  /** horizontal acceleration in the air (m/s²) — limited steering, the ground value is MOVE.accel */
  airAccel: 3.2,
  airTurn: 0.35,
  landSlow: 0.45,
  /** a drop larger than this under the feet starts a fall instead of being stepped down (m) */
  ledge: 0.45,
} as const;
export const JUMP_V0 = Math.sqrt(2 * JUMP.gravity * JUMP.height);
export type JumpPhase = "Grounded" | "JumpStart" | "Rising" | "Falling" | "Landing" | "Recovery";
export const airborne = (p: JumpPhase): boolean => p === "Rising" || p === "Falling";

export interface MoveInput {
  /** stick −1..1 (x = right, y = forward on screen) */
  x: number;
  y: number;
  run: boolean;
  /** camera yaw the stick is relative to */
  camYaw: number;
  /** jump button pressed this frame */
  jump?: boolean;
  /** jumping not allowed right now (an attack is running) */
  noJump?: boolean;
  /** 0…1 limit on the stick-driven speed (attacks) */
  speedScale?: number;
  /** 0…1 limit on the turn rate (attacks) */
  turnScale?: number;
  /** extra speed along the facing direction (m/s) — the step of an attack; goes through the same collision */
  lunge?: number;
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
  /** vertical speed (m/s, up positive) while airborne */
  vy: number;
  jump: JumpPhase;
  /** seconds in the current jump phase */
  jumpT: number;
  /** height of the feet above the ground under them (m) */
  air: number;
  /** downward speed at the last touch-down (m/s) */
  landSpeed: number;
  /** jumps started since the last teleport */
  jumps: number;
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
  readonly s: CharState = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, speed: 0, turnRate: 0, accel: 0, grounded: true, onDeck: false, blocked: "", stuckTime: 0, vy: 0, jump: "Grounded", jumpT: 0, air: 0, landSpeed: 0, jumps: 0 };
  travelled = 0;
  private jumpBuf = 0;
  private fellOff = false;
  private sinceGround = 0;
  private airMax = 0;
  constructor(private readonly world: WorldQuery) {}

  teleport(x: number, z: number, yaw: number): void {
    const s = this.s;
    s.x = x; s.z = z; s.yaw = yaw; s.vx = 0; s.vz = 0; s.speed = 0; s.turnRate = 0; s.accel = 0; s.stuckTime = 0; s.blocked = "";
    s.vy = 0; s.jump = "Grounded"; s.jumpT = 0; s.air = 0; s.landSpeed = 0; s.grounded = true;
    this.jumpBuf = 0; this.sinceGround = 0; this.fellOff = false;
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
    // ---- jump state machine (the vertical part; the pose is the animator's job)
    // a press shortly before touch-down is kept through the landing and used as soon as jumping is possible again
    this.jumpBuf = inp.jump ? JUMP.buffer : s.jump === "Landing" ? this.jumpBuf : Math.max(0, this.jumpBuf - dt);
    s.jumpT += dt;
    let inAir = airborne(s.jump);
    this.sinceGround = inAir ? this.sinceGround + dt : 0;
    const mayJump = !inp.noJump && (s.jump === "Grounded" || s.jump === "Recovery" || (s.jump === "Falling" && this.fellOff && this.sinceGround <= JUMP.coyote));
    if (this.jumpBuf > 0 && mayJump) {
      this.jumpBuf = 0;
      if (s.jump === "Falling") { s.jump = "Rising"; s.vy = JUMP_V0; s.jumps++; } // coyote: already off the ground, no crouch
      else s.jump = "JumpStart";
      this.fellOff = false;
      s.jumpT = 0;
    }
    if (s.jump === "JumpStart" && s.jumpT >= JUMP.start) {
      s.jump = "Rising"; s.jumpT = 0; s.vy = JUMP_V0; s.jumps++;
      this.airMax = Math.max(MOVE.walk, Math.hypot(s.vx, s.vz));
    } else if (s.jump === "Landing" && s.jumpT >= JUMP.landing) { s.jump = "Recovery"; s.jumpT = 0; }
    else if (s.jump === "Recovery" && s.jumpT >= JUMP.recovery) { s.jump = "Grounded"; s.jumpT = 0; }
    inAir = airborne(s.jump);
    const slow = s.jump === "Landing" ? JUMP.landSlow : s.jump === "Recovery" ? lerp(JUMP.landSlow, 1, s.jumpT / JUMP.recovery) : 1;
    let top = inp.run && mag > MOVE.runStick ? lerp(MOVE.walk, MOVE.run, (mag - MOVE.runStick) / (1 - MOVE.runStick)) : MOVE.walk * Math.min(1, mag / (inp.run ? MOVE.runStick : 0.85));
    top *= clamp(inp.speedScale ?? 1, 0, 1) * slow;
    if (inAir) top = Math.min(top, this.airMax);
    const lunge = inAir ? 0 : (inp.lunge ?? 0);
    const tvx = dx * top, tvz = dz * top;
    const sp0 = s.speed;
    // in the air: limited steering, and letting go of the stick does not brake
    const rate = inAir ? (mag > 0 ? JUMP.airAccel : 0.6) : mag > 0 ? MOVE.accel : MOVE.decel;
    const ddx = tvx - s.vx, ddz = tvz - s.vz, dl = Math.hypot(ddx, ddz), maxD = rate * dt;
    if (dl <= maxD) { s.vx = tvx; s.vz = tvz; } else { s.vx += (ddx / dl) * maxD; s.vz += (ddz / dl) * maxD; }
    // ---- heading turns towards the travel direction
    const sp = Math.hypot(s.vx, s.vz);
    let turn = 0;
    if (sp > 0.15 && mag > 0) {
      const want = Math.atan2(s.vx, s.vz);
      const d = wrapAngle(want - s.yaw);
      const tr = MOVE.turnRate * clamp(inp.turnScale ?? 1, 0, 1) * (inAir ? JUMP.airTurn : 1);
      const step = clamp(d * damp(12, dt), -tr * dt, tr * dt);
      s.yaw = wrapAngle(s.yaw + step);
      turn = step / dt;
    }
    s.turnRate = lerp(s.turnRate, turn, damp(14, dt));
    // ---- move with sub-steps, slide along whatever blocks
    const lx = Math.sin(s.yaw) * lunge, lz = Math.cos(s.yaw) * lunge;
    const dist = (sp + Math.abs(lunge)) * dt;
    const n = Math.max(1, Math.ceil(dist / 0.12));
    s.blocked = "";
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const sx = ((s.vx + lx) * dt) / n, sz = ((s.vz + lz) * dt) / n;
      const tryMove = (mx: number, mz: number): boolean => {
        const p = { x: s.x + mx, z: s.z + mz };
        // obstacles are solid at any height: nothing can be jumped over or landed inside
        const hit = this.pushOut(p, inAir ? this.groundAt(s.x, s.z, s.y).y : s.y);
        const why = this.walkable(p.x, p.z, s.x, s.z, s.y);
        if (why) { s.blocked = why; return false; }
        if (hit) s.blocked = "obstacle";
        moved += Math.hypot(p.x - s.x, p.z - s.z);
        s.x = p.x; s.z = p.z;
        if (inAir) return true;
        const g = this.groundAt(s.x, s.z, s.y);
        s.onDeck = g.deck;
        if (g.y < s.y - JUMP.ledge) {
          // the ground fell away (edge of the bridge deck, a terrain step): fall, with a short coyote window
          inAir = true; s.jump = "Falling"; s.jumpT = 0; s.vy = 0; this.fellOff = true; this.sinceGround = 0;
          this.airMax = Math.max(MOVE.walk, Math.hypot(s.vx, s.vz));
          return true;
        }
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
    if (inAir) {
      // exact for constant gravity, so the jump height does not depend on the frame rate
      s.y += s.vy * dt - 0.5 * JUMP.gravity * dt * dt;
      s.vy -= JUMP.gravity * dt;
      if (s.jump === "Rising" && s.vy <= 0) { s.jump = "Falling"; s.jumpT = 0; }
      if (s.y <= g.y && s.vy <= 0) {
        s.y = g.y;
        s.landSpeed = -s.vy;
        s.vy = 0;
        s.jump = "Landing"; s.jumpT = 0;
        this.fellOff = false;
        inAir = false;
      } else if (s.y < g.y) s.y = g.y; // rising into rising ground: stay on top of it
    } else s.y = lerp(s.y, g.y, damp(22, dt));
    s.onDeck = g.deck;
    s.grounded = !inAir;
    s.air = Math.max(0, s.y - g.y);
    // actual speed (after collision) drives the animation, so blocked characters do not run on the spot
    const real = moved / dt;
    s.speed = lerp(s.speed, Math.min(real, sp), damp(18, dt));
    if (mag === 0 && sp < 0.02) { s.speed = 0; s.vx = 0; s.vz = 0; }
    s.accel = lerp(s.accel, (s.speed - sp0) / dt, damp(10, dt));
    this.travelled += moved;
    // ---- anti-stuck: input held but no progress → nudge out along the terrain normal / away from obstacles
    if (mag > 0.3 && real < 0.05 && !inAir && (inp.speedScale ?? 1) > 0.2) s.stuckTime += dt;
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
  /** part of a crown's radius that counts as "leaves in the way" (crowns are not solid balls) */
  softFill: 1,
  /** at most this many soft objects are faded at once */
  softMax: 5,
  /** seconds an object stays faded after the line of sight is clear again (no flicker) */
  softHold: 0.4,
} as const;

export interface CamState { yaw: number; pitch: number; dist: number; tx: number; ty: number; tz: number; px: number; py: number; pz: number; hit: "" | "terrain" | "obstacle" | "box"; fade: string[] }

export class FollowCamera {
  readonly s: CamState = { yaw: 0, pitch: CAM.pitchDefault, dist: CAM.dist, tx: 0, ty: 0, tz: 0, px: 0, py: 0, pz: 0, hit: "", fade: [] };
  /** soft occluders currently between the camera and the character → seconds left before they are solid again */
  private readonly fadeTtl = new Map<string, number>();
  /** distance the player asked for (pinch / wheel) */
  wantDist: number = CAM.dist;
  constructor(private readonly world: WorldQuery) {}

  snap(ch: CharState): void {
    const s = this.s;
    s.yaw = ch.yaw;
    s.pitch = CAM.pitchDefault;
    s.tx = ch.x; s.ty = ch.y + CAM.targetHeight; s.tz = ch.z;
    s.dist = this.wantDist;
    this.fadeTtl.clear();
    s.fade = [];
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

  /** Stage 4-R1.3: which single soft objects (a tree crown, a banner, a roof overhang) sit on the line of sight.
   * Only those are faded by the renderer; everything else in the forest stays as it is. */
  private updateFade(dt: number, ch: CharState): void {
    const s = this.s, soft = this.world.soft;
    for (const [id, t] of this.fadeTtl) {
      if (t - dt <= 0) this.fadeTtl.delete(id);
      else this.fadeTtl.set(id, t - dt);
    }
    if (soft) {
      const P: V3 = [s.px, s.py, s.pz];
      // two sight lines: to the chest and to the head, so a crown hiding only the upper body still counts
      const ends: V3[] = [[ch.x, ch.y + 1.05, ch.z], [ch.x, ch.y + 1.65, ch.z]];
      const mx = (P[0] + ch.x) / 2, mz = (P[2] + ch.z) / 2;
      const hits: { id: string; d: number }[] = [];
      for (const o of soft(mx, mz, s.dist / 2 + 9)) {
        let hit = false;
        for (const T of ends) {
          const ab: V3 = [T[0] - P[0], T[1] - P[1], T[2] - P[2]];
          const L2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
          if (L2 < 1e-6) continue;
          if (o.r !== undefined) {
            const u = clamp(((o.c[0] - P[0]) * ab[0] + (o.c[1] - P[1]) * ab[1] + (o.c[2] - P[2]) * ab[2]) / L2, 0, 0.93);
            const dx = P[0] + ab[0] * u - o.c[0], dy = P[1] + ab[1] * u - o.c[1], dz = P[2] + ab[2] * u - o.c[2];
            if (dx * dx + dy * dy + dz * dz < o.r * o.r * CAM.softFill * CAM.softFill) hit = true;
            // the camera itself sitting in the outer leaves (cards reach a little past the nominal crown)
            const cx = P[0] - o.c[0], cy = P[1] - o.c[1], cz = P[2] - o.c[2];
            if (cx * cx + cy * cy + cz * cz < o.r * o.r * 1.3) hit = true;
          } else if (o.h) {
            const c = Math.cos(o.yaw ?? 0), sn = Math.sin(o.yaw ?? 0);
            for (let k = 0; k <= 12 && !hit; k++) {
              const u = (k / 12) * 0.93;
              const dx = P[0] + ab[0] * u - o.c[0], dy = P[1] + ab[1] * u - o.c[1], dz = P[2] + ab[2] * u - o.c[2];
              const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
              if (Math.abs(lx) < o.h[0] + 0.15 && Math.abs(dy) < o.h[1] + 0.15 && Math.abs(lz) < o.h[2] + 0.15) hit = true;
            }
          }
          if (hit) break;
        }
        // one object may be described by several shapes (a tree: upper and lower crown)
        if (hit && !hits.some((h) => h.id === o.id)) hits.push({ id: o.id, d: Math.hypot(o.c[0] - P[0], o.c[2] - P[2]) });
      }
      // nearest few only: never a whole stand of trees
      hits.sort((a, b) => a.d - b.d);
      for (const h of hits.slice(0, CAM.softMax)) this.fadeTtl.set(h.id, CAM.softHold);
    }
    s.fade = [...this.fadeTtl.keys()].sort();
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
    this.updateFade(dt, ch);
  }
}
