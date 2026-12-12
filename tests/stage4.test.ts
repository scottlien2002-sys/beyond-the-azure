/**
 * Stage 4 unit tests (pure modules; node). Asset import, skeleton integrity, skin weights, animation loop and
 * transitions, foot IK, sockets, sword draw / sheathe, cape attachment / collision / stability, movement,
 * terrain collision, camera collision. Browser-side checks live in scripts/e2e-character.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { Skeleton, Pose, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine, DRAW, SHEATHE } from "../src/character/weapon.ts";
import { CapeSim, CAPE_TIERS, capeMesh, fillCapeMesh, type CapeJson, type Capsule, type CapeTierId } from "../src/character/cape.ts";
import { CharacterController, FollowCamera, planarFrame, MOVE, CAM, type WorldQuery } from "../src/character/controller.ts";
import { mInvAffine, mMul, mPoint, mPos, mCompose, qAxis, qRot, qFrame, dist, type V3 } from "../src/character/mathx.ts";
import { procedural, Body, footPlan } from "../src/character/locomotion.ts";

const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const rig = J("public/assets/characters/CHR-001_rig.json") as RigJson;
const fit = J("public/assets/characters/CHR-001_fit.json") as FitJson;
const capeJ = J("public/assets/equipment/EQP-001_Star_Cape.json") as CapeJson;
const opt = J("docs/stage4/data/character_optimization.json");
const skel = new Skeleton(rig);
/** measured values of this run, written to docs/stage4/data/unit_metrics.json (cited by the Stage 4 reports) */
const MET: Record<string, unknown> = {};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
test.after(() => { if (process.env.STAGE4_METRICS === "1") writeFileSync("docs/stage4/data/unit_metrics.json", JSON.stringify(MET, null, 1)); });

function glb(path: string) {
  const b = readFileSync(path);
  assert.equal(b.readUInt32LE(0), 0x46546c67);
  const jl = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + jl).toString("utf8")), bytes: b.length };
}

test("A-01 asset import: optimised GLBs parse, LOD triangle budgets hold, no embedded images, masters untouched", () => {
  const c = glb("public/assets/characters/CHR-001_Adventurer.glb");
  assert.equal(c.json.asset.version, "2.0");
  assert.equal(c.json.meshes.length, 3);
  assert.equal(c.json.images, undefined);
  const tris = c.json.meshes.map((m: any) => c.json.accessors[m.primitives[0].indices].count / 3);
  assert.deepEqual(tris.map((t: number, i: number) => t <= [16000, 8000, 4000][i]!), [true, true, true]);
  for (const [f, lim] of [["public/assets/weapons/WPN-001_Azure_Sword.glb", [3000, 1200, 400]], ["public/assets/weapons/WPN-002_Azure_Scabbard.glb", [2000, 800, 300]]] as [string, number[]][]) {
    const g = glb(f);
    g.json.meshes.forEach((m: any, i: number) => assert.ok(g.json.accessors[m.primitives[0].indices].count / 3 <= lim[i]!, `${f} LOD${i}`));
  }
  assert.ok(capeJ.lods.lod0!.triangles <= 4000 && capeJ.lods.lod1!.triangles <= 2000 && capeJ.lods.lod2!.triangles <= 800);
  for (const f of ["characters/CHR-001_Adventurer_MASTER.glb", "characters/CHR-001_Adventurer_RIG.glb", "equipment/EQP-001_Star_Cape_MASTER.glb", "weapons/WPN-001_Azure_Sword_MASTER.glb", "weapons/WPN-002_Azure_Scabbard_MASTER.glb"]) assert.ok(existsSync(`assets-source/${f}`), f);
});

test("A-02 skeleton integrity: 78 joints, one root, required bones, FK reproduces the bind pose, height 1.82 m", () => {
  assert.equal(skel.count, 78);
  assert.equal(skel.parent.filter((p) => p < 0).length, 1);
  for (const n of ["Head", "NeckTwist01", "Spine01", "Spine02", "Waist", "Hip", "Pelvis", "L_Clavicle", "R_Clavicle", "L_Upperarm", "R_Upperarm", "L_Forearm", "R_Forearm", "L_Hand", "R_Hand", "L_Thigh", "R_Thigh", "L_Calf", "R_Calf", "L_Foot", "R_Foot", "L_ToeBase", "R_ToeBase", "L_Index1", "R_Index3", "L_Thumb2", "R_Pinky3"]) assert.ok(skel.has(n), n);
  const p = new Pose(skel);
  p.fk();
  for (let i = 0; i < skel.count; i++) {
    const bw = rig.bindWorld[i]!;
    assert.ok(dist(p.pos(i), [bw[12]!, bw[13]!, bw[14]!]) < 2e-4, String(skel.names[i]));
    // world · inverse bind = identity
    const m = mMul(p.world[i]!, rig.ibm[i]!);
    for (let k = 0; k < 16; k++) assert.ok(Math.abs(m[k]! - (k % 5 === 0 ? 1 : 0)) < 2e-3, `${skel.names[i]} ibm`);
  }
  assert.equal(rig.heightM, 1.82);
  assert.ok(p.pos(skel.id("Head"))[1] > 1.55 && p.pos(skel.id("L_Foot"))[1] < 0.2);
  // left side is +X, front is +Z
  assert.ok(p.pos(skel.id("L_Hand"))[0] > 0.2 && p.pos(skel.id("R_Hand"))[0] < -0.2 && p.pos(skel.id("L_ToeBase"))[2] > p.pos(skel.id("L_Foot"))[2]);
});

