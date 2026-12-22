/**
 * Stage 4-R1.5 — basic combat animation controller: three-hit sword combo.
 * Pure logic (no Babylon). Only the normal attacks, the combo structure and a test hit sweep live here — no enemies,
 * no damage numbers, no skills.
 *
 * Model space: metres, +Y up, +Z forward, +X = the character's LEFT.
 */
import { type V3, clamp, lerp, lerp3, norm, smoothstep } from "./mathx.ts";

export type AttackId = "A1" | "A2" | "A3";
export type CombatPhase = "Ready" | "Windup" | "Active" | "Recovery" | "ComboTransition";

export interface AttackDef {
  id: AttackId;
  name: string;
  /** seconds */
  duration: number;
  /** fractions of the duration: wind-up ends, the blade is live until, earliest hand-over to the next attack */
  windupEnd: number;
  activeEnd: number;
  cancel: number;
  next: AttackId | null;
  /** forward step of the whole body (m) and when it happens (fractions) */
  lunge: number;
  lungeFrom: number;
  lungeTo: number;
  /** foot that stays planted while the body steps (0 = left, 1 = right) and when it is brought back under the body */
  stance: 0 | 1;
  stepInFrom: number;
  stepInTo: number;
}

export const ATTACKS: Record<AttackId, AttackDef> = {
  A1: { id: "A1", name: "橫斬", duration: 0.6, windupEnd: 0.3, activeEnd: 0.56, cancel: 0.74, next: "A2", lunge: 0.22, lungeFrom: 0.2, lungeTo: 0.5, stance: 1, stepInFrom: 0.58, stepInTo: 0.72 },
  A2: { id: "A2", name: "反向斜上斬", duration: 0.68, windupEnd: 0.32, activeEnd: 0.58, cancel: 0.76, next: "A3", lunge: 0.18, lungeFrom: 0.22, lungeTo: 0.52, stance: 0, stepInFrom: 0.6, stepInTo: 0.74 },
  A3: { id: "A3", name: "強力下劈", duration: 0.92, windupEnd: 0.42, activeEnd: 0.6, cancel: 1, next: null, lunge: 0.4, lungeFrom: 0.36, lungeTo: 0.58, stance: 1, stepInFrom: 0.64, stepInTo: 0.78 },
};

export const COMBAT = {
  /** a press this long before an attack can start is still used (s) */
  buffer: 0.25,
  /** blend from the previous attack's pose into a chained attack (s) */
  chainBlend: 0.12,
  /** blend from the guard pose into the first attack / back out of the last (s) */
  enterBlend: 0.1,
  /** stick speed allowed: none while winding up and cutting, some in the late recovery */
  recoverySpeed: 0.4,
  /** turn-rate limits: aim during the wind-up, almost locked while the blade is live */
  turnWindup: 0.55,
  turnActive: 0.1,
  turnRecovery: 0.35,
} as const;

export interface CombatOut {
  phase: CombatPhase;
  attack: AttackId | null;
  /** 0…1 through the current attack */
  u: number;
  /** blade is live (trail + hit sweep) */
  active: boolean;
  /** weight of the attack pose over the guard pose */
  weight: number;
  /** blend from the previous attack's end pose (1 → 0 over chainBlend) and which attack that was */
  chain: number;
  chainFrom: AttackId | null;
  chainFromU: number;
  /** controller limits */
  speedScale: number;
  turnScale: number;
  /** forward speed of the attack's step (m/s) */
  lunge: number;
  /** how far the body has stepped in this attack (m), which foot is planted, and its step back under the body (0…1) */
  lungeDone: number;
  stance: 0 | 1;
  stepIn: number;
  /** the machine wants the sword drawn (attack pressed while sheathed) */
  wantDraw: boolean;
  /** attack queued in the buffer */
  queued: boolean;
}

export interface CombatInput {
  dt: number;
  /** attack pressed this frame */
  attack: boolean;
  /** weapon state machine: "Sheathed" | "Drawing" | "Drawn" | "Sheathing" */
  weapon: string;
  /** on the ground and not in a jump phase */
  grounded: boolean;
}

/**
 * Ready → Windup → Active → Recovery → (ComboTransition → Windup of the next) | Ready
 * - one buffered press at most: mashing cannot stack attacks
 * - a chained attack can only begin at the `cancel` point of the running one, never earlier
 * - pressed while sheathed: asks for the draw and starts A1 when the sword is in the hand
 * - no attacks in the air; while an attack runs, jumping and sheathing are refused by the callers (see `busy`)
 */
export class CombatMachine {
  phase: CombatPhase = "Ready";
  attack: AttackId | null = null;
  private t = 0;
  private buf = 0;
  private afterDraw = false;
  private chainFrom: AttackId | null = null;
  private chainFromU = 0;
  private chained = false;
  /** started attacks / completed three-hit combos / presses that were dropped because one was already queued */
  readonly count = { A1: 0, A2: 0, A3: 0, combos: 0, dropped: 0, refusedAir: 0 };
  readonly events: string[] = [];

