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
import { combatFrame, type CombatOut } from "./combat.ts";
import { JUMP_R1, JUMP_V0, JUMP_KINDS, airborne, type JumpKind, type JumpPhase, type JumpStyle } from "./controller.ts";
import { JumpPoser, type JumpDebug } from "./jumpPose.ts";
import { legIK } from "./locomotion.ts";

/** what the animator needs from the controller's jump state */
export interface JumpAnim {
  phase: JumpPhase; t: number; vy: number; air: number; landSpeed: number;
  /** Stage 4-R2: kind of jump, its take-off speed and the time to touch-down; style "r1" = the old jump (Lab) */
  kind?: JumpKind; v0?: number; tti?: number; style?: JumpStyle;
}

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
  /** Stage 4-R1 */
  jump?: JumpAnim;
  combat?: CombatOut;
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
  /** Stage 4-R1: 0 on the ground … 1 in the air (foot IK is off by this much), and the pose drivers of the jump */
  airWeight: number;
  jumpCrouch: number;
  jumpTuck: number;
  /** attack pose weight and the blade's base / tip in model space (for the trail, the hit sweep and the QA) */
  attackWeight: number;
  bladeBase: V3;
  bladeTip: V3;
  /** Stage 4-R2 jump layer read-out (weight, foot-IK weight, lead leg, air progress, pelvis, lean, locked feet) */
  jump: JumpDebug;
  /** foot-IK weight actually used this frame (1 on the ground, 0 in the air) */
  footIKWeight: number;
}

/** how far the authored cutting-edge direction may turn the grip away from its natural roll (rad) */
const ROLL_LIMIT = 0.55;

const SPEED = { walkTo: 0.55, runFrom: 2.0, runFull: 3.0 } as const;