test("A-03 skin weights: ≤ 4 influences, normalised, auto-rig bleed removed, transfer error small on all LODs", () => {
  for (const l of opt.lods) {
    assert.ok(l.maxInfluences <= 4);
    assert.ok(Math.abs(l.weightSumMin - 1) < 1e-4);
    assert.ok(l.skinTransferMaxDistM < 0.01);
    assert.ok(l.deviationM.p95 < 0.006);
  }
  assert.ok(opt.weightCleanup.handBleedVertices > 1000, "the Tripo rig's finger ↔ skirt bleed is detected and removed");
});

test("A-04 math: affine inverse, frame rotation", () => {
  const m = mCompose([1, 2, 3], qAxis([0.3, 1, 0.2], 0.9), [1, 1, 1]);
  const p: V3 = [0.4, -0.2, 0.9];
  assert.ok(dist(mPoint(mInvAffine(m), mPoint(m, p)), p) < 1e-9);
  const mir = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1];
  assert.ok(dist(mPoint(mInvAffine(mir), mPoint(mir, p)), p) < 1e-9);
  const q = qFrame([0, -1, 0], [1, 0, 0], [0, 0, 1], [1, 0, 0]);
  assert.ok(dist(qRot(q, [0, -1, 0]), [0, 0, 1]) < 1e-9 && dist(qRot(q, [1, 0, 0]), [1, 0, 0]) < 1e-9);
});

function sim(seconds: number, speed: (t: number) => number, dir: V3 = [0, 0, 1], opts: { turn?: number; weapon?: (t: number, w: WeaponMachine) => void; each?: (an: Animator, t: number, wm: WeaponMachine) => void } = {}) {
  const an = new Animator(skel, fit), wm = new WeaponMachine();
  const dt = 1 / 60;
  let x = 0, z = 0, yaw = 0, last = 0;
  for (let f = 0; f * dt < seconds; f++) {
    const t = f * dt, v = speed(t);
    opts.weapon?.(t, wm);
    yaw += (opts.turn ?? 0) * dt;
    const [wx, wz] = planarFrame(0, 0, yaw).toWorld(dir[0], dir[2]);
    x += wx * v * dt; z += wz * v * dt;
    an.update({ dt, speed: v, moveLocal: dir, turnRate: opts.turn ?? 0, accel: (v - last) / dt, weapon: wm.update(dt), frame: planarFrame(x, z, yaw) });
    last = v;
    assert.ok(an.pose.finite(), `pose finite at ${t}`);
    opts.each?.(an, t, wm);
  }
  return an;
}

test("A-05 animation loop: walk.001 loops (rotation error < 1e-3), root speed 1.26 m/s, no joint scale animation", () => {
  assert.ok(rig.walk.loopError < 1e-3);
  assert.ok(Math.abs(rig.walk.rootSpeed - 1.264) < 0.01);
  assert.equal(rig.walk.times.length, 57);
  const an = new Animator(skel, fit);
  // sampling the clip at phase 0 and 1 gives the same pose
  const a = new Pose(skel), b = new Pose(skel);
  an.clip.sample(a, 0); an.clip.sample(b, 0.999999);
  a.fk(); b.fk();
  for (let i = 0; i < skel.count; i++) assert.ok(dist(a.pos(i), b.pos(i)) < 4e-3, String(skel.names[i]));
});

test("A-06 animation: idle / walk / run / strafe / backwards / turn are finite, feet stay above the ground, legs reachable", () => {
  for (const [name, v, dir, turn] of [["idle", 0, [0, 0, 1], 0], ["walk", 1.6, [0, 0, 1], 0], ["run", 4, [0, 0, 1], 0], ["strafeL", 1.5, [1, 0, 0], 0], ["strafeR", 1.5, [-1, 0, 0], 0], ["back", 1.3, [0, 0, -1], 0], ["runL", 3.8, [0.7, 0, 0.7], 0], ["turnL", 0, [0, 0, 1], 2.5], ["turnR", 0, [0, 0, 1], -2.5]] as [string, number, V3, number][]) {
    let minAnkle = 9, maxErr = 0;
    const an = sim(4, () => v, dir, { turn, each: (a) => { for (const l of a.body.legs) minAnkle = Math.min(minAnkle, a.pose.pos(l.foot)[1]); maxErr = Math.max(maxErr, a.state.reachError); } });
    assert.ok(minAnkle > an.body.ankleRestY - 0.03, `${name} ankle ${minAnkle}`);
    assert.ok(maxErr < 0.03, `${name} reach ${maxErr}`);
    // the head stays near its standing height (no collapse, no stretch)
    const head = an.pose.pos(skel.id("Head"))[1];
    assert.ok(head > 1.45 && head < 1.72, `${name} head ${head}`);
  }
});