  get busy(): boolean {
    return this.attack !== null || this.afterDraw;
  }

  reset(): void {
    this.phase = "Ready";
    this.attack = null;
    this.t = 0;
    this.buf = 0;
    this.afterDraw = false;
    this.chainFrom = null;
    this.chained = false;
    this.events.length = 0;
  }

  private start(id: AttackId, from: AttackId | null, fromU: number): void {
    this.attack = id;
    this.t = 0;
    this.buf = 0;
    this.chainFrom = from;
    this.chainFromU = fromU;
    this.chained = from !== null;
    this.phase = this.chained ? "ComboTransition" : "Windup";
    this.count[id]++;
    this.events.push(`start:${id}`);
  }

  /** Stage 6: a skill plays one of the cuts as its cast motion (blends out of a running cut like a chained attack) */
  play(id: AttackId): void {
    const from = this.attack;
    this.afterDraw = false;
    this.start(id, from, from ? clamp(this.t / ATTACKS[from].duration, 0, 1) : 0);
  }

  update(inp: CombatInput): CombatOut {
    this.events.length = 0;
    const dt = clamp(inp.dt, 0, 0.1);
    let wantDraw = false;
    if (inp.attack) {
      if (!inp.grounded) this.count.refusedAir++; // no air attacks in this version
      else if (this.buf > 0 && this.attack) this.count.dropped++; // one slot only
      else this.buf = COMBAT.buffer + (this.attack ? 10 : 0); // during an attack the press waits for the cancel point
    } else if (!this.attack) this.buf = Math.max(0, this.buf - dt);

    if (!this.attack) {
      if (this.afterDraw) {
        if (inp.weapon === "Drawn") {
          this.afterDraw = false;
          if (inp.grounded) this.start("A1", null, 0);
        } else if (inp.weapon === "Sheathed") wantDraw = true; // the draw has not begun yet
      } else if (this.buf > 0 && inp.grounded) {
        if (inp.weapon === "Drawn") this.start("A1", null, 0);
        else if (inp.weapon === "Sheathed") {
          // not drawn: draw first (the weapon machine plays the whole draw), then A1 — the sword is never teleported
          this.afterDraw = true;
          this.buf = 0;
          wantDraw = true;
          this.events.push("autoDraw");
        } else if (inp.weapon === "Drawing") {
          this.afterDraw = true;
          this.buf = 0;
        }
        // "Sheathing": the press stays in the buffer for its 0.25 s and is otherwise ignored
      }
    } else {
      const def = ATTACKS[this.attack];
      this.t += dt;
      let u = this.t / def.duration;
      if (this.buf > 0 && def.next && u >= def.cancel && u < 1 && inp.grounded) {
        if (def.next === "A3") this.events.push("chain:A3");
        this.start(def.next, def.id, Math.min(u, 1));
        u = 0;
      } else if (u >= 1) {
        if (def.id === "A3") this.count.combos++;
        this.events.push(`end:${def.id}`);
        this.attack = null;
        this.phase = "Ready";
        this.chainFrom = null;
        this.chained = false;
        this.buf = this.buf > 5 ? COMBAT.buffer : 0; // a press during the last recovery starts a new A1
      }
      if (this.attack) {
        const d = ATTACKS[this.attack];
        u = this.t / d.duration;
        this.phase = this.chained && this.t < COMBAT.chainBlend ? "ComboTransition" : u < d.windupEnd ? "Windup" : u < d.activeEnd ? "Active" : "Recovery";
      }
    }
    return this.out(wantDraw);
  }

  out(wantDraw = false): CombatOut {
    if (!this.attack) return { phase: "Ready", attack: null, u: 0, active: false, weight: 0, chain: 0, chainFrom: null, chainFromU: 0, speedScale: this.afterDraw ? 0.5 : 1, turnScale: 1, lunge: 0, lungeDone: 0, stance: 0, stepIn: 0, wantDraw, queued: this.buf > 0 || this.afterDraw };
    const d = ATTACKS[this.attack];
    const u = clamp(this.t / d.duration, 0, 1);
    const active = u >= d.windupEnd && u < d.activeEnd;
    const inW = this.chained ? 1 : smoothstep(0, COMBAT.enterBlend / d.duration, u);
    const outW = 1 - smoothstep(0.86, 1, u); // a chained attack takes over before this fades
    const span = (d.lungeTo - d.lungeFrom) * d.duration;
    // smooth step profile whose integral is exactly d.lunge
    const lp = clamp((u - d.lungeFrom) / (d.lungeTo - d.lungeFrom), 0, 1);
    const lunge = u > d.lungeFrom && u < d.lungeTo ? (d.lunge / span) * 6 * lp * (1 - lp) : 0;
    return {
      phase: this.phase,
      attack: this.attack,
      u,
      active,
      weight: Math.min(inW, outW),
      chain: this.chained ? 1 - smoothstep(0, COMBAT.chainBlend, this.t) : 0,
      chainFrom: this.chainFrom,
      chainFromU: this.chainFromU,
      speedScale: u < d.activeEnd ? 0 : COMBAT.recoverySpeed * smoothstep(d.activeEnd, 1, u),
      turnScale: u < d.windupEnd ? COMBAT.turnWindup : u < d.activeEnd ? COMBAT.turnActive : COMBAT.turnRecovery,
      lunge,
      lungeDone: d.lunge * lp * lp * (3 - 2 * lp),
      stance: d.stance,
      stepIn: smoothstep(d.stepInFrom, d.stepInTo, u),
      wantDraw,
      queued: this.buf > 0,
    };
  }
}

