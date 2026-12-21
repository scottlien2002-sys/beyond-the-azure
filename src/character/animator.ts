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
import { type M4, type Q, type V3, add, clamp, damp, lerp, lerp3, mCompose, mInvAffine, mMul, mPoint, mPos, mRot, norm, qAxis, qConj, qFrame, qFromTo, qMul, qNlerp, qRot, qYaw, scale, smoothstep, sub, cross, dot } from "./mathx.ts";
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
  /** Stage 5.3: whole-body reaction layered over everything below the weapon layer — pelvis drop (m), trunk lean
   *  forward (+) / back (−) and to the side (rad). Used for the dodge step and for being hit; absent = no change. */
  react?: { crouch: number; lean: number; side: number };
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
  /** where the attack keys put the sword grip this frame (model space; null outside an attack) */
  attackGripTarget: V3 | null;
  /** Stage 4-R3: right wrist bend and forearm roll used by the attack arm this frame (rad) */
  wristSwing: number;
  wristTwist: number;
  wristSwingAsked: number;
  wristTwistAsked: number;
  /** Stage 4-R3: how far each foot is (m) from where the attack keys want it (held on the ground / still stepping) */
  attackFootLag: [number, number];
  /** Stage 4-R3: angle (rad) between the blade and the direction the attack keys ask for */
  attackBladeErr: number;
  /** Stage 4-R3: upper-body turn asked for by the attack keys and the turn the chest really made this frame (rad) */
  attackTwist: number;
  attackChestTurn: number;
  /** Stage 4-R3: right elbow bend (rad, 0 = straight) and wrist-to-shoulder distance / arm length of the attack arm */
  attackElbow: number;
  attackReach: number;
}

/** how far the authored cutting-edge direction may turn the grip away from its natural roll (rad) */
const ROLL_LIMIT = 0.55;
/** Stage 4-R3: cumulative [yaw, lean] shares of the attack turn from the pelvis up (hip, waist, spine1, spine2) */
export const ATTACK_TRUNK: readonly (readonly [number, number])[] = [[0.35, 0.3], [0.55, 0.55], [0.8, 0.8], [1, 1]];
/** how much of the chest's turn / lean the head keeps (world), and the neck base below it */
export const ATTACK_HEAD = { yaw: 0.35, lean: 0.5, neckYaw: 0.9, neckLean: 0.85 } as const;
/** Stage 4-R3 attack arm: clavicle follow (share of the reach, max turn rad), soft reach (share of arm length where it
 *  starts / its limit), how much the elbow is placed for a straight wrist, wrist bend / forearm roll limits (rad) */
export const ATTACK_ARM = { clavFollow: 0.06, clavMax: 0.05, softFrom: 0.86, reachMax: 0.965, swingMax: 1.3, twistMin: -0.35, twistMax: 3.0, swingEasy: 0.75, twistEasy: [-0.1, 1.6] as const, comboMax: 2.02, rollMax: 1.4, rollCost: 0.35 } as const;
type ArmIdsT = Body["arms"][0];
/** fastest a stepping foot travels (m/s) when it is at least 3 cm off the ground; slower the lower it is */
const ATTACK_STEP_SPEED = 4.5;
/** catch-up step of a held foot: starts when the foot is this far (m) from where the keys want it; step height (m) */
const ATTACK_CATCHUP = { from: 0.1, lift: 0.06 } as const;
/** half the guard stance width (m): the standing idle's ankles, measured from the idle pose (±0.092, z 0) */
const ATTACK_STANCE_X = 0.092;

const SPEED = { walkTo: 0.55, runFrom: 2.0, runFull: 3.0 } as const;

