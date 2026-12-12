/**
 * Stage 4.5 / 4.7 — Character Animation Controller (pure; drives a Pose in model space).
 *
 * Layers, evaluated every frame:
 *   1. locomotion blend  idle ↔ walk (walk.001 clip for forward walking, authored gait for strafes / backwards)
 *                        ↔ run (authored gait), stepping turn in place. One shared gait phase keeps the feet in
 *                        sync across the blend; the cycle time follows the ground speed so stride and speed agree.
 *   2. weapon layer      torso twist + right-arm IK onto the stored sword (draw / sheathe), finger grip, armed carry.
 *   3. foot IK           per-foot ground height, pelvis compensation, foot aligned to the ground normal, stance lock.
 */
import { type M4, type Q, type V3, add, clamp, damp, lerp, lerp3, mCompose, mInvAffine, mMul, mPoint, mPos, mRot, norm, qAxis, qFromTo, qMul, qNlerp, qRot, qYaw, scale, smoothstep, sub, cross } from "./mathx.ts";
import { Pose, type Skeleton } from "./skeleton.ts";
import { Body, WalkClip, armIK, blendPose, procedural, twoBone, type GaitDebug } from "./locomotion.ts";
import type { WeaponPose } from "./weapon.ts";

export interface FitJson {
  sockets: Record<string, { joint: string; local: number[]; bindWorld: number[] }>;
  grip: Record<"L" | "R", Record<string, Q>>;
  proxies: { name: string; joint: string; a: V3; b: V3; r: number }[];
  measure: Record<string, number>;
}

export interface AnimInput {
  dt: number;
  /** planar speed (m/s) and unit travel direction in model space (forward = [0,0,1]) */
  speed: number;
  moveLocal: V3;
  /** heading change (rad/s, + = towards the character's left) */
  turnRate: number;
  /** signed acceleration along the travel direction (m/s²) */
  accel: number;
  weapon: WeaponPose;
  /** ground height (m) relative to the character origin at a model-space point; undefined = flat */
  ground?: (x: number, z: number) => { h: number; n: V3 };
  /** planar model ↔ world mapping of the character root (stance lock, slide metric); see controller.planarFrame */
  frame?: PlanarFrame;
  footIK?: boolean;
}

export interface PlanarFrame {
  toWorld(mx: number, mz: number): [number, number];
  toModel(wx: number, wz: number): [number, number];
}

export interface AnimState {
  phase: number;
  cycleTime: number;
  weights: { idle: number; clip: number; gait: number; run: number; step: number };
  /** per-foot stance flags and lift (m) from the animation */
  stance: [boolean, boolean];
  /** metres of stance-foot slide accumulated in world space since the last reset, and metres travelled */
  slide: number;
  travelled: number;
  pelvisOffset: number;
  reachError: number;
  swordReachError: number;
}

const SPEED = { walkTo: 0.55, runFrom: 2.0, runFull: 3.0 } as const;

export class Animator {
  readonly body: Body;
  readonly pose: Pose;
  readonly clip: WalkClip;
  readonly state: AnimState = { phase: 0, cycleTime: 1.17, weights: { idle: 1, clip: 0, gait: 0, run: 0, step: 0 }, stance: [true, true], slide: 0, travelled: 0, pelvisOffset: 0, reachError: 0, swordReachError: 0 };
  private readonly pA: Pose;
  private readonly pB: Pose;
  private readonly pC: Pose;
  private time = 0;
  private clipPhase = 0;
  private lean = 0;
  private wMoveS = 0;
  private speedS = 0;
  private wRunS = 0;
  private dirS: V3 = [0, 0, 1];
  private pelvisOff = 0;
  private footOff: [number, number] = [0, 0];
  private lock: [{ on: boolean; x: number; z: number }, { on: boolean; x: number; z: number }] = [{ on: false, x: 0, z: 0 }, { on: false, x: 0, z: 0 }];
  private lastAnkleW: [V3 | null, V3 | null] = [null, null];
  private readonly socketLocal = new Map<string, { joint: number; local: M4 }>();
  private readonly gripR: { j: number; q: Q }[] = [];
  private readonly gripL: { j: number; q: Q }[] = [];
  private readonly handSocketInv: M4;
  private readonly dbg: GaitDebug = { ankle: [[0, 0, 0], [0, 0, 0]], lift: [0, 0], reachErr: 0, stance: [true, true] };
  /** sword transform in model space (follows the stored socket or the hand socket) */
  sword: M4 = new Array<number>(16).fill(0);
  ikEnabled = true;

