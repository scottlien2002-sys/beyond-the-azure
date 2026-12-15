/**
 * Stage 4-R2 — jump trace: runs the game's own controller + animator + cape at 60 Hz (flat ground, no browser) for a
 * standing, walking and running jump and records per frame what the body actually does: physics height, pelvis
 * height, ankle and toe clearance above the ground, knee / hip flexion, trunk lean, arm angles, Foot-IK weight, the
 * camera's vertical follow and where the head and feet are on screen. Also dumps poses for the software previewer.
 *   node --import tsx scripts/stage4r2-jump-trace.ts <out.json> [poses.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule } from "../src/character/cape.ts";
import { planarFrame, CharacterController, FollowCamera, CAM, airborne, type WorldQuery } from "../src/character/controller.ts";
import { CombatMachine } from "../src/character/combat.ts";
import { mPoint, type V3 } from "../src/character/mathx.ts";

const rig = JSON.parse(readFileSync("public/assets/characters/CHR-001_rig.json", "utf8")) as RigJson;
const fit = JSON.parse(readFileSync("public/assets/characters/CHR-001_fit.json", "utf8")) as FitJson;
const capeJ = JSON.parse(readFileSync("public/assets/equipment/EQP-001_Star_Cape.json", "utf8")) as CapeJson;
const skel = new Skeleton(rig);

const DEG = 180 / Math.PI;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const ang = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len(a) * len(b) || 1))));
/** angle in the side (y-z) plane, measured from straight down, + = forward */
const sag = (d: V3) => Math.atan2(d[2], -d[1]);

export interface Row {
  t: number; phase: string; jt: number; vy: number; rootY: number; hipY: number; hipZ: number;
  ankleL: number; ankleR: number; toeL: number; toeR: number; kneeL: number; kneeR: number; hipFlexL: number; hipFlexR: number;
  footZL: number; footZR: number; lean: number; armL: number; armR: number; airW: number; ik: number; speed: number;
  camTy: number; headScr: number; footScr: number; capeHemY: number; capeHemZ: number; capeStretch: number; capePen: number; animMs: number; capeMs: number;
}

const flat: WorldQuery = { height: () => 0, normal: (): V3 => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 1e6 };

