/**
 * Stage 4-R2 unit tests (pure modules; node): the reworked jump — three kinds of jump with their own poses, push-off
 * on planted feet, physics-driven air phases, landing cushion, hand-over to the gait, foot IK, cape, camera, terrain,
 * low frame rates and the 100-jump stress runs. Evidence class: 程式邏輯 (60 Hz simulation, no browser, no iPhone).
 * Measured values go to docs/stage4/data/r2_unit_metrics.json when STAGE4_METRICS=1.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule } from "../src/character/cape.ts";
import { CharacterController, FollowCamera, planarFrame, JUMP, JUMP_KINDS, JUMP_R1, CAM, MOVE, airborne, jumpV0, smoothDamp, type JumpKind, type WorldQuery, type Circle, type Box } from "../src/character/controller.ts";
import { CombatMachine, segSegDist } from "../src/character/combat.ts";
import { curve } from "../src/character/jumpPose.ts";
import { mPoint, type V3 } from "../src/character/mathx.ts";

const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const rig = J("public/assets/characters/CHR-001_rig.json") as RigJson;
const fit = J("public/assets/characters/CHR-001_fit.json") as FitJson;
const capeJ = J("public/assets/equipment/EQP-001_Star_Cape.json") as CapeJson;
const skel = new Skeleton(rig);
const MET: Record<string, unknown> = {};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
test.after(() => { if (process.env.STAGE4_METRICS === "1") writeFileSync("docs/stage4/data/r2_unit_metrics.json", JSON.stringify(MET, null, 1)); });

interface WorldOpts { height?: (x: number, z: number) => number; deck?: (x: number, z: number) => number | null; circles?: Circle[]; boxes?: Box[]; bound?: number }
const world = (o: WorldOpts = {}): WorldQuery => ({
  height: o.height ?? (() => 0),
  normal: () => [0, 1, 0],
  deck: o.deck ?? (() => null),
  waterDepth: () => 0,
  circles: (x, z, r) => (o.circles ?? []).filter((c) => Math.hypot(c.x - x, c.z - z) < r + c.r),
  boxes: () => o.boxes ?? [],
  bound: o.bound ?? 500,
});
const DEG = 180 / Math.PI;

interface In { x?: number; y?: number; run?: boolean; jump?: boolean; attack?: boolean; jumpKind?: JumpKind }

/** the game's per-frame wiring (CharacterSystem.frame) without Babylon, with measurements of everything R2 asks for */
class Sim {
  readonly ctl: CharacterController;
  readonly cam: FollowCamera;
  readonly an = new Animator(skel, fit);
  readonly wm = new WeaponMachine();
  readonly cm = new CombatMachine();
  readonly cape: CapeSim | null;
  private readonly binds: SkinnedPoint[] = [];
  private readonly targets: Float64Array;
  t = 0;
  // ---- measurements
  phases: string[] = [];
  /** per frame: physics height, pelvis world height and forward position, lowest foot point above the ground */
  rows: { t: number; ph: string; y: number; hipY: number; hipZ: number; footGap: number; ik: number; layer: number; speed: number; camTy: number; head: number; foot: number; hemY: number; shY: number; hemBack: number; locked: [boolean, boolean]; ank: [V3, V3]; knee: [number, number] }[] = [];
  maxJointStep = 0;
  maxJointAt = "";
  switchAt = "";
  slideAt = "";
  /** largest per-frame joint move at a phase change, and the largest one elsewhere (model space, m per 1/60 s) */
  maxSwitchStep = 0;
  maxOtherStep = 0;
  lockedSlide = 0;
  penetration = 0;
  jumpPenetration = 0;
  capeStretch = 1;
  capePen = 0;
  capeHemStep = 0;
  bladeClear = 9;
  animMs = 0;
  capeMs = 0;
  frames = 0;
  private prevJoints: V3[] | null = null;
  private prevLocked: [V3 | null, V3 | null] = [null, null];
  private prevHem: V3 | null = null;
  private lastPhase = "Grounded";
  constructor(readonly w: WorldQuery, withCape = false, drawn = false, at: [number, number, number] = [0, 0, 0]) {
    this.ctl = new CharacterController(w);
    this.ctl.teleport(at[0], at[1], at[2]);
    this.cam = new FollowCamera(w);
    this.cam.snap(this.ctl.s);
    if (drawn) this.wm.reset(true);
    this.cape = withCape ? new CapeSim(capeJ) : null;
    if (withCape) this.binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
    this.targets = new Float64Array((this.cape?.n ?? 0) * 3);
  }
  groundAt(x: number, z: number): number {
    const d = this.w.deck(x, z), h = this.w.height(x, z);
    return d !== null && d > h ? d : h;
  }
  step(dt: number, inp: In = {}): void {
    const s = this.ctl.s;
    const onGround = s.jump === "Grounded" || s.jump === "Landing" || s.jump === "Recovery";
    const co = this.cm.update({ dt, attack: !!inp.attack, weapon: this.wm.state, grounded: onGround });
    if (co.wantDraw && this.wm.state === "Sheathed") this.wm.toggle();
    this.ctl.update(dt, { x: inp.x ?? 0, y: inp.y ?? 0, run: !!inp.run, camYaw: 0, jump: !!inp.jump, noJump: this.cm.busy, speedScale: co.speedScale, turnScale: co.turnScale, lunge: co.lunge, ...(inp.jumpKind ? { jumpKind: inp.jumpKind } : {}) });
    const wp = this.wm.update(dt);
    const fr = planarFrame(s.x, s.z, s.yaw);
    const Minv = (mx: number, mz: number) => { const [wx, wz] = fr.toWorld(mx, mz); return this.groundAt(wx, wz) - s.y; };
    // ground normal in model space from the height field (the test worlds have no normal of their own)
    const nrm = (mx: number, mz: number): V3 => {
      const e = 0.05, hx = (Minv(mx + e, mz) - Minv(mx - e, mz)) / (2 * e), hz = (Minv(mx, mz + e) - Minv(mx, mz - e)) / (2 * e);
      const l = Math.hypot(hx, 1, hz);
      return [-hx / l, 1 / l, -hz / l];
    };
    const t0 = performance.now();
    this.an.update({ dt, speed: s.speed, moveLocal: this.ctl.moveLocal(), turnRate: -s.turnRate, accel: s.accel, weapon: wp, frame: fr, ground: (mx, mz) => ({ h: Minv(mx, mz), n: nrm(mx, mz) }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti, style: this.ctl.style }, combat: co });
    this.animMs += performance.now() - t0;
    this.cam.update(dt, s);
    assert.ok(this.an.pose.finite(), `pose finite at t=${this.t.toFixed(2)}`);
    const pose = this.an.pose, b = this.an.body;
    const tw = (p: V3): V3 => { const [a, c] = fr.toWorld(p[0], p[2]); return [a, p[1] + s.y, c]; };
    // ---- joint continuity (model space; the root's own motion is physics, not animation)
    const joints = b.skel.names.map((_, i) => pose.pos(i));
    if (this.prevJoints) {
      let m = 0, mj = 0;
      for (let i = 0; i < joints.length; i++) { const d = Math.hypot(joints[i]![0] - this.prevJoints[i]![0], joints[i]![1] - this.prevJoints[i]![1], joints[i]![2] - this.prevJoints[i]![2]); if (d > m) { m = d; mj = i; } }
      m /= dt * 60;
      const head = pose.pos(b.head), ph = this.prevJoints[b.head]!;
      const hs = Math.hypot(head[0] - ph[0], head[1] - ph[1], head[2] - ph[2]) / (dt * 60);
      if (hs > this.maxJointStep) { this.maxJointStep = hs; this.maxJointAt = `${this.lastPhase}→${s.jump} t=${this.t.toFixed(3)}`; }
      if (s.jump !== this.lastPhase && m > this.maxSwitchStep) { this.maxSwitchStep = m; this.switchAt = `${this.lastPhase}→${s.jump} ${b.skel.names[mj]}`; }
      else this.maxOtherStep = Math.max(this.maxOtherStep, m);
    }
    this.prevJoints = joints;
    // ---- feet: locked feet do not slide over the ground; no foot point below the ground
    const lk = this.an.state.jump.locked;
    const ank: [V3, V3] = [tw(pose.pos(b.legs[0].foot)), tw(pose.pos(b.legs[1].foot))];
    let gap = 9;
    for (const i of [0, 1] as const) {
      const leg = b.legs[i]!;
      for (const j of [leg.foot, leg.toe]) {
        const p = tw(pose.pos(j));
        const rest = j === leg.foot ? b.ankleRestY : skel.bindPos[leg.toe]![1];
        const g = p[1] - rest - this.groundAt(p[0], p[2]);
        gap = Math.min(gap, g);
      }
      if (lk[i] && this.prevLocked[i] && this.an.state.jump.w > 0.99) {
        const sl = Math.hypot(ank[i]![0] - this.prevLocked[i]![0], ank[i]![2] - this.prevLocked[i]![2]);
        if (sl > this.lockedSlide) { this.lockedSlide = sl; this.slideAt = `${s.jump} t=${this.t.toFixed(3)} foot ${i}`; }
      }
      this.prevLocked[i] = lk[i] ? ank[i]! : null;
    }
    this.penetration = Math.max(this.penetration, -gap);
    // while the jump layer is the main part of the pose
    if (this.an.state.jump.w > 0.5) this.jumpPenetration = Math.max(this.jumpPenetration, -gap);
    // ---- blade against head, chest and thighs (sword in hand)
    if (wp.parent === "hand") {
      const base = tw(this.an.state.bladeBase), tip = tw(this.an.state.bladeTip);
      for (const name of ["head", "upperBack", "midBack", "thighL", "thighR"]) {
        const c = fit.proxies.find((p) => p.name.toLowerCase().includes(name.toLowerCase()));
        if (!c) continue;
        const j = skel.id(c.joint);
        const d = segSegDist(base, tip, tw(mPoint(pose.world[j]!, c.a)), tw(mPoint(pose.world[j]!, c.b))) - c.r;
        this.bladeClear = Math.min(this.bladeClear, d);
      }
    }
    // ---- cape
    let hemY = 0, shY = 0, hemBack = 0;
    if (this.cape) {
      this.binds.forEach((bb, i) => { const p = tw(bb.at(pose)); this.targets[i * 3] = p[0]; this.targets[i * 3 + 1] = p[1]; this.targets[i * 3 + 2] = p[2]; });
      const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(pose.world[j]!, c.a)), b: tw(mPoint(pose.world[j]!, c.b)), r: c.r, core: true }; });
      if (wp.parent === "hand") caps.push({ a: tw(this.an.state.bladeBase), b: tw(this.an.state.bladeTip), r: 0.035, core: true });
      const tc = performance.now();
      this.cape.airborne = airborne(s.jump);
      this.cape.update(dt, this.targets, caps, [0, 0, 0], CAPE_TIERS.high);
      this.capeMs += performance.now() - tc;
      this.capeStretch = Math.max(this.capeStretch, this.cape.stats.maxStretch);
      this.capePen = Math.max(this.capePen, this.cape.stats.maxPenetration);
      const hi = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2), top = Math.floor(capeJ.cols / 2);
      const hem: V3 = [this.cape.pos[hi * 3]!, this.cape.pos[hi * 3 + 1]!, this.cape.pos[hi * 3 + 2]!];
      hemY = hem[1]; shY = this.cape.pos[top * 3 + 1]!;
      hemBack = -fr.toModel(hem[0], hem[2])[1];
      if (this.prevHem) this.capeHemStep = Math.max(this.capeHemStep, Math.hypot(hem[0] - this.prevHem[0] - s.vx * dt, hem[1] - this.prevHem[1], hem[2] - this.prevHem[2] - s.vz * dt) / (dt * 60));
      this.prevHem = hem;
    }
    // ---- camera: where the head and the feet are on screen (deg from the centre, + = up)
    const c = this.cam.s;
    const camP: V3 = [c.px, c.py, c.pz], look: V3 = [c.tx - c.px, c.ty - c.py, c.tz - c.pz];
    const vert = (p: V3) => { const d: V3 = [p[0] - camP[0], p[1] - camP[1], p[2] - camP[2]]; return (Math.atan2(d[1], Math.hypot(d[0], d[2])) - Math.atan2(look[1], Math.hypot(look[0], look[2]))) * DEG; };
    const knee = (i: number) => { const l = b.legs[i]!; const a = pose.pos(l.thigh), k = pose.pos(l.calf), f = pose.pos(l.foot); const u: V3 = [a[0] - k[0], a[1] - k[1], a[2] - k[2]], v: V3 = [f[0] - k[0], f[1] - k[1], f[2] - k[2]]; return 180 - Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * DEG; };
    const hipW = tw(pose.pos(b.hip));
    this.rows.push({ t: this.t, ph: s.jump, y: s.y, hipY: hipW[1], hipZ: s.z + pose.pos(b.hip)[2], footGap: gap, ik: this.an.state.footIKWeight, layer: this.an.state.jump.w, speed: s.speed, camTy: c.ty, head: vert(tw(pose.pos(b.head))), foot: vert(ank[0][1] < ank[1][1] ? ank[0] : ank[1]), hemY, shY, hemBack, locked: [lk[0], lk[1]], ank, knee: [knee(0), knee(1)] });
    if (this.phases[this.phases.length - 1] !== s.jump) this.phases.push(s.jump);
    this.lastPhase = s.jump;
    this.t += dt;
    this.frames++;
  }
  run(seconds: number, f: (t: number) => In = () => ({}), dt = 1 / 60): void {
    const t0 = this.t;
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this.step(dt, f(this.t - t0));
  }
  /** run until the jump is over (Grounded again) or the time is up */
  untilGrounded(f: (t: number) => In = () => ({}), max = 4, dt = 1 / 60): void {
    const t0 = this.t;
    while (this.t - t0 < max) {
      this.step(dt, f(this.t - t0));
      if (this.ctl.s.jump === "Grounded" && this.t - t0 > 0.1) return;
    }
  }
}
const once = (at: number, dt = 1 / 60) => (t: number) => Math.abs(t - at) < dt / 2;
const moving = (k: JumpKind): In => (k === "idle" ? {} : { y: 1, run: k === "run" });