test("A-07 run is a different gait, not a faster walk: flight phase, higher knee lift, forward lean", () => {
  const D = (run: number) => { let n = 0; for (let i = 0; i < 1000; i++) if (footPlan(i / 1000, 1, run, 1).stance) n++; return n / 1000; };
  assert.ok(D(0) > 0.55, "walk: double support");
  assert.ok(D(1) < 0.45, "run: flight phase (each foot on the ground < half the cycle)");
  let liftW = 0, liftR = 0, leanW = 0, leanR = 0;
  sim(3, () => 1.5, [1, 0, 0.2], { each: (a) => { liftW = Math.max(liftW, a.pose.pos(a.body.legs[0].foot)[1]); leanW = a.pose.pos(skel.id("Head"))[2] - a.pose.pos(skel.id("Hip"))[2]; } });
  sim(3, () => 4, [0, 0, 1], { each: (a) => { liftR = Math.max(liftR, a.pose.pos(a.body.legs[0].foot)[1]); leanR = Math.max(leanR, a.pose.pos(skel.id("Head"))[2] - a.pose.pos(skel.id("Hip"))[2]); } });
  MET.gait = { walkStanceDuty: D(0), runStanceDuty: D(1), ankleLiftWalkM: r4(liftW), ankleLiftRunM: r4(liftR), leanWalkM: r4(leanW), leanRunM: r4(leanR), walkLoopError: rig.walk.loopError, walkRootSpeed: rig.walk.rootSpeed };
  assert.ok(liftR > liftW + 0.08, `ankle lift run ${liftR} vs walk ${liftW}`);
  assert.ok(leanR > leanW + 0.03, `lean ${leanR} vs ${leanW}`);
});

test("A-08 transitions: idle→walk→run→walk→idle and run→stop never jump (joint speed bounded, pelvis continuous)", () => {
  // target speeds; the actual speed follows with the controller's acceleration limits (9 / 12 m/s²), the last
  // change (run → 0 at t = 10) is an instant stop to prove the blend itself cannot pop
  const target = (t: number) => (t < 1 ? 0 : t < 3 ? 1.6 : t < 5 ? 4 : t < 7 ? 1.6 : t < 8 ? 0 : t < 10 ? 4 : 0);
  let cur = 0;
  const prof = (t: number) => { const w = target(t); cur = t >= 10 ? 0 : w > cur ? Math.min(w, cur + MOVE.accel / 60) : Math.max(w, cur - MOVE.decel / 60); return cur; };
  let prev: V3[] | null = null, maxJump = 0, maxPelvis = 0, prevHip: V3 | null = null;
  const ids = ["Head", "L_Hand", "R_Hand", "L_Foot", "R_Foot", "Spine02"].map((n) => skel.id(n));
  sim(12, prof, [0, 0, 1], { each: (a) => {
    const cur = ids.map((i) => a.pose.pos(i));
    if (prev) cur.forEach((p, k) => { maxJump = Math.max(maxJump, dist(p, prev![k]!)); });
    prev = cur;
    const h = a.pose.pos(skel.id("Hip"));
    if (prevHip) maxPelvis = Math.max(maxPelvis, dist(h, prevHip));
    prevHip = h;
  } });
  // 60 Hz: 0.2 m per frame = 12 m/s — a foot in a full run swing peaks near 9 m/s relative to the body
  MET.transitions = { maxJointStepPerFrameM: r4(maxJump), maxPelvisStepPerFrameM: r4(maxPelvis) };
  assert.ok(maxJump < 0.2, `max joint step ${maxJump}`);
  assert.ok(maxPelvis < 0.03, `pelvis step ${maxPelvis}`);
});

test("A-09 foot slide: planted feet stay put (walk clip, authored walk, run)", () => {
  for (const [name, v, dir, lim] of [["walk", 1.6, [0, 0, 1], 0.06], ["run", 4, [0, 0, 1], 0.03], ["strafe", 1.5, [1, 0, 0], 0.03], ["back", 1.3, [0, 0, -1], 0.03]] as [string, number, V3, number][]) {
    // steady state: metrics restart after a 2 s warm-up. The Tripo walk clip itself slides 0.068 m per metre
    // (measured with foot IK off); the stance lock must not make it worse and brings it to ≈ 0.05
    const an = sim(8, () => v, dir, { each: (a, t) => { if (Math.abs(t - 2) < 1e-6) { a.state.slide = 0; a.state.travelled = 0; } } });
    const s = an.state.slide / an.state.travelled;
    ((MET.footSlideMPerM ??= {}) as Record<string, number>)[name] = r4(s);
    assert.ok(s < lim, `${name} slide ${s.toFixed(4)} m per m`);
  }
});

test("A-10 foot IK: feet follow a slope / a step, pelvis drops, feet align with the ground normal", () => {
  const an = new Animator(skel, fit), wm = new WeaponMachine();
  const slope = 0.25; // rises towards +X (the character's left): left foot higher than right
  const ground = (x: number, _z: number) => ({ h: x * slope, n: [-slope, 1, 0] as V3 });
  for (let i = 0; i < 180; i++) an.update({ dt: 1 / 60, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: wm.update(1 / 60), ground, frame: planarFrame(0, 0, 0) });
  const L = an.pose.pos(an.body.legs[0].foot), R = an.pose.pos(an.body.legs[1].foot);
  MET.footIK = { slope, leftAnkleErrM: r4(Math.abs(L[1] - (an.body.ankleRestY + L[0] * slope))), rightAnkleErrM: r4(Math.abs(R[1] - (an.body.ankleRestY + R[0] * slope))), pelvisOffsetM: r4(an.state.pelvisOffset) };
  assert.ok(Math.abs(L[1] - (an.body.ankleRestY + L[0] * slope)) < 0.015, `left ankle ${L[1]}`);
  assert.ok(Math.abs(R[1] - (an.body.ankleRestY + R[0] * slope)) < 0.015, `right ankle ${R[1]}`);
  assert.ok(L[1] - R[1] > 0.03);
  assert.ok(an.state.pelvisOffset < -0.01, "pelvis lowered towards the downhill foot");
  // knee bends on the uphill side: thigh–calf–foot angle smaller on the left
  const ang = (l: typeof an.body.legs[0]) => { const a = an.pose.pos(l.thigh), b = an.pose.pos(l.calf), c = an.pose.pos(l.foot); const u: V3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v: V3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]; return Math.acos((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))); };
  assert.ok(ang(an.body.legs[0]) < ang(an.body.legs[1]) - 0.02);
  // IK off → feet return to the animation
  an.ikEnabled = false;
  for (let i = 0; i < 120; i++) an.update({ dt: 1 / 60, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: wm.update(1 / 60), ground, frame: planarFrame(0, 0, 0) });
  assert.ok(Math.abs(an.pose.pos(an.body.legs[0].foot)[1] - an.body.ankleRestY) < 0.01);
});

