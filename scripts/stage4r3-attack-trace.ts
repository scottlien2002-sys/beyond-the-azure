/**
 * Stage 4-R3 — attack trace: runs the game's own controller + combat machine + animator + cape at 60 Hz (flat ground,
 * sword drawn) for the full A1 → A2 → A3 combo and records per frame what the body actually does: the upper-body
 * turn that was authored against the turn the chest really makes, pelvis turn, trunk lean, shoulder, elbow and wrist
 * angles, the blade tip's speed, where the sword is against where the keys ask for it, the left hand on the hilt in
 * A3, feet, and the blade's distance to the body. Also dumps poses for the software previewer.
 *   node --import tsx scripts/stage4r3-attack-trace.ts <out.json> [poses.json] [r2|r3]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { planarFrame, CharacterController, type WorldQuery } from "../src/character/controller.ts";
import { CombatMachine, combatFrame, segSegDist, ATTACKS } from "../src/character/combat.ts";
import { mPoint, mRot as mRotQ, qMul, qRot, type Q, type V3 } from "../src/character/mathx.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule as CCap } from "../src/character/cape.ts";


const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const skel = new Skeleton(rig);
const capeJ = JSON.parse(readFileSync("public/assets/equipment/EQP-001_Star_Cape.json", "utf8")) as CapeJson;
const DEG = 180 / Math.PI;
const conj = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
const qAng = (q: Q) => 2 * Math.acos(Math.min(1, Math.abs(q[3])));
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const ang = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len(a) * len(b) || 1))));
const flat: WorldQuery = { height: () => 0, normal: (): V3 => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 1e6 };

export interface ARow {
  t: number; atk: string | null; u: number; phase: string; w: number;
  twAuth: number; chestYaw: number; pelvisYaw: number; chestPitch: number; chestRoll: number; headYaw: number;
  elbow: number; shoulderElev: number; wrist: number; wSwing: number; wTwist: number; askSw: number; askTw: number; useTw: number; reach: number; wristL: number; elbowL: number;
  tipSpeed: number; tip: V3; base: V3; gripErr: number; leftOnHilt: number;
  footSlide: number; slideFoot: number; footH: number[]; lag: number[]; bladeErr: number; capeClear: number; capeStretch: number; swordTurn: number; clear: number; clearPart: string;
}

/** world yaw / pitch / roll of a joint's change from its bind orientation (how far it has turned) */
function turn(an: Animator, j: number) {
  const d = qMul(an.pose.rot(j), conj(skel.bindRot[j]!));
  const f = qRot(d, [0, 0, 1]), r = qRot(d, [1, 0, 0]);
  return { yaw: Math.atan2(f[0], f[2]), pitch: Math.atan2(-f[1], Math.hypot(f[0], f[2])), roll: Math.asin(Math.max(-1, Math.min(1, r[1]))) };
}