export class Animator {
  readonly body: Body;
  readonly pose: Pose;
  readonly clip: WalkClip;
  readonly state: AnimState = { phase: 0, cycleTime: 1.17, weights: { idle: 1, clip: 0, gait: 0, run: 0, step: 0 }, stance: [true, true], slide: 0, travelled: 0, pelvisOffset: 0, reachError: 0, swordReachError: 0, airWeight: 0, jumpCrouch: 0, jumpTuck: 0, attackWeight: 0, bladeBase: [0, 0, 0], bladeTip: [0, 0, 0], jump: { w: 0, ik: 1, kind: "idle", lead: 0, u: 0, prep: 0, pelvisDy: 0, lean: 0, locked: [false, false] }, footIKWeight: 1 };
  /** smoothed jump pose drivers: crouch (m), tuck (m), leg extension, arm swing, lean (rad), feet forward (m) */
  private jv = { crouch: 0, tuck: 0, ext: 0, arm: 0, lean: 0, fwd: 0 };
  private airW = 0;
  /** blade geometry in the sword's own frame (m along +Y from the grip): where the blade starts and ends */
  blade = { base: 0.26, tip: 0.997 };
  private readonly pA: Pose;
  private readonly pB: Pose;
  private readonly pC: Pose;
  /** Stage 4-R2 jump pose and its builder */
  private readonly pJ: Pose;
  readonly jumpPoser: JumpPoser;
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
    this.pJ = new Pose(skel);
    this.jumpPoser = new JumpPoser(this.body, this.pJ);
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
    this.jv = { crouch: 0, tuck: 0, ext: 0, arm: 0, lean: 0, fwd: 0 };
    this.airW = 0;
    this.jumpPoser.reset();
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
    const jmp = inp.jump;
    const r1 = !!jmp && jmp.style === "r1";
    let footW = 1, jumpLayer = 0;
    if (r1 && jmp) {
      // Stage 4-R1 jump (Character Lab comparison only): the locomotion pose gives way to the standing pose in the air
      const inAir = airborne(jmp.phase);
      this.airW = lerp(this.airW, inAir ? 1 : 0, damp(inAir ? 16 : 22, dt));
      if (this.airW < 0.003) this.airW = 0;
      if (this.airW > 0 && wMove > 0.001) blendPose(this.pose, this.pose, this.pA, this.airW);
      st.airWeight = this.airW;
      footW = this.airW < 0.5 ? 1 : 0;
      this.pose.fk();
      this.jumpLayer(jmp, dt, armed > 0.5 || inp.weapon.reach > 0.05);
    } else {
      this.pose.fk();
      if (jmp) {
        // Stage 4-R2 jump layer, built from the standing pose and blended over the locomotion pose
        const kind = jmp.kind ?? "idle";
        this.pA.fk();
        jumpLayer = this.jumpPoser.build(
          { phase: jmp.phase, t: jmp.t, vy: jmp.vy, v0: jmp.v0 ?? JUMP_V0, air: jmp.air, tti: jmp.tti ?? 0, landSpeed: jmp.landSpeed, kind, profile: JUMP_KINDS[kind] },
          { dt, frame: inp.frame, rightArmBusy: armed > 0.5 || inp.weapon.reach > 0.05, attack: inp.combat?.weight ?? 0, stance: this.dbg.stance },
          this.pA, this.pose,
        );
        if (jumpLayer > 0) {
          blendPose(this.pose, this.pose, this.pJ, jumpLayer);
          this.pose.fk();
        }
        // the gait starts again on the foot that landed first (walking / running jumps)
        const on = this.jumpPoser.landedOn;
        if (on !== null) {
          this.jumpPoser.landedOn = null;
          if (kind !== "idle") {
            st.phase = on === 0 ? 0.02 : 0.52;
            this.clipPhase = (st.phase / this.clip.cycles + this.clip.leftStrike) % (1 / this.clip.cycles);
          }
        }
        footW = this.jumpPoser.dbg.ik;
        this.airW = 1 - footW;
      } else this.airW = 0;
      st.airWeight = this.airW;
    }
    st.jump = this.jumpPoser.dbg;
    st.stance = [this.dbg.stance[0], this.dbg.stance[1]];
    st.reachError = this.dbg.reachErr;
    // ---------------- weapon layer
    this.weaponLayer(inp.weapon, armed, wMove, wRun, inp.combat);
    // ---------------- foot IK
    st.footIKWeight = this.ikEnabled && inp.footIK !== false ? footW : 0;
    if (st.footIKWeight > 0.01) this.footIK(inp, dt, wMove, st.footIKWeight, jumpLayer > 0.05, !!jmp && airborne(jmp.phase));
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
    st.bladeBase = mPoint(this.sword, [0, this.blade.base, 0]);
    st.bladeTip = mPoint(this.sword, [0, this.blade.tip, 0]);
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