test("A-11 equipment sockets: all eight exist, follow their joints, scabbard on the left hip, hand socket in the fist", () => {
  const an = new Animator(skel, fit);
  for (const n of ["SOCKET_Hand_R", "SOCKET_Hand_L", "SOCKET_Hip_L", "SOCKET_Scabbard", "SOCKET_Sword_Stored", "SOCKET_Cape_L", "SOCKET_Cape_R", "SOCKET_Cape_Back"]) assert.ok(an.socketNames().includes(n), n);
  const sc = mPos(an.socket("SOCKET_Scabbard"));
  assert.ok(sc[0] > 0.18 && sc[0] < 0.3 && sc[1] > 0.9 && sc[1] < 1.1, `scabbard mouth ${sc}`);
  const hr = mPos(an.socket("SOCKET_Hand_R"));
  assert.ok(dist(hr, an.pose.pos(skel.id("R_Hand"))) < 0.12);
  // sockets move with the skeleton: after a run pose every socket keeps its joint-local offset
  const run = sim(2, () => 4);
  for (const n of run.socketNames()) {
    const s = fit.sockets[n]!;
    const m = run.socket(n), j = run.pose.world[skel.id(s.joint)]!;
    const local = mMul(mInvAffine(j), m);
    for (let k = 0; k < 16; k++) assert.ok(Math.abs(local[k]! - s.local[k]!) < 1e-6, `${n}[${k}]`);
  }
  // sheathed: the blade is inside the scabbard body (tip below the mouth along the scabbard axis)
  const sword = an.sword, scab = an.socket("SOCKET_Scabbard");
  const tipInScab = mPoint(mInvAffine(scab), mPoint(sword, [0, J("docs/stage4/data/sword.json").tipY, 0]));
  assert.ok(Math.abs(tipInScab[0]) < 0.01 && Math.abs(tipInScab[2]) < 0.01 && tipInScab[1] < -0.7 && tipInScab[1] > -J("docs/stage4/data/scabbard.json").lengthM, `tip ${tipInScab}`);
  const f = J("docs/stage4/data/sheath_fit.json");
  assert.ok(f.widthFits && f.thicknessFits);
});

test("A-12 sword draw: states and events in order, no teleport (sword moves continuously), hand on the grip at hand-over", () => {
  const an = new Animator(skel, fit), wm = new WeaponMachine();
  const dt = 1 / 60;
  const states: string[] = [], events: string[] = [];
  let prev: V3 | null = null, maxStep = 0, handOver = -1;
  assert.ok(wm.toggle());
  assert.ok(!wm.toggle(), "a second request during the transition is ignored");
  for (let f = 0; f < 110; f++) {
    const w = wm.update(dt);
    if (states[states.length - 1] !== w.state) states.push(w.state);
    events.push(...wm.events);
    an.update({ dt, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: w });
    const p = mPos(an.sword);
    if (prev) maxStep = Math.max(maxStep, dist(p, prev));
    prev = p;
    if (wm.events.includes("grab")) handOver = dist(mPos(an.socket("SOCKET_Hand_R")), mPos(mMul(an.socket("SOCKET_Sword_Stored"), mCompose([0, -w.slide, 0], [0, 0, 0, 1]))));
  }
  assert.deepEqual(states, ["Drawing", "Drawn"]);
  assert.deepEqual(events, ["grab", "drawn"]);
  MET.draw = { handOverGapM: r4(handOver), maxSwordStepPerFrameM: r4(maxStep), durationS: DRAW.duration };
  assert.ok(handOver >= 0 && handOver < 0.03, `hand ↔ stored sword at hand-over ${handOver} m`);
  assert.ok(maxStep < 0.08, `sword step per frame ${maxStep} m (no teleport)`);
  // drawn: sword in the hand socket, blade in front of the body, scabbard still on the hip
  assert.ok(dist(mPos(an.sword), mPos(an.socket("SOCKET_Hand_R"))) < 1e-9);
  const tip = mPoint(an.sword, [0, 0.99, 0]);
  assert.ok(tip[2] > 0.5, `tip ahead ${tip}`);
  assert.ok(mPos(an.socket("SOCKET_Scabbard"))[0] > 0.18);
  assert.ok(DRAW.grab < DRAW.slideEnd);
});

