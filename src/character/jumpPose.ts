/**
 * Stage 4-R2 — jump pose (pure, no Babylon).
 *
 * Replaces the Stage 4-R1 jump layer. The pose is built from keyed curves (monotone cubic interpolation between
 * authored keys) on top of the standing pose, and every curve is driven by the controller's real state:
 *   · JumpStart (anticipation) and Takeoff (push-off) by the time on the ground; the feet are locked in world space
 *   · Rising / Apex / Falling by the vertical speed (u = 0 at take-off, 0.5 at the apex, 1 back at take-off level)
 *   · the reach for the ground by the real time to touch-down (height above the ground and vertical speed)
 *   · Landing by the time since touch-down, its depth by the impact speed (a damped dip whose initial speed matches
 *     the falling speed, so the pelvis does not stop dead)
 *   · Recovery by fading the layer out into the standing pose or the gait (restarted on the landing foot)
 * Standing, walking and running jumps have their own keys: two-footed and symmetric-ish standing jump; a walking
 * jump off the planted foot with the legs split front / back; a running jump off one leg with the free knee driven
 * forward, the arms working against the legs and the landing on the front foot.
 * Model space: +Y up, +Z front, +X = character's left, metres; the root is the controller's position (feet level).
 */
import { type V3, clamp, damp, lerp, qAxis, qMul, qYaw, smoothstep } from "./mathx.ts";
import { Pose } from "./skeleton.ts";
import { type Body, legIK } from "./locomotion.ts";
import type { JumpKind, JumpPhase, JumpProfile } from "./controller.ts";
import type { PlanarFrame } from "./animator.ts";

export interface JumpDrive {
  phase: JumpPhase;
  /** seconds in the phase */
  t: number;
  vy: number;
  /** take-off speed of this jump */
  v0: number;
  /** height of the feet above the ground below (m) and time to touch-down (s) */
  air: number;
  tti: number;
  landSpeed: number;
  kind: JumpKind;
  profile: JumpProfile;
}

export interface JumpCtx {
  dt: number;
  frame?: PlanarFrame | undefined;
  /** the right arm is holding / drawing the sword: the jump does not swing it */
  rightArmBusy: boolean;
  /** an attack has taken over the body (0…1) */
  attack: number;
  /** stance flags of the current gait pose */
  stance: [boolean, boolean];
}

/** what the jump layer did this frame (QA, Character Lab read-outs) */
export interface JumpDebug {
  /** layer weight over the locomotion pose, foot-IK weight */
  w: number;
  ik: number;
  kind: JumpKind;
  /** 0 = left, 1 = right: the leg that swings forward (the other one pushes off) */
  lead: 0 | 1;
  /** air progress (0 take-off, 0.5 apex, 1 back at take-off level) and reach for the ground (0…1) */
  u: number;
  prep: number;
  /** pelvis offset from standing (m) and trunk lean (rad) */
  pelvisDy: number;
  lean: number;
  /** feet held in place on the ground this frame */
  locked: [boolean, boolean];
}

type Keys = readonly (readonly [number, number])[];

/**
 * Monotone cubic interpolation (Fritsch–Carlson) through keys [x, y] (x ascending). Smooth through the keys without
 * stopping at each one and without overshooting between them; flat outside the first / last key.
 */
export function curve(k: Keys, x: number): number {
  const n = k.length;
  if (n === 0) return 0;
  if (x <= k[0]![0]) return k[0]![1];
  if (x >= k[n - 1]![0]) return k[n - 1]![1];
  let i = 0;
  while (x > k[i + 1]![0]) i++;
  const [x0, y0] = k[i]!, [x1, y1] = k[i + 1]!;
  const h = x1 - x0;
  const d = (y1 - y0) / h;
  const slope = (j: number): number => {
    if (j <= 0 || j >= n - 1) return 0;
    const da = (k[j]![1] - k[j - 1]![1]) / (k[j]![0] - k[j - 1]![0]);
    const db = (k[j + 1]![1] - k[j]![1]) / (k[j + 1]![0] - k[j]![0]);
    if (da * db <= 0) return 0;
    return (2 * da * db) / (da + db);
  };
  let m0 = slope(i), m1 = slope(i + 1);
  if (d === 0) { m0 = 0; m1 = 0; }
  const t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m1;
}