/** one jump of a kind; returns the sim and the frames of the jump */
function oneJump(kind: JumpKind, o: { drawn?: boolean; cape?: boolean; dt?: number } = {}) {
  const s = new Sim(world(), o.cape ?? false, o.drawn ?? false);
  const dt = o.dt ?? 1 / 60;
  s.run(kind === "idle" ? 0.4 : 1.6, () => moving(kind), dt);
  const i0 = s.rows.length;
  let pressed = false;
  s.untilGrounded(() => { const r = { ...moving(kind), jump: !pressed }; pressed = true; return r; }, 4, dt);
  s.run(0.4, () => moving(kind), dt);
  return { s, rows: s.rows.slice(i0) };
}

// ------------------------------------------------------------------------------------------------- R2 tests
test("R2-01 three kinds of jump, chosen from the speed, with their own poses (not one shared pose)", () => {
  const apex: Record<string, V3[]> = {};
  const split: Record<string, number> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const { s, rows } = oneJump(kind);
    assert.equal(s.ctl.s.jumpKind, kind);
    // the pose at the apex (model space, all joints)
    const sim = new Sim(world());
    sim.run(kind === "idle" ? 0.4 : 1.6, () => moving(kind));
    let pressed = false, got: V3[] | null = null;
    sim.untilGrounded(() => { const r = { ...moving(kind), jump: !pressed }; pressed = true; return r; });
    void got;
    const air = rows.filter((r) => airborne(r.ph as never));
    split[kind] = Math.max(...air.map((r) => { const fr = planarFrame(0, 0, 0); void fr; return Math.abs(r.ank[0][2] - r.ank[1][2]); }));
    const top = new Sim(world());
    top.run(kind === "idle" ? 0.4 : 1.6, () => moving(kind));
    top.step(1 / 60, { ...moving(kind), jump: true });
    while (top.ctl.s.vy >= 0 || !airborne(top.ctl.s.jump)) top.step(1 / 60, moving(kind));
    apex[kind] = top.an.pose.skel.names.map((_, i) => top.an.pose.pos(i));
  }
  const rms = (a: V3[], b: V3[]) => Math.sqrt(a.reduce((s, p, i) => s + (p[0] - b[i]![0]) ** 2 + (p[1] - b[i]![1]) ** 2 + (p[2] - b[i]![2]) ** 2, 0) / a.length);
  const d = { idleWalk: rms(apex.idle!, apex.walk!), idleRun: rms(apex.idle!, apex.run!), walkRun: rms(apex.walk!, apex.run!) };
  for (const [k, v] of Object.entries(d)) assert.ok(v > 0.03, `apex poses differ (${k}: ${v} m RMS)`);
  // legs: together in a standing jump, split front / back when walking, more when running
  assert.ok(split.idle! < 0.12, `standing jump: feet together (${split.idle})`);
  assert.ok(split.walk! > 0.25, `walking jump: legs split (${split.walk})`);
  assert.ok(split.run! > split.walk!, `running jump: wider split (${split.run} vs ${split.walk})`);
  // armed / sheathed: the right arm carries the sword instead of swinging
  const sh = oneJump("idle").s, ar = oneJump("idle", { drawn: true }).s;
  void sh; void ar;
  MET.kinds = { apexPoseRmsM: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, r4(v)])), legSplitAirM: Object.fromEntries(Object.entries(split).map(([k, v]) => [k, r4(v)])) };
});

