/**
 * Stage 4.5 — locomotion poses (pure):
 *   · WalkClip      the Tripo walk.001 animation (forward walk, root motion removed, hips re-expressed on the rest root)
 *   · procedural()  authored gait for everything the single clip cannot give: idle, run, strafes, backwards,
 *                   stepping turns. Feet follow planned stance / swing paths solved by two-bone IK, the pelvis
 *                   bobs / sways / twists with the stride, the spine counter-rotates, arms swing from the shoulder.
 *                   It is not a sped-up walk: the run has a flight phase (duty < 0.5), higher knee lift, heel kick,
 *                   forward lean and bent elbows.
 *   · legIK / armIK analytic two-bone solvers used by the gait, the foot IK and the sword animations.
 * Model space: +Y up, +Z front, +X = character's left, metres, origin on the ground under the hips.
 */
import { type Q, type V3, add, clamp, cross, dot, len, lerp, mCompose, mInvAffine, mPoint, norm, qAxis, qConj, qFrame, qFromTo, qMul, qNlerp, qNorm, scale, smoothstep, sub } from "./mathx.ts";
import { Pose, type Skeleton, type WalkClipJson } from "./skeleton.ts";

const X: V3 = [1, 0, 0], Y: V3 = [0, 1, 0];
const TAU = Math.PI * 2;

export interface LegIds { thigh: number; calf: number; foot: number; toe: number; side: 1 | -1 }
export interface ArmIds { clav: number; upper: number; fore: number; hand: number; side: 1 | -1 }

export class Body {
  readonly hip: number;
  readonly root: number;
  readonly waist: number;
  readonly spine1: number;
  readonly spine2: number;
  readonly neck: number;
  readonly head: number;
  readonly legs: [LegIds, LegIds];
  readonly arms: [ArmIds, ArmIds];
  readonly hipRest: V3;
  readonly ankleRestY: number;
  private readonly rootInv: number[];
  readonly l1: number;
  readonly l2: number;
  readonly a1: number;
  readonly a2: number;

  constructor(readonly skel: Skeleton) {
    const id = (n: string) => skel.id(n);
    this.hip = id("Hip");
    this.root = skel.parent[this.hip]!;
    this.waist = id("Waist");
    this.spine1 = id("Spine01");
    this.spine2 = id("Spine02");
    this.neck = id("NeckTwist01");
    this.head = id("Head");
    const leg = (s: "L" | "R"): LegIds => ({ thigh: id(`${s}_Thigh`), calf: id(`${s}_Calf`), foot: id(`${s}_Foot`), toe: id(`${s}_ToeBase`), side: s === "L" ? 1 : -1 });
    const arm = (s: "L" | "R"): ArmIds => ({ clav: id(`${s}_Clavicle`), upper: id(`${s}_Upperarm`), fore: id(`${s}_Forearm`), hand: id(`${s}_Hand`), side: s === "L" ? 1 : -1 });
    this.legs = [leg("L"), leg("R")];
    this.arms = [arm("L"), arm("R")];
    this.hipRest = [...skel.bindPos[this.hip]!] as V3;
    this.ankleRestY = (skel.bindPos[this.legs[0].foot]![1] + skel.bindPos[this.legs[1].foot]![1]) / 2;
    const rootWorld = mCompose(skel.bindPos[this.root]!, skel.bindRot[this.root]!);
    this.rootInv = mInvAffine(rootWorld) as number[];
    this.l1 = skel.boneLength(this.legs[0].thigh, this.legs[0].calf);
    this.l2 = skel.boneLength(this.legs[0].calf, this.legs[0].foot);
    this.a1 = skel.boneLength(this.arms[0].upper, this.arms[0].fore);
    this.a2 = skel.boneLength(this.arms[0].fore, this.arms[0].hand);
  }

  /** place the hips at a model-space position (the root joint stays at rest) */
  setHipPos(pose: Pose, p: V3): void {
    pose.t[this.hip] = mPoint(this.rootInv, p);
  }
  hipPos(pose: Pose): V3 {
    return pose.pos(this.hip);
  }
}