  constructor(readonly skel: Skeleton, readonly fit: FitJson) {
    this.body = new Body(skel);
    this.pose = new Pose(skel);
    this.pA = new Pose(skel);
    this.pB = new Pose(skel);
    this.pC = new Pose(skel);
    this.clip = new WalkClip(this.body, skel.json.walk);
    for (const [name, s] of Object.entries(fit.sockets)) this.socketLocal.set(name, { joint: skel.id(s.joint), local: s.local });
    for (const [n, q] of Object.entries(fit.grip.R)) this.gripR.push({ j: skel.id(n), q });
    for (const [n, q] of Object.entries(fit.grip.L)) this.gripL.push({ j: skel.id(n), q });
    this.handSocketInv = mInvAffine(this.socketLocal.get("SOCKET_Hand_R")!.local);
    this.pose.fk();
    this.sword = this.socket("SOCKET_Sword_Stored");
  }

  /** model-space matrix of an equipment socket for the current pose */
  socket(name: string, pose: Pose = this.pose): M4 {
    const s = this.socketLocal.get(name);
    if (!s) throw new Error(`socket ${name} not found`);
    return mMul(pose.world[s.joint]!, s.local);
  }
  socketNames(): string[] {
    return [...this.socketLocal.keys()];
  }

  reset(): void {
    this.state.phase = 0;
    this.clipPhase = 0;
    this.lean = 0;
    this.wMoveS = 0;
    this.wRunS = 0;
    this.speedS = 0;
    this.pelvisOff = 0;
    this.footOff = [0, 0];
    this.lock[0].on = this.lock[1].on = false;
    this.lastAnkleW = [null, null];
    this.state.slide = 0;
    this.state.travelled = 0;
  }