  /**
   * Stage 4-R1.4 jump pose. Not a vertical slide of the standing model: crouch with bent knees before take-off, legs
   * push straight and toes point as the feet leave the ground, knees tuck towards the apex, legs reach down for the
   * ground while falling, knees absorb the landing and straighten again. Arms swing back, up and out for balance.
   */
  private jumpLayer(j: JumpAnim, dt: number, rightArmBusy: boolean): void {
    const pose = this.pose, body = this.body, v = this.jv;
    let crouch = 0, tuck = 0, ext = 0, arm = 0, lean = 0, fwd = 0;
    const impact = clamp(j.landSpeed / JUMP_V0, 0.45, 1.35);
    if (j.phase === "JumpStart") {
      const p = clamp(j.t / JUMP_R1.start, 0, 1);
      crouch = 0.19 * p; lean = 0.24 * p; arm = -0.75 * p;
    } else if (j.phase === "Rising") {
      ext = 1 - smoothstep(0.04, 0.2, j.t);
      tuck = 0.24 * smoothstep(0.1, 0.34, j.t);
      arm = lerp(-0.75, 1.0, smoothstep(0, 0.16, j.t));
      lean = lerp(0.2, -0.06, smoothstep(0, 0.2, j.t));
    } else if (j.phase === "Falling") {
      // legs open again and reach forward-down as the ground comes up
      const near = 1 - smoothstep(0.12, 0.6, j.air);
      tuck = lerp(0.24, 0.05, Math.max(smoothstep(0.05, 0.32, j.t), near));
      fwd = 0.1 * Math.max(smoothstep(0, 0.3, j.t), near);
      arm = 0.55; lean = 0.1; ext = 0.25 * near;
    } else if (j.phase === "Landing") {
      const p = clamp(j.t / JUMP_R1.landing, 0, 1);
      crouch = 0.2 * impact * smoothstep(0, 0.55, p); lean = 0.26 * smoothstep(0, 0.6, p); arm = 0.25 * (1 - p);
    } else if (j.phase === "Recovery") {
      const p = clamp(j.t / JUMP_R1.recovery, 0, 1);
      crouch = 0.2 * impact * (1 - smoothstep(0, 1, p)); lean = 0.26 * (1 - smoothstep(0, 0.9, p));
    }
    const k = damp(26, dt), kc = damp(j.phase === "Landing" ? 46 : 30, dt);
    v.crouch = lerp(v.crouch, crouch, kc); v.tuck = lerp(v.tuck, tuck, k); v.ext = lerp(v.ext, ext, damp(34, dt));
    v.arm = lerp(v.arm, arm, damp(20, dt)); v.lean = lerp(v.lean, lean, k); v.fwd = lerp(v.fwd, fwd, k);
    this.state.jumpCrouch = v.crouch; this.state.jumpTuck = v.tuck;
    if (Math.abs(v.crouch) + Math.abs(v.tuck) + Math.abs(v.ext) + Math.abs(v.arm) + Math.abs(v.lean) + Math.abs(v.fwd) < 1e-3) return;
    const ankles = body.legs.map((l) => pose.pos(l.foot)) as [V3, V3];
    const hip = pose.pos(body.hip);
    body.setHipPos(pose, [hip[0], hip[1] - v.crouch, hip[2] - 0.05 * v.crouch]);
    for (const [jn, share] of [[body.waist, 0.45], [body.spine1, 0.35], [body.spine2, 0.2]] as [number, number][]) pose.setWorldRot(jn, qMul(qAxis([1, 0, 0], v.lean * share), pose.rot(jn)));
    // arms: back in the crouch, forward-up on the way up, out to the sides coming down
    for (const a of body.arms) {
      if (a.side < 0 && rightArmBusy) continue;
      const out = Math.max(0, v.arm) * 0.5 * a.side;
      pose.setWorldRot(a.upper, qMul(qMul(qAxis([0, 0, 1], out), qAxis([1, 0, 0], -v.arm * 0.95)), pose.rot(a.upper)));
      pose.setWorldRot(a.fore, qMul(qAxis([1, 0, 0], -Math.abs(v.arm) * 0.45), pose.rot(a.fore)));
    }
    pose.fkFrom(body.hip);
    for (let i = 0; i < 2; i++) {
      const leg = body.legs[i]!, a = ankles[i]!;
      // the leading (left) knee comes up a little more than the trailing one
      const t = v.tuck * (i === 0 ? 1 : 0.72);
      const target: V3 = [a[0], a[1] + t, a[2] + v.fwd * (i === 0 ? 1 : 0.6) - 0.35 * t];
      legIK(pose, body, leg, target, 0, -0.7 * v.ext - 0.9 * t, [0, 0, 1]);
    }
    pose.fkFrom(body.hip);
  }