/** hinge axis of a two-bone limb whose root bone points along d and whose joint bends towards `pole` */
function hinge(pole: V3, d: V3): V3 {
  return norm(cross(pole, d), X);
}

/**
 * Two-bone IK. Places the end joint at `target` (clamped to reach), middle joint towards `pole`.
 * Returns the reach error (m) that had to be clamped away (0 when the target is reachable).
 */
export function twoBone(pose: Pose, a: number, b: number, c: number, target: V3, pole: V3, bindPole: V3): number {
  const s = pose.skel;
  const A = pose.pos(a);
  const l1 = s.boneLength(a, b), l2 = s.boneLength(b, c);
  let d = sub(target, A);
  let dl = len(d);
  const maxR = (l1 + l2) * 0.9985, minR = Math.abs(l1 - l2) * 1.02 + 1e-4;
  const err = Math.max(0, dl - maxR);
  dl = clamp(dl, minR, maxR);
  d = norm(d, [0, -1, 0]);
  const x = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const pp = norm(sub(pole, scale(d, dot(pole, d))), Math.abs(d[1]) < 0.9 ? Y : [0, 0, 1]);
  const K = add(A, add(scale(d, x), scale(pp, h)));
  const T = add(A, scale(d, dl));
  const d1 = norm(sub(K, A)), d2 = norm(sub(T, K));
  const n1 = hinge(pp, d);
  const d0a = s.bindDir(a, b), d0b = s.bindDir(b, c);
  pose.setDelta(a, qFrame(d0a, hinge(bindPole, d0a), d1, n1));
  pose.setDelta(b, qFrame(d0b, hinge(bindPole, d0b), d2, n1));
  return err;
}

const FWD: V3 = [0, 0, 1], BACK: V3 = [0, 0, -1];

/** foot orientation: heading (yaw about +Y from +Z) and pitch (+ = toes down), plus an optional extra model-space tilt */
export function footDelta(s: Skeleton, leg: LegIds, yaw: number, pitch: number, tilt?: Q): Q {
  const b = sub(s.bindPos[leg.toe]!, s.bindPos[leg.foot]!);
  const h0 = norm([b[0], 0, b[2]], FWD);
  const h1: V3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  const lateral: V3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  let q = qMul(qAxis(lateral, pitch), qFromTo(h0, h1));
  if (tilt) q = qMul(tilt, q);
  return q;
}

export function legIK(pose: Pose, body: Body, leg: LegIds, ankle: V3, yaw: number, pitch: number, pole: V3 = FWD, tilt?: Q): number {
  const e = twoBone(pose, leg.thigh, leg.calf, leg.foot, ankle, pole, FWD);
  pose.setDelta(leg.foot, footDelta(pose.skel, leg, yaw, pitch, tilt));
  return e;
}

export function armIK(pose: Pose, arm: ArmIds, wrist: V3, pole: V3 = BACK, handWorld?: Q): number {
  const e = twoBone(pose, arm.upper, arm.fore, arm.hand, wrist, pole, BACK);
  if (handWorld) pose.setWorldRot(arm.hand, handWorld);
  else {
    // carry the forearm's rotation: the hand stays in line with the forearm as in the bind pose
    const s = pose.skel;
    pose.setDelta(arm.hand, qMul(pose.rot(arm.fore), qConj(s.bindRot[arm.fore]!)));
  }
  return e;
}

export interface GaitInput {
  /** gait cycle 0..1 — left heel strike at 0, right at 0.5 */
  phase: number;
  /** metres travelled per full cycle (≥ 0) */
  stride: number;
  /** unit travel direction in model space (forward = [0,0,1]) */
  dir: V3;
  /** 0 = walk … 1 = run */
  run: number;
  /** 0 = feet stay planted (idle), 1 = full step lift */
  lift: number;
  /** seconds (breathing / idle sway) */
  time: number;
  /** extra forward pitch from acceleration (rad, + = lean into travel) */
  lean: number;
  /** 0..1 arm swing (0 keeps the arms hanging — used while the hands are busy) */
  armSwing: number;
}