test("A-13 sword sheathe: tip enters first along the scabbard axis, seats, parent returns to the scabbard", () => {
  const an = new Animator(skel, fit), wm = new WeaponMachine();
  const dt = 1 / 60;
  wm.reset(true);
  for (let f = 0; f < 30; f++) an.update({ dt, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: wm.update(dt) });
  assert.ok(wm.toggle());
  const events: string[] = [];
  let prev: V3 | null = null, maxStep = 0, axisErr = 0;
  for (let f = 0; f < 100; f++) {
    const w = wm.update(dt);
    events.push(...wm.events);
    an.update({ dt, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: w });
    const p = mPos(an.sword);
    if (prev) maxStep = Math.max(maxStep, dist(p, prev));
    prev = p;
    if (w.t > SHEATHE.alignEnd + 0.03 && w.t < SHEATHE.seat) {
      // while inserting, the sword stays on the scabbard axis (off-axis distance of the grip)
      const loc = mPoint(mInvAffine(an.socket("SOCKET_Scabbard")), p);
      axisErr = Math.max(axisErr, Math.hypot(loc[0], loc[2]));
    }
  }
  MET.sheathe = { maxSwordStepPerFrameM: r4(maxStep), offAxisWhileInsertingM: r4(axisErr), durationS: SHEATHE.duration };
  assert.deepEqual(events, ["seat", "sheathed"]);
  assert.equal(wm.state, "Sheathed");
  assert.ok(maxStep < 0.08, `sword step ${maxStep}`);
  assert.ok(axisErr < 0.05, `off-axis while inserting ${axisErr} m`);
  assert.ok(dist(mPos(an.sword), mPos(an.socket("SOCKET_Sword_Stored"))) < 1e-9);
});

// ------------------------------------------------------------------ cape
function capeRun(seconds: number, speed: (t: number) => number, tier: CapeTierId = "high", opts: { fps?: number; turn?: (t: number) => number; each?: (c: CapeSim, t: number, an: Animator, toModel: (p: V3) => V3) => void } = {}) {
  const an = new Animator(skel, fit), wm = new WeaponMachine(), cape = new CapeSim(capeJ);
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const dt = 1 / (opts.fps ?? 60);
  let x = 0, z = 0, yaw = 0, last = 0;
  for (let f = 0; f * dt < seconds; f++) {
    const t = f * dt, v = speed(t), tr = opts.turn?.(t) ?? 0;
    yaw += tr * dt;
    x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt;
    const fr = planarFrame(x, z, yaw);
    an.update({ dt, speed: v, moveLocal: [0, 0, 1], turnRate: tr, accel: (v - last) / dt, weapon: wm.update(dt), frame: fr });
    last = v;
    const tw = (p: V3): V3 => { const [a, b] = fr.toWorld(p[0], p[2]); return [a, p[1], b]; };
    const targets = new Float64Array(cape.n * 3);
    binds.forEach((b, i) => { const p = tw(b.at(an.pose)); targets.set(p, i * 3); });
    const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(an.pose.world[j]!, c.a)), b: tw(mPoint(an.pose.world[j]!, c.b)), r: c.r, core: !/Arm|forearm|head|neck/.test(c.name) }; });
    cape.update(dt, targets, caps, [0, 0, 0], CAPE_TIERS[tier]);
    for (let i = 0; i < cape.n * 3; i++) assert.ok(Number.isFinite(cape.pos[i]!), `cape finite at ${t}`);
    opts.each?.(cape, t, an, (p) => { const [a, b] = fr.toModel(p[0], p[2]); return [a, p[1], b]; });
  }
  return cape;
}
const hemBack = (c: CapeSim, toModel: (p: V3) => V3): number => {
  // how far behind the hips the hem centre is (model −Z), metres
  const i = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2);
  return -toModel([c.pos[i * 3]!, c.pos[i * 3 + 1]!, c.pos[i * 3 + 2]!])[2];
};

test("A-14 cape attachment: collar / upper back pinned to the skeleton, proxies cover the required body parts", () => {
  assert.equal(capeJ.rest.length, capeJ.cols * capeJ.rows);
  assert.ok(capeJ.pin.slice(0, capeJ.cols * 2).every((p) => p >= 1), "two rows fully pinned");
  assert.ok(capeJ.pin[capeJ.pin.length - 1]! < 0.05, "hem is free");
  for (const n of ["pauldronL", "pauldronR", "upperBack", "lowerBack", "pelvis", "thighL", "thighR", "calfL", "calfR", "scabbard"]) assert.ok(fit.proxies.some((p) => p.name === n), n);
  let maxPinErr = 0;
  capeRun(3, () => 4, "high", { each: (c, _t, an, toModel) => {
    const b = new SkinnedPoint(skel, capeJ.rest[5]!, capeJ.bindJoints[5]!, capeJ.bindWeights[5]!);
    maxPinErr = Math.max(maxPinErr, dist(toModel([c.pos[15]!, c.pos[16]!, c.pos[17]!]), b.at(an.pose)));
  } });
  assert.ok(maxPinErr < 1e-6, `pinned particle follows its skin target (${maxPinErr})`);
});