/** cubic Hermite from y0 (slope 0) to y1 with end slope m1 (per unit of p) */
const hermite = (y0: number, y1: number, m1: number, p: number): number => {
  const t2 = p * p, t3 = t2 * p;
  return (2 * t3 - 3 * t2 + 1) * y0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
};
/** landing dip: 0 at touch-down, 1 at t = tm, then dies away (shape of a critically damped spring hit from rest) */
const dip = (t: number, tm: number): number => (t <= 0 ? 0 : (t / tm) * Math.exp(1 - t / tm));

interface KindKeys {
  /** anticipation: pelvis drop, hips back / forward, trunk lean */
  crouch: number;
  sitBack: number;
  leanStart: number;
  /** pelvis above the standing height at the moment the feet leave the ground */
  ext: number;
  leanAir: Keys;
  leanBase: number;
  /** air keys over u for the leg that swings forward (lead) and the one that pushed off (trail): ankle lift above
   * standing (m) and forward offset from the standing position (m) */
  leadLift: Keys;
  leadZ: Keys;
  trailLift: Keys;
  trailZ: Keys;
  /** where each foot is when the ground is reached */
  leadLand: [number, number];
  trailLand: [number, number];
  /** landing depth at the jump's own take-off speed (m), trunk lean added by the landing (rad) */
  land: number;
  landLean: number;
  /** pelvis twist (lead side forward, rad) and forward shift (m) */
  twist: number;
  shift: number;
  /** arms: forward swing of the arm on the lead side / the other side, over the anticipation (a), the push-off (p)
   * and the air (u); sideways opening over u; elbow bend */
  armA: [number, number];
  armP: [number, number];
  armAirSame: Keys;
  armAirOpp: Keys;
  armOpen: Keys;
  elbow: [number, number];
  armLand: [number, number];
  /** pelvis offset from standing at the moment the feet touch the ground (knees already a little bent) */
  contactDy: number;
  /** two-footed (both feet locked) or off one foot */
  twoFooted: boolean;
}

/** Authored keys. Angles in rad, lengths in m. "Same" = arm on the lead leg's side, "Opp" = the other arm. */
export const JUMP_KEYS: Record<JumpKind, KindKeys> = {
  idle: {
    crouch: 0.13, sitBack: -0.035, leanStart: 0.3, ext: 0.045,
    leanAir: [[0, 0.05], [0.5, 0.02], [0.85, 0.05], [1, 0.07]], leanBase: 0,
    leadLift: [[0.2, 0.08], [0.5, 0.15], [0.78, 0.11], [1, 0.06]], leadZ: [[0.2, 0.02], [0.5, 0.06], [0.78, 0.05], [1, 0.04]],
    trailLift: [[0.2, 0.06], [0.5, 0.12], [0.78, 0.09], [1, 0.05]], trailZ: [[0.2, 0], [0.5, 0.025], [0.78, 0.02], [1, 0]],
    leadLand: [0, 0.04], trailLand: [0, -0.01],
    land: 0.12, landLean: 0.26, twist: 0, shift: 0,
    armA: [-0.72, -0.68], armP: [0.82, 0.76],
    armAirSame: [[0, 0.82], [0.12, 0.55], [0.3, 0.3], [0.5, 0.18], [0.8, 0.16], [1, 0.28]], armAirOpp: [[0, 0.76], [0.14, 0.5], [0.32, 0.27], [0.5, 0.16], [0.8, 0.14], [1, 0.26]],
    armOpen: [[0, 0.06], [0.5, 0.26], [0.85, 0.36], [1, 0.3]], elbow: [0.55, 0.5], armLand: [0.42, 0.38],
    contactDy: -0.02, twoFooted: true,
  },
  walk: {
    crouch: 0.08, sitBack: 0, leanStart: 0.2, ext: 0.05,
    leanAir: [[0, 0.1], [0.5, 0.06], [1, 0.08]], leanBase: 0.05,
    leadLift: [[0.15, 0.17], [0.5, 0.2], [0.8, 0.12], [1, 0.06]], leadZ: [[0.15, 0.13], [0.5, 0.16], [0.8, 0.16], [1, 0.15]],
    trailLift: [[0.15, 0.12], [0.5, 0.15], [0.8, 0.1], [1, 0.07]], trailZ: [[0.15, -0.2], [0.5, -0.16], [0.8, -0.11], [1, -0.1]],
    leadLand: [0, 0.15], trailLand: [0.05, -0.1],
    land: 0.085, landLean: 0.16, twist: 0.1, shift: 0.02,
    armA: [-0.35, 0.3], armP: [-0.45, 0.65],
    armAirSame: [[0, -0.45], [0.2, -0.36], [0.5, -0.12], [0.8, 0.02], [1, 0.0]], armAirOpp: [[0, 0.62], [0.18, 0.46], [0.5, 0.26], [0.8, 0.2], [1, 0.24]],
    armOpen: [[0, 0.06], [0.5, 0.18], [1, 0.26]], elbow: [0.45, 0.5], armLand: [-0.1, 0.25],
    contactDy: -0.025, twoFooted: false,
  },
  run: {
    crouch: 0.05, sitBack: 0, leanStart: 0.22, ext: 0.06,
    leanAir: [[0, 0.17], [0.5, 0.12], [1, 0.1]], leanBase: 0.1,
    leadLift: [[0.12, 0.3], [0.5, 0.24], [0.8, 0.12], [1, 0.05]], leadZ: [[0.12, 0.14], [0.5, 0.2], [0.8, 0.2], [1, 0.18]],
    trailLift: [[0.12, 0.2], [0.4, 0.26], [0.7, 0.2], [0.9, 0.17], [1, 0.16]], trailZ: [[0.12, -0.36], [0.4, -0.3], [0.7, -0.16], [0.9, -0.05], [1, 0]],
    leadLand: [0, 0.17], trailLand: [0.16, 0],
    land: 0.06, landLean: 0.12, twist: 0.13, shift: 0.04,
    armA: [-0.7, 0.7], armP: [-0.8, 0.95],
    armAirSame: [[0, -0.8], [0.2, -0.65], [0.5, -0.3], [0.8, -0.1], [1, -0.12]], armAirOpp: [[0, 0.95], [0.2, 0.85], [0.5, 0.45], [0.8, 0.25], [1, 0.3]],
    armOpen: [[0, 0.1], [0.5, 0.3], [0.85, 0.38], [1, 0.34]], elbow: [1.05, 1.15], armLand: [-0.25, 0.3],
    contactDy: -0.03, twoFooted: false,
  },
};