// ---------------------------------------------------------------------------------------------- attack poses

/** one key of an attack, authored relative to the right shoulder in the frame of the twisted upper body */
export interface AttackKey {
  u: number;
  /** sword grip (hand socket) relative to the right shoulder */
  grip: V3;
  /** blade direction (guard → tip) and the direction the cutting edge faces */
  tip: V3;
  edge: V3;
  /** elbow pole */
  pole: V3;
  /** upper-body yaw (rad, + = to the character's left), forward lean (rad), side lean (rad, + = to the left) */
  twist: number;
  lean: number;
  side: number;
  /** pelvis offset (m): x left, y up, z forward; and pelvis yaw as a share of the twist */
  pelvis: V3;
  /** ankle offsets from the rest stance (m): [x, lift, z] for left and right foot, and foot yaw (rad) */
  footL: V3;
  footR: V3;
  /** left hand: 0 = free (counter-balance), 1 = on the hilt below the right hand */
  twoHand: number;
  /** Stage 4-R3: how much the motion flows through this key (1 = full speed, 0 = the body comes to rest on it) */
  flow: number;
}

export interface AttackFrame extends Omit<AttackKey, "u" | "flow"> {}

const K = (u: number, grip: V3, tip: V3, edge: V3, pole: V3, twist: number, lean: number, side: number, pelvis: V3, footL: V3, footR: V3, twoHand = 0, flow = 1): AttackKey => ({ u, grip, tip: norm(tip), edge: norm(edge), pole: norm(pole), twist, lean, side, pelvis, footL, footR, twoHand, flow });

/** guard pose the attacks start from and return to (matches the armed idle of the animator closely enough to blend) */
export const GUARD: AttackFrame = { grip: [-0.1, -0.5, 0.22], tip: norm([-0.1, -0.2, 0.97]), edge: norm([0, -1, 0.2]), pole: norm([-0.35, 0.1, -1]), twist: 0, lean: 0, side: 0, pelvis: [0, 0, 0], footL: [0, 0, 0], footR: [0, 0, 0], twoHand: 0 };

/**
 * A1 — horizontal cut from the right to the left. The cut is driven by the hips and shoulders turning (twist −0.8 →
 * +0.7 rad); the arm extends through the middle of the arc. Left foot leads the step.
 */
const A1: AttackKey[] = [
  K(0.0, GUARD.grip, GUARD.tip, GUARD.edge, GUARD.pole, 0, 0, 0, [0, 0, 0], [0, 0, 0], [0, 0, 0]),
  K(0.16, [-0.2, -0.2, 0.14], [-0.6, 0.35, 0.55], [0.4, -0.2, 0.9], [-0.5, -0.5, -0.7], -0.4, 0.03, -0.04, [-0.03, -0.03, -0.03], [0, 0, 0], [0, 0, 0]),
  K(0.3, [-0.3, -0.1, 0.08], [-0.92, 0.3, 0.1], [0.15, 0, 1], [-0.45, -0.55, -0.7], -0.7, 0.05, -0.07, [-0.05, -0.05, -0.05], [0.02, 0.05, 0.06], [0, 0, 0]),
  K(0.4, [-0.2, -0.13, 0.46], [-0.55, 0.06, 0.83], [0.8, 0, 0.6], [-0.4, -0.75, -0.5], -0.25, 0.12, 0, [0, -0.07, 0.04], [0.03, 0.02, 0.14], [0, 0, 0]),
  K(0.48, [-0.04, -0.16, 0.54], [0.1, 0, 1], [1, 0, 0], [-0.3, -0.85, -0.4], 0.3, 0.14, 0.04, [0.03, -0.08, 0.07], [0.03, 0, 0.16], [0, 0, 0]),
  K(0.56, [0.16, -0.2, 0.44], [0.72, -0.06, 0.69], [0.7, 0, -0.7], [-0.2, -0.9, -0.35], 0.7, 0.12, 0.06, [0.05, -0.07, 0.08], [0.03, 0, 0.16], [0, 0, 0]),
  K(0.74, [0.24, -0.3, 0.3], [0.8, -0.2, 0.55], [0.4, -0.5, -0.75], [-0.2, -0.85, -0.45], 0.55, 0.08, 0.04, [0.03, -0.05, 0.05], [0.03, 0, 0.16], [0, 0, 0]),
  K(0.88, [0.06, -0.42, 0.26], [0.35, -0.22, 0.9], [0.2, -0.9, -0.3], [-0.3, -0.4, -0.85], 0.2, 0.03, 0.01, [0.01, -0.02, 0.02], [0.02, 0.045, 0.08], [0, 0, 0]),
  K(1.0, GUARD.grip, GUARD.tip, GUARD.edge, GUARD.pole, 0, 0, 0, [0, 0, 0], [0, 0, 0], [0, 0, 0]),
];