export interface GaitDebug { ankle: [V3, V3]; lift: [number, number]; reachErr: number; stance: [boolean, boolean] }

const ease = (s: number) => s * s * (3 - 2 * s);
/** stance fraction of the cycle: 0.62 walking (double support) → 0.32 running (flight phase) */
export const dutyOf = (run: number): number => lerp(0.62, 0.32, smoothstep(0, 0.6, run));

/** planned ankle offset along the travel direction (m) and lift (m) / pitch (rad) for one foot */
export function footPlan(p: number, stride: number, run: number, lift: number): { along: number; up: number; pitch: number; stance: boolean } {
  const D = dutyOf(run);
  // distance the planted foot travels under the body, softly capped at what the legs can cover (≈ 0.9 m)
  const raw = stride * D;
  const reach = raw < 0.7 ? raw : 0.7 + 0.2 * (1 - Math.exp(-(raw - 0.7) / 0.2));
  const c0 = lerp(0.0, -0.05, run) * Math.min(1, stride);
  const H = lerp(0.085, 0.24, run) * lift;
  const toe = lerp(0.045, 0.085, run) * lift * Math.min(1, stride * 2); // ankle rise at toe-off (heel lifts first)
  if (p < D) {
    const s = p / D;
    const off = smoothstep(0.68, 1, s);
    return { along: (0.5 - s) * reach + c0, up: toe * off, pitch: (-0.22 * (1 - smoothstep(0, 0.22, s)) + 0.55 * off) * Math.min(1, stride * 1.5) * lift, stance: true };
  }
  const s = (p - D) / (1 - D);
  const up = Math.max(H * Math.sin(Math.PI * Math.pow(s, 0.72)), toe * (1 - smoothstep(0, 0.35, s)));
  const pitch = (0.55 * (1 - smoothstep(0, 0.45, s)) + lerp(0.15, 0.5, run) * Math.sin(Math.PI * s) * (1 - s) - 0.22 * smoothstep(0.7, 1, s)) * Math.min(1, stride * 1.5) * lift;
  return { along: lerp(-0.5, 0.5, ease(s)) * reach + c0, up, pitch, stance: false };
}