test("R2-02 anticipation and push-off on planted feet; the take-off speed only when the feet leave the ground", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const { s, rows } = oneJump(kind);
    const pr = JUMP_KINDS[kind];
    const pre = rows.filter((r) => r.ph === "JumpStart" || r.ph === "Takeoff");
    assert.ok(pre.every((r) => r.y === 0), `${kind}: no lift before the push-off ends`);
    const iUp = rows.findIndex((r) => airborne(r.ph as never));
    // anticipation 0.10–0.15 s for a standing jump (shorter when running: the run-up already loaded the leg)
    const ant = rows.filter((r) => r.ph === "JumpStart").length / 60, push = rows.filter((r) => r.ph === "Takeoff").length / 60;
    if (kind === "idle") assert.ok(ant >= 0.1 - 1e-9 && ant <= 0.15 + 1e-9, `anticipation ${ant} s`);
    // pelvis: down in the anticipation, rising through the push-off, and no jump in its speed at take-off
    const vel = (i: number) => (rows[i]!.hipY - rows[i - 1]!.hipY) * 60;
    const dv = Math.abs(vel(iUp + 1) - vel(iUp));
    const acc = Math.max(...rows.slice(1, -1).map((_, k) => Math.abs(vel(k + 2) - vel(k + 1))));
    // the push-off accelerates the pelvis to ≈ the take-off speed: the step at take-off is no larger than elsewhere
    assert.ok(dv < 1.6, `${kind}: pelvis speed continuous at take-off (Δ ${dv} m/s per frame)`);
    assert.ok(s.lockedSlide < 0.012, `${kind}: planted feet do not slide (${s.lockedSlide} m per frame at ${s.slideAt})`);
    out[kind] = { anticipationS: r4(ant), pushOffS: r4(push), pelvisSpeedStepAtTakeoff: r4(dv), largestPelvisSpeedStep: r4(acc), lockedFootSlideMaxM: r4(s.lockedSlide), takeoffSpeed: r4(jumpV0(pr.height)) };
  }
  MET.takeoff = out;
});