/**
 * A2 — rising diagonal cut from low left to high right. Starts where A1 ends (blade at the left hip); the weight
 * moves from the left leg onto the right while the body unwinds, right foot steps through.
 */
const A2: AttackKey[] = [
  K(0.0, [0.24, -0.3, 0.3], [0.8, -0.2, 0.55], [0.4, -0.5, -0.75], [-0.2, -0.85, -0.45], 0.55, 0.08, 0.04, [0.03, -0.05, 0.05], [0.03, 0, 0.16], [0, 0, 0]),
  K(0.18, [0.24, -0.4, 0.3], [0.75, -0.48, 0.45], [-0.3, -0.55, 0.78], [-0.3, -0.5, -0.8], 0.75, 0.16, 0.1, [0.06, -0.1, 0.03], [0.03, 0, 0.16], [0, 0, 0]),
  K(0.32, [0.22, -0.44, 0.3], [0.68, -0.58, 0.45], [-0.5, -0.4, 0.75], [-0.35, -0.4, -0.85], 0.85, 0.2, 0.12, [0.07, -0.13, 0.02], [0.03, 0, 0.16], [-0.02, 0.05, 0.05]),
  K(0.42, [0.04, -0.34, 0.5], [0.25, -0.3, 0.92], [-0.75, 0.55, 0.35], [-0.5, -0.65, -0.55], 0.3, 0.12, 0.03, [0.02, -0.09, 0.07], [0.03, 0, 0.16], [-0.03, 0.02, 0.16]),
  K(0.5, [-0.16, -0.08, 0.52], [-0.2, 0.42, 0.88], [-0.65, 0.72, 0.2], [-0.6, -0.6, -0.5], -0.25, 0.04, -0.04, [-0.02, -0.05, 0.09], [0.03, 0, 0.16], [-0.03, 0, 0.2]),
  K(0.58, [-0.3, 0.08, 0.38], [-0.62, 0.62, 0.48], [-0.5, 0.3, -0.8], [-0.7, -0.45, -0.55], -0.65, -0.04, -0.08, [-0.05, -0.02, 0.08], [0.03, 0, 0.16], [-0.03, 0, 0.2]),
  K(0.76, [-0.28, 0.04, 0.26], [-0.55, 0.68, 0.42], [-0.4, 0.2, -0.9], [-0.65, -0.5, -0.55], -0.55, -0.02, -0.06, [-0.03, -0.02, 0.05], [0.03, 0, 0], [-0.03, 0, 0.2]),
  K(0.88, [-0.2, -0.2, 0.22], [-0.3, 0.3, 0.9], [-0.2, -0.6, -0.75], [-0.5, -0.2, -0.85], -0.25, 0, -0.03, [-0.01, -0.01, 0.02], [0.01, 0, 0], [-0.02, 0.045, 0.1]),
  K(1.0, GUARD.grip, GUARD.tip, GUARD.edge, GUARD.pole, 0, 0, 0, [0, 0, 0], [0, 0, 0], [0, 0, 0]),
];

/**
 * A3 — heavy overhead chop. Both hands lift the sword above and slightly behind the head, the body rises and leans
 * back, then the hips drop and the torso folds forward as the blade comes down in front; a short hold, then the guard.
 */