/** authored full-body gait pose (see the file header). Writes local rotations + hip translation into `pose`. */
export function procedural(pose: Pose, body: Body, g: GaitInput, dbg?: GaitDebug): void {
  const s = pose.skel;
  pose.reset();
  const run = clamp(g.run, 0, 1), lift = clamp(g.lift, 0, 1);
  const moving = Math.min(1, g.stride * 2) * lift;
  const D = dutyOf(run);
  const ph = g.phase - Math.floor(g.phase);
  const dir = norm([g.dir[0], 0, g.dir[2]], FWD);
  const side: V3 = [dir[2], 0, -dir[0]]; // travel-left
  // --- feet plan
  const plans = [footPlan(ph, g.stride, run, lift), footPlan((ph + 0.5) % 1, g.stride, run, lift)];
  const halfW = lerp(0.092, 0.062, run * moving);
  const ankles: V3[] = body.legs.map((leg, i) => {
    const p = plans[i]!;
    // lateral stance offset is always along the character's X; strafing adds the path along `dir`
    return [leg.side * halfW + dir[0] * p.along, body.ankleRestY + p.up, dir[2] * p.along] as V3;
  });
  // --- pelvis: height (bob), sway towards the stance foot, twist with the stride, lean into travel
  const midL = D / 2;
  const bobA = lerp(0.011, 0.034, run) * moving;
  const bob = (run < 0.5 ? 1 : -1) * bobA * Math.cos(2 * TAU * (ph - midL)) * (run < 0.5 ? 1 - run * 2 : run * 2 - 1);
  const breathe = Math.sin(g.time * TAU / 4.2);
  let hipY = body.hipRest[1] - lerp(0.012, 0.03, moving) - lerp(0, 0.045, run * moving) + bob + 0.003 * breathe * (1 - moving);
  const sway = lerp(0.022, 0.01, run) * moving * Math.cos(TAU * (ph - midL)) + 0.006 * Math.sin(g.time * TAU / 7.3) * (1 - moving);
  const fwdShift = lerp(0.0, 0.03, run) * moving;
  let hip: V3 = [sway + dir[0] * fwdShift, hipY, body.hipRest[2] + dir[2] * fwdShift];
  // keep both legs solvable: lower the pelvis until the farthest ankle is within reach
  const reachMax = (body.l1 + body.l2) * 0.992;
  {
    // continuous in the foot targets (no branches that could step from one frame to the next)
    let over = 0;
    for (let i = 0; i < 2; i++) {
      const leg = body.legs[i]!;
      const tj = add(hip, sub(s.bindPos[leg.thigh]!, body.hipRest));
      const a = ankles[i]!;
      const dx = Math.hypot(a[0] - tj[0], a[2] - tj[2]);
      const dy = tj[1] - a[1];
      over = Math.max(over, dy - Math.sqrt(Math.max(reachMax * reachMax - dx * dx, 0.45 * 0.45)));
    }
    hipY -= Math.max(0, over);
    hip = [hip[0], hipY, hip[2]];
  }
  body.setHipPos(pose, hip);
  const twistA = lerp(0.07, 0.13, run) * moving * dir[2];
  const yawP = -twistA * Math.cos(TAU * ph);
  const rollP = 0.028 * moving * Math.cos(TAU * (ph - midL));
  const lean = (lerp(0.025, 0.15, run) * moving + g.lean) ;
  const leanAxis: V3 = [dir[2], 0, -dir[0]]; // tilts +Y towards the travel direction
  const qLean = (k: number) => qAxis(leanAxis, lean * k);
  const dHip = qMul(qLean(0.45), qMul(qAxis(Y, yawP), qAxis([0, 0, 1], rollP)));
  const yawC = twistA * 0.75 * Math.cos(TAU * ph);
  const dChest = qMul(qLean(1), qMul(qAxis(Y, yawC), qAxis(X, 0.012 * breathe * (1 - moving))));
  pose.fkFrom(body.root);
  pose.setDelta(body.hip, dHip);
  pose.fkFrom(body.hip);
  pose.setDelta(body.waist, qNlerp(dHip, dChest, 0.35));
  pose.setDelta(body.spine1, qNlerp(dHip, dChest, 0.7));
  pose.setDelta(body.spine2, dChest);
  pose.setDelta(body.neck, qNlerp(dChest, qLean(0.35), 0.55));
  pose.fkFrom(body.neck);
  pose.setDelta(body.head, qLean(0.1));
  pose.fkFrom(body.hip);
  // --- legs
  let reachErr = 0;
  for (let i = 0; i < 2; i++) {
    const leg = body.legs[i]!, p = plans[i]!;
    const kneePole: V3 = norm([leg.side * 0.12, 0, 1]);
    reachErr = Math.max(reachErr, legIK(pose, body, leg, ankles[i]!, leg.side * 0.1, p.pitch, kneePole));
  }
  // --- arms: swing opposite to the legs; elbows bend as the run comes in
  for (let i = 0; i < 2; i++) {
    const arm = body.arms[i]!;
    const sh = pose.pos(arm.upper);
    const sw = lerp(0.3, 0.62, run) * moving * g.armSwing * dir[2];
    // left arm is back when the left leg is forward (phase 0)
    const th = (i === 0 ? -1 : 1) * sw * Math.cos(TAU * ph) + lerp(0.06, 0.3, run * moving);
    const r = lerp(0.452, 0.365, run * moving * g.armSwing);
    const out = arm.side * lerp(0.085, 0.06, run);
    const lift_ = lerp(0, 0.05, run * moving) * Math.max(0, Math.sin(th));
    const wrist: V3 = [sh[0] + out + arm.side * 0.02 * Math.sin(th), sh[1] - r * Math.cos(th) + lift_, sh[2] + r * Math.sin(th) + 0.01];
    armIK(pose, arm, wrist, norm([arm.side * 0.35, 0.1, -1]));
  }
  pose.fk();
  if (dbg) {
    dbg.ankle = [ankles[0]!, ankles[1]!];
    dbg.lift = [plans[0]!.up, plans[1]!.up];
    dbg.stance = [plans[0]!.stance || lift === 0, plans[1]!.stance || lift === 0];
    dbg.reachErr = reachErr;
  }
}