  update(inp: AnimInput): void {
    const dt = clamp(inp.dt, 0, 0.1);
    this.time += dt;
    const st = this.state;
    // the pose follows a lightly smoothed speed (≈ 70 ms) so an abrupt stop cannot collapse the stride in one frame
    this.speedS = lerp(this.speedS, Math.max(0, inp.speed), damp(14, dt));
    if (this.speedS < 0.01) this.speedS = 0;
    const v = this.speedS;
    // ---------------- weights
    // blend weights ease towards their targets (≈ 0.2 s) so even an instant speed change cannot pop the pose
    this.wMoveS = lerp(this.wMoveS, smoothstep(0.05, SPEED.walkTo, v), damp(11, dt));
    this.wRunS = lerp(this.wRunS, smoothstep(SPEED.runFrom, SPEED.runFull, v), damp(9, dt));
    const wMove = this.wMoveS < 0.002 ? 0 : this.wMoveS > 0.998 ? 1 : this.wMoveS;
    const wRun = this.wRunS < 0.002 ? 0 : this.wRunS > 0.998 ? 1 : this.wRunS;
    const dir = norm(inp.moveLocal, [0, 0, 1]);
    const k = damp(10, dt);
    // opposite directions cannot be blended through zero: snap, otherwise ease
    if (v > 0.05) this.dirS = this.dirS[0] * dir[0] + this.dirS[2] * dir[2] < -0.2 ? dir : norm(lerp3(this.dirS, dir, k), dir);
    const fwd = smoothstep(0.55, 0.92, this.dirS[2]);
    const wClip = wMove * (1 - wRun) * fwd;
    const wGait = wMove - wClip;
    const turn = Math.abs(inp.turnRate);
    const wStep = (1 - wMove) * smoothstep(0.7, 2.2, turn);
    st.weights = { idle: 1 - wMove, clip: wClip, gait: wGait, run: wRun, step: wStep };
    // ---------------- phase: the cycle time follows the ground speed (walk clip: playback rate = v / clip speed)
    const walkT = this.clip.duration / this.clip.cycles;
    const rate = clamp(v / this.clip.rootSpeed, 0.6, 1.5);
    const runT = lerp(0.7, 0.62, smoothstep(3.0, 4.5, v));
    const T = wMove > 0.02 ? lerp(walkT / rate, runT, wRun) : 0.56;
    st.cycleTime = T;
    const adv = wMove > 0.02 || wStep > 0.02 ? dt / T : 0;
    st.phase = (st.phase + adv) % 1;
    this.clipPhase = (this.clipPhase + adv / this.clip.cycles) % 1;
    // re-sync the clip's gait phase to the shared phase (left heel strike at phase 0)
    const want = (st.phase / this.clip.cycles + this.clip.leftStrike) % (1 / this.clip.cycles);
    const cur = this.clipPhase % (1 / this.clip.cycles);
    let dphi = want - cur;
    const half = 0.5 / this.clip.cycles;
    if (dphi > half) dphi -= 2 * half;
    if (dphi < -half) dphi += 2 * half;
    this.clipPhase = (this.clipPhase + dphi * damp(6, dt) + 1) % 1;
    // ---------------- lean from acceleration (start / stop /急停)
    this.lean = lerp(this.lean, clamp(inp.accel * 0.018, -0.14, 0.12), damp(7, dt));
    const armed = inp.weapon.armed;
    // ---------------- base poses
    const stride = v * T;
    // A: idle (feet planted) or stepping turn
    procedural(this.pA, this.body, { phase: st.phase, stride: 0, dir: [0, 0, 1], run: 0, lift: wStep, time: this.time, lean: this.lean * (1 - wMove), armSwing: 1 }, wMove < 0.5 ? this.dbg : undefined);
    let out = this.pA;
    if (wMove > 0.001) {
      // C: authored gait (strafe / backwards / run)
      const gaitShare = wGait / wMove;
      if (gaitShare > 0.001) procedural(this.pC, this.body, { phase: st.phase, stride, dir: this.dirS, run: wRun, lift: 1, time: this.time, lean: this.lean, armSwing: 1 }, wMove >= 0.5 && gaitShare >= 0.5 ? this.dbg : undefined);
      if (wClip > 0.001) this.clip.sample(this.pB, this.clipPhase);
      let moving: Pose;
      if (gaitShare <= 0.001) moving = this.pB;
      else if (gaitShare >= 0.999) moving = this.pC;
      else {
        blendPose(this.pB, this.pB, this.pC, gaitShare);
        moving = this.pB;
      }
      blendPose(this.pose, this.pA, moving, wMove);
      out = this.pose;
      if (wMove >= 0.5 && gaitShare < 0.5) {
        // stance flags from the clip's foot heights
        const fy = this.clipFootY(this.clipPhase);
        this.dbg.stance = [fy[0] < this.body.ankleRestY + 0.012, fy[1] < this.body.ankleRestY + 0.012];
      }
    }
    if (out !== this.pose) this.pose.copyFrom(out);
    this.pose.fk();
    st.stance = [this.dbg.stance[0], this.dbg.stance[1]];
    st.reachError = this.dbg.reachErr;
    // ---------------- weapon layer
    this.weaponLayer(inp.weapon, armed, wMove, wRun);
    // ---------------- foot IK
    if (this.ikEnabled && inp.footIK !== false) this.footIK(inp, dt, wMove);
    else {
      this.pelvisOff = lerp(this.pelvisOff, 0, damp(10, dt));
      this.lock[0].on = this.lock[1].on = false;
    }
    st.pelvisOffset = this.pelvisOff;
    this.pose.fk();
    this.measureSlide(inp, v * dt);
    // sword follows its current parent socket
    if (inp.weapon.parent === "hand") this.sword = this.socket("SOCKET_Hand_R");
    else this.sword = this.storedFrame(inp.weapon.slide);
  }

  private clipFootY(u: number): [number, number] {
    const fy = this.clip.footY;
    const i = clamp(Math.floor((u - Math.floor(u)) * (fy.length - 1)), 0, fy.length - 1);
    return fy[i]!;
  }