export function trace(kind: "idle" | "walk" | "run", armed: boolean, grab: number[] = [], opts: { seconds?: number; jumpAt?: number; dt?: number; style?: "r1" | "r2"; world?: WorldQuery } = {}) {
  const ctl = new CharacterController(opts.world ?? flat);
  ctl.style = opts.style ?? "r2";
  const cam = new FollowCamera(opts.world ?? flat);
  const cm = new CombatMachine();
  const an = new Animator(skel, fit);
  const wm = new WeaponMachine();
  wm.reset(armed);
  const cape = new CapeSim(capeJ);
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const dt = opts.dt ?? 1 / 60;
  const jumpAt = opts.jumpAt ?? (kind === "idle" ? 0.6 : 2.2);
  const seconds = opts.seconds ?? jumpAt + 1.9;
  const stick = kind === "idle" ? 0 : 1;
  const run = kind === "run";
  cam.snap(ctl.s);
  const rows: Row[] = [];
  const shots: { name: string; world: number[][]; sword: number[]; scabbard: number[]; cape: number[] }[] = [];
  const want = grab.map((g) => Math.round(g / dt));
  const b = an.body;
  const ankleRest = b.ankleRestY;
  const toeRest = (skel.bindPos[b.legs[0].toe]![1] + skel.bindPos[b.legs[1].toe]![1]) / 2;
  let lastSpeed = 0;
  for (let f = 0; f * dt <= seconds + 1e-9; f++) {
    const t = f * dt;
    const jump = Math.abs(t - jumpAt) < dt / 2;
    const wp = wm.update(dt);
    const co = cm.update({ dt, attack: false, weapon: wm.state, grounded: !airborne(ctl.s.jump) && ctl.s.jump !== "JumpStart" });
    ctl.update(dt, { x: 0, y: stick, run, camYaw: 0, jump, noJump: cm.busy, speedScale: co.speedScale, turnScale: co.turnScale, lunge: co.lunge });
    const s = ctl.s;
    const fr = planarFrame(s.x, s.z, s.yaw);
    const t0 = performance.now();
    an.update({ dt, speed: s.speed, moveLocal: [0, 0, 1], turnRate: s.turnRate, accel: (s.speed - lastSpeed) / dt, weapon: wp, combat: co, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti, style: ctl.style } });
    const t1 = performance.now();
    lastSpeed = s.speed;
    cam.update(dt, s);
    const tw = (p: V3): V3 => { const [x, z] = fr.toWorld(p[0], p[2]); return [x, p[1] + s.y, z]; };
    const targets = new Float64Array(cape.n * 3);
    binds.forEach((bb, i) => { const p = tw(bb.at(an.pose)); targets[i * 3] = p[0]; targets[i * 3 + 1] = p[1]; targets[i * 3 + 2] = p[2]; });
    const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(an.pose.world[j]!, c.a)), b: tw(mPoint(an.pose.world[j]!, c.b)), r: c.r, core: true }; });
    const t2 = performance.now();
    cape.update(dt, targets, caps, [0, 0, 0], CAPE_TIERS.high);
    const t3 = performance.now();
    const P = (j: number) => an.pose.pos(j);
    const legs = b.legs.map((l) => {
      const th = P(l.thigh), ca = P(l.calf), fo = P(l.foot), to = P(l.toe);
      return { ankle: fo[1] + s.y - ankleRest, toe: to[1] + s.y - toeRest, knee: 180 - ang(sub(th, ca), sub(fo, ca)) * DEG, hipFlex: sag(sub(ca, th)) * DEG, z: fo[2] };
    });
    const hip = P(b.hip), sp2 = P(b.spine2), head = P(b.head);
    const arms = b.arms.map((a) => sag(sub(P(a.fore), P(a.upper))) * DEG);
    // camera: where are the head and the lower foot on screen (degrees from the view centre, + = up)
    const c = cam.s;
    const camP: V3 = [c.px, c.py, c.pz], look: V3 = [c.tx - c.px, c.ty - c.py, c.tz - c.pz];
    const vert = (p: V3) => { const d = sub(p, camP); const h = Math.hypot(look[0], look[2]), dh = Math.hypot(d[0], d[2]); return (Math.atan2(d[1], dh) - Math.atan2(look[1], h)) * DEG; };
    const headW = tw(head), footW = tw(legs[0]!.ankle < legs[1]!.ankle ? P(b.legs[0].foot) : P(b.legs[1].foot));
    // cape hem centre in the character's frame
    const hi = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2);
    const hem = fr.toModel(cape.pos[hi * 3]!, cape.pos[hi * 3 + 2]!);
    rows.push({
      t, phase: s.jump, jt: s.jumpT, vy: s.vy, rootY: s.y, hipY: hip[1] + s.y, hipZ: hip[2],
      ankleL: legs[0]!.ankle, ankleR: legs[1]!.ankle, toeL: legs[0]!.toe, toeR: legs[1]!.toe, kneeL: legs[0]!.knee, kneeR: legs[1]!.knee,
      hipFlexL: legs[0]!.hipFlex, hipFlexR: legs[1]!.hipFlex, footZL: legs[0]!.z, footZR: legs[1]!.z,
      lean: sag(sub(hip, sp2)) * DEG * -1, armL: arms[0]!, armR: arms[1]!, airW: an.state.airWeight, ik: an.state.footIKWeight, speed: s.speed,
      camTy: c.ty, headScr: vert(headW), footScr: vert(footW), capeHemY: cape.pos[hi * 3 + 1]! - s.y, capeHemZ: hem[1], capeStretch: cape.stats.maxStretch, capePen: cape.stats.maxPenetration, animMs: t1 - t0, capeMs: t3 - t2,
    });
    if (want.includes(f)) {
      const cp: number[] = [];
      for (let i = 0; i < cape.n; i++) { const m = fr.toModel(cape.pos[i * 3]!, cape.pos[i * 3 + 2]!); cp.push(m[0], cape.pos[i * 3 + 1]!, m[1]); }
      const lift = (m: number[]) => { m[13] = m[13]! + s.y; return m; };
      shots.push({ name: `${kind}${armed ? "A" : "S"}@${s.jump}:${(t - jumpAt).toFixed(2)}`, world: an.pose.world.map((m) => lift([...m])), sword: lift([...an.sword]), scabbard: lift([...an.socket("SOCKET_Scabbard")]), cape: cp });
    }
  }
  return { rows, shots, jumpAt };
}