/** share of the forward arm swing done when the feet leave the ground (the rest follows in the first ~0.05 s of
 * flight) */
const ARM_AT_TAKEOFF = 0.6;

/** how far the ankle of a planted foot may rise while the foot rolls onto its toes at the end of the push-off (m) */
const TOE_OFF = 0.08;

/** lean shares from the pelvis up, and the part of it the head gives back (eyes stay on the horizon) */
const LEAN_SHARE: readonly number[] = [0.35, 0.25, 0.22, 0.18];

export class JumpPoser {
  readonly dbg: JumpDebug = { w: 0, ik: 1, kind: "idle", lead: 0, u: 0, prep: 0, pelvisDy: 0, lean: 0, locked: [false, false] };
  private active = false;
  private kind: JumpKind = "idle";
  private lead: 0 | 1 = 0;
  /** world xz of a locked foot (anticipation / push-off / landing) */
  private lockW: [[number, number] | null, [number, number] | null] = [null, null];
  /** the foot that was in the air when the run-up was pressed and plants for the push-off: from where (model) */
  private plantFrom: [V3 | null, V3 | null] = [null, null];
  /** ankle targets (model) at the moment the feet left the ground, and at touch-down */
  private off: [V3, V3] = [[0, 0, 0], [0, 0, 0]];
  private touch: [V3, V3] = [[0, 0, 0], [0, 0, 0]];
  /** ankles (model) when the jump started — where the free leg swings from */
  private start: [V3, V3] = [[0, 0, 0], [0, 0, 0]];
  /** arm swing angles when the feet left the ground */
  private armOff: [number, number] = [0, 0];
  /** smoothed free targets / scalar channels (no pop when a new jump starts out of a landing) */
  private free: [V3, V3] | null = null;
  private ch: Record<string, number> = {};
  private w = 0;
  private ik = 1;
  /** pelvis held down by a planted leg (m), fading out after the foot lets go */
  private drop = 0;
  private lastPhase: JumpPhase = "Grounded";
  private landDepth = 0;
  private landTm = 0.09;
  private jumps = 0;
  /** the back foot of a walking jump has set down after the landing */
  private trailDown = false;
  /** a new landing happened this frame: the gait restarts on this foot (animator reads and clears it) */
  landedOn: 0 | 1 | null = null;

