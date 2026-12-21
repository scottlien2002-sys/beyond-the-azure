/**
 * Stage 5.1 — dodge step trace: the game's controller + animator + cape at 60 Hz with the dodge glue used by the
 * character system (lunge root motion, run / back-step gait at the real speed). Records distance, speed, foot slide
 * and dumps poses for the offline previewer.
 *   node --import tsx scripts/stage5-dodge-trace.ts <poses.json> [back]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { planarFrame, CharacterController, type WorldQuery } from "../src/character/controller.ts";
import { CombatMachine } from "../src/character/combat.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule } from "../src/character/cape.ts";
import { DodgeMachine, DODGE } from "../src/battle/dodge.ts";
import { mPoint, type V3 } from "../src/character/mathx.ts";

const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const capeJ = JSON.parse(readFileSync("public/assets/equipment/EQP-001_Star_Cape.json", "utf8")) as CapeJson;
const skel = new Skeleton(rig);
const flat = { height: () => 0, normal: (): V3 => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 1e6 } as unknown as WorldQuery;

export function traceDodge(o: { back?: boolean; armed?: boolean; preSpeed?: number; grab?: number[]; dt?: number } = {}) {
  const dt = o.dt ?? 1 / 60;
  const ctl = new CharacterController(flat), an = new Animator(skel, fit), wm = new WeaponMachine(), cm = new CombatMachine(), dm = new DodgeMachine();
  wm.reset(o.armed ?? true);
  const cape = new CapeSim(capeJ);
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const rows: { t: number; active: boolean; z: number; speed: number; slide: number; pelvisY: number; nan: boolean }[] = [];
  const shots: { name: string; world: number[][]; sword: number[]; scabbard: number[]; cape: number[] }[] = [];
  const grab = (o.grab ?? []).map((g) => Math.round(g / dt));
  const prevFoot: (V3 | null)[] = [null, null];
  const T0 = 0.6;
  for (let f = 0; f * dt < 2; f++) {
    const t = f * dt;
    if (Math.abs(t - T0) < dt / 2) dm.press();
    const co = cm.update({ dt, attack: false, weapon: wm.state, grounded: true });
    const pre = o.preSpeed ? 1 : 0;
    const dg = dm.update(dt, ctl.s.jump === "Grounded" && !cm.busy, !o.back);
    ctl.update(dt, dg.active ? { x: 0, y: 0, run: false, camYaw: 0, jump: false, noJump: true, speedScale: 0, turnScale: 0, lunge: dg.back ? -dg.speed : dg.speed } : { x: 0, y: t < T0 || t > T0 + 0.8 ? pre : 0, run: (o.preSpeed ?? 0) > 2, camYaw: 0, speedScale: co.speedScale, turnScale: co.turnScale, lunge: 0 });
    const s = ctl.s;
    let speed = s.speed, moveLocal = ctl.moveLocal(), accel = s.accel, turn = -s.turnRate;
    if (dg.active) { speed = Math.max(speed, dg.speed); moveLocal = dg.back ? [0, 0, -1] : [0, 0, 1]; accel = dg.back ? -8 : 10 * (1 - dg.k); turn = 0; }
    const fr = planarFrame(s.x, s.z, s.yaw);
    an.update({ dt, speed, moveLocal, turnRate: turn, accel, weapon: wm.update(dt), combat: co, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti } });
    const tw = (p: V3): V3 => { const [x, z] = fr.toWorld(p[0], p[2]); return [x, p[1] + s.y, z]; };
    const targets = new Float64Array(cape.n * 3);
    binds.forEach((bp, i) => { const p = tw(bp.at(an.pose)); targets[i * 3] = p[0]; targets[i * 3 + 1] = p[1]; targets[i * 3 + 2] = p[2]; });
    const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(an.pose.world[j]!, c.a)), b: tw(mPoint(an.pose.world[j]!, c.b)), r: c.r, core: true }; });
    cape.update(dt, targets, caps, [0, 0, 0], CAPE_TIERS.high);
    let slide = 0;
    for (let i = 0; i < 2; i++) {
      const a = tw(an.pose.pos(an.body.legs[i]!.foot));
      if (prevFoot[i] && a[1] - s.y < an.body.ankleRestY + 0.01) slide = Math.max(slide, Math.hypot(a[0] - prevFoot[i]![0], a[2] - prevFoot[i]![2]));
      prevFoot[i] = a;
    }
    rows.push({ t, active: dg.active, z: s.z, speed: Math.hypot(s.vx, s.vz) + Math.abs(dg.active ? dg.speed : 0), slide, pelvisY: an.pose.pos(an.body.hip)[1], nan: !an.pose.finite() });
    if (grab.includes(f)) {
      const cp: number[] = [];
      for (let i = 0; i < cape.n; i++) { const [a, c] = fr.toModel(cape.pos[i * 3]!, cape.pos[i * 3 + 2]!); cp.push(a, cape.pos[i * 3 + 1]!, c); }
      shots.push({ name: `${o.back ? "back" : "dash"}@${(t - T0).toFixed(2)}`, world: an.pose.world.map((m) => Array.from(m)), sword: Array.from(an.sword), scabbard: Array.from(an.socket("SOCKET_Scabbard")), cape: cp });
    }
  }
  const act = rows.filter((r) => r.active);
  return { rows, shots, distance: Math.abs(act[act.length - 1]!.z - act[0]!.z), duration: act.length * dt, slideMax: Math.max(...act.map((r) => r.slide)), nan: rows.some((r) => r.nan), DODGE };
}

if (process.argv[1]?.endsWith("stage5-dodge-trace.ts")) {
  const back = process.argv[3] === "back";
  const r = traceDodge({ back, grab: [0.55, 0.62, 0.68, 0.74, 0.8, 0.86, 0.92, 0.98, 1.04, 1.12, 1.25] });
  writeFileSync(process.argv[2] ?? "/tmp/dodge.json", JSON.stringify(r.shots));
  console.log(back ? "back" : "dash", "distance", r.distance.toFixed(2), "duration", r.duration.toFixed(2), "slideMax", r.slideMax.toFixed(3), "nan", r.nan);
}
