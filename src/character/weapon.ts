/**
 * Stage 4.7 — weapon state machine (pure). Sheathed → Drawing → Drawn → Sheathing → Sheathed.
 * The sword is never teleported: while it is in the scabbard it follows SOCKET_Sword_Stored (plus a slide
 * along the scabbard axis), the right hand is driven onto the grip by IK so that the hand socket coincides
 * with the stored sword at the hand-over event, and only then does the parent switch to SOCKET_Hand_R.
 */
import { clamp, smoothstep } from "./mathx.ts";

export type WeaponState = "Sheathed" | "Drawing" | "Drawn" | "Sheathing";
export type SwordParent = "stored" | "hand";

export const DRAW = {
  /** seconds */
  duration: 1.2,
  /** fraction: hand reaches the grip */
  reachEnd: 0.34,
  /** fraction: fingers closed, sword handed over to the hand socket (animation event "grab") */
  grab: 0.4,
  /** fraction: blade has slid `slideM` along the scabbard axis */
  slideEnd: 0.66,
  /** metres the sword travels along the scabbard axis before the hand swings it clear */
  slideM: 0.3,
} as const;
export const SHEATHE = {
  duration: 1.2,
  /** fraction: sword brought back above the mouth, tip aligned with the scabbard axis */
  alignEnd: 0.42,
  /** fraction: blade fully inserted (animation event "seat" → parent switches back to the stored socket) */
  seat: 0.74,
} as const;

export interface WeaponPose {
  state: WeaponState;
  parent: SwordParent;
  /** 0..1 right hand IK onto the stored-sword grip frame (1 = hand socket exactly on the stored sword) */
  reach: number;
  /** 0..1 fingers closed on the grip */
  grip: number;
  /** metres the stored sword is pulled out along the scabbard axis */
  slide: number;
  /** 0..1 blend of the right arm / hand towards the armed carry pose */
  armed: number;
  /** 0..1 torso twist towards the scabbard while reaching */
  twist: number;
  /** progress of the current transition 0..1 (0 when idle) */
  t: number;
}

export class WeaponMachine {
  state: WeaponState = "Sheathed";
  private time = 0;
  /** events of the last update ("grab" → hand takes the sword, "seat" → scabbard takes it back) */
  readonly events: string[] = [];
  transitions = 0;

  /** request a toggle; ignored while a transition is running (returns whether it was accepted) */
  toggle(): boolean {
    if (this.state === "Sheathed") {
      this.state = "Drawing";
      this.time = 0;
      this.transitions++;
      return true;
    }
    if (this.state === "Drawn") {
      this.state = "Sheathing";
      this.time = 0;
      this.transitions++;
      return true;
    }
    return false;
  }

  /** hard reset (respawn / teleport) */
  reset(drawn = false): void {
    this.state = drawn ? "Drawn" : "Sheathed";
    this.time = 0;
    this.events.length = 0;
  }

  update(dt: number): WeaponPose {
    this.events.length = 0;
    if (this.state === "Drawing") {
      const before = this.time / DRAW.duration;
      this.time += dt;
      const u = this.time / DRAW.duration;
      if (before < DRAW.grab && u >= DRAW.grab) this.events.push("grab");
      if (u >= 1) {
        this.state = "Drawn";
        this.time = 0;
        this.events.push("drawn");
      }
    } else if (this.state === "Sheathing") {
      const before = this.time / SHEATHE.duration;
      this.time += dt;
      const u = this.time / SHEATHE.duration;
      if (before < SHEATHE.seat && u >= SHEATHE.seat) this.events.push("seat");
      if (u >= 1) {
        this.state = "Sheathed";
        this.time = 0;
        this.events.push("sheathed");
      }
    }
    return this.pose();
  }

  pose(): WeaponPose {
    const st = this.state;
    if (st === "Sheathed") return { state: st, parent: "stored", reach: 0, grip: 0, slide: 0, armed: 0, twist: 0, t: 0 };
    if (st === "Drawn") return { state: st, parent: "hand", reach: 0, grip: 1, slide: 0, armed: 1, twist: 0, t: 0 };
    if (st === "Drawing") {
      const u = clamp(this.time / DRAW.duration, 0, 1);
      const reach = u < DRAW.slideEnd ? smoothstep(0, DRAW.reachEnd, u) : 1 - smoothstep(DRAW.slideEnd, 0.9, u);
      return {
        state: st,
        parent: u >= DRAW.grab ? "hand" : "stored",
        reach,
        grip: smoothstep(DRAW.reachEnd - 0.06, DRAW.grab, u),
        slide: DRAW.slideM * smoothstep(DRAW.grab, DRAW.slideEnd, u),
        armed: smoothstep(DRAW.slideEnd, 1, u),
        twist: smoothstep(0, DRAW.reachEnd, u) * (1 - smoothstep(DRAW.slideEnd, 1, u)),
        t: u,
      };
    }
    const u = clamp(this.time / SHEATHE.duration, 0, 1);
    // align: armed pose → hand on the slid-out stored frame; insert: slide → 0; release: hand leaves the grip
    const reach = smoothstep(0, SHEATHE.alignEnd, u) * (1 - smoothstep(SHEATHE.seat + 0.04, 1, u));
    return {
      state: st,
      parent: u >= SHEATHE.seat ? "stored" : "hand",
      reach,
      grip: 1 - smoothstep(SHEATHE.seat, SHEATHE.seat + 0.1, u),
      slide: DRAW.slideM * (1 - smoothstep(SHEATHE.alignEnd, SHEATHE.seat, u)),
      armed: 1 - smoothstep(0, SHEATHE.alignEnd, u),
      twist: smoothstep(0, SHEATHE.alignEnd, u) * (1 - smoothstep(SHEATHE.seat, 1, u)),
      t: u,
    };
  }
}