const A3: AttackKey[] = [
  K(0.0, [-0.28, 0.04, 0.26], [-0.55, 0.68, 0.42], [-0.4, 0.2, -0.9], [-0.65, -0.5, -0.55], -0.55, -0.02, -0.06, [-0.03, -0.02, 0.05], [0.03, 0, 0], [-0.03, 0, 0.2]),
  K(0.2, [0.06, 0.3, 0.16], [-0.1, 0.95, -0.2], [0, 0.3, 0.95], [-0.7, 0.1, 0.4], -0.2, -0.06, -0.02, [0, 0.0, 0], [0.02, 0, 0], [-0.02, 0, 0.2], 1),
  K(0.42, [0.17, 0.4, 0.0], [0, 0.7, -0.7], [0, 0.7, 0.7], [-0.75, 0.15, 0.45], 0, -0.1, 0, [0, -0.025, -0.03], [0, 0.07, 0.12], [0, 0, 0.2], 1),
  K(0.5, [0.17, 0.16, 0.44], [0, 0.6, 0.8], [0, -0.8, 0.6], [-0.75, -0.3, 0.3], 0, 0.12, 0, [0, -0.07, 0.08], [0, 0.045, 0.28], [0, 0, 0.2], 1),
  K(0.6, [0.17, -0.4, 0.44], [0, -0.42, 0.91], [0, -0.91, -0.42], [-0.7, -0.6, -0.2], 0, 0.36, 0, [0, -0.17, 0.12], [0, 0, 0.34], [0, 0, 0.2], 1),
  K(0.7, [0.17, -0.43, 0.42], [0, -0.46, 0.89], [0, -0.89, -0.46], [-0.7, -0.6, -0.2], 0, 0.38, 0, [0, -0.18, 0.12], [0, 0, 0.34], [0, 0, 0.2], 1),
  K(0.84, [0.06, -0.46, 0.34], [-0.04, -0.34, 0.94], [0, -0.95, -0.2], [-0.55, -0.4, -0.6], 0, 0.2, 0, [0, -0.1, 0.1], [0, 0, 0.34], [0, 0, 0], 0.6),
  K(0.93, [-0.04, -0.48, 0.27], [-0.08, -0.26, 0.96], [0, -1, 0.1], [-0.42, -0.1, -0.9], 0, 0.07, 0, [0, -0.03, 0.04], [0, 0.05, 0.12], [0, 0, 0], 0.15),
  K(1.0, GUARD.grip, GUARD.tip, GUARD.edge, GUARD.pole, 0, 0, 0, [0, 0, 0], [0, 0, 0], [0, 0, 0]),
];

export const ATTACK_KEYS: Record<AttackId, AttackKey[]> = { A1, A2, A3 };

/**
 * Stage 4-R3: A3 steps on its own track. The heavy chop lunges 0.4 m: the left foot goes forward under the cut, the
 * right (planted) foot follows in the recovery (stepIn 0.64–0.78), then the left foot comes back to the guard —
 * one foot at a time (R1 lifted both feet together at u ≈ 0.8 and left the last step for the blend-out, where the
 * held foot slid back to the guard).
 */
const smooth01 = (t: number): number => t * t * (3 - 2 * t);
const FOOT_KEYS: Partial<Record<AttackId, { u: number; l: V3; r: V3 }[]>> = {
  A3: [
    { u: 0, l: [0.03, 0, 0], r: [-0.03, 0, 0.2] },
    { u: 0.2, l: [0.02, 0, 0], r: [-0.02, 0, 0.2] },
    { u: 0.3, l: [0.01, 0.035, 0.03], r: [0, 0, 0.2] },
    { u: 0.42, l: [0, 0.07, 0.14], r: [0, 0, 0.2] },
    { u: 0.52, l: [0, 0.035, 0.3], r: [0, 0, 0.2] },
    { u: 0.58, l: [0, 0, 0.34], r: [0, 0, 0.2] },
    { u: 0.64, l: [0, 0, 0.34], r: [0, 0, 0.2] },
    { u: 0.78, l: [0, 0, 0.34], r: [0, 0, 0] },
    { u: 0.86, l: [0, 0.055, 0.2], r: [0, 0, 0] },
    { u: 0.93, l: [0, 0.02, 0.03], r: [0, 0, 0] },
    { u: 0.97, l: [0, 0, 0], r: [0, 0, 0] },
    { u: 1, l: [0, 0, 0], r: [0, 0, 0] },
  ],
};

const mix = (a: AttackFrame, b: AttackFrame, t: number): AttackFrame => ({
  grip: lerp3(a.grip, b.grip, t),
  tip: norm(lerp3(a.tip, b.tip, t), b.tip),
  edge: norm(lerp3(a.edge, b.edge, t), b.edge),
  pole: norm(lerp3(a.pole, b.pole, t), b.pole),
  twist: lerp(a.twist, b.twist, t),
  lean: lerp(a.lean, b.lean, t),
  side: lerp(a.side, b.side, t),
  pelvis: lerp3(a.pelvis, b.pelvis, t),
  footL: lerp3(a.footL, b.footL, t),
  footR: lerp3(a.footR, b.footR, t),
  twoHand: lerp(a.twoHand, b.twoHand, t),
});
export { mix as mixAttackFrame };

/**
 * Stage 4-R3 timing. The keys say WHERE the body and blade go; when they get there is given by a speed profile laid
 * over the real distance travelled (blade tip around the pelvis plus grip, trunk turn and lean), phase by phase:
 *   wind-up  — from rest, a smooth bell that slows into the loaded position (near-stop, `load` × strike mean speed)
 *   strike   — accelerates out of the load, fastest at `peakAt` of the live window (the hit), still moving at the end
 *   recovery — the follow-through dies away (`follow` × strike mean at its start), then an eased return to the guard
 * The phase borders stay at the same key positions, so the live (hit) window covers the same part of the cut as
 * before. R1 timed by the key spacing alone: A1 wound up at 2/3 of its strike speed, went from 3 to 54 m/s at the
 * tip in one frame out of the load and stopped from 33 to 6 m/s in two frames after the cut.
 */
