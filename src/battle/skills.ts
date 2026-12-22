/**
 * Stage 6 — active skills (pure: no Babylon). Four skills paid for with energy (星力), each with its own cooldown.
 * The machine only decides *when* a skill starts, dashes and takes effect; damage lives in battleCore, the pictures in
 * skillFx. The body plays the accepted sword cuts (unchanged keyframes) and the dodge's run burst as cast motions.
 */
import { ATTACKS, type AttackId } from "../character/combat.ts";

export type SkillId = "moon" | "dash" | "nova" | "judge";
export interface SkillDef {
  id: SkillId; name: string; hint: string;
  cost: number; cooldown: number; damage: number;
  /** sword cut played while casting; when (s after it starts) the effect goes off */
  anim: AttackId; release: number;
  /** dash before the cut: seconds, metres */
  dashTime: number; dashDist: number;
  /** seconds of protection from the start */
  invuln: number;
}

export const SKILL_ORDER: readonly SkillId[] = ["moon", "dash", "nova", "judge"];
export const SKILLS: Record<SkillId, SkillDef> = {
  moon: { id: "moon", name: "蒼月斬", hint: "射出貫穿敵人的月牙劍氣", cost: 20, cooldown: 4, damage: 30, anim: "A1", release: 0.24, dashTime: 0, dashDist: 0, invuln: 0 },
  dash: { id: "dash", name: "疾風突襲", hint: "無敵衝刺，斬過路徑上的敵人", cost: 25, cooldown: 7, damage: 34, anim: "A2", release: 0, dashTime: 0.3, dashDist: 6.2, invuln: 0.42 },
  nova: { id: "nova", name: "星芒破陣", hint: "震開周圍所有敵人", cost: 35, cooldown: 11, damage: 44, anim: "A3", release: 0.46, dashTime: 0, dashDist: 0, invuln: 0.3 },
  judge: { id: "judge", name: "天穹裁決", hint: "召喚光劍，最後一擊貫穿天地", cost: 100, cooldown: 24, damage: 120, anim: "A3", release: 0.46, dashTime: 0, dashDist: 0, invuln: 1.1 },
};

export const ENERGY = {
  max: 100, start: 60,
  /** per blade hit, for a perfect dodge, for a defeated enemy, per second */
  hit: { A1: 5, A2: 6, A3: 10 } as Record<AttackId, number>, perfect: 20, kill: 8, regen: 1.6,
  /** a press this long before the skill can start is still used (s); it waits longer while the sword is being drawn */
  buffer: 0.35,
} as const;

export interface SkillOut {
  /** the skill whose motion is running */
  active: SkillId | null;
  /** a skill began this frame / its cut must start this frame / its effect goes off this frame */
  started: SkillId | null;
  cut: AttackId | null;
  released: SkillId | null;
  /** forward speed of the dash (m/s), 0 outside it */
  dash: number;
}
const NONE: SkillOut = { active: null, started: null, cut: null, released: null, dash: 0 };

export class SkillMachine {
  energy: number = ENERGY.start;
  readonly cd: Record<SkillId, number> = { moon: 0, dash: 0, nova: 0, judge: 0 };
  readonly count: Record<SkillId, number> = { moon: 0, dash: 0, nova: 0, judge: 0 };
  /** why the last press did nothing ("energy" | "cooldown"), for the HUD */
  refused: { id: SkillId; why: "energy" | "cooldown" } | null = null;
  private want: SkillId | null = null;
  private buf = 0;
  private cur: SkillDef | null = null;
  private t = 0;
  private fired = false;
  private cutDone = false;

  /** a press is waiting to start */
  get pending(): SkillId | null { return this.want; }
  get active(): SkillId | null { return this.cur?.id ?? null; }
  /** still charging or dashing: a normal attack or a dodge may not begin yet */
  get locked(): boolean { return this.cur !== null && !(this.fired && this.cutDone); }
  ready(id: SkillId): boolean { return this.cd[id] <= 0 && this.energy >= SKILLS[id].cost; }
  gain(n: number): void { this.energy = Math.min(ENERGY.max, this.energy + n); }

  press(id: SkillId): void {
    if (this.cd[id] > 0.35) { this.refused = { id, why: "cooldown" }; return; }
    if (this.energy < SKILLS[id].cost) { this.refused = { id, why: "energy" }; return; }
    this.want = id; this.buf = ENERGY.buffer;
  }
  /** the motion was broken off (defeat, teleport) */
  cancel(): void { this.cur = null; this.want = null; this.buf = 0; }
  reset(): void { this.cancel(); this.energy = ENERGY.start; for (const k of SKILL_ORDER) this.cd[k] = 0; this.refused = null; }

  /** `can`: on the ground, not dodging, not defeated, not in the live part of a cut. `drawn`: sword in hand. */
  update(dt: number, can: boolean, drawn: boolean): SkillOut {
    if (dt <= 0) return this.cur ? { ...NONE, active: this.cur.id } : NONE;
    for (const k of SKILL_ORDER) this.cd[k] = Math.max(0, this.cd[k] - dt);
    this.gain(ENERGY.regen * dt);
    let started: SkillId | null = null, cut: AttackId | null = null, released: SkillId | null = null, dash = 0;
    if (this.want && !this.locked) {
      if (!drawn) this.buf = Math.max(this.buf, 0.05); // the caller draws the sword; the press waits for it
      if (can && drawn && this.ready(this.want)) {
        const d = (this.cur = SKILLS[this.want]);
        this.energy -= d.cost; this.cd[d.id] = d.cooldown; this.count[d.id]++;
        this.t = 0; this.fired = false; this.cutDone = false;
        this.want = null; this.buf = 0;
        started = d.id;
      } else { this.buf -= drawn ? dt : 0; if (this.buf <= 0) this.want = null; }
    }
    const d = this.cur;
    if (!d) return NONE;
    if (!started) this.t += dt;
    if (this.t < d.dashTime) {
      // fast start, slower end; the mean is exactly dist / time
      dash = (d.dashDist / d.dashTime) * (1.35 - 0.7 * (this.t / d.dashTime));
    } else if (!this.cutDone) { this.cutDone = true; cut = d.anim; }
    if (!this.fired && this.t >= d.dashTime + d.release) { this.fired = true; released = d.id; }
    if (this.t >= d.dashTime + ATTACKS[d.anim].duration) this.cur = null;
    return { active: d.id, started, cut, released, dash };
  }
}