  /** stored sword frame in model space, pulled `slide` metres out along the scabbard axis */
  private storedFrame(slide: number): M4 {
    const m = this.socket("SOCKET_Sword_Stored");
    if (slide === 0) return m;
    const off = mCompose([0, -slide, 0], [0, 0, 0, 1]);
    return mMul(m, off);
  }

  /** armed carry: sword at the right side, tip forward and a little down (model space, relative to the hips) */
  private armedSword(wMove: number, wRun: number): { pos: V3; rot: Q } {
    const hip = this.pose.pos(this.body.hip);
    const sh = this.pose.pos(this.body.arms[1].upper);
    const bob = Math.sin(this.state.phase * Math.PI * 4) * 0.012 * wMove;
    const swing = Math.cos(this.state.phase * Math.PI * 2) * lerp(0.03, 0.07, wRun) * wMove;
    const pos: V3 = [sh[0] - 0.115 - 0.02 * wRun, hip[1] - 0.105 + 0.07 * wRun + bob, hip[2] + 0.085 + 0.08 * wRun + swing];
    const tip = norm([-0.1, -0.2 + 0.12 * wRun, 0.97]);
    const down = norm([-0.02, -1, 0.22]);
    const xs = norm(sub(down, scale(tip, down[0] * tip[0] + down[1] * tip[1] + down[2] * tip[2])));
    const zs = cross(xs, tip);
    // quaternion of the basis (xs, tip, zs)
    const m = [xs[0], xs[1], xs[2], 0, tip[0], tip[1], tip[2], 0, zs[0], zs[1], zs[2], 0, 0, 0, 0, 1];
    return { pos, rot: mRot(m) };
  }

  private weaponLayer(w: WeaponPose, armed: number, wMove: number, wRun: number): void {
    const pose = this.pose, body = this.body;
    const st = this.state;
    st.swordReachError = 0;
    // finger grip
    if (w.grip > 0) for (const g of this.gripR) pose.r[g.j] = qNlerp(pose.skel.restR[g.j]!, g.q, w.grip);
    if (w.reach <= 0 && armed <= 0) return;
    // torso twist towards the scabbard (left hip) while the right hand reaches across
    if (w.twist > 0.001) {
      const tw = w.twist;
      for (const [j, a] of [[body.waist, 0.1], [body.spine1, 0.24], [body.spine2, 0.42]] as [number, number][]) pose.setWorldRot(j, qMul(qMul(qYaw(a * tw), qAxis([1, 0, 0], 0.06 * tw)), pose.rot(j)));
      pose.fkFrom(body.hip);
    }
    const arm = body.arms[1];
    const curWrist = pose.pos(arm.hand);
    const curHand = pose.rot(arm.hand);
    let wrist = curWrist, hand = curHand;
    let pole: V3 = norm([-0.35, 0.1, -1]);
    if (armed > 0) {
      const a = this.armedSword(wMove, wRun);
      const target = mMul(mCompose(a.pos, a.rot), this.handSocketInv);
      wrist = lerp3(wrist, mPos(target), armed);
      hand = qNlerp(hand, mRot(target), armed);
    }
    if (w.reach > 0) {
      const target = mMul(this.storedFrame(w.slide), this.handSocketInv);
      wrist = lerp3(wrist, mPos(target), w.reach);
      hand = qNlerp(hand, mRot(target), w.reach);
      pole = norm(lerp3(pole, [-0.9, -0.25, -0.2], w.reach));
    }
    const err = armIK(pose, arm, wrist, pole, hand);
    if (w.reach > 0.99) st.swordReachError = err;
    // left hand steadies the scabbard throat while drawing / sheathing
    if (w.twist > 0.05) {
      const la = body.arms[0];
      const sc = this.socket("SOCKET_Scabbard");
      const tgt = mPoint(sc, [0.0, -0.1, 0.075]);
      const cur = pose.pos(la.hand);
      armIK(pose, la, lerp3(cur, tgt, 0.85 * w.twist), norm([0.6, 0.1, -1]));
    }
    pose.fkFrom(body.spine2);
  }