  /**
   * Stage 4-R1.5 attack pose: the body under the cut. Pelvis shift and turn, spine twist / lean spread over the hips,
   * waist and chest, feet stepping to the authored offsets (leg IK), the head held towards the front. Returns the
   * sword frame the right arm has to reach.
   */
  private attackBody(o: CombatOut, carry: Q): { pos: V3; rot: Q; pole: V3; twoHand: number; w: number; twist: number } | null {
    const f = combatFrame(o);
    const w = o.weight;
    this.state.attackWeight = f ? w : 0;
    if (!f || w <= 0.001) return null;
    const pose = this.pose, body = this.body;
    const ankles = body.legs.map((l) => pose.pos(l.foot)) as [V3, V3];
    const tw = f.twist * w, lean = f.lean * w, side = f.side * w;
    const hip = pose.pos(body.hip);
    body.setHipPos(pose, [hip[0] + f.pelvis[0] * w, hip[1] + f.pelvis[1] * w, hip[2] + f.pelvis[2] * w]);
    pose.setWorldRot(body.hip, qMul(qYaw(tw * 0.3), pose.rot(body.hip)));
    for (const [jn, ys, ls] of [[body.waist, 0.2, 0.4], [body.spine1, 0.25, 0.35], [body.spine2, 0.25, 0.25]] as [number, number, number][])
      pose.setWorldRot(jn, qMul(qMul(qYaw(tw * ys), qMul(qAxis([1, 0, 0], lean * ls), qAxis([0, 0, 1], side * ls))), pose.rot(jn)));
    // eyes stay on the target: the head takes back part of the turn
    pose.setWorldRot(body.neck, qMul(qYaw(-tw * 0.5), pose.rot(body.neck)));
    pose.fkFrom(body.hip);
    const offs = [f.footL, f.footR];
    for (let i = 0; i < 2; i++) {
      const a = ankles[i]!, d = offs[i]!;
      // the planted foot stays where it is on the ground while the body steps forward over it, then is lifted
      // and brought back under the body
      const planted = i === o.stance && !o.chain;
      const back = planted ? o.lungeDone * (1 - o.stepIn) : 0;
      const lift = d[1] + (planted ? Math.sin(Math.PI * o.stepIn) * 0.055 : 0);
      legIK(pose, body, body.legs[i]!, [a[0] + d[0] * w, a[1] + lift * w, a[2] + (d[2] - back) * w], 0, -1.2 * lift * w, [0, 0, 1]);
    }
    pose.fkFrom(body.hip);
    const arm = body.arms[1];
    const sh = pose.pos(arm.upper);
    const R = qMul(qYaw(tw), qAxis([1, 0, 0], lean * 0.6));
    let g = qRot(R, f.grip);
    const reach = (body.a1 + body.a2) * 0.97, gl = Math.hypot(g[0], g[1], g[2]);
    if (gl > reach) g = scale(g, reach / gl);
    const tip = norm(qRot(R, f.tip)), edge0 = qRot(R, f.edge);
    // Roll of the blade about its own axis. The grip is carried over from the guard by the shortest turn (least
    // wrist twist); the authored cutting-edge direction may then pull it by a limited angle. The blade has two
    // edges, so whichever of them is nearer is used — the wrist is never asked to flip the sword over.
    const tipC = qRot(carry, [0, 1, 0]);
    const nat = qMul(qFromTo(tipC, tip), carry);
    let xn = qRot(nat, [1, 0, 0]);
    xn = norm(sub(xn, scale(tip, xn[0] * tip[0] + xn[1] * tip[1] + xn[2] * tip[2])), [1, 0, 0]);
    let xa = norm(sub(edge0, scale(tip, edge0[0] * tip[0] + edge0[1] * tip[1] + edge0[2] * tip[2])), xn);
    if (xa[0] * xn[0] + xa[1] * xn[1] + xa[2] * xn[2] < 0) xa = scale(xa, -1);
    const cr = cross(xn, xa);
    const ang = Math.atan2(cr[0] * tip[0] + cr[1] * tip[1] + cr[2] * tip[2], xa[0] * xn[0] + xa[1] * xn[1] + xa[2] * xn[2]);
    const xs = qRot(qAxis(tip, clamp(ang, -ROLL_LIMIT, ROLL_LIMIT)), xn);
    const zs = cross(xs, tip);
    const m = [xs[0], xs[1], xs[2], 0, tip[0], tip[1], tip[2], 0, zs[0], zs[1], zs[2], 0, 0, 0, 0, 1];
    return { pos: add(sh, g), rot: mRot(m), pole: qRot(R, f.pole), twoHand: f.twoHand * w, w, twist: tw };
  }