export function traceCombo(opts: { dt?: number; presses?: readonly number[]; seconds?: number; grab?: number[]; stick?: number; run?: boolean; sheathed?: boolean } = {}) {
  const dt = opts.dt ?? 1 / 60;
  const ctl = new CharacterController(flat);
  const an = new Animator(skel, fit);
  const wm = new WeaponMachine(); wm.reset(!opts.sheathed);
  const cm = new CombatMachine();
  const cape = new CapeSim(capeJ);
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const presses = opts.presses ?? [0.5, 0.9, 1.4];
  const seconds = opts.seconds ?? 3.2;
  const rows: ARow[] = [];
  const shots: { name: string; world: number[][]; sword: number[]; scabbard: number[]; cape: number[] }[] = [];
  const b = an.body;
  let prevTip: V3 | null = null;
  let prevSword: Q | null = null;
  const prevFoot: (V3 | null)[] = [null, null];
  const grab = (opts.grab ?? []).map((g) => Math.round(g / dt));
  for (let f = 0; f * dt <= seconds + 1e-9; f++) {
    const t = f * dt;
    const press = presses.some((p) => Math.abs(t - p) < dt / 2);
    const co = cm.update({ dt, attack: press, weapon: wm.state, grounded: true });
    if (co.wantDraw && wm.state === "Sheathed") wm.toggle();
    ctl.update(dt, { x: 0, y: opts.stick ?? 0, run: !!opts.run, camYaw: 0, speedScale: co.speedScale, turnScale: co.turnScale, lunge: co.lunge });
    const s = ctl.s, fr = planarFrame(s.x, s.z, s.yaw);
    an.update({ dt, speed: s.speed, moveLocal: ctl.moveLocal(), turnRate: -s.turnRate, accel: s.accel, weapon: wm.update(dt), combat: co, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti } });
    const P = (j: number) => an.pose.pos(j);
    const tw = (p: V3): V3 => { const [x, z] = fr.toWorld(p[0], p[2]); return [x, p[1] + s.y, z]; };
    const targets = new Float64Array(cape.n * 3);
    binds.forEach((bp, i) => { const p = tw(bp.at(an.pose)); targets[i * 3] = p[0]; targets[i * 3 + 1] = p[1]; targets[i * 3 + 2] = p[2]; });
    const caps: CCap[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(an.pose.world[j]!, c.a)), b: tw(mPoint(an.pose.world[j]!, c.b)), r: c.r, core: true }; });
    cape.update(dt, targets, caps, [0, 0, 0], CAPE_TIERS.high);
    // blade against the cloth: nearest cape particle to the blade segment (m)
    let capeClear = 9;
    {
      const bb = tw(an.state.bladeBase), bt = tw(an.state.bladeTip), ax = sub(bt, bb), al = Math.max(1e-6, ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2]);
      for (let i = 0; i < cape.n; i++) {
        const p: V3 = [cape.pos[i * 3]!, cape.pos[i * 3 + 1]!, cape.pos[i * 3 + 2]!];
        const tt = Math.max(0, Math.min(1, ((p[0] - bb[0]) * ax[0] + (p[1] - bb[1]) * ax[1] + (p[2] - bb[2]) * ax[2]) / al));
        capeClear = Math.min(capeClear, len(sub(p, [bb[0] + ax[0] * tt, bb[1] + ax[1] * tt, bb[2] + ax[2] * tt])));
      }
    }
    const fk = combatFrame(co);
    const R = b.arms[1], L = b.arms[0];
    const elbowOf = (a: typeof R) => 180 - ang(sub(P(a.upper), P(a.fore)), sub(P(a.hand), P(a.fore))) * DEG;
    const wristOf = (a: typeof R) => qAng(qMul(conj(an.pose.skel.restR[a.hand]!), an.pose.r[a.hand]!)) * DEG;
    const up = sub(P(R.fore), P(R.upper));
    // wrist: hand against the hand carried rigidly by the forearm → swing (bend) + twist about the forearm axis
    const carried = qMul(an.pose.rot(R.fore), qMul(conj(skel.bindRot[R.fore]!), skel.bindRot[R.hand]!));
    const D = qMul(an.pose.rot(R.hand), conj(carried));
    const fa = (() => { const v = sub(P(R.hand), P(R.fore)); const l = len(v); return [v[0] / l, v[1] / l, v[2] / l] as V3; })();
    const pr = D[0] * fa[0] + D[1] * fa[1] + D[2] * fa[2];
    const wTwist = 2 * Math.atan2(Math.abs(pr), Math.abs(D[3])) * DEG;
    const wSwing = ang(qRot(D, fa), fa) * DEG;
    const reach = len(sub(P(R.hand), P(R.upper))) / (b.a1 + b.a2);
    const base = tw(an.state.bladeBase), tip = tw(an.state.bladeTip);
    const sp = prevTip ? len(sub(tip, prevTip)) / dt : 0;
    prevTip = tip;
    // how far the sword's orientation turned since last frame (deg) — a roll / flip pop shows up here
    const sq = mRotQ(an.sword);
    const swordTurn = prevSword ? qAng(qMul(sq, conj(prevSword))) * DEG : 0;
    prevSword = sq;
    // where the keys put the grip (shoulder + twisted/leaned frame) against where the hand really is
    let gripErr = 0;
    if (fk && co.weight > 0.99) {
      const sock = mPoint(an.sword, [0, 0, 0]);
      const want = an.state.attackGripTarget;
      if (want) gripErr = len(sub(sock, want));
    }
    // left hand to the hilt (A3 two-handed)
    const hilt = mPoint(an.sword, [0, -0.085, 0]);
    const leftOnHilt = len(sub(P(L.hand), hilt));
    let slide = 0, slideFoot = -1;
    const footH: number[] = [];
    for (let i = 0; i < 2; i++) {
      const a = tw(P(b.legs[i]!.foot));
      footH.push(a[1] - s.y - b.ankleRestY);
      if (prevFoot[i] && a[1] - s.y < b.ankleRestY + 0.01) { const sl = Math.hypot(a[0] - prevFoot[i]![0], a[2] - prevFoot[i]![2]); if (sl > slide) { slide = sl; slideFoot = i; } }
      prevFoot[i] = a;
    }
    let clear = 9, part = "";
    for (const c of fit.proxies) {
      if (/Hand|Fore|Upperarm_R|Clav/i.test(c.name)) continue;
      const j = skel.id(c.joint);
      const d = segSegDist(base, tip, tw(mPoint(an.pose.world[j]!, c.a)), tw(mPoint(an.pose.world[j]!, c.b))) - c.r;
      if (d < clear) { clear = d; part = c.name; }
    }
    rows.push({
      t, atk: co.attack, u: co.u, phase: co.phase, w: co.weight, twAuth: (fk?.twist ?? 0) * co.weight,
      chestYaw: turn(an, b.spine2).yaw, pelvisYaw: turn(an, b.hip).yaw, chestPitch: turn(an, b.spine2).pitch, chestRoll: turn(an, b.spine2).roll, headYaw: turn(an, b.head).yaw,
      elbow: elbowOf(R), shoulderElev: ang(up, [0, -1, 0]) * DEG, wrist: wristOf(R), wSwing, wTwist, reach, askSw: an.state.wristSwingAsked * DEG, askTw: an.state.wristTwistAsked * DEG, useTw: an.state.wristTwist * DEG, wristL: wristOf(L), elbowL: elbowOf(L),
      tipSpeed: sp, tip, base, gripErr, leftOnHilt, footSlide: slide, slideFoot, footH, lag: [...an.state.attackFootLag], bladeErr: an.state.attackBladeErr * DEG, capeClear, capeStretch: cape.stats.maxStretch, swordTurn, clear, clearPart: part,
    });
    if (grab.includes(f)) {
      const lift = (m: ArrayLike<number>) => { const o = Array.from(m); o[13] = o[13]! + s.y; return o; };
      shots.push({ name: `${co.attack ?? "guard"}@${co.u.toFixed(2)}`, world: an.pose.world.map((m) => lift(m)), sword: lift(an.sword), scabbard: lift(an.socket("SOCKET_Scabbard")), cape: (() => { const cp: number[] = []; for (let i = 0; i < cape.n; i++) { const [a, c] = fr.toModel(cape.pos[i * 3]!, cape.pos[i * 3 + 2]!); cp.push(a, cape.pos[i * 3 + 1]!, c); } return cp; })() });
    }
  }
  return { rows, shots };
}