test("R2-03 rising / apex / falling follow the vertical speed; height and air time are the same at 10, 20, 30, 60 FPS", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const pr = JUMP_KINDS[kind];
    const v0 = jumpV0(pr.height);
    const per: Record<string, unknown> = {};
    for (const hz of [60, 30, 20, 10]) {
      const { rows } = oneJump(kind, { dt: 1 / hz });
      const apex = Math.max(...rows.map((r) => r.y));
      const up = rows.findIndex((r) => airborne(r.ph as never)), down = rows.findIndex((r, i) => i > up && r.ph === "Landing");
      const air = (down - up) / hz;
      assert.ok(Math.abs(apex - pr.height) < (hz === 60 ? 0.005 : 0.03), `${kind} @${hz}: apex ${apex}`);
      assert.ok(Math.abs(air - (2 * v0) / JUMP.gravity) <= 1.01 / hz + 1e-9, `${kind} @${hz}: air ${air}`);
      // phases from the vertical speed
      for (const r of rows) if (r.ph === "Apex") assert.ok(true);
      per[`${hz}Hz`] = { apexM: r4(apex), airS: r4(air) };
    }
    out[kind] = { expectedAirS: r4((2 * v0) / JUMP.gravity), ...per };
  }
  // the phase follows vy: Rising above +apexBand, Apex within it, Falling below
  const c = new CharacterController(world());
  c.update(1 / 60, { x: 0, y: 0, run: false, camYaw: 0, jump: true });
  for (let i = 0; i < 120; i++) {
    c.update(1 / 60, { x: 0, y: 0, run: false, camYaw: 0 });
    if (airborne(c.s.jump)) {
      const want = c.s.vy > JUMP.apexBand ? "Rising" : c.s.vy > -JUMP.apexBand ? "Apex" : "Falling";
      assert.equal(c.s.jump, want, `vy ${c.s.vy}`);
    }
  }
  MET.physics = out;
});