  private weaponLayer(w: WeaponPose, armed: number, wMove: number, wRun: number, combat?: CombatOut): void {
    const pose = this.pose, body = this.body;
    const st = this.state;
    st.swordReachError = 0;
    st.attackWeight = 0;
    const atk = combat && armed > 0.5 ? this.attackBody(combat, this.armedSword(wMove, wRun).rot) : null;
    let swordM: M4 | null = null;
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
      if (atk) {
        a.pos = lerp3(a.pos, atk.pos, atk.w);
        a.rot = qNlerp(a.rot, atk.rot, atk.w);
        pole = norm(lerp3(pole, atk.pole, atk.w));
      }
      swordM = mCompose(a.pos, a.rot);
      const target = mMul(swordM, this.handSocketInv);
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
    if (atk && swordM) {
      // left arm: on the hilt under the right hand for the heavy cut, otherwise out to the side as a counter-weight
      const la = body.arms[0];
      const cur = pose.pos(la.hand);
      const lsh = pose.pos(la.upper);
      const free = add(lsh, qRot(qYaw(atk.twist * 0.6), [0.2, -0.42, 0.08 - 0.25 * Math.sin(atk.twist)]));
      const hilt = mPoint(swordM, [0, -0.085, 0]);
      const tgt = lerp3(free, hilt, clamp(atk.twoHand / Math.max(atk.w, 1e-3), 0, 1));
      armIK(pose, la, lerp3(cur, tgt, 0.9 * atk.w), norm([0.7, -0.5, -0.5]));
    }
    if (w.twist > 0.05) {
      const la = body.arms[0];
      const sc = this.socket("SOCKET_Scabbard");
      const tgt = mPoint(sc, [0.0, -0.1, 0.075]);
      const cur = pose.pos(la.hand);
      armIK(pose, la, lerp3(cur, tgt, 0.85 * w.twist), norm([0.6, 0.1, -1]));
    }
    pose.fkFrom(body.spine2);
  }

  private footIK(inp: AnimInput, dt: number, wMove: number, w = 1, jumpLayer = false, inAir = false): void {
    const pose = this.pose, body = this.body, s = pose.skel;
    const ground = inp.ground;
    // in the air the ground under the root is below the feet: only the differences between the feet count
    const ref = inAir && ground ? ground(0, 0).h : 0;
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
      // (the jump layer holds its own feet in place)
      const planted = !jumpLayer && this.state.stance[i]! && lift < 0.03 && wMove > 0.05;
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
      const gh = clamp(g.h - ref, -0.45, 0.45) * w;
      // (a foot held by the jump layer stands still: its ground height is followed quickly)
      this.footOff[i] = lerp(this.footOff[i]!, gh, damp(jumpLayer ? 45 : 18, dt));
      // landing on rising ground: the smoothing never leaves a foot of the jump inside the ground
      if (jumpLayer && this.footOff[i]! < gh) this.footOff[i] = gh;
      targets.push([a[0], body.ankleRestY + this.footOff[i]! + Math.max(lift, -0.01), a[2]]);
      const stanceW = 1 - smoothstep(0.02, 0.09, lift);
      const n = norm(g.n, [0, 1, 0]);
      const ang = Math.acos(clamp(n[1], -1, 1));
      const lim = Math.min(ang, 0.5) * stanceW * w;
      tilts.push(ang > 1e-4 ? qAxis(cross([0, 1, 0], n), lim) : undefined);
      minG = i === 0 ? this.footOff[i]! : Math.min(minG, this.footOff[i]!);
    }
    // pelvis follows the lower foot so the higher leg can bend instead of the lower leg over-stretching
    const want = clamp(minG, -0.3, 0.12) * w;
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