export class Animator {
  readonly body: Body;
  readonly pose: Pose;
  readonly clip: WalkClip;
  readonly state: AnimState = { phase: 0, cycleTime: 1.17, weights: { idle: 1, clip: 0, gait: 0, run: 0, step: 0 }, stance: [true, true], slide: 0, travelled: 0, pelvisOffset: 0, reachError: 0, swordReachError: 0, airWeight: 0, jumpCrouch: 0, jumpTuck: 0, attackWeight: 0, bladeBase: [0, 0, 0], bladeTip: [0, 0, 0], jump: { w: 0, ik: 1, kind: "idle", lead: 0, u: 0, prep: 0, pelvisDy: 0, lean: 0, locked: [false, false] }, footIKWeight: 1, attackGripTarget: null, wristSwing: 0, wristTwist: 0, wristSwingAsked: 0, wristTwistAsked: 0, attackFootLag: [0, 0], attackBladeErr: 0, attackTwist: 0, attackChestTurn: 0, attackElbow: 0, attackReach: 0 };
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
  /** right forearm twist bones (−1 if the rig has none) */
  private readonly twistR: [number, number];
  /** forearm roll of the attack arm last frame (null outside an attack) */
  private lastTwist: number | null = null;
  /** elbow angle around the shoulder→wrist line chosen last frame (attack arm) */
  private lastPhi: number | null = null;
  private lastRho: number | null = null;
  /** forearm twist-bone rotations before the attack arm added its roll this frame */
  private twistSaved: [Q, Q] | null = null;
  /** blade edge chosen for the current attack (see attackBody) */
  private edgeSet = false;
  /** Stage 4-R3: world xz where each foot is held during an attack while it is on the ground */
  private atkLock: [[number, number] | null, [number, number] | null] = [null, null];
  private atkStep: [{ from: [number, number]; dist: number; done: number } | null, { from: [number, number]; dist: number; done: number } | null] = [null, null];
  private frameNow: PlanarFrame | null = null;
  private dtNow = 0;
  private speedNow = 0;
  private lastRoll: number | null = null;
  private edgeSign: 1 | -1 = 1;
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
    const tid = (n: string): number => skel.names.indexOf(n);
    this.twistR = [tid("R_ForearmTwist01"), tid("R_ForearmTwist02")];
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
    this.frameNow = inp.frame ?? null;
    this.dtNow = clamp(inp.dt, 0, 0.1);
    this.speedNow = inp.speed;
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
    // ---------------- reaction layer (Stage 5.3; nothing happens without the input)
    if (inp.react && Math.abs(inp.react.crouch) + Math.abs(inp.react.lean) + Math.abs(inp.react.side) > 1e-3) this.reactLayer(inp.react);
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
    if (!f || w <= 0.001) { this.edgeSet = false; this.lastRoll = null; this.atkLock = [null, null]; this.atkStep = [null, null]; this.state.attackFootLag = [0, 0]; return null; }
    const pose = this.pose, body = this.body;
    const ankles = body.legs.map((l) => pose.pos(l.foot)) as [V3, V3];
    const tw = f.twist * w, lean = f.lean * w, side = f.side * w;
    const hip = pose.pos(body.hip);
    body.setHipPos(pose, [hip[0] + f.pelvis[0] * w, hip[1] + f.pelvis[1] * w, hip[2] + f.pelvis[2] * w]);
    // Stage 4-R3: setWorldRot sets a joint's world rotation outright, so the shares have to be cumulative — the R1
    // shares (0.3 / 0.2 / 0.25 / 0.25) were each applied on their own and the chest only turned a quarter of the way
    // (A1: 22° of 86°); the arm did all of the cut. Pelvis → waist → chest now add up to the full authored turn.
    const chestYaw = (): number => { const f = qRot(qMul(pose.rot(body.spine2), qConj(pose.skel.bindRot[body.spine2]!)), [0, 0, 1]); return Math.atan2(f[0], f[2]); };
    const yaw0 = chestYaw();
    ATTACK_TRUNK.forEach(([ys, ls], n) => {
      const jn = [body.hip, body.waist, body.spine1, body.spine2][n]!;
      pose.setWorldRot(jn, qMul(qMul(qYaw(tw * ys), qMul(qAxis([1, 0, 0], lean * ls), qAxis([0, 0, 1], side * ls))), pose.rot(jn)));
    });
    // head: follows the chest part of the way (eyes stay on the target in front), gives back part of the lean
    // the neck base stays with the chest (the collar and the cape's pinned rows are skinned to it — turning it back
    // against an 80° chest turn stretched the collar by 20%); the head itself turns back towards the front
    pose.setWorldRot(body.neck, qMul(qMul(qYaw(tw * ATTACK_HEAD.neckYaw), qMul(qAxis([1, 0, 0], lean * ATTACK_HEAD.neckLean), qAxis([0, 0, 1], side * ATTACK_HEAD.neckLean))), pose.rot(body.neck)));
    const headOld = pose.rot(body.head);
    pose.fkFrom(body.neck);
    pose.setWorldRot(body.head, qMul(qMul(qYaw(tw * ATTACK_HEAD.yaw), qMul(qAxis([1, 0, 0], lean * ATTACK_HEAD.lean), qAxis([0, 0, 1], side * ATTACK_HEAD.lean))), headOld));
    pose.fkFrom(body.hip);
    this.state.attackTwist = tw;
    this.state.attackChestTurn = Math.atan2(Math.sin(chestYaw() - yaw0), Math.cos(chestYaw() - yaw0));
    const offs = [f.footL, f.footR];
    const fw = w;
    const fr = this.frameNow;
    const tg: V3[] = [], lifts: number[] = [];
    for (let i = 0; i < 2; i++) {
      // the attack's footwork is authored from the standing guard stance: while the attack takes over, the base
      // goes from where the gait has the foot (possibly mid-swing) to the stance; held feet get there by stepping
      const st: V3 = [i === 0 ? ATTACK_STANCE_X : -ATTACK_STANCE_X, body.ankleRestY, 0];
      const a = lerp3(ankles[i]!, st, fw), d = offs[i]!;
      // the planted foot stays where it is on the ground while the body steps forward over it, then is lifted
      // and brought back under the body
      const planted = i === o.stance && !o.chain;
      // the foot comes off the ground before it travels and is down again before it stops (no sliding at either end)
      const back = planted ? o.lungeDone * (1 - smoothstep(0.15, 0.85, o.stepIn)) : 0;
      lifts.push(d[1] + (planted ? Math.sin(Math.PI * o.stepIn) * 0.055 : 0));
      tg.push([a[0] + d[0] * w, a[1] + lifts[i]! * w, a[2] + (d[2] - back) * w]);
    }
    for (let i = 0; i < 2; i++) {
      let tgt = tg[i]!, lift = lifts[i]!;
      // Stage 4-R3: a foot on the ground stays where it is in the world while the body lunges over it (R1 carried it
      // along with the root: up to 2.5 cm per frame of sliding). Off the ground it travels to its key position, but
      // only as fast as its height allows — low to the ground it slows down, so it never skids in to touch down.
      // When the body has moved too far from a held foot (an attack started on the move, the root still gliding to a
      // stop), that foot takes a catch-up step of its own — one foot at a time.
      if (fr) {
        const lk = this.atkLock[i];
        const want = fr.toWorld(tgt[0], tgt[2]);
        let cur: [number, number];
        const other = 1 - i;
        if (lk && lift < 0.008 && !this.atkStep[i] && !this.atkStep[other] && lifts[other]! < 0.008 && Math.hypot(want[0] - lk[0], want[1] - lk[1]) > ATTACK_CATCHUP.from)
          this.atkStep[i] = { from: lk, dist: Math.hypot(want[0] - lk[0], want[1] - lk[1]), done: 0 };
        const stp = this.atkStep[i];
        if (!lk) cur = want;
        else if (stp) {
          const dx = want[0] - lk[0], dz = want[1] - lk[1], dd = Math.hypot(dx, dz);
          // eased: quick in the middle of the step, slow at lift-off and touch-down
          const p = clamp(stp.done / Math.max(stp.dist, 1e-3), 0, 1);
          const sp = ATTACK_STEP_SPEED * (0.25 + 0.75 * Math.sin(Math.PI * Math.min(0.999, p + 0.08)));
          const mv = Math.min(dd, sp * this.dtNow);
          cur = dd > 1e-6 ? [lk[0] + (dx / dd) * mv, lk[1] + (dz / dd) * mv] : lk;
          stp.done += mv;
          stp.dist = Math.max(stp.dist, stp.done + dd - mv);
          const h = ATTACK_CATCHUP.lift * Math.sin(Math.PI * clamp(stp.done / Math.max(stp.dist, 1e-3), 0, 1));
          lift = Math.max(lift, h);
          tgt = [tgt[0], tgt[1] + h * w, tgt[2]];
          if (dd - mv < 0.004) this.atkStep[i] = null;
        } else if (lift < 0.008) cur = lk;
        else {
          const dx = want[0] - lk[0], dz = want[1] - lk[1], dd = Math.hypot(dx, dz);
          const mv = Math.min(dd, (ATTACK_STEP_SPEED * clamp((lift - 0.008) / 0.025, 0, 1)) * this.dtNow);
          cur = dd > 1e-6 ? [lk[0] + (dx / dd) * mv, lk[1] + (dz / dd) * mv] : lk;
        }
        this.atkLock[i] = cur;
        this.state.attackFootLag[i] = Math.hypot(cur[0] - want[0], cur[1] - want[1]);
        const [mx, mz] = fr.toModel(cur[0], cur[1]);
        tgt = [lerp(tgt[0], mx, fw), tgt[1], lerp(tgt[2], mz, fw)];
      }
      legIK(pose, body, body.legs[i]!, tgt, 0, -1.2 * lift * w, [0, 0, 1]);
    }
    pose.fkFrom(body.hip);
    const arm = body.arms[1];
    const sh = pose.pos(arm.upper);
    const R = qMul(qYaw(tw), qAxis([1, 0, 0], lean * 0.6));
    // (R1 clamped the grip to 0.97 of the arm here, which also locked the elbow; the attack arm now eases the reach)
    const g = qRot(R, f.grip);
    const tip = norm(qRot(R, f.tip)), edge0 = qRot(R, f.edge);
    // Roll of the blade about its own axis. The grip is carried over from the guard by the shortest turn (least
    // wrist twist); the authored cutting-edge direction may then pull it by a limited angle. The blade has two
    // edges, so whichever of them is nearer is used — the wrist is never asked to flip the sword over.
    const tipC = qRot(carry, [0, 1, 0]);
    const nat = qMul(qFromTo(tipC, tip), carry);
    let xn = qRot(nat, [1, 0, 0]);
    xn = norm(sub(xn, scale(tip, xn[0] * tip[0] + xn[1] * tip[1] + xn[2] * tip[2])), [1, 0, 0]);
    let xa = norm(sub(edge0, scale(tip, edge0[0] * tip[0] + edge0[1] * tip[1] + edge0[2] * tip[2])), xn);
    // which of the two edges leads is picked once when a combo starts and then kept: R1 re-picked it every frame and,
    // when both were about equally near, the blade roll jumped by up to 2 × ROLL_LIMIT in one frame
    const ed = xa[0] * xn[0] + xa[1] * xn[1] + xa[2] * xn[2];
    if (!this.edgeSet) { this.edgeSet = true; this.edgeSign = ed < 0 ? -1 : 1; }
    if (this.edgeSign < 0) xa = scale(xa, -1);
    const cr = cross(xn, xa);
    const ang = Math.atan2(cr[0] * tip[0] + cr[1] * tip[1] + cr[2] * tip[2], xa[0] * xn[0] + xa[1] * xn[1] + xa[2] * xn[2]);
    // unwrapped against last frame: when the authored edge lies more than 90° off, the clamp must stay on the side it
    // was on instead of jumping to the other limit as atan2 wraps through ±180°
    let a2 = ang;
    if (this.lastRoll !== null) while (Math.abs(a2 - this.lastRoll) > Math.PI) a2 += a2 < this.lastRoll ? 2 * Math.PI : -2 * Math.PI;
    this.lastRoll = clamp(a2, -Math.PI, Math.PI);
    const xs = qRot(qAxis(tip, clamp(a2, -ROLL_LIMIT, ROLL_LIMIT)), xn);
    const zs = cross(xs, tip);
    const m = [xs[0], xs[1], xs[2], 0, tip[0], tip[1], tip[2], 0, zs[0], zs[1], zs[2], 0, 0, 0, 0, 1];
    this.state.attackGripTarget = add(sh, g);
    return { pos: add(sh, g), rot: mRot(m), pole: qRot(R, f.pole), twoHand: f.twoHand * w, w, twist: tw };
  }

  /** Stage 5.3: pelvis drop with the feet kept where they are, trunk lean (cumulative up the spine), head half-way */
  private reactLayer(r: { crouch: number; lean: number; side: number }): void {
    const pose = this.pose, body = this.body;
    const ankles = body.legs.map((l) => pose.pos(l.foot)) as [V3, V3];
    const hip = pose.pos(body.hip);
    body.setHipPos(pose, [hip[0], hip[1] - r.crouch, hip[2] - 0.3 * r.crouch]);
    const joints: [number, number][] = [[body.waist, 0.4], [body.spine1, 0.75], [body.spine2, 1], [body.neck, 0.55]];
    for (const [jn, share] of joints) pose.setWorldRot(jn, qMul(qMul(qAxis([1, 0, 0], r.lean * share), qAxis([0, 0, 1], r.side * share)), pose.rot(jn)));
    pose.fkFrom(body.hip);
    for (let i = 0; i < 2; i++) legIK(pose, body, body.legs[i]!, ankles[i]!, 0, 0, [0, 0, 1]);
    pose.fkFrom(body.hip);
  }

  /** shoulder girdle: the clavicle turns a little towards where the hand is going (shrug overhead, reach forward) */
  private clavicleFollow(arm: ArmIdsT, wrist: V3, w: number): void {
    const pose = this.pose;
    const c = pose.pos(arm.clav), sh = pose.pos(arm.upper);
    const cd = sub(sh, c), cl = Math.hypot(cd[0], cd[1], cd[2]);
    const toW = sub(wrist, sh), d = Math.hypot(toW[0], toW[1], toW[2]);
    if (cl < 1e-4 || d < 1e-4) return;
    const L = this.body.a1 + this.body.a2;
    const want = norm(add(scale(cd, 1 / cl), scale(toW, (ATTACK_ARM.clavFollow * clamp(d / L, 0, 1)) / d)));
    let q = qFromTo(scale(cd, 1 / cl), want);
    const a = 2 * Math.acos(clamp(Math.abs(q[3]), 0, 1));
    if (a > ATTACK_ARM.clavMax) q = qNlerp([0, 0, 0, 1], q, ATTACK_ARM.clavMax / a);
    pose.setWorldRot(arm.clav, qMul(qNlerp([0, 0, 0, 1], q, w), pose.rot(arm.clav)));
    pose.fkFrom(arm.clav);
  }

  private attackArm(arm: ArmIdsT, swordPos: V3, swordRot: Q, pole: V3, w: number): number {
    const pose = this.pose, s = pose.skel, body = this.body;
    const gripOf = (rho: number): { wrist: V3; hand: Q } => {
      const t = mMul(mCompose(swordPos, qMul(swordRot, qAxis([0, 1, 0], rho))), this.handSocketInv);
      return { wrist: mPos(t), hand: mRot(t) };
    };
    this.clavicleFollow(arm, gripOf(0).wrist, w);
    const sh = pose.pos(arm.upper);
    const L = body.a1 + body.a2;
    const l1 = s.boneLength(arm.upper, arm.fore), l2 = s.boneLength(arm.fore, arm.hand);
    const d0b = s.bindDir(arm.fore, arm.hand), n0b = norm(cross([0, 0, -1], d0b), [1, 0, 0]);
    const dLocal = qRot(qConj(s.bindRot[arm.hand]!), d0b);
    const ex = (v: number, lo: number, hi: number): number => (v < lo ? lo - v : v > hi ? v - hi : 0);
    const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
    // For one roll of the sword about its own blade (both edges cut, the roll is free within limits), the wrist
    // target and hand; then the elbow on its circle around the shoulder→wrist line (the upper arm's own rotation).
    // Where the elbow sits decides how far the hand must bend and roll on the forearm. Every (roll, elbow) pair is
    // scored on wrist bend and forearm roll outside their easy range, on distance from the authored roll / elbow
    // direction and on the change from last frame (no flipping), and the best pair is used.
    const setup = (rho: number) => {
      const g = gripOf(rho);
      // soft reach: the elbow eases towards straight and never locks (R1 clamped at 0.97 L → elbow at 6°)
      let v = sub(g.wrist, sh);
      const d = Math.hypot(v[0], v[1], v[2]), r0 = ATTACK_ARM.softFrom * L, rMax = ATTACK_ARM.reachMax * L;
      if (d > r0) v = scale(v, (r0 + (rMax - r0) * (1 - Math.exp(-(d - r0) / (rMax - r0)))) / d);
      const W = add(sh, lerp3(sub(g.wrist, sh), v, w));
      const dl0 = sub(W, sh), dlen = Math.hypot(dl0[0], dl0[1], dl0[2]);
      const dl = scale(dl0, 1 / Math.max(dlen, 1e-6));
      const pa = norm(sub(pole, scale(dl, dot(pole, dl))), Math.abs(dl[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]);
      const pb = cross(dl, pa);
      const dc = clamp(dlen, Math.abs(l1 - l2) * 1.02 + 1e-4, (l1 + l2) * 0.9985);
      const xk = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc), hk = Math.sqrt(Math.max(0, l1 * l1 - xk * xk));
      return { hand: g.hand, W, dl, pa, pb, xk, hk, Tw: add(sh, scale(dl, dc)) };
    };
    const score = (su: ReturnType<typeof setup>, rho: number, phi: number): number => {
      const pp = add(scale(su.pa, Math.cos(phi)), scale(su.pb, Math.sin(phi)));
      const K = add(sh, add(scale(su.dl, su.xk), scale(pp, su.hk)));
      const d2 = norm(sub(su.Tw, K));
      const n1 = norm(cross(pp, su.dl), [1, 0, 0]);
      const C = qMul(qFrame(d0b, n0b, d2, n1), s.bindRot[arm.hand]!);
      let D = qMul(su.hand, qConj(C));
      if (D[3] < 0) D = [-D[0], -D[1], -D[2], -D[3]];
      const tw = 2 * Math.atan2(dot([D[0], D[1], D[2]], d2), D[3]);
      const S = qMul(D, qConj(qAxis(d2, tw)));
      const sw = 2 * Math.acos(clamp(Math.abs(S[3]), 0, 1));
      const dphi = this.lastPhi === null ? 0 : wrap(phi - this.lastPhi);
      const drho = this.lastRho === null ? 0 : rho - this.lastRho;
      return 4 * ex(sw, 0, ATTACK_ARM.swingEasy) ** 2 + 2 * ex(tw, ATTACK_ARM.twistEasy[0], ATTACK_ARM.twistEasy[1]) ** 2
        + 0.25 * phi * phi + 1.5 * dphi * dphi + ATTACK_ARM.rollCost * rho * rho + 1.5 * drho * drho;
    };
    let bRho = 0, bPhi = 0, bc = Infinity;
    const RH = ATTACK_ARM.rollMax;
    const tryAt = (rho: number, phis: number[]): void => {
      if (Math.abs(rho) > RH + 1e-9) return;
      const su = setup(rho);
      for (const phi of phis) { const c = score(su, rho, phi); if (c < bc) { bc = c; bRho = rho; bPhi = phi; } }
    };
    if (this.lastPhi === null || this.lastRho === null) {
      // first frame of the arm: coarse search over everything
      const phis = Array.from({ length: 18 }, (_, k) => ((k - 9) / 9) * Math.PI);
      for (let i = -3; i <= 3; i++) tryAt((i / 3) * RH, phis);
    } else {
      // afterwards the answer moves little from frame to frame: search around last frame's choice
      const r0 = this.lastRho, p0 = this.lastPhi;
      const phis = Array.from({ length: 9 }, (_, k) => p0 + ((k - 4) * Math.PI) / 18);
      for (const dr of [-RH / 4, -RH / 8, 0, RH / 8, RH / 4]) tryAt(r0 + dr, phis);
    }
    // refine around the best
    for (const st of [RH / 16, RH / 32]) {
      const r0 = bRho, p0 = bPhi;
      for (const rho of [r0 - st, r0, r0 + st]) tryAt(rho, [p0 - Math.PI / 72, p0, p0 + Math.PI / 72]);
    }
    this.lastPhi = bPhi;
    this.lastRho = bRho;
    const su = setup(bRho * w);
    const hand = su.hand, W = su.W;
    const phiW = bPhi * w;
    const P = add(scale(su.pa, Math.cos(phiW)), scale(su.pb, Math.sin(phiW)));
    const err = twoBone(pose, arm.upper, arm.fore, arm.hand, W, P, [0, 0, -1]);
    {
      const dw = sub(W, sh), dd = Math.min(Math.hypot(dw[0], dw[1], dw[2]), (l1 + l2) * 0.9985);
      this.state.attackReach = dd / L;
      this.state.attackElbow = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - dd * dd) / (2 * l1 * l2), -1, 1));
    }
    // wrist range: what the hand would be carried by the forearm, and the bend / twist the grip asks of the wrist
    const C = qMul(pose.rot(arm.fore), qMul(qConj(s.bindRot[arm.fore]!), s.bindRot[arm.hand]!));
    let D = qMul(hand, qConj(C));
    if (D[3] < 0) D = [-D[0], -D[1], -D[2], -D[3]];
    const fa = norm(qRot(C, dLocal));
    const tw = 2 * Math.atan2(D[0] * fa[0] + D[1] * fa[1] + D[2] * fa[2], D[3]);
    const T = qAxis(fa, tw);
    const S = qMul(D, qConj(T));
    const sa = 2 * Math.acos(clamp(Math.abs(S[3]), 0, 1));
    const lim = ATTACK_ARM.swingMax;
    const S2 = sa > lim ? qNlerp([0, 0, 0, 1], S, lim / sa) : S;
    // the bind hand is palm-down (pronated): from there the forearm supinates (+) a long way but pronates little more
    const lo = ATTACK_ARM.twistMin, hi = ATTACK_ARM.twistMax;
    // continuous through ±180° (the roll asked for near full supination must not flip sign from one frame to the next)
    let twc = tw;
    if (this.lastTwist !== null) while (Math.abs(twc - this.lastTwist) > Math.PI) twc += twc < this.lastTwist ? 2 * Math.PI : -2 * Math.PI;
    const tw2 = clamp(twc, lo, hi);
    this.lastTwist = tw2;
    this.state.wristTwistAsked = tw;
    this.state.wristSwingAsked = sa;
    // the bend and the roll together stay inside what a wrist + forearm can do (combined turn ≤ comboMax)
    let tw3 = tw2;
    const s2a = Math.min(sa, lim);
    const cMax = Math.cos(ATTACK_ARM.comboMax / 2) / Math.max(1e-6, Math.cos(s2a / 2));
    if (cMax < 1 && Math.cos(tw3 / 2) < cMax) tw3 = Math.sign(tw3) * 2 * Math.acos(clamp(cMax, -1, 1));
    pose.setWorldRot(arm.hand, qMul(qMul(S2, qAxis(fa, tw3)), C));
    this.state.wristSwing = Math.min(sa, lim);
    this.state.wristTwist = tw3;
    // forearm twist bones carry most of the roll (no candy-wrapped wrist)
    const t1 = this.twistR[0], t2 = this.twistR[1];
    this.twistSaved = [t1 >= 0 ? pose.r[t1]! : [0, 0, 0, 1], t2 >= 0 ? pose.r[t2]! : [0, 0, 0, 1]];
    if (t1 >= 0) pose.r[t1] = qMul(this.twistSaved[0], qAxis([0, 1, 0], tw3 * 0.4));
    if (t2 >= 0) pose.r[t2] = qMul(this.twistSaved[1], qAxis([0, 1, 0], tw3 * 0.35));
    return err;
  }

  private weaponLayer(w: WeaponPose, armed: number, wMove: number, wRun: number, combat?: CombatOut): void {
    const pose = this.pose, body = this.body;
    const st = this.state;
    st.swordReachError = 0;
    st.attackWeight = 0;
    st.attackGripTarget = null;
    st.wristSwing = st.wristTwist = st.wristSwingAsked = st.wristTwistAsked = st.attackBladeErr = st.attackTwist = st.attackChestTurn = st.attackElbow = st.attackReach = 0;
    // forearm twist bones: back to what the layers below gave them once the attack arm stops using them
    if (this.twistSaved) { this.twistR.forEach((t, i) => { if (t >= 0) pose.r[t] = this.twistSaved![i]!; }); this.twistSaved = null; }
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
    let a2rot: Q = [0, 0, 0, 1];
    if (armed > 0) {
      const a = this.armedSword(wMove, wRun);
      if (atk) {
        a.pos = lerp3(a.pos, atk.pos, atk.w);
        a.rot = qNlerp(a.rot, atk.rot, atk.w);
        a2rot = a.rot;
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
    let err: number;
    if (atk && w.reach <= 0) {
      // Stage 4-R3: attack arm — shoulder girdle follows, soft reach (no locked elbow), elbow placed so the wrist
      // stays in its range, the rest of the blade turn is taken by the forearm (pronation) rather than the hand
      err = this.attackArm(arm, swordM ? mPos(swordM) : wrist, swordM ? mRot(swordM) : hand, pole, atk.w);
      pose.fkFrom(arm.clav);
      swordM = this.socket("SOCKET_Hand_R");
      // how far the blade ended up from the direction the keys ask for (what the wrist limits cost)
      const want = qRot(a2rot, [0, 1, 0]), got = norm([swordM[4]!, swordM[5]!, swordM[6]!]);
      st.attackBladeErr = Math.acos(clamp(dot(want, got), -1, 1));
    } else {
      this.lastTwist = null;
      this.lastPhi = this.lastRho = null;
      err = armIK(pose, arm, wrist, pole, hand);
    }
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
      const two = clamp(atk.twoHand / Math.max(atk.w, 1e-3), 0, 1);
      if (two > 0.01) this.clavicleFollow(la, lerp3(cur, tgt, 0.9 * atk.w), two * atk.w);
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