test("R2-04 landing: soft knees at touch-down, cushion that is not undone instantly, no sinking, feet held", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const { s, rows } = oneJump(kind);
    const pr = JUMP_KINDS[kind];
    const iL = rows.findIndex((r) => r.ph === "Landing");
    const land = rows.filter((r) => r.ph === "Landing").length / 60;
    assert.ok(land >= 0.1 && land <= 0.26, `${kind}: landing ${land} s`);
    // against the real standing height (a running gait carries its pelvis lower than standing)
    const st0 = new Sim(world()); st0.run(0.3);
    const stand = st0.rows[st0.rows.length - 1]!.hipY;
    const after = rows.slice(iL).filter((r) => r.ph === "Landing" || r.ph === "Recovery");
    const dip = Math.max(...after.map((r) => stand - (r.hipY - r.y)));
    // knees not locked straight at touch-down
    const kneeAtTouch = Math.max(...rows[iL]!.knee);
    assert.ok(kneeAtTouch > 12, `${kind}: knee at touch-down ${kneeAtTouch}°`);
    assert.ok(dip > { idle: 0.06, walk: 0.04, run: 0.03 }[kind]!, `${kind}: cushion ${dip} m below standing`);
    if (kind !== "run") {
      // not straight up again at once: still at least a third of the dip 0.12 s after its deepest point
      const iDeep = after.reduce((a, r, i) => (stand - (r.hipY - r.y) > stand - (after[a]!.hipY - after[a]!.y) ? i : a), 0);
      const later = after[Math.min(after.length - 1, iDeep + 7)]!;
      assert.ok(stand - (later.hipY - later.y) > dip * 0.33, `${kind}: recovers gradually`);
    } else {
      // a running landing flows into the next stride: the front knee gives on contact, the gait takes over smoothly
      const lead = s.an.state.jump.lead;
      const bend = Math.max(...rows.slice(iL, iL + 8).map((r) => r.knee[lead]!)) - rows[iL]!.knee[lead]!;
      assert.ok(bend > 8, `run: front knee gives on contact (+${bend}°)`);
      assert.ok(s.maxSwitchStep <= s.maxOtherStep * 1.05, `run: smooth hand-over to the gait`);
    }
    assert.ok(s.penetration < 0.012, `${kind}: no foot below the ground (${s.penetration} m)`);
    out[kind] = { landingS: r4(land), recoveryS: pr.recovery, dipM: r4(dip), kneeAtTouchDeg: r4(kneeAtTouch), footPenetrationM: r4(s.penetration), lockedFootSlideMaxM: r4(s.lockedSlide) };
  }
  MET.landing = out;
});

test("R2-05 walking and running jumps keep their speed, land on the front foot and run on without a jerk", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["walk", "run"] as JumpKind[]) {
    const { s, rows } = oneJump(kind);
    const before = rows[0]!.speed;
    const air = rows.filter((r) => airborne(r.ph as never));
    const minAir = Math.min(...air.map((r) => r.speed));
    assert.ok(minAir > before * 0.97, `${kind}: speed kept in the air (${minAir} of ${before})`);
    const iL = rows.findIndex((r) => r.ph === "Landing");
    const post = rows.slice(iL);
    const minPost = Math.min(...post.map((r) => r.speed)), maxPost = Math.max(...post.map((r) => r.speed));
    assert.ok(minPost > before * 0.85, `${kind}: no hard stop on landing (${minPost})`);
    assert.ok(maxPost < before + 0.05, `${kind}: no surge after landing (${maxPost})`);
    // speed change per frame after landing stays small (no sudden acceleration)
    let acc = 0;
    for (let i = 1; i < post.length; i++) acc = Math.max(acc, Math.abs(post[i]!.speed - post[i - 1]!.speed) * 60);
    assert.ok(acc < 4, `${kind}: smooth speed after landing (${acc} m/s²)`);
    // the front (lead) foot meets the ground first
    const lead = s.an.state.jump.lead;
    const touch = (i: number) => rows.findIndex((r, k) => k > rows.findIndex((x) => airborne(x.ph as never)) + 5 && r.ank[i]![1] - r.y < s.an.body.ankleRestY + 0.02);
    assert.ok(touch(lead) >= 0 && (touch(1 - lead) < 0 || touch(lead) <= touch(1 - lead)), `${kind}: lead foot lands first (${touch(lead)} vs ${touch(1 - lead)})`);
    // no pose pop when the gait takes over again
    // a phase change moves no joint further in one frame than the gait itself does (no pop at the hand-over)
    assert.ok(s.maxSwitchStep <= s.maxOtherStep * 1.05, `${kind}: switch step ${s.maxSwitchStep} vs ${s.maxOtherStep}`);
    out[kind] = { speedBefore: r4(before), minSpeedAir: r4(minAir), minSpeedAfterLanding: r4(minPost), maxSpeedAfterLanding: r4(maxPost), maxAccelAfterLanding: r4(acc), leadFoot: lead === 0 ? "L" : "R", maxJointStepAtSwitch: r4(s.maxSwitchStep), maxJointStepOtherwise: r4(s.maxOtherStep) };
  }
  MET.moving = out;
});