  /** foot geometry (bind pose): ankle → ball (toe joint) forward distance and height difference */
  private readonly footL: number;
  private readonly footD: number;
  constructor(private readonly body: Body, private readonly pJ: Pose) {
    const sk = body.skel, f = sk.bindPos[body.legs[0].foot]!, t = sk.bindPos[body.legs[0].toe]!;
    this.footL = Math.max(0.04, Math.hypot(t[0] - f[0], t[2] - f[2]));
    this.footD = f[1] - t[1];
  }
  /** foot pitch (toes down) that keeps the ball of the foot on the ground when the ankle has risen by h */
  private rollPitch(h: number): number {
    const L = this.footL, d = this.footD, r = Math.hypot(L, d);
    return Math.max(0, Math.asin(clamp((h + d) / r, -1, 1)) - Math.atan2(d, L));
  }

  reset(): void {
    this.active = false;
    this.w = 0; this.ik = 1;
    this.lockW = [null, null];
    this.plantFrom = [null, null];
    this.free = null;
    this.ch = {};
    this.drop = 0;
    this.lastPhase = "Grounded";
    this.landedOn = null;
  }

  /** smoothed scalar channel: follows `v` closely (~30 ms); only removes steps when a new jump starts mid-landing */
  private s(name: string, v: number, dt: number, rate = 32): number {
    const o = this.ch[name];
    const n = o === undefined ? v : lerp(o, v, damp(rate, dt));
    this.ch[name] = n;
    return n;
  }