export interface AttackTiming { load: number; peakAt: number; follow: number; windPeakAt: number }
export const ATTACK_TIMING: Record<AttackId, AttackTiming> = {
  A1: { load: 0.1, peakAt: 0.5, follow: 0.55, windPeakAt: 0.36 },
  A2: { load: 0.1, peakAt: 0.5, follow: 0.55, windPeakAt: 0.45 },
  A3: { load: 0.06, peakAt: 0.5, follow: 0.3, windPeakAt: 0.4 },
};

const BLADE_REACH = 0.95;
/** a scalar "how far has everything moved" between two key samples (m-ish) */
function keyDistance(a: AttackFrame, b: AttackFrame): number {
  const pt = (f: AttackFrame): V3 => {
    const g = f.grip, t = f.tip;
    const x = g[0] + t[0] * BLADE_REACH, y = g[1] + t[1] * BLADE_REACH, z = g[2] + t[2] * BLADE_REACH;
    const c = Math.cos(f.twist), sn = Math.sin(f.twist);
    return [c * x + sn * z, y, -sn * x + c * z];
  };
  const pa = pt(a), pb = pt(b);
  const d = (u: V3, v: V3): number => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
  return d(pa, pb) + 0.5 * d(a.grip, b.grip) + 0.35 * Math.abs(a.twist - b.twist) + 0.5 * Math.abs(a.lean - b.lean) + 0.5 * d(a.pelvis, b.pelvis);
}

/** u → key position, as a table (built once per attack) */
const WARP_N = 480;
const warps = new Map<AttackId, Float64Array>();
function warpFor(id: AttackId): Float64Array {
  let w = warps.get(id);
  if (w) return w;
  const M = 1200;
  const cum = new Float64Array(M + 1);
  let prev = sampleKeys(id, 0);
  for (let i = 1; i <= M; i++) {
    const f = sampleKeys(id, i / M);
    cum[i] = cum[i - 1]! + keyDistance(prev, f);
    prev = f;
  }
  const at = (sv: number): number => cum[Math.round(clamp(sv, 0, 1) * M)]!;
  const sToU = (d: number): number => {
    let lo = 0, hi = M;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m]! < d) lo = m; else hi = m; }
    const d0 = cum[lo]!, d1 = cum[hi]!;
    return (lo + (d1 > d0 ? (d - d0) / (d1 - d0) : 0)) / M;
  };
  const def = ATTACKS[id], tm = ATTACK_TIMING[id];
  // an attack that hands over to the next one is also pinned at its hand-over point (the pose there is the next
  // attack's first key) and comes to rest on it; the rest of its recovery is the way back to the guard
  const chained = def.next !== null && def.cancel < 1;
  const segs: (readonly [number, number])[] = chained
    ? [[0, def.windupEnd], [def.windupEnd, def.activeEnd], [def.activeEnd, def.cancel], [def.cancel, 1]]
    : [[0, def.windupEnd], [def.windupEnd, def.activeEnd], [def.activeEnd, 1]];
  const L = segs.map(([a, b]) => at(b) - at(a));
  const vAct = L[1]! / (segs[1]![1] - segs[1]![0]);
  const ends: readonly (readonly [number, number])[] = chained
    ? [[0, tm.load * vAct], [tm.load * vAct, tm.follow * vAct], [tm.follow * vAct, 0], [0, 0]]
    : [[0, tm.load * vAct], [tm.load * vAct, tm.follow * vAct], [tm.follow * vAct, 0]];
  const peaks = chained ? [tm.windPeakAt, tm.peakAt, 0.3, 0.5] : [tm.windPeakAt, tm.peakAt, 0.35];
  // speed in a segment: a straight line between the end speeds plus a skewed bell sized to cover the distance; when
  // the end speeds alone would cover too much (a short follow-through), the line sags (power k) instead
  const shape = (seg: number, tau: number, T: number): number => {
    const [va, vb] = ends[seg]!;
    const p = Math.log(0.5) / Math.log(clamp(peaks[seg]!, 0.05, 0.95));
    const bell = (x: number): number => Math.sin(Math.PI * Math.pow(x, p));
    let bellInt = 0;
    for (let i = 0; i < 200; i++) bellInt += bell((i + 0.5) / 200) / 200;
    let k = 1;
    const baseInt = (kk: number): number => (va + vb) / 2 * (kk === 1 ? 1 : 0) + (kk === 1 ? 0 : va / (kk + 1) + vb / (kk + 1));
    while (baseInt(k) * T > L[seg]! && k < 12) k += 0.25;
    const base = (x: number): number => (k === 1 ? va * (1 - x) + vb * x : va * Math.pow(1 - x, k) + vb * Math.pow(x, k));
    const A = Math.max(0, (L[seg]! / T - baseInt(k)) / bellInt);
    return base(tau) + A * bell(tau);
  };
  w = new Float64Array(WARP_N + 1);
  for (let sgi = 0; sgi < segs.length; sgi++) {
    const [a, b] = segs[sgi]!, T = b - a;
    const i0 = Math.round(a * WARP_N), i1 = Math.round(b * WARP_N);
    // integrate the speed over the segment, then scale to the exact length (the numeric bell is approximate)
    const raw: number[] = [0];
    for (let i = i0 + 1; i <= i1; i++) {
      const t0 = (i - 1 - i0) / (i1 - i0), t1 = (i - i0) / (i1 - i0);
      raw.push(raw[raw.length - 1]! + 0.5 * (shape(sgi, t0, T) + shape(sgi, t1, T)) * (T / (i1 - i0)));
    }
    const tot = raw[raw.length - 1]! || 1;
    for (let i = i0; i <= i1; i++) w[i] = sToU(at(a) + (L[sgi]! * raw[i - i0]!) / tot);
  }
  w[0] = 0; w[WARP_N] = 1;
  warps.set(id, w);
  return w;
}