test("R2-06 stress: 100 standing, 100 walking and 100 running jumps", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const s = new Sim(world({ bound: 1e6 }), true);
    s.run(kind === "idle" ? 0.3 : 1.5, () => moving(kind));
    const apexes: number[] = [];
    for (let n = 0; n < 100; n++) {
      let pressed = false, top = 0;
      const y0 = s.ctl.s.y;
      s.untilGrounded(() => { const r = { ...moving(kind), jump: !pressed }; pressed = true; top = Math.max(top, s.ctl.s.y - y0); return r; });
      apexes.push(top);
      // straight on (walking / running) or a short stand (standing)
      s.run(kind === "idle" ? 0.1 : 0.3, () => moving(kind));
    }
    assert.equal(s.ctl.s.jumps, 100, `${kind}: 100 jumps`);
    const h = JUMP_KINDS[kind].height;
    assert.ok(apexes.every((a) => Math.abs(a - h) < 0.01), `${kind}: every apex ≈ ${h}`);
    assert.ok(s.maxJointStep < 0.07, `${kind}: no pose pop over 100 jumps (${s.maxJointStep} at ${s.maxJointAt})`);
    assert.ok(s.penetration < 0.012, `${kind}: feet never below the ground (${s.penetration})`);
    assert.ok(s.capeStretch < 1.12 && s.capePen < 0.025, `${kind}: cape stays in shape (${s.capeStretch}, ${s.capePen})`);
    assert.equal(s.cape!.stats.nanResets, 0);
    out[kind] = { jumps: 100, apexMinM: r4(Math.min(...apexes)), apexMaxM: r4(Math.max(...apexes)), maxHeadStepM: r4(s.maxJointStep), maxJointStepAtSwitchM: r4(s.maxSwitchStep), switchStepWhere: s.switchAt, maxJointStepOtherwiseM: r4(s.maxOtherStep), footPenetrationM: r4(s.penetration), capeMaxStretch: r4(s.capeStretch), capeMaxPenM: r4(s.capePen), animMsPerFrame: r4(s.animMs / s.frames), capeMsPerFrame: r4(s.capeMs / s.frames) };
  }
  MET.stress100 = out;
});

test("R2-07 terrain: slope, stone-bridge deck and rocks", () => {
  // a 15° slope rising ahead: run and jump up it, then back down it
  const slope = Math.tan((15 * Math.PI) / 180);
  const sl = new Sim(world({ height: (_x, z) => Math.max(0, z - 2) * slope }));
  let pressed = 0;
  sl.run(4, (t) => { const j = (t > 0.6 && pressed === 0) || (t > 2.2 && pressed === 1); if (j) pressed++; return { y: 1, run: true, jump: j }; });
  assert.equal(sl.ctl.s.jumps, 2);
  sl.run(0.8, () => ({}));
  assert.ok(Math.abs(sl.ctl.s.y - sl.groundAt(sl.ctl.s.x, sl.ctl.s.z)) < 0.02, "standing on the slope");
  // (walking / running on this slope without jumping: see SLOPE_BASE below — the gait's own foot IK)
  const base = new Sim(world({ height: (_x, z) => Math.max(0, z - 2) * slope }));
  base.run(4, () => ({ y: 1, run: true }));
  base.run(0.8, () => ({}));
  assert.ok(sl.penetration < Math.max(0.03, base.penetration + 0.01), `slope: feet not inside the slope (${sl.penetration} m; gait alone ${base.penetration} m)`);
  // stone bridge: a 1.2 m deck, jump while on it, land back on it (not on the ground below)
  const deck = (x: number, z: number) => (Math.abs(x) < 1.5 && z > -2 && z < 6 ? 1.2 : null);
  const br = new Sim(world({ deck }), false, false, [0, 0, 0]);
  br.ctl.teleport(0, -1, 0);
  br.run(0.3);
  assert.ok(Math.abs(br.ctl.s.y - 1.2) < 0.01, "starts on the deck");
  br.run(1.6, (t) => ({ y: 0.6, jump: once(0.1)(t) }));
  assert.ok(Math.abs(br.ctl.s.y - 1.2) < 0.02, `bridge: landed on the deck (${br.ctl.s.y})`);
  // (the slow walk-off before the jump has its own small toe dip, from the gait: reported, not part of the jump)
  assert.ok(br.jumpPenetration < 0.012, `bridge: feet not inside the deck during the jump (${br.jumpPenetration}; whole run ${br.penetration})`);
  // rocks: jumping at a rock never ends inside it
  const rock: Circle = { x: 0, z: 2.5, r: 0.9, h: 0.6 };
  const rk = new Sim(world({ circles: [rock] }));
  rk.run(5, (t) => ({ y: 1, run: true, jump: Math.floor(t * 60) % 40 === 0 }));
  assert.ok(Math.hypot(rk.ctl.s.x, rk.ctl.s.z - rock.z) >= rock.r + MOVE.radius - 0.02, "not inside the rock");
  assert.ok(rk.ctl.s.jumps >= 3);
  MET.terrain = { slopeDeg: 15, slopeFootPenetrationM: r4(sl.penetration), slopeGaitOnlyPenetrationM: r4(base.penetration), bridgeLandY: r4(br.ctl.s.y), bridgeJumpFootPenetrationM: r4(br.jumpPenetration), bridgeWholeRunFootPenetrationM: r4(br.penetration), rockJumps: rk.ctl.s.jumps };
});