  /**
   * Builds the jump pose into the pose given to the constructor (from the standing pose `stand`) and returns the
   * layer weight; `cur` is the locomotion pose of this frame (what the jump starts from).
   */
  build(j: JumpDrive, ctx: JumpCtx, stand: Pose, cur: Pose): number {
    const body = this.body, pJ = this.pJ, dt = ctx.dt;
    const fr = ctx.frame;
    const ph = j.phase;
    const was = this.lastPhase;
    this.lastPhase = ph;
    const jumping = ph !== "Grounded";
    // ---------------- a new jump (or a fall off a ledge) starts from the pose the body is in now
    const starting = (ph === "JumpStart" && was !== "JumpStart") || (ph === "Falling" && (was === "Grounded" || was === "Landing" || was === "Recovery"));
    if (starting) this.begin(j, ctx, cur);
    if (!jumping) {
      this.w = lerp(this.w, 0, damp(20, dt));
      this.ik = 1;
      this.dbg.w = this.w; this.dbg.ik = 1; this.dbg.locked = [false, false];
      if (this.w < 0.002) { this.active = false; this.w = 0; this.free = null; this.ch = {}; }
      return this.w;
    }
    if (!this.active) return 0;
    const K = JUMP_KEYS[this.kind];
    const pr = j.profile;
    const lead = this.lead, trail = (1 - lead) as 0 | 1;
    pJ.copyFrom(stand);
    pJ.fk();
    const hip0 = stand.pos(body.hip);
    const stA: [V3, V3] = [stand.pos(body.legs[0].foot), stand.pos(body.legs[1].foot)];
    // ---------------- channels for this phase
    let dy = 0, dz = 0, lean = K.leanBase, twist = 0;
    const arm = [0, 0], open = [0, 0], elbow = [0, 0];
    const pitch = [0, 0];
    const tgt: [V3, V3] = [[...stA[0]], [...stA[1]]];
    const locked: [boolean, boolean] = [false, false];
    let u = 0, prep = 0, W = 1, ikT = 1;
    const sideOf = (leg: 0 | 1): 0 | 1 => leg; // arms and legs share the index: 0 = left, 1 = right
    const lockedTarget = (i: 0 | 1, heel: number): V3 => {
      const l = this.lockW[i];
      let x = stA[i]![0], z = stA[i]![2];
      if (l && fr) [x, z] = fr.toModel(l[0], l[1]);
      // heel raise: the foot rolls onto its ball, the ankle rises by `heel`
      return [x, stA[i]![1] + heel, z];
    };
    if (ph === "JumpStart" || ph === "Takeoff") {
      const a = ph === "JumpStart" ? clamp(j.t / Math.max(1e-3, pr.start), 0, 1) : 1;
      const p = ph === "Takeoff" ? clamp(j.t / Math.max(1e-3, pr.takeoff), 0, 1) : 0;
      const E = smoothstep(0, 1, a);
      // the layer comes in over ≥ 0.1 s (a running jump: through the whole run-up to the push-off)
      const since = ph === "JumpStart" ? j.t : pr.start + j.t;
      W = smoothstep(0, Math.max(0.1, Math.min(0.14, pr.start + pr.takeoff)), since);
      if (ph === "JumpStart") {
        dy = -K.crouch * E;
        dz = K.sitBack * E + K.shift * E;
        lean = K.leanBase + (K.leanStart - K.leanBase) * E;
      } else {
        // push-off: hip, knee and ankle extend; the pelvis arrives at the take-off point moving at the take-off speed
        dy = hermite(-K.crouch, K.ext, j.v0 * pr.takeoff * 0.85, p);
        dz = K.sitBack * (1 - p) + K.shift;
        lean = lerp(K.leanStart, curve(K.leanAir, 0), smoothstep(0, 1, p));
      }
      twist = K.twist * (lead === 0 ? -1 : 1) * (ph === "JumpStart" ? E : 1);
      // legs: the pushing foot (both in a standing jump) stays planted; the heel rises during the push-off
      for (const i of [0, 1] as const) {
        const pushes = K.twoFooted || i === trail;
        if (pushes) {
          const heel = 0.045 * smoothstep(0.2, 1, p);
          tgt[i] = lockedTarget(i, heel);
          pitch[i] = this.rollPitch(heel);
          // a foot that was still in the air when the button was pressed comes down first
          const from = this.plantFrom[i];
          if (from) {
            const g = smoothstep(0, 0.55, ph === "JumpStart" ? a : 1);
            const arc = Math.sin(Math.PI * g) * 0.05;
            tgt[i] = [lerp(from[0], tgt[i]![0], g), lerp(from[1], tgt[i]![1], g) + arc * (1 - g), lerp(from[2], tgt[i]![2], g)];
            locked[i] = g >= 1;
          } else locked[i] = true;
        } else {
          // the free leg swings forward and up (knee drive)
          const g = ph === "JumpStart" ? 0.45 * E : 0.45 + 0.55 * smoothstep(0, 1, p);
          const st = this.start[i]!;
          tgt[i] = [stA[i]![0], lerp(st[1], stA[i]![1] + curve(K.leadLift, 0.12), g), lerp(st[2], stA[i]![2] + curve(K.leadZ, 0.12), g)];
          pitch[i] = 0.3 * g;
        }
      }
      // arms: back in the anticipation, forward-up in the push-off
      // arms: back through most of the anticipation, the forward swing starts before the push-off and carries on
      // into the first moments of the flight (it is not crammed into the push-off)
      for (const s of [0, 1] as const) {
        const same = s === sideOf(lead);
        const back = K.armA[same ? 0 : 1], fwd = K.armP[same ? 0 : 1];
        const mid = lerp(back, fwd, ARM_AT_TAKEOFF);
        arm[s] = ph === "JumpStart"
          ? back * smoothstep(0, 0.7, a) * (1 - 0.3 * smoothstep(0.7, 1, a))
          : lerp(back * 0.7, mid, smoothstep(0, 1, p));
        this.armOff[s] = arm[s]!;
        elbow[s] = K.elbow[same ? 0 : 1] * (0.6 + 0.4 * (ph === "Takeoff" ? p : 0));
        open[s] = 0.04;
      }
      // remember where the feet are when they leave the ground
      if (ph === "Takeoff") { this.off = [[...tgt[0]], [...tgt[1]]]; this.off[0][1] -= stA[0]![1]; this.off[1][1] -= stA[1]![1]; }
    } else if (ph === "Rising" || ph === "Apex" || ph === "Falling") {
      if (was === "Takeoff" || was === "JumpStart") this.lockW = [null, null];
      u = clamp(0.5 - j.vy / (2 * Math.max(0.5, j.v0)), 0, 1);
      // reach for the ground: from the real time to touch-down (not a clock), only on the way down
      prep = j.vy < 0 ? 1 - smoothstep(0.07, 0.26, j.tti) : 0;
      const g = smoothstep(0, 0.2, u);
      // the legs reach for the ground with soft knees, not locked straight
      dy = lerp(lerp(K.ext, 0.0, smoothstep(0.1, 0.9, u)), K.contactDy, Math.max(prep, smoothstep(0.75, 1, u)));
      dz = K.shift;
      lean = lerp(curve(K.leanAir, u), curve(K.leanAir, 1) + 0.03, prep);
      twist = K.twist * (lead === 0 ? -1 : 1) * (1 - smoothstep(0, 0.6, u)) * 0.6;
      for (const i of [0, 1] as const) {
        const isLead = i === lead;
        const liftK = isLead ? K.leadLift : K.trailLift, zK = isLead ? K.leadZ : K.trailZ;
        const land = isLead ? K.leadLand : K.trailLand;
        let lift = curve(liftK, u), z = curve(zK, u);
        lift = lerp(lift, land[0], prep); z = lerp(z, land[1], prep);
        const o = this.off[i]!;
        // from where the foot left the ground into the keys
        lift = lerp(o[1], lift, g);
        z = lerp(o[2] - stA[i]![2], z, g);
        tgt[i] = [stA[i]![0], stA[i]![1] + lift, stA[i]![2] + z];
        // toes pointed after the push-off, flat again for the landing
        pitch[i] = lerp(lerp(0.62, curve([[0.25, 0.32], [0.5, 0.18], [0.85, 0.12]], u), g), 0.03, prep);
      }
      for (const s of [0, 1] as const) {
        const same = s === sideOf(lead);
        // from where the swing was at take-off into the air keys
        const key = curve(same ? K.armAirSame : K.armAirOpp, u);
        const swing = lerp(this.armOff[s]!, Math.max(Math.abs(key), Math.abs(K.armP[same ? 0 : 1]) * 0.92) * Math.sign(key || 1), smoothstep(0, 0.07, u));
        arm[s] = lerp(lerp(swing, key, smoothstep(0.06, 0.2, u)), K.armLand[same ? 0 : 1], prep * 0.6);
        open[s] = curve(K.armOpen, u);
        elbow[s] = K.elbow[same ? 0 : 1];
      }
      // the feet start to follow the ground under each of them while reaching for it (a slope, a step)
      ikT = prep;
      this.touch = [[...tgt[0]], [...tgt[1]]];
    } else if (ph === "Landing" || ph === "Recovery") {
      if (was !== "Landing" && was !== "Recovery") this.touchDown(j, fr);
      const tl = ph === "Landing" ? j.t : pr.landing + j.t;
      const rec = ph === "Recovery" ? smoothstep(0, 1, j.t / Math.max(1e-3, pr.recovery)) : 0;
      W = 1 - smoothstep(0.25, 1, ph === "Recovery" ? j.t / Math.max(1e-3, pr.recovery) : 0);
      void rec;
      const d = dip(tl, this.landTm);
      dy = K.contactDy * (1 - smoothstep(0, 0.06, tl)) - this.landDepth * d;
      dz = K.shift - 0.03 * d * (K.twoFooted ? 1 : 0.3);
      lean = curve(K.leanAir, 1) + K.landLean * d * (this.landDepth / Math.max(1e-3, K.land));
      for (const i of [0, 1] as const) {
        const isLead = i === lead;
        if (K.twoFooted || isLead) {
          tgt[i] = lockedTarget(i, 0);
          locked[i] = true;
        } else {
          // the trailing foot comes through under the body (walking: sets down behind)
          const t0 = this.touch[i]!;
          const g = smoothstep(0, pr.landing + pr.recovery * 0.5, tl);
          const zEnd = this.kind === "run" ? 0.12 : -0.1;
          const liftEnd = this.kind === "run" ? 0.12 : 0;
          tgt[i] = [stA[i]![0], lerp(t0[1], stA[i]![1] + liftEnd, g), lerp(t0[2], stA[i]![2] + zEnd, g)];
          // walking: the back foot sets down behind and stays where it touched
          if (this.kind === "walk" && g >= 1 && fr) {
            if (!this.lockW[i] || !this.trailDown) { this.lockW[i] = fr.toWorld(tgt[i]![0], tgt[i]![2]); this.trailDown = true; }
            tgt[i] = lockedTarget(i, 0);
            locked[i] = true;
          }
        }
      }
      for (const s of [0, 1] as const) {
        const same = s === sideOf(lead);
        arm[s] = K.armLand[same ? 0 : 1] * (0.6 + 0.4 * d);
        open[s] = curve(K.armOpen, 1) * (1 - smoothstep(0, 0.3, tl)) + 0.08;
        elbow[s] = K.elbow[same ? 0 : 1] * 0.8;
      }
    }
    // a running attack takes the body over
    W *= 1 - clamp(ctx.attack, 0, 1);
    this.w = W;
    this.ik = lerp(this.ik, ikT, damp(ikT > this.ik ? 30 : 22, dt));
    // ---------------- smoothing of the free parts (locked feet are exact)
    dy = this.s("dy", dy, dt, 40); dz = this.s("dz", dz, dt); lean = this.s("lean", lean, dt); twist = this.s("tw", twist, dt);
    if (!this.free) this.free = [[...tgt[0]], [...tgt[1]]];
    for (const i of [0, 1] as const) {
      const f = this.free[i]!;
      const k = damp(30, dt);
      if (locked[i]) { f[0] = tgt[i]![0]; f[1] = tgt[i]![1]; f[2] = tgt[i]![2]; }
      else { f[0] = lerp(f[0], tgt[i]![0], k); f[1] = lerp(f[1], tgt[i]![1], k); f[2] = lerp(f[2], tgt[i]![2], k); }
      pitch[i] = this.s(`p${i}`, pitch[i]!, dt);
      arm[i] = this.s(`a${i}`, arm[i]!, dt, 24); open[i] = this.s(`o${i}`, open[i]!, dt, 24); elbow[i] = this.s(`e${i}`, elbow[i]!, dt, 24);
    }
    // ---------------- apply: pelvis, spine, legs, arms
    body.setHipPos(pJ, [hip0[0], hip0[1] + dy, hip0[2] + dz]);
    // setWorldRot gives a joint exactly the world rotation it is handed, so the bend is passed down cumulatively:
    // the pelvis tilts by its share, each spine joint by the sum of the shares below it; the shoulders turn back
    // against the pelvis twist; the head keeps half of the trunk's lean (eyes towards the horizon)
    const spine = [body.hip, body.waist, body.spine1, body.spine2];
    let acc = 0;
    spine.forEach((jn, n) => {
      acc += LEAN_SHARE[n]!;
      const tw = n === 0 ? twist : n === 3 ? -twist * 0.4 : twist * (1 - n * 0.45);
      pJ.setWorldRot(jn, qMul(qMul(qYaw(tw), qAxis([1, 0, 0], lean * acc)), pJ.rot(jn)));
    });
    pJ.setWorldRot(body.neck, qMul(qMul(qYaw(-twist * 0.4), qAxis([1, 0, 0], lean * 0.75)), pJ.rot(body.neck)));
    pJ.setWorldRot(body.head, qMul(qMul(qYaw(-twist * 0.4), qAxis([1, 0, 0], lean * 0.5)), pJ.rot(body.head)));
    pJ.fkFrom(body.hip);
    // a planted foot holds the pelvis down: it never rises beyond what that leg can reach (no foot dragged along).
    // While pushing off, the heel comes up first (the foot rolls onto its ball and toes — toe-off); only what that
    // cannot cover keeps the pelvis lower
    let drop = 0;
    const pushing = ph === "JumpStart" || ph === "Takeoff";
    for (const i of [0, 1] as const) {
      if (!locked[i]) continue;
      const th = pJ.pos(body.legs[i]!.thigh), t = this.free[i]!;
      const R = (body.l1 + body.l2) * 0.985;
      const hz2 = (t[0] - th[0]) ** 2 + (t[2] - th[2]) ** 2;
      const hv = th[1] - t[1], allowed = Math.sqrt(Math.max(0, R * R - hz2));
      let over = hv - allowed;
      if (over > 0 && pushing) {
        const lift = Math.min(over, TOE_OFF - (t[1] - stA[i]![1]));
        if (lift > 0) {
          t[1] += lift;
          pitch[i] = this.rollPitch(t[1] - stA[i]![1]);
          over -= lift;
        }
      }
      if (over > 0) drop = Math.max(drop, over);
    }
    // once the foot has let go the held-back height is not released in one frame: it fades out (~0.1 s)
    this.drop = drop > this.drop ? lerp(this.drop, drop, damp(40, dt)) : drop > 0 ? drop : this.drop * (1 - damp(16, dt));
    if (this.drop < 1e-4) this.drop = 0;
    if (this.drop > 0) {
      const h = pJ.pos(body.hip);
      body.setHipPos(pJ, [h[0], h[1] - this.drop, h[2]]);
      pJ.fkFrom(body.hip);
    }
    for (const i of [0, 1] as const) {
      const leg = body.legs[i]!;
      legIK(pJ, body, leg, this.free[i]!, 0, pitch[i]!, [leg.side * 0.12, 0, 1]);
    }
    for (const s of [0, 1] as const) {
      const a = body.arms[s]!;
      if (s === 1 && ctx.rightArmBusy) continue;
      const k = s === 0 && ctx.rightArmBusy ? 0.8 : 1;
      pJ.setWorldRot(a.upper, qMul(qMul(qAxis([0, 0, 1], open[s]! * a.side), qAxis([1, 0, 0], -arm[s]! * k)), pJ.rot(a.upper)));
      pJ.fkFrom(a.upper);
      pJ.setWorldRot(a.fore, qMul(qAxis([1, 0, 0], -elbow[s]!), pJ.rot(a.fore)));
    }
    pJ.fkFrom(body.hip);
    const D = this.dbg;
    D.w = this.w; D.ik = this.ik; D.kind = this.kind; D.lead = lead; D.u = u; D.prep = prep; D.pelvisDy = dy; D.lean = lean; D.locked = locked;
    return this.w;
  }