  private footIK(inp: AnimInput, dt: number, wMove: number): void {
    const pose = this.pose, body = this.body, s = pose.skel;
    const ground = inp.ground;
    const org = inp.frame;
    const targets: V3[] = [];
    const tilts: (Q | undefined)[] = [];
    const lifts: number[] = [];
    let minG = 0;
    for (let i = 0; i < 2; i++) {
      const leg = body.legs[i]!;
      let a = pose.pos(leg.foot);
      const lift = a[1] - body.ankleRestY;
      lifts.push(lift);
      // stance lock in world space: a planted foot stays where it was planted (small corrections only)
      const lk = this.lock[i]!;
      const planted = this.state.stance[i]! && lift < 0.03 && wMove > 0.05;
      if (org && planted) {
        if (!lk.on) {
          lk.on = true;
          [lk.x, lk.z] = org.toWorld(a[0], a[2]);
        } else {
          const [mx, mz] = org.toModel(lk.x, lk.z);
          const off = Math.hypot(mx - a[0], mz - a[2]);
          if (off > 0.12) lk.on = false; // the animation and the ground speed disagree too much: let go
          else a = [mx, a[1], mz];
        }
      } else lk.on = false;
      const g = ground ? ground(a[0], a[2]) : { h: 0, n: [0, 1, 0] as V3 };
      const gh = clamp(g.h, -0.45, 0.45);
      this.footOff[i] = lerp(this.footOff[i]!, gh, damp(18, dt));
      targets.push([a[0], body.ankleRestY + this.footOff[i]! + Math.max(lift, -0.01), a[2]]);
      const stanceW = 1 - smoothstep(0.02, 0.09, lift);
      const n = norm(g.n, [0, 1, 0]);
      const ang = Math.acos(clamp(n[1], -1, 1));
      const lim = Math.min(ang, 0.5) * stanceW;
      tilts.push(ang > 1e-4 ? qAxis(cross([0, 1, 0], n), lim) : undefined);
      minG = i === 0 ? this.footOff[i]! : Math.min(minG, this.footOff[i]!);
    }
    // pelvis follows the lower foot so the higher leg can bend instead of the lower leg over-stretching
    const want = clamp(minG, -0.3, 0.12);
    this.pelvisOff = lerp(this.pelvisOff, want, damp(9, dt));
    const hip = pose.pos(body.hip);
    body.setHipPos(pose, [hip[0], hip[1] + this.pelvisOff, hip[2]]);
    pose.fkFrom(body.hip);
    let err = 0;
    for (let i = 0; i < 2; i++) {
      const leg = body.legs[i]!;
      const footW = pose.rot(leg.foot);
      const A = pose.pos(leg.thigh), K = pose.pos(leg.calf), F = pose.pos(leg.foot);
      const mid = scale(add(A, F), 0.5);
      let pole = sub(K, mid);
      if (Math.hypot(pole[0], pole[1], pole[2]) < 0.02) pole = [leg.side * 0.12, 0, 1];
      const e = twoBone(pose, leg.thigh, leg.calf, leg.foot, targets[i]!, norm(pole), [0, 0, 1]);
      // a locked foot the leg can no longer reach is released (it re-plants on the next stance)
      if (e > 0.008) this.lock[i]!.on = false;
      err = Math.max(err, e);
      pose.setWorldRot(leg.foot, tilts[i] ? qMul(tilts[i]!, footW) : footW);
      void s;
    }
    this.state.reachError = Math.max(this.state.reachError, err);
  }

  private measureSlide(inp: AnimInput, travelled: number): void {
    const org = inp.frame;
    if (!org) return;
    for (let i = 0; i < 2; i++) {
      const a = this.pose.pos(this.body.legs[i]!.foot);
      const [wx, wz] = org.toWorld(a[0], a[2]);
      const w: V3 = [wx, a[1], wz];
      const last = this.lastAnkleW[i];
      const planted = this.state.stance[i]! && a[1] - this.body.ankleRestY - this.footOff[i]! < 0.02;
      if (last && planted && travelled > 0) this.state.slide += Math.hypot(w[0] - last[0], w[2] - last[2]);
      this.lastAnkleW[i] = planted ? w : null;
    }
    this.state.travelled += travelled;
  }
}

export { qFromTo, qRot };