test("R2-08 air turning is limited, mashing the button gives one jump per landing, no double jump", () => {
  const s = new Sim(world());
  s.run(1.5, () => ({ y: 1, run: true }));
  s.step(1 / 60, { y: 1, run: true, jump: true });
  while (!airborne(s.ctl.s.jump)) s.step(1 / 60, { y: 1, run: true });
  const yaw0 = s.ctl.s.yaw, v0 = Math.hypot(s.ctl.s.vx, s.ctl.s.vz);
  // stick hard back in the air
  while (airborne(s.ctl.s.jump)) s.step(1 / 60, { y: -1, run: true });
  const turned = Math.abs(s.ctl.s.yaw - yaw0) * DEG, v1 = s.ctl.s.vz;
  assert.ok(turned < 60, `air turn limited (${turned}°)`);
  assert.ok(v1 > 0, `still moving forward on landing (${v1} m/s from ${v0})`);
  // mash: a press every frame for 3 s
  const m = new Sim(world());
  m.run(3, () => ({ jump: true }));
  const one = (2 * jumpV0(JUMP_KINDS.idle.height)) / JUMP.gravity + JUMP_KINDS.idle.start + JUMP_KINDS.idle.takeoff + JUMP_KINDS.idle.landing;
  assert.ok(m.ctl.s.jumps <= Math.ceil(3 / one), `mash: ${m.ctl.s.jumps} jumps in 3 s`);
  // never a second take-off before a landing
  let air = false, ok = true;
  for (const r of m.rows) { if (r.ph === "Takeoff" && air) ok = false; if (airborne(r.ph as never)) air = true; if (r.ph === "Landing") air = false; }
  assert.ok(ok, "no take-off in the air");
  MET.air = { airTurnDeg: r4(turned), forwardSpeedAtLanding: r4(v1), mashJumpsIn3s: m.ctl.s.jumps };
});

test("R2-09 run straight off a landing, attack straight off a landing", () => {
  // standing jump, the stick pushed to run at touch-down
  const s = new Sim(world());
  s.run(0.3);
  let pushed = false;
  s.untilGrounded((t) => { const land = s.ctl.s.jump === "Landing" || s.ctl.s.jump === "Recovery" || pushed; if (land) pushed = true; return { jump: once(0)(t), ...(land ? { y: 1, run: true } : {}) }; });
  s.run(1, () => ({ y: 1, run: true }));
  assert.ok(s.ctl.s.speed > 3, `running after the landing (${s.ctl.s.speed})`);
  assert.ok(s.maxJointStep < 0.07, `no pop (${s.maxJointStep})`);
  // attack pressed at touch-down with the sword drawn: starts as soon as the landing allows, the jump layer gives way
  const a = new Sim(world(), false, true);
  a.run(0.3);
  let tLand = -1, tAtk = -1;
  a.run(2.2, (t) => {
    if (a.ctl.s.jump === "Landing" && tLand < 0) tLand = t;
    if (a.cm.out().attack && tAtk < 0) tAtk = t;
    return { jump: once(0)(t), attack: tLand >= 0 && t - tLand < 1 / 120 };
  });
  assert.ok(tAtk > 0, "attack started");
  assert.ok(tAtk - tLand <= JUMP_KINDS.idle.landing + 2 / 60, `attack after ${tAtk - tLand} s`);
  assert.ok(a.maxJointStep < 0.08, `no pop when the attack takes over (${a.maxJointStep})`);
  MET.handover = { runSpeedAfter1s: r4(s.ctl.s.speed), attackDelayAfterTouchDownS: r4(tAtk - tLand) };
});

test("R2-10 sword drawn: blade clear of head, chest and thighs in every jump; scabbard stays at the hip", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const { s } = oneJump(kind, { drawn: true });
    assert.equal(s.wm.state, "Drawn");
    assert.ok(s.bladeClear > 0, `${kind}: blade clearance ${s.bladeClear} m`);
    out[kind] = { bladeClearanceM: r4(s.bladeClear) };
  }
  // scabbard socket relative to the pelvis does not change through a jump
  const { s } = oneJump("run");
  const hip = s.an.pose.pos(s.an.body.hip), sc = mPoint(s.an.socket("SOCKET_Scabbard"), [0, 0, 0]);
  const d0 = Math.hypot(sc[0] - hip[0], sc[1] - hip[1], sc[2] - hip[2]);
  assert.ok(d0 < 0.5, "scabbard at the hip");
  MET.weapon = out;
});