test("A-15 cape motion: hangs when idle, lifts a little when walking, streams back when running, settles after a stop", () => {
  let idle = 0, walk = 0, run = 0, idleSpeed = 9;
  capeRun(8, () => 0, "high", { each: (c, t, _a, tm) => { if (t > 7) { idle = hemBack(c, tm); idleSpeed = c.stats.meanSpeed; } } });
  capeRun(6, () => 1.6, "high", { each: (c, t, _a, tm) => { if (t > 4) walk = Math.max(walk, hemBack(c, tm)); } });
  capeRun(6, () => 4, "high", { each: (c, t, _a, tm) => { if (t > 4) run = Math.max(run, hemBack(c, tm)); } });
  MET.capeMotion = { idleHemBackM: r4(idle), idleMeanSpeed: r4(idleSpeed), walkHemBackM: r4(walk), runHemBackM: r4(run) };
  assert.ok(idleSpeed < 0.05, `idle cloth is at rest (${idleSpeed} m/s) — no jitter`);
  assert.ok(idle < 0.34, `idle hem close behind the legs (${idle} m)`);
  assert.ok(walk < idle + 0.22, `walking does not blow the cape out (${walk} vs ${idle})`);
  assert.ok(run > idle + 0.25, `running streams it back (${run} vs ${idle})`);
  // run → stop: inertia first (hem swings forward of its run position), then it settles to the idle hang
  let after = 9, minAfter = 9;
  capeRun(9, (t) => (t < 4 ? 4 : 0), "high", { each: (c, t, _a, tm) => { if (t > 4) minAfter = Math.min(minAfter, hemBack(c, tm)); if (t > 8.5) after = hemBack(c, tm); } });
  Object.assign(MET.capeMotion as object, { afterStopHemBackM: r4(after), minHemBackDuringStopM: r4(minAfter) });
  assert.ok(Math.abs(after - idle) < 0.06, `settles back (${after} vs ${idle})`);
  assert.ok(minAfter < idle + 0.02, `swings through on the stop (${minAfter})`);
});

test("A-16 cape collision / stability: no penetration, bounded stretch, all tiers, turns, low FPS, teleport, NaN-free 10 min", () => {
  for (const tier of ["high", "medium", "low"] as CapeTierId[]) {
    let pen = 0, stretch = 0;
    const c = capeRun(8, (t) => (t < 2 ? 0 : t < 4 ? 1.6 : t < 6 ? 4 : 0), tier, { turn: (t) => (t > 3 && t < 3.6 ? 2.6 : t > 5 && t < 6.2 ? -5.2 : 0), each: (s, t) => { if (t > 0.5) { pen = Math.max(pen, s.stats.maxPenetration); stretch = Math.max(stretch, s.stats.maxStretch); } } });
    ((MET.capeTiers ??= {}) as Record<string, unknown>)[tier] = { maxPenetrationM: r4(pen), maxStretch: r4(stretch), nanResets: c.stats.nanResets };
    assert.ok(pen < 0.02, `${tier} penetration ${pen}`);
    assert.ok(stretch < 1.12, `${tier} stretch ${stretch}`);
    assert.equal(c.stats.nanResets, 0);
  }
  // low tier still moves (not a rigid cape)
  let lowRun = 0, lowIdle = 0;
  capeRun(5, () => 0, "low", { each: (c, t, _a, tm) => { if (t > 4) lowIdle = hemBack(c, tm); } });
  capeRun(5, () => 4, "low", { each: (c, t, _a, tm) => { if (t > 3) lowRun = Math.max(lowRun, hemBack(c, tm)); } });
  MET.capeLow = { idleHemBackM: r4(lowIdle), runHemBackM: r4(lowRun) };
  assert.ok(lowRun > lowIdle + 0.15, `low tier cloth still streams (${lowRun} vs ${lowIdle})`);
  // 10 FPS and a 2 s hitch (tab switch): clamped, no explosion
  const slow = capeRun(6, () => 4, "high", { fps: 10 });
  MET.cape10fps = { maxStretch: r4(slow.stats.maxStretch), nanResets: slow.stats.nanResets };
  assert.ok(slow.stats.maxStretch < 1.12 && slow.stats.nanResets === 0);
  const an = new Animator(skel, fit), cape = new CapeSim(capeJ);
  an.update({ dt: 1 / 60, speed: 0, moveLocal: [0, 0, 1], turnRate: 0, accel: 0, weapon: new WeaponMachine().pose() });
  const binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
  const tg = (ox: number) => { const a = new Float64Array(cape.n * 3); binds.forEach((b, i) => { const p = b.at(an.pose); a.set([p[0] + ox, p[1], p[2]], i * 3); }); return a; };
  cape.update(1 / 60, tg(0), [], [0, 0, 0], CAPE_TIERS.high);
  cape.update(2.0, tg(0), [], [0, 0, 0], CAPE_TIERS.high); // hitch
  assert.ok(cape.stats.maxStretch < 1.12);
  const before = cape.stats.teleportResets;
  cape.update(1 / 60, tg(30), [], [0, 0, 0], CAPE_TIERS.high); // teleport 30 m
  assert.equal(cape.stats.teleportResets, before + 1);
  assert.ok(Math.abs(cape.pos[0]! - tg(30)[0]!) < 1e-9, "cloth re-seated on the character after a teleport");
  // 10 simulated minutes of mixed movement
  const long = capeRun(600, (t) => [0, 1.6, 4, 4, 0, 1.6][Math.floor(t / 7) % 6]!, "medium", { turn: (t) => (Math.floor(t / 5) % 3 === 1 ? 1.5 : 0) });
  MET.cape10min = { maxStretch: r4(long.stats.maxStretch), maxPenetrationM: r4(long.stats.maxPenetration), nanResets: long.stats.nanResets, steps: long.stats.steps };
  assert.equal(long.stats.nanResets, 0);
  assert.ok(long.stats.maxStretch < 1.12);
});

test("A-17 cape mesh: LOD vertex / triangle counts, finite, lining UVs stay in the lining strip", () => {
  for (const [name, l] of Object.entries(capeJ.lods)) {
    const m = capeMesh(capeJ, l.subdiv);
    assert.equal(m.triangles, l.triangles, name);
    assert.equal(m.vertices, l.vertices, name);
    fillCapeMesh(m, capeJ, capeJ.rest.flat(), 1, [0, 0, 0]);
    for (const v of m.positions) assert.ok(Number.isFinite(v));
    for (let i = m.vertices / 2; i < m.vertices; i++) assert.ok(m.uvs[i * 2]! > 0.88, "lining u");
    for (let i = 0; i < m.vertices / 2; i++) assert.ok(m.uvs[i * 2]! < 0.876, "outer u");
  }
});