/** key position (0…1) shown at time u of the attack */
export function attackWarp(id: AttackId, u: number): number {
  const w = warpFor(id);
  const x = clamp(u, 0, 1) * WARP_N, i = Math.min(WARP_N - 1, Math.floor(x));
  return w[i]! + (w[i + 1]! - w[i]!) * (x - i);
}

export function sampleAttack(id: AttackId, u: number): AttackFrame {
  const f = sampleKeys(id, attackWarp(id, u));
  // the feet keep the attack's own clock: their steps go with the lunge (root motion), which runs on u
  const ft = FOOT_KEYS[id];
  if (ft) {
    let i = 0;
    while (i < ft.length - 2 && u > ft[i + 1]!.u) i++;
    const a = ft[i]!, b = ft[i + 1]!;
    const t = smooth01(clamp((u - a.u) / Math.max(1e-6, b.u - a.u), 0, 1));
    f.footL = lerp3(a.l, b.l, t);
    f.footR = lerp3(a.r, b.r, t);
  } else {
    const g = sampleKeys(id, u);
    f.footL = g.footL;
    f.footR = g.footR;
  }
  return f;
}

/**
 * Stage 4-R3: every channel goes through a non-uniform Catmull-Rom (Hermite with tangents scaled by the real key
 * spacing), so position AND velocity are continuous over time. R1 used a uniform Catmull-Rom on the grip only (its
 * velocity jumped at every key because the keys are not evenly spaced) and straight lines for the blade direction,
 * twist being the exception — the tip turned at a constant rate between keys and changed rate at once at each key.
 */
export function sampleKeys(id: AttackId, u: number): AttackFrame {
  const keys = ATTACK_KEYS[id];
  u = clamp(u, 0, 1);
  let i = 0;
  while (i < keys.length - 2 && u > keys[i + 1]!.u) i++;
  const a = keys[i]!, b = keys[i + 1]!;
  const h = Math.max(1e-6, b.u - a.u);
  const t = clamp((u - a.u) / h, 0, 1);
  const p0 = keys[Math.max(0, i - 1)]!, p3 = keys[Math.min(keys.length - 1, i + 2)]!;
  // tangents per unit u: centred differences over the neighbouring keys; zero at the first and last key (the guard)
  const tanA = i === 0 ? 0 : (a.flow * h) / Math.max(1e-6, b.u - p0.u);
  const tanB = i + 2 > keys.length - 1 ? 0 : (b.flow * h) / Math.max(1e-6, p3.u - a.u);
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  const n = (x0: number, x1: number, x2: number, x3: number): number => h00 * x1 + h10 * (x2 - x0) * tanA + h01 * x2 + h11 * (x3 - x1) * tanB;
  const v = (k: (q: AttackKey) => V3): V3 => {
    const A = k(a), B = k(b), P = k(p0), Q3 = k(p3);
    return [n(P[0], A[0], B[0], Q3[0]), n(P[1], A[1], B[1], Q3[1]), n(P[2], A[2], B[2], Q3[2])];
  };
  const f = mix(a, b, t);
  f.grip = v((q) => q.grip);
  f.tip = norm(v((q) => q.tip), f.tip);
  f.edge = norm(v((q) => q.edge), f.edge);
  f.pole = norm(v((q) => q.pole), f.pole);
  f.pelvis = v((q) => q.pelvis);
  f.footL = v((q) => q.footL);
  f.footR = v((q) => q.footR);
  f.twist = n(p0.twist, a.twist, b.twist, p3.twist);
  f.lean = n(p0.lean, a.lean, b.lean, p3.lean);
  f.side = n(p0.side, a.side, b.side, p3.side);
  return f;
}

/** the frame the animator should show for a combat output (chain blend from the previous attack included) */
export function combatFrame(o: CombatOut): AttackFrame | null {
  if (!o.attack) return null;
  let f = sampleAttack(o.attack, o.u);
  if (o.chain > 0 && o.chainFrom) f = mix(f, sampleAttack(o.chainFrom, o.chainFromU), o.chain);
  return f;
}

// ---------------------------------------------------------------------------------------------- blade sweep

export interface Capsule { a: V3; b: V3; r: number }