export function summarize(rows: ARow[]) {
  const out: Record<string, unknown> = {};
  for (const id of ["A1", "A2", "A3"] as const) {
    const r = rows.filter((x) => x.atk === id && x.w > 0.99);
    if (!r.length) continue;
    const d = ATTACKS[id];
    const live = r.filter((x) => x.u >= d.windupEnd && x.u <= d.activeEnd);
    const wind = r.filter((x) => x.u < d.windupEnd);
    const peak = r.reduce((a, x) => (x.tipSpeed > a.tipSpeed ? x : a), r[0]!);
    const twRange = (k: "twAuth" | "chestYaw" | "pelvisYaw") => (Math.max(...r.map((x) => x[k])) - Math.min(...r.map((x) => x[k]))) * DEG;
    out[id] = {
      authoredTurnDeg: twRange("twAuth"), chestTurnDeg: twRange("chestYaw"), pelvisTurnDeg: twRange("pelvisYaw"),
      chestLeanMaxDeg: Math.max(...r.map((x) => x.chestPitch)) * DEG, headTurnDeg: (Math.max(...r.map((x) => x.headYaw)) - Math.min(...r.map((x) => x.headYaw))) * DEG,
      elbowMinDeg: Math.min(...r.map((x) => x.elbow)), elbowMaxDeg: Math.max(...r.map((x) => x.elbow)),
      shoulderElevMaxDeg: Math.max(...r.map((x) => x.shoulderElev)),
      wristMaxDeg: Math.max(...r.map((x) => x.wrist)), wristSwingMaxDeg: Math.max(...r.map((x) => x.wSwing)), wristTwistMaxDeg: Math.max(...r.map((x) => x.wTwist)), reachMax: Math.max(...r.map((x) => x.reach)), wristLMaxDeg: Math.max(...r.map((x) => x.wristL)),
      tipSpeedPeak: peak.tipSpeed, tipSpeedPeakAtU: peak.u, tipSpeedPeakPhase: peak.phase,
      tipSpeedLiveAvg: live.reduce((a, x) => a + x.tipSpeed, 0) / Math.max(1, live.length),
      tipSpeedWindupAvg: wind.reduce((a, x) => a + x.tipSpeed, 0) / Math.max(1, wind.length),
      gripErrMax: Math.max(...r.map((x) => x.gripErr)),
      leftHiltMin: Math.min(...r.map((x) => x.leftOnHilt)),
      footSlideMax: Math.max(...r.map((x) => x.footSlide)),
      bothFeetUpFrames: r.filter((x) => x.footH[0]! > 0.01 && x.footH[1]! > 0.01).length,
      bladeErrMaxDeg: Math.max(...r.map((x) => x.bladeErr)), bladeErrLiveMaxDeg: Math.max(0, ...live.map((x) => x.bladeErr)),
      swordTurnMaxDegPerFrame: Math.max(...r.map((x) => x.swordTurn)),
      tipSpeedStepMax: Math.max(...r.slice(1).map((x, i) => Math.abs(x.tipSpeed - r[i]!.tipSpeed))),
      windupToStrikeSpeed: wind.reduce((a, x) => a + x.tipSpeed, 0) / Math.max(1, wind.length) / Math.max(1e-6, live.reduce((a, x) => a + x.tipSpeed, 0) / Math.max(1, live.length)),
      capeClearMin: Math.min(...r.map((x) => x.capeClear)), capeCloseFrames: r.filter((x) => x.capeClear < 0.04).length,
      footLagMax: Math.max(...r.map((x) => Math.max(...x.lag))),
      bladeClearMin: Math.min(...r.map((x) => x.clear)), bladeClearPart: r.reduce((a, x) => (x.clear < a.clear ? x : a), r[0]!).clearPart,
    };
  }
  return out;
}

if (process.argv[1]?.endsWith("stage4r3-attack-trace.ts")) {
  const grab = Array.from({ length: 48 }, (_, i) => 0.5 + i * 0.05);
  const r = traceCombo({ grab });
  writeFileSync(process.argv[2] ?? "/tmp/atrace.json", JSON.stringify({ summary: summarize(r.rows), rows: r.rows }));
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(r.shots));
  for (const [k, v] of Object.entries(summarize(r.rows))) console.log(k, JSON.stringify(v, (_, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x)));
}