// ------------------------------------------------------------------ controller + camera
function flatWorld(over: Partial<WorldQuery> = {}): WorldQuery {
  return { height: () => 0, normal: () => [0, 1, 0], deck: () => null, waterDepth: () => 0, circles: () => [], boxes: () => [], bound: 73, ...over };
}
const drive = (c: CharacterController, sec: number, x: number, y: number, run = false, camYaw = 0) => { for (let i = 0; i < sec * 60; i++) c.update(1 / 60, { x, y, run, camYaw }); };

test("A-18 movement: camera-relative, analogue speed, walk 1.6 / run 4.0 m/s, smooth accel / decel / turning", () => {
  const c = new CharacterController(flatWorld());
  c.teleport(0, 0, 0);
  drive(c, 2, 0, 1);
  assert.ok(Math.abs(c.s.speed - MOVE.walk) < 0.05 && c.s.z > 2.5 && Math.abs(c.s.x) < 1e-6);
  drive(c, 2, 0, 1, true);
  assert.ok(Math.abs(c.s.speed - MOVE.run) < 0.08);
  drive(c, 0.05, 0, 0);
  assert.ok(c.s.speed > 2, "decelerates, does not stop dead");
  drive(c, 1, 0, 0);
  assert.equal(c.s.speed, 0);
  // stick right with the camera yawed 90° → world −Z … camera right = (cos yaw, −sin yaw)
  c.teleport(0, 0, 0);
  drive(c, 1.5, 1, 0, false, Math.PI / 2);
  assert.ok(c.s.z < -1.5 && Math.abs(c.s.x) < 0.05, `x ${c.s.x} z ${c.s.z}`);
  assert.ok(Math.abs(Math.abs(c.s.yaw) - Math.PI) < 0.05, "faces the travel direction");
  // half stick = slow walk
  c.teleport(0, 0, 0);
  drive(c, 2, 0, 0.45);
  assert.ok(c.s.speed > 0.6 && c.s.speed < 1.1);
  // model-space travel direction is forward while running straight
  drive(c, 1, 0, 1, true);
  assert.ok(c.moveLocal()[2] > 0.99);
  assert.ok(MOVE.walk >= 1.4 && MOVE.walk <= 1.8 && MOVE.run >= 3.5 && MOVE.run <= 4.5);
});

test("A-19 terrain collision: ground follow, steep slopes, water, world bound, trees / rocks / boxes, bridge deck, anti-stuck", () => {
  // gentle slope: follows the height
  let c = new CharacterController(flatWorld({ height: (_x, z) => z * 0.2, normal: () => [0, 0.98, -0.2] }));
  c.teleport(0, 0, 0);
  drive(c, 3, 0, 1);
  assert.ok(Math.abs(c.s.y - c.s.z * 0.2) < 0.02 && c.s.z > 3);
  // 55° wall of terrain at z > 5
  c = new CharacterController(flatWorld({ height: (_x, z) => Math.max(0, z - 5) * 1.43, normal: (_x, z) => (z > 5 ? [0, 0.57, -0.82] : [0, 1, 0]) }));
  c.teleport(0, 0, 0);
  drive(c, 6, 0, 1, true);
  assert.ok(c.s.z < 5.6 && c.s.blocked === "slope", `stopped by the slope at z ${c.s.z}`);
  // river: depth 1 m beyond x > 4
  c = new CharacterController(flatWorld({ waterDepth: (x) => (x > 4 ? 1 : 0) }));
  c.teleport(0, 0, Math.PI / 2);
  drive(c, 5, 1, 0, true);
  assert.ok(c.s.x <= 4.01 && c.s.blocked === "water");
  // bridge deck over the river
  c = new CharacterController(flatWorld({ waterDepth: (x) => (x > 4 && x < 10 ? 1 : 0), height: (x) => (x > 4 && x < 10 ? -1 : 0), deck: (x, z) => (x > 3 && x < 11 && Math.abs(z) < 1.5 ? 0.3 : null) }));
  c.teleport(0, 0, Math.PI / 2);
  drive(c, 5, 1, 0, true);
  assert.ok(c.s.x > 11, `crossed the bridge (${c.s.x})`);
  // world bound
  c = new CharacterController(flatWorld());
  c.teleport(70, 0, 0);
  drive(c, 4, 1, 0, true);
  assert.ok(c.s.x <= 73.001);
  // tree in the way: slides around it, never inside
  c = new CharacterController(flatWorld({ circles: () => [{ x: 0.1, z: 5, r: 0.4, h: 10 }] }));
  c.teleport(0, 0, 0);
  let minD = 9;
  for (let i = 0; i < 300; i++) { c.update(1 / 60, { x: 0, y: 1, run: true, camYaw: 0 }); minD = Math.min(minD, Math.hypot(c.s.x - 0.1, c.s.z - 5)); }
  assert.ok(minD >= 0.4 + MOVE.radius - 1e-3 && c.s.z > 8, `passed the tree (min ${minD}, z ${c.s.z})`);
  // building box
  c = new CharacterController(flatWorld({ boxes: () => [{ c: [0, 1.5, 6], h: [3, 1.5, 1], yaw: 0.3 }] }));
  c.teleport(0, 0, 0);
  drive(c, 4, 0, 1, true);
  const dx = c.s.x, dz = c.s.z - 6, lx = dx * Math.cos(0.3) - dz * Math.sin(0.3), lz = dx * Math.sin(0.3) + dz * Math.cos(0.3);
  assert.ok(Math.abs(lx) >= 3 + MOVE.radius - 1e-3 || Math.abs(lz) >= 1 + MOVE.radius - 1e-3, "outside the box");
  // never NaN / never outside after random input for 2 minutes in a cluttered world
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const trees = Array.from({ length: 200 }, () => ({ x: rnd() * 140 - 70, z: rnd() * 140 - 70, r: 0.3 + rnd() * 0.5, h: 8 }));
  c = new CharacterController(flatWorld({ height: (x, z) => Math.sin(x * 0.2) * 1.5 + Math.cos(z * 0.17) * 1.2, normal: (x, z) => { const a = -Math.cos(x * 0.2) * 0.3, b = Math.sin(z * 0.17) * 0.2, l = Math.hypot(a, 1, b); return [a / l, 1 / l, b / l]; }, circles: (x, z, r) => trees.filter((t) => Math.hypot(t.x - x, t.z - z) < r + 1) }));
  c.teleport(1, 1, 0);
  let ix = 0, iy = 1;
  for (let i = 0; i < 7200; i++) {
    if (i % 90 === 0) { const a = rnd() * 6.283; ix = Math.cos(a); iy = Math.sin(a); }
    c.update(1 / 60, { x: ix, y: iy, run: i % 400 < 300, camYaw: i * 0.002 });
    assert.ok(Number.isFinite(c.s.x) && Number.isFinite(c.s.y) && Number.isFinite(c.s.z) && Math.abs(c.s.x) <= 73.01 && Math.abs(c.s.z) <= 73.01);
    for (const t of c["world"].circles(c.s.x, c.s.z, 2)) assert.ok(Math.hypot(c.s.x - t.x, c.s.z - t.z) > t.r + MOVE.radius - 0.02);
  }
  assert.ok(c.travelled > 60, `kept moving (${c.travelled} m) — not stuck`);
});