/** the Tripo walk clip, sampled on a 0..1 phase over its whole duration (two gait cycles) */
export class WalkClip {
  readonly duration: number;
  readonly rootSpeed: number;
  /** gait cycles contained in the clip */
  readonly cycles = 2;
  /** clip phase (0..1) at which the left foot strikes the ground first */
  readonly leftStrike: number;
  private readonly times: number[];
  private readonly joints: number[];
  private readonly quats: Q[][];
  private readonly hipT: V3[];
  private readonly hipR: Q[];
  readonly footY: [number, number][];

  constructor(private readonly body: Body, c: WalkClipJson) {
    const s = body.skel;
    this.duration = c.duration;
    this.rootSpeed = c.rootSpeed;
    this.times = c.times;
    this.footY = c.footY;
    const n = c.times.length;
    // re-express the hips on the REST root joint (the clip also rotates the root a few degrees)
    const rootQ = c.quats[String(body.root)], hipQ = c.quats[String(body.hip)];
    this.hipT = [];
    this.hipR = [];
    const restRootR = s.restR[body.root]!, restRootT = s.restT[body.root]!;
    const invRest = mInvAffine(mCompose(restRootT, restRootR));
    for (let k = 0; k < n; k++) {
      const rq = rootQ ? rootQ[k]! : restRootR;
      const hq = hipQ ? hipQ[k]! : s.restR[body.hip]!;
      const world = mPoint(mCompose(restRootT, rq), c.hipLocal[k]!);
      this.hipT.push(mPoint(invRest, world));
      this.hipR.push(qNorm(qMul(qConj(restRootR), qMul(rq, hq))));
    }
    this.joints = c.joints.filter((j) => j !== body.root && j !== body.hip);
    this.quats = this.joints.map((j) => c.quats[String(j)]!);
    // left heel strike = the frame where the left foot is furthest forward while low (first cycle)
    let best = 0, bz = -1e9;
    const half = Math.floor(n / 2);
    for (let k = 0; k < half; k++) if (c.footZ[k]![0] > bz) { bz = c.footZ[k]![0]; best = k; }
    this.leftStrike = c.times[best]! / c.duration;
  }

  /** writes the clip pose for clip phase u (0..1, looping) */
  sample(pose: Pose, u: number): void {
    pose.reset();
    const t = (u - Math.floor(u)) * this.duration;
    const ts = this.times;
    let i = 0;
    // uniform keys: direct index, then guard
    const dt = ts[1]! - ts[0]!;
    i = clamp(Math.floor(t / dt), 0, ts.length - 2);
    const f = clamp((t - ts[i]!) / (ts[i + 1]! - ts[i]!), 0, 1);
    for (let k = 0; k < this.joints.length; k++) pose.r[this.joints[k]!] = qNlerp(this.quats[k]![i]!, this.quats[k]![i + 1]!, f);
    const a = this.hipT[i]!, b = this.hipT[i + 1]!;
    pose.t[this.body.hip] = [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    pose.r[this.body.hip] = qNlerp(this.hipR[i]!, this.hipR[i + 1]!, f);
  }
}

/** out = a·(1−w) + b·w on local rotations (nlerp) and translations */
export function blendPose(out: Pose, a: Pose, b: Pose, w: number): void {
  const n = out.skel.count;
  if (w <= 0) return out.copyFrom(a);
  if (w >= 1) return out.copyFrom(b);
  for (let i = 0; i < n; i++) {
    out.r[i] = qNlerp(a.r[i]!, b.r[i]!, w);
    const ta = a.t[i]!, tb = b.t[i]!;
    out.t[i] = [lerp(ta[0], tb[0], w), lerp(ta[1], tb[1], w), lerp(ta[2], tb[2], w)];
  }
}