  private begin(j: JumpDrive, ctx: JumpCtx, cur: Pose): void {
    const body = this.body, fr = ctx.frame;
    const wasShowing = this.active && this.w > 0.3;
    this.active = true;
    this.kind = j.kind;
    this.jumps++;
    const a: [V3, V3] = [cur.pos(body.legs[0].foot), cur.pos(body.legs[1].foot)];
    const rest = body.ankleRestY;
    // which leg pushes off: the planted one with stance left; a foot near the end of its stance (far behind) is not
    // used — the other foot plants and pushes instead
    let push: 0 | 1;
    if (j.kind === "idle") push = (this.jumps % 2 === 0 ? 0 : 1) as 0 | 1;
    else {
      const down = (i: 0 | 1) => a[i]![1] - rest < 0.03;
      const ok = (i: 0 | 1) => down(i) && a[i]![2] > -0.08;
      if (ok(0) && ok(1)) push = a[0]![2] >= a[1]![2] ? 0 : 1;
      else if (ok(0)) push = 0;
      else if (ok(1)) push = 1;
      else push = a[0]![2] >= a[1]![2] ? 0 : 1;
    }
    this.lead = (1 - push) as 0 | 1;
    if (j.kind === "idle") this.lead = (1 - push) as 0 | 1;
    this.lockW = [null, null];
    this.plantFrom = [null, null];
    const K = JUMP_KEYS[j.kind];
    for (const i of [0, 1] as const) {
      if (!(K.twoFooted || i === push) || !fr) continue;
      const lifted = a[i]![1] - rest > 0.03 || a[i]![2] <= -0.08;
      if (lifted) {
        // plant just ahead of the body: where the body will be half-way through the push-off
        const ahead = 0.12 + Math.max(0, j.profile.start + j.profile.takeoff) * 0.5 * (j.kind === "run" ? 4 : 1.6);
        this.lockW[i] = fr.toWorld(a[i]![0], ahead);
        this.plantFrom[i] = [...a[i]!] as V3;
      } else this.lockW[i] = fr.toWorld(a[i]![0], a[i]![2]);
    }
    if (j.phase === "Falling") {
      // walked off a ledge: no take-off, the feet leave from where they are
      this.off = [[a[0]![0], a[0]![1] - rest, a[0]![2]], [a[1]![0], a[1]![1] - rest, a[1]![2]]];
    }
    // a jump out of a landing starts from the landing pose the layer is showing, not from the gait underneath
    if (!(wasShowing && this.free)) this.free = [[...a[0]!], [...a[1]!]];
    this.start = [[...this.free[0]!], [...this.free[1]!]];
  }

  private touchDown(j: JumpDrive, fr: PlanarFrame | undefined): void {
    const K = JUMP_KEYS[this.kind];
    // deeper landing for a faster fall (a drop from a ledge), shallower for a hop; the dip starts at the falling speed
    const impact = clamp(j.landSpeed / Math.max(0.5, j.v0), 0.5, 1.7);
    this.landDepth = K.land * impact;
    this.landTm = clamp((this.landDepth * Math.E) / Math.max(0.5, j.landSpeed), 0.085, 0.16);
    for (const i of [0, 1] as const) {
      const t = this.free?.[i] ?? this.touch[i]!;
      this.lockW[i] = fr ? fr.toWorld(t[0], t[2]) : null;
    }
    this.plantFrom = [null, null];
    this.trailDown = false;
    this.landedOn = this.lead;
  }
}