/** summary numbers of one jump */
export function summary(rows: Row[], jumpAt: number) {
  const i0 = rows.findIndex((r) => r.t >= jumpAt - 1e-9);
  const iStart = rows.findIndex((r, i) => i >= i0 && r.phase === "JumpStart");
  const iRise = rows.findIndex((r, i) => i >= i0 && r.phase === "Rising");
  const iTake = rows.findIndex((r, i) => i >= i0 && r.phase === "Takeoff");
  const iLand = rows.findIndex((r, i) => i > iRise && r.phase === "Landing");
  const airPh = (p: string) => p === "Rising" || p === "Apex" || p === "Falling";
  const iDone = rows.findIndex((r, i) => i > iLand && r.phase === "Grounded");
  const seg = rows.slice(i0, iDone > 0 ? iDone + 30 : undefined);
  const before = rows[Math.max(0, i0 - 1)]!;
  const lowFoot = (r: Row) => Math.min(r.ankleL, r.ankleR);
  // the frame at which the feet really leave the ground (lower ankle > 1 cm above its standing height)
  const iOff = rows.findIndex((r, i) => i >= i0 && lowFoot(r) > 0.01 && i <= (iLand > 0 ? iLand : rows.length));
  let hipJump = 0;
  for (let i = i0 + 1; i < (iDone > 0 ? iDone + 30 : rows.length); i++) hipJump = Math.max(hipJump, Math.abs(rows[i]!.hipY - rows[i - 1]!.hipY - (rows[i - 1]!.hipY - rows[i - 2]!.hipY)));
  const apex = Math.max(...seg.map((r) => r.rootY));
  return {
    anticipationS: (iTake > 0 ? iTake : iRise) > 0 && iStart >= 0 ? ((iTake > 0 ? iTake : iRise) - iStart) / 60 : 0,
    takeoffS: iTake > 0 && iRise > 0 ? (iRise - iTake) / 60 : 0,
    feetOffAtS: iOff >= 0 ? rows[iOff]!.t - jumpAt : null,
    velocityAppliedAtS: iRise >= 0 ? rows[iRise]!.t - jumpAt : null,
    hipDropBeforeTakeoffM: before.hipY - Math.min(...rows.slice(i0, iRise + 1).map((r) => r.hipY)),
    hipYAtVelocity: iRise >= 0 ? rows[iRise]!.hipY - before.hipY : 0,
    kneeAtVelocity: iRise >= 0 ? Math.max(rows[iRise]!.kneeL, rows[iRise]!.kneeR) : 0,
    apexRootM: apex,
    apexHipM: Math.max(...seg.map((r) => r.hipY)) - before.hipY,
    airTimeS: iLand > 0 && iRise > 0 ? (iLand - iRise) / 60 : 0,
    landingS: iDone > 0 && iLand > 0 ? (iDone - iLand) / 60 : 0,
    phases: [...new Set(seg.map((r) => r.phase))],
    maxKneeAir: Math.max(...rows.slice(iRise, iLand).map((r) => Math.max(r.kneeL, r.kneeR))),
    airFrames: rows.slice(iRise, iLand).filter((r) => airPh(r.phase)).length,
    minKneeAir: Math.min(...rows.slice(iRise, iLand).map((r) => Math.min(r.kneeL, r.kneeR))),
    maxHipFlexAir: Math.max(...rows.slice(iRise, iLand).map((r) => Math.max(r.hipFlexL, r.hipFlexR))),
    footSpreadAirM: Math.max(...rows.slice(iRise, iLand).map((r) => Math.abs(r.footZL - r.footZR))),
    footPenetrationM: Math.max(0, -Math.min(...seg.map((r) => Math.min(r.toeL, r.toeR, lowFoot(r))))),
    maxHipJerkM: hipJump,
    camLagAtApexM: (() => { const i = seg.findIndex((r) => r.rootY === apex); return i >= 0 ? seg[i]!.rootY + CAM.targetHeight - seg[i]!.camTy : 0; })(),
    camUndershootAfterLandM: Math.max(0, ...rows.slice(iLand, iDone > 0 ? iDone + 40 : undefined).map((r) => r.rootY + CAM.targetHeight - r.camTy)),
    camMinAfterLand: Math.min(...rows.slice(iLand).map((r) => r.camTy)) - (before.rootY + CAM.targetHeight),
    headScreenMaxDeg: Math.max(...seg.map((r) => r.headScr)),
    footScreenMinDeg: Math.min(...seg.map((r) => r.footScr)),
    speedBefore: before.speed,
    speedAir: iRise > 0 && iLand > 0 ? rows[Math.floor((iRise + iLand) / 2)]!.speed : 0,
    speedAfterLanding: iLand > 0 ? Math.min(...rows.slice(iLand, iDone > 0 ? iDone : undefined).map((r) => r.speed)) : 0,
    capeMaxStretch: Math.max(...seg.map((r) => r.capeStretch)),
    capeMaxPen: Math.max(...seg.map((r) => r.capePen)),
    animMsAvg: seg.reduce((a, r) => a + r.animMs, 0) / seg.length,
    capeMsAvg: seg.reduce((a, r) => a + r.capeMs, 0) / seg.length,
  };
}

if (process.argv[1]?.endsWith("stage4r2-jump-trace.ts")) {
  const out: Record<string, unknown> = {};
  const shots: unknown[] = [];
  const style = (process.env.JUMP_STYLE ?? "r2") as "r1" | "r2";
  for (const kind of ["idle", "walk", "run"] as const) for (const armed of [false, true]) {
    const jumpAt = kind === "idle" ? 0.6 : 2.2;
    const grab = Array.from({ length: 16 }, (_, i) => jumpAt + 0.02 + i * 0.075);
    const r = trace(kind, armed, armed ? [] : grab, { style });
    out[`${kind}${armed ? "Armed" : ""}`] = { summary: summary(r.rows, r.jumpAt), rows: r.rows.filter((x) => x.t >= r.jumpAt - 0.1 && x.t <= r.jumpAt + 1.6) };
    shots.push(...r.shots);
  }
  writeFileSync(process.argv[2] ?? "/tmp/jtrace.json", JSON.stringify(out));
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(shots));
  for (const [k, v] of Object.entries(out)) console.log(k, JSON.stringify((v as { summary: unknown }).summary));
}