test("A-20 camera collision: follows smoothly, pulls in front of terrain / trees / walls, never below ground or in the head", () => {
  const w = flatWorld({ boxes: () => [{ c: [0, 2, -3], h: [4, 2, 0.3], yaw: 0 }] });
  const ch = new CharacterController(w);
  ch.teleport(0, 0, 0);
  const cam = new FollowCamera(w);
  cam.snap(ch.s);
  for (let i = 0; i < 120; i++) cam.update(1 / 60, ch.s);
  // wall 3 m behind the character: camera stays in front of it
  assert.ok(cam.s.pz > -3 + 0.3 - 1e-6 && cam.s.hit === "box", `camera z ${cam.s.pz}`);
  assert.ok(cam.s.dist >= CAM.minDist && cam.s.dist < 3);
  // open field: full distance, target at the upper body
  const w2 = flatWorld();
  const cam2 = new FollowCamera(w2);
  cam2.snap(ch.s);
  for (let i = 0; i < 300; i++) cam2.update(1 / 60, ch.s);
  assert.ok(Math.abs(cam2.s.dist - CAM.dist) < 0.02 && Math.abs(cam2.s.ty - CAM.targetHeight) < 0.01);
  assert.ok(CAM.dist >= 3.5 && CAM.dist <= 5);
  assert.ok(CAM.fovDeg >= 60 && CAM.fovDeg <= 70);
  // looking up from below: camera would go under the ground → clamped above it
  cam2.rotate(0, -2);
  for (let i = 0; i < 200; i++) cam2.update(1 / 60, ch.s);
  assert.ok(cam2.s.py >= CAM.pad * 0.8 - 1e-6 && cam2.s.pitch === CAM.pitchMin);
  cam2.rotate(0, 5);
  assert.equal(cam2.s.pitch, CAM.pitchMax);
  // tree behind
  const w3 = flatWorld({ circles: () => [{ x: 0, z: -2, r: 0.5, h: 12 }] });
  const cam3 = new FollowCamera(w3);
  cam3.snap(ch.s);
  for (let i = 0; i < 120; i++) cam3.update(1 / 60, ch.s);
  assert.ok(Math.hypot(cam3.s.px, cam3.s.pz + 2) >= 0.5 + CAM.pad - 0.02 && cam3.s.hit === "obstacle");
  // no jitter: once settled the distance does not oscillate
  const d0 = cam3.s.dist;
  for (let i = 0; i < 60; i++) { cam3.update(1 / 60, ch.s); assert.ok(Math.abs(cam3.s.dist - d0) < 0.02); }
  // camera never closer than the head clearance
  assert.ok(CAM.minDist > CAM.headClear);
});

test("A-21 procedural pose is deterministic and bounded for extreme input", () => {
  const body = new Body(skel), p = new Pose(skel), q = new Pose(skel);
  for (const g of [{ phase: 0.3, stride: 6, dir: [0, 0, 1] as V3, run: 1, lift: 1, time: 3, lean: 0.5, armSwing: 1 }, { phase: 0.9, stride: 0, dir: [1, 0, 0] as V3, run: 0, lift: 0, time: 0, lean: -0.5, armSwing: 0 }]) {
    procedural(p, body, g); procedural(q, body, g);
    assert.ok(p.finite());
    for (let i = 0; i < skel.count; i++) assert.deepEqual(p.r[i], q.r[i]);
  }
});