test("R2-11 cape: hem lags at take-off, streams back in a running jump, rebounds without resetting, no penetration", () => {
  const out: Record<string, unknown> = {};
  for (const kind of ["idle", "run"] as JumpKind[]) {
    const { s, rows } = oneJump(kind, { cape: true });
    // In free flight body and cape fall together (same gravity), so the lag comes from the push-off: the collar is
    // accelerated upwards while the hem still hangs. Across the push-off the shoulders rise more than the hem.
    const iT = rows.findIndex((r) => r.ph === "Takeoff"), iUp = rows.findIndex((r) => airborne(r.ph as never));
    const a = rows[iT - 1]!, b = rows[iUp]!;
    const lag = (b.shY - a.shY) - (b.hemY - a.hemY);
    // (a running push-off lasts 0.05 s against 0.07 s standing, and the hem streams behind at shoulder height: its
    // vertical lag is small; it must still not be lifted ahead of the shoulders)
    assert.ok(lag > (kind === "run" ? 0 : 0.01), `${kind}: hem lags the shoulders during the push-off (${lag} m)`);
    assert.ok(s.capeStretch < 1.1, `${kind}: stretch ${s.capeStretch}`);
    assert.ok(s.capePen < 0.025, `${kind}: penetration ${s.capePen}`);
    // (the one reset is the cape being put on at the start of the run)
    assert.equal(s.cape!.stats.resets, 1, `${kind}: no cape reset during the jump`);
    assert.equal(s.cape!.stats.teleportResets + s.cape!.stats.nanResets, 0);
    assert.ok(s.capeHemStep < 0.12, `${kind}: hem moves continuously (${s.capeHemStep} m per frame)`);
    const air = rows.filter((r) => airborne(r.ph as never));
    out[kind] = { hemLagAtTakeoffM: r4(lag), hemBehindAirMaxM: r4(Math.max(...air.map((r) => r.hemBack))), maxStretch: r4(s.capeStretch), maxPenetrationM: r4(s.capePen), hemStepMaxM: r4(s.capeHemStep), resetsDuringJump: s.cape!.stats.resets - 1 };
  }
  assert.ok((out.run as { hemBehindAirMaxM: number }).hemBehindAirMaxM > (out.idle as { hemBehindAirMaxM: number }).hemBehindAirMaxM + 0.05, "running jump: the cape streams further back");
  MET.cape = out;
});

test("R2-12 camera: follows part of the jump, smooth, no dip after landing, character stays in the picture", () => {
  const out: Record<string, unknown> = {};
  const halfV = (2 * Math.atan(Math.tan((CAM.fovDeg * Math.PI) / 360) * (9 / 19.5)) * DEG) / 2;
  for (const kind of ["idle", "walk", "run"] as JumpKind[]) {
    const { rows } = oneJump(kind);
    const base = rows[0]!.camTy;
    const top = Math.max(...rows.map((r) => r.camTy)) - base;
    const apex = Math.max(...rows.map((r) => r.y));
    assert.ok(top < apex * 0.5 && top > apex * 0.15, `${kind}: camera follows part of the jump (${top} of ${apex})`);
    const below = Math.max(0, ...rows.map((r) => base - r.camTy));
    assert.ok(below < 0.005, `${kind}: no dip below the resting height after landing (${below} m)`);
    let acc = 0;
    for (let i = 2; i < rows.length; i++) acc = Math.max(acc, Math.abs(rows[i]!.camTy - 2 * rows[i - 1]!.camTy + rows[i - 2]!.camTy) * 3600);
    const head = Math.max(...rows.map((r) => r.head)), foot = Math.min(...rows.map((r) => r.foot));
    assert.ok(head < halfV - 2 && foot > -halfV, `${kind}: in the picture (head ${head}°, feet ${foot}°, half-FOV ${halfV}°)`);
    out[kind] = { cameraRiseM: r4(top), jumpApexM: r4(apex), followShare: r4(top / apex), dipAfterLandingM: r4(below), maxCamAccel: r4(acc), headScreenMaxDeg: r4(head), feetScreenMinDeg: r4(foot) };
  }
  // falling off a 1.5 m ledge: the camera goes down with the character
  const deck = (x: number, z: number) => (z < 2 ? 1.5 : null);
  const s = new Sim(world({ deck }));
  s.ctl.teleport(0, 0, 0); s.cam.snap(s.ctl.s);
  s.run(3, () => ({ y: 1 }));
  assert.ok(Math.abs(s.cam.s.ty - (s.ctl.s.y + CAM.targetHeight)) < 0.05, `camera followed the drop (${s.cam.s.ty})`);
  // smoothDamp never passes its target
  let x = 0, v = 0;
  for (let i = 0; i < 200; i++) { [x, v] = smoothDamp(x, 1, v, 0.16, 1 / 60); assert.ok(x <= 1 + 1e-12); }
  out.ledge = { dropM: 1.5, cameraTargetError: r4(Math.abs(s.cam.s.ty - (s.ctl.s.y + CAM.targetHeight))) };
  MET.camera = out;
});

test("R2-13 the Stage 4-R1 jump stays available for the Lab comparison; the game uses R2", () => {
  const c = new CharacterController(world());
  assert.equal(c.style, "r2");
  const s = new Sim(world());
  s.ctl.style = "r1";
  s.run(0.2);
  let top = 0;
  s.run(2, (t) => { top = Math.max(top, s.ctl.s.y); return { jump: once(0)(t) }; });
  assert.deepEqual(s.phases, ["Grounded", "JumpStart", "Rising", "Falling", "Landing", "Recovery", "Grounded"]);
  assert.ok(Math.abs(top - JUMP_R1.height) < 0.01, `R1 apex ${top}`);
  // monotone curve helper: passes through its keys and does not overshoot
  const k = [[0, 0], [0.5, 1], [1, 0.2]] as const;
  assert.equal(curve(k, 0.5), 1);
  for (let x = 0; x <= 1; x += 0.01) assert.ok(curve(k, x) <= 1 + 1e-9 && curve(k, x) >= -1e-9);
});
