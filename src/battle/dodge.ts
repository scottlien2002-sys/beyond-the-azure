/**
 * Stage 5.1 — dodge step (pure): a short, fast dash in the stick's direction (a back-step with no stick input),
 * with a window in which attacks pass through, paid for with stamina. A dodge that starts while an attack is about
 * to land is a "perfect dodge". The character system turns this into root motion through the controller's existing
 * lunge input; the accepted jump and attack code is not involved.
 */
export const DODGE = {
  /** seconds, metres covered */
  dur: 0.4, dist: 2.6, backDist: 2.0,
  /** attacks pass through from the start until this time */
  invuln: 0.3,
  cost: 30, stamina: 100, regen: 26, regenDelay: 0.75,
  /** a press while busy (attack recovery, landing) is kept this long */
  buffer: 0.3,
  /** after a perfect dodge: slow motion (real seconds), bonus on the next hit and how long it stays ready */
  perfectSlow: 0.45, perfectScale: 0.35, perfectBonus: 1.6, perfectReady: 2.5,
} as const;

export interface DodgeOut { active: boolean; started: boolean; back: boolean; /** forward speed along the dodge direction (m/s) */ speed: number; k: number; invulnerable: boolean }

export class DodgeMachine {
  stamina: number = DODGE.stamina;
  /** time into the dodge, or −1 */
  t = -1;
  back = false;
  count = 0;
  refused = 0;
  private buf = 0;
  private sinceUse = 99;

  get active(): boolean { return this.t >= 0; }
  press(): void { this.buf = DODGE.buffer; }
  reset(): void { this.t = -1; this.buf = 0; this.stamina = DODGE.stamina; this.sinceUse = 99; }

  /** `canStart`: on the ground, not in an attack, not defeated. `stick`: is a direction being held. */
  update(dt: number, canStart: boolean, stick: boolean): DodgeOut {
    let started = false;
    this.sinceUse += dt;
    if (this.t >= 0) {
      this.t += dt;
      if (this.t >= DODGE.dur) this.t = -1;
    }
    if (this.buf > 0) {
      if (this.t < 0 && canStart) {
        if (this.stamina >= DODGE.cost) {
          this.stamina -= DODGE.cost;
          this.t = 0; this.back = !stick; this.sinceUse = 0; this.count++;
          started = true;
        } else this.refused++;
        this.buf = 0;
      } else this.buf -= dt;
    }
    if (this.t < 0 && this.sinceUse > DODGE.regenDelay) this.stamina = Math.min(DODGE.stamina, this.stamina + DODGE.regen * dt);
    if (this.t < 0) return { active: false, started: false, back: false, speed: 0, k: 0, invulnerable: false };
    const k = this.t / DODGE.dur;
    // fast out of the blocks, eases to a stop: ∫ 1.5 (1 − k²) dk = 1 → exactly `dist` metres
    const speed = (1.5 * (this.back ? DODGE.backDist : DODGE.dist) * (1 - k * k)) / DODGE.dur;
    return { active: true, started, back: this.back, speed, k, invulnerable: this.t <= DODGE.invuln };
  }
}
