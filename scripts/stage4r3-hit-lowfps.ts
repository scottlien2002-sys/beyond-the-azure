/**
 * Stage 4-R3 — Character Lab dummy hit check at low, uneven frame rates: N full combos in place (as in the Lab) with
 * frame times drawn at random from [lo, hi] s, the game's own HitTracker and pivot; counts the cuts that miss.
 *   node --import tsx scripts/stage4r3-hit-lowfps.ts [N] [lo] [hi] [seed]
 */
import { readFileSync } from "node:fs";
import { Skeleton, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { planarFrame, CharacterController, type WorldQuery } from "../src/character/controller.ts";
import { CombatMachine, HitTracker, type AttackId } from "../src/character/combat.ts";
import type { V3 } from "../src/character/mathx.ts";

const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const skel = new Skeleton(rig);
const flat: WorldQuery = { height: () => 0, normal: (): V3 => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 1e6 };

export function lowFpsTrials(n: number, lo: number, hi: number, seed = 1) {
  let r = seed >>> 0;
  const rnd = (): number => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };
  const miss: Record<AttackId, number> = { A1: 0, A2: 0, A3: 0 };
  for (let k = 0; k < n; k++) {
    const ctl = new CharacterController(flat), an = new Animator(skel, fit), wm = new WeaponMachine(), cm = new CombatMachine(), tr = new HitTracker();
    wm.reset(true);
    const got: Record<AttackId, number> = { A1: 0, A2: 0, A3: 0 };
    let t = 0, pressed = 0;
    const settle = 0.3 + rnd() * 0.1;
    while (t < settle + 3.4) {
      const dt = t < settle ? 1 / 60 : lo + (hi - lo) * rnd();
      const o0 = cm.out();
      const want = t >= settle && (pressed === 0 || (o0.attack !== null && !o0.queued && pressed < 3 && o0.attack === (["A1", "A2"] as const)[pressed - 1]));
      if (want) pressed++;
      const co = cm.update({ dt, attack: want, weapon: wm.state, grounded: true });
      ctl.update(dt, { x: 0, y: 0, run: false, camYaw: 0, speedScale: co.speedScale, turnScale: co.turnScale, lunge: 0 });
      const s = ctl.s, fr = planarFrame(s.x, s.z, s.yaw);
      an.update({ dt, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: wm.update(dt), combat: co, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti } });
      const tw = (p: V3): V3 => { const [a, c] = fr.toWorld(p[0], p[2]); return [a, p[1] + s.y, c]; };
      const [dx, dz] = fr.toWorld(0, 1.15);
      const dummy = { a: [dx, s.y, dz] as V3, b: [dx, s.y + 1.7, dz] as V3, r: 0.15 };
      const h = tr.update(co, { base: tw(an.state.bladeBase), tip: tw(an.state.bladeTip) }, dummy, [s.x, s.y + 1.4, s.z]);
      if (h) got[h]++;
      t += dt;
    }
    for (const id of ["A1", "A2", "A3"] as const) if (got[id] !== 1) miss[id]++;
  }
  return miss;
}

if (process.argv[1]?.endsWith("stage4r3-hit-lowfps.ts")) {
  const n = Number(process.argv[2] ?? 150), lo = Number(process.argv[3] ?? 0.05), hi = Number(process.argv[4] ?? 0.1);
  console.log(JSON.stringify({ n, lo, hi, miss: lowFpsTrials(n, lo, hi, Number(process.argv[5] ?? 1)) }));
}