/** closest distance between two segments (p1–q1, p2–q2) */
function dist3(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function segSegDist(p1: V3, q1: V3, p2: V3, q2: V3): number {
  const d1: V3 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]], d2: V3 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]];
  const r: V3 = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
  const a = d1[0] * d1[0] + d1[1] * d1[1] + d1[2] * d1[2], e = d2[0] * d2[0] + d2[1] * d2[1] + d2[2] * d2[2];
  const f = d2[0] * r[0] + d2[1] * r[1] + d2[2] * r[2];
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) return Math.hypot(r[0], r[1], r[2]);
  if (a <= 1e-12) t = clamp(f / e, 0, 1);
  else {
    const c = d1[0] * r[0] + d1[1] * r[1] + d1[2] * r[2];
    if (e <= 1e-12) s = clamp(-c / a, 0, 1);
    else {
      const b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
      const den = a * e - b * b;
      s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const x = p1[0] + d1[0] * s - p2[0] - d2[0] * t, y = p1[1] + d1[1] * s - p2[1] - d2[1] * t, z = p1[2] + d1[2] * s - p2[2] - d2[2] * t;
  return Math.hypot(x, y, z);
}

/**
 * Test hit detection: the blade (base → tip) of the current frame and enough in-between blades back to the previous
 * frame that no gap is wider than the target, tested against a capsule. Catches fast swings that would step over a
 * thin target between two frames.
 */
export function bladeSweepHits(prev: { base: V3; tip: V3 } | null, cur: { base: V3; tip: V3 }, target: Capsule, bladeRadius = 0.03, pivot: V3 | null = null): boolean {
  const reach = target.r + bladeRadius;
  const travel = prev ? Math.max(dist3(prev.base, cur.base), dist3(prev.tip, cur.tip)) : 0;
  const steps = prev ? Math.min(24, Math.max(1, Math.ceil(travel / Math.max(0.02, reach)))) : 1;
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    const b = prev ? arcLerp(prev.base, cur.base, t, pivot) : cur.base, tp = prev ? arcLerp(prev.tip, cur.tip, t, pivot) : cur.tip;
    if (segSegDist(b, tp, target.a, target.b) <= reach) return true;
  }
  return false;
}

/**
 * In-between position of a point of the blade. With a pivot (the swinging shoulder) the point travels on an arc
 * around it — direction turned, distance blended — instead of the straight chord, which at a low frame rate would
 * cut the corner and pass well inside the real swing.
 */
export function arcLerp(a: V3, b: V3, t: number, pivot: V3 | null): V3 {
  if (!pivot) return lerp3(a, b, t);
  const da: V3 = [a[0] - pivot[0], a[1] - pivot[1], a[2] - pivot[2]], db: V3 = [b[0] - pivot[0], b[1] - pivot[1], b[2] - pivot[2]];
  const la = Math.hypot(da[0], da[1], da[2]), lb = Math.hypot(db[0], db[1], db[2]);
  if (la < 1e-6 || lb < 1e-6) return lerp3(a, b, t);
  const cos = clamp((da[0] * db[0] + da[1] * db[1] + da[2] * db[2]) / (la * lb), -1, 1);
  const ang = Math.acos(cos);
  if (ang < 1e-3 || ang > Math.PI - 1e-3) return lerp3(a, b, t);
  const sn = Math.sin(ang), wa = Math.sin((1 - t) * ang) / sn, wb = Math.sin(t * ang) / sn;
  const len = la + (lb - la) * t;
  return [pivot[0] + (da[0] / la * wa + db[0] / lb * wb) * len, pivot[1] + (da[1] / la * wa + db[1] / lb * wb) * len, pivot[2] + (da[2] / la * wa + db[2] / lb * wb) * len];
}

/**
 * One hit per swing against one test target, robust at low frame rates: the sweep from the previous frame to this
 * one is tested whenever the live part of the cut (Windup end → Active end) overlaps the time between the two
 * frames, even when neither frame itself falls inside it.
 */
export class HitTracker {
  private prev: { attack: AttackId; u: number; blade: { base: V3; tip: V3 } } | null = null;
  private hitAttack: AttackId | null = null;
  reset(): void { this.prev = null; this.hitAttack = null; }
  /** returns the attack that has just hit, or null */
  update(co: CombatOut, blade: { base: V3; tip: V3 }, target: Capsule | null, pivot: V3 | null): AttackId | null {
    if (!co.attack) { this.reset(); return null; }
    const d = ATTACKS[co.attack];
    const p = this.prev && this.prev.attack === co.attack ? this.prev : null;
    if (!p) this.hitAttack = null;
    let hit: AttackId | null = null;
    const live = co.active || (!!p && p.u < d.activeEnd && co.u >= d.windupEnd);
    if (live && target && this.hitAttack !== co.attack && bladeSweepHits(p ? p.blade : null, blade, target, 0.03, pivot)) {
      this.hitAttack = co.attack;
      hit = co.attack;
    }
    this.prev = { attack: co.attack, u: co.u, blade };
    return hit;
  }
}
