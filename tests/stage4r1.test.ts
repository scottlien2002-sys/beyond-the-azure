/**
 * Stage 4-R1 unit tests (pure modules; node): jump state machine and collision, landing, foot-IK hand-over, the
 * three-hit combo (buffer, chaining, auto-draw, exclusions), blade path QA, cape under jumps and attacks, camera
 * occlusion, dynamic resolution, and the stress runs. Browser-side checks live in scripts/e2e-r1.ts.
 * Measured values go to docs/stage4/data/r1_unit_metrics.json when STAGE4_METRICS=1.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Skeleton, SkinnedPoint, type RigJson } from "../src/character/skeleton.ts";
import { Animator, type FitJson } from "../src/character/animator.ts";
import { WeaponMachine } from "../src/character/weapon.ts";
import { CapeSim, CAPE_TIERS, type CapeJson, type Capsule } from "../src/character/cape.ts";
import { CharacterController, FollowCamera, planarFrame, JUMP, JUMP_KINDS, jumpV0, MOVE, CAM, airborne, type WorldQuery, type SoftOccluder, type Box, type Circle } from "../src/character/controller.ts";
import { CombatMachine, ATTACKS, COMBAT, sampleAttack, segSegDist, bladeSweepHits, HitTracker, type AttackId } from "../src/character/combat.ts";
import { DynamicResolution, DYNRES, fitPixelCost, scaledSize, clampScale } from "../src/rendering/dynamicResolution.ts";
import { mPoint, qAngle, qMul, qConj, sub, dot, norm, type V3 } from "../src/character/mathx.ts";

const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const rig = J("public/assets/characters/CHR-001_rig.json") as RigJson;
const fit = J("public/assets/characters/CHR-001_fit.json") as FitJson;
const capeJ = J("public/assets/equipment/EQP-001_Star_Cape.json") as CapeJson;
const skel = new Skeleton(rig);
const MET: Record<string, unknown> = {};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
test.after(() => { if (process.env.STAGE4_METRICS === "1") writeFileSync("docs/stage4/data/r1_unit_metrics.json", JSON.stringify(MET, null, 1)); });

interface WorldOpts { height?: (x: number, z: number) => number; deck?: (x: number, z: number) => number | null; water?: (x: number, z: number) => number; circles?: Circle[]; boxes?: Box[]; soft?: SoftOccluder[]; bound?: number }
const world = (o: WorldOpts = {}): WorldQuery => ({
  height: o.height ?? (() => 0),
  normal: () => [0, 1, 0],
  deck: o.deck ?? (() => null),
  waterDepth: o.water ?? (() => 0),
  circles: (x, z, r) => (o.circles ?? []).filter((c) => Math.hypot(c.x - x, c.z - z) < r + c.r),
  boxes: () => o.boxes ?? [],
  soft: () => o.soft ?? [],
  bound: o.bound ?? 500,
});

/** the same per-frame wiring the game uses (CharacterSystem.frame), without Babylon */
class Sim {
  readonly ctl: CharacterController;
  readonly an = new Animator(skel, fit);
  readonly wm = new WeaponMachine();
  readonly cm = new CombatMachine();
  readonly cape: CapeSim | null;
  private readonly binds: SkinnedPoint[] = [];
  private readonly targets: Float64Array;
  t = 0;
  /** Character Lab: the attack step is not applied (the character stays on the stage) */
  inPlace = false;
  maxSwordStep = 0;
  maxJointStep = 0;
  private lastSword: V3 | null = null;
  private lastHead: V3 | null = null;
  phases: string[] = [];
  attacks: { id: string; at: number }[] = [];
  constructor(w: WorldQuery, withCape = false, drawn = false) {
    this.ctl = new CharacterController(w);
    this.ctl.teleport(0, 0, 0);
    if (drawn) this.wm.reset(true);
    this.cape = withCape ? new CapeSim(capeJ) : null;
    if (withCape) this.binds = capeJ.rest.map((p, i) => new SkinnedPoint(skel, p, capeJ.bindJoints[i]!, capeJ.bindWeights[i]!));
    this.targets = new Float64Array((this.cape?.n ?? 0) * 3);
  }
  step(dt: number, inp: { x?: number; y?: number; run?: boolean; jump?: boolean; attack?: boolean; sword?: boolean } = {}): void {
    const s = this.ctl.s;
    const onGround = s.jump === "Grounded" || s.jump === "Landing" || s.jump === "Recovery";
    if (inp.sword && !this.cm.busy) this.wm.toggle();
    const co = this.cm.update({ dt, attack: !!inp.attack, weapon: this.wm.state, grounded: onGround });
    if (co.wantDraw && this.wm.state === "Sheathed") this.wm.toggle();
    for (const e of this.cm.events) if (e.startsWith("start:")) this.attacks.push({ id: e.slice(6), at: this.t });
    this.ctl.update(dt, { x: inp.x ?? 0, y: inp.y ?? 0, run: !!inp.run, camYaw: 0, jump: !!inp.jump, noJump: this.cm.busy, speedScale: co.speedScale, turnScale: co.turnScale, lunge: this.inPlace ? 0 : co.lunge });
    const wp = this.wm.update(dt);
    const fr = planarFrame(s.x, s.z, s.yaw);
    this.an.update({ dt, speed: s.speed, moveLocal: this.ctl.moveLocal(), turnRate: -s.turnRate, accel: s.accel, weapon: wp, frame: fr, ground: () => ({ h: 0, n: [0, 1, 0] }), jump: { phase: s.jump, t: s.jumpT, vy: s.vy, air: s.air, landSpeed: s.landSpeed, kind: s.jumpKind, v0: s.jumpV0, tti: s.tti, style: this.ctl.style }, combat: co });
    assert.ok(this.an.pose.finite(), `pose finite at t=${this.t.toFixed(2)}`);
    const tw = (p: V3): V3 => { const [a, b] = fr.toWorld(p[0], p[2]); return [a, p[1] + s.y, b]; };
    const sw = tw(mPoint(this.an.sword, [0, 0, 0]));
    if (this.lastSword) this.maxSwordStep = Math.max(this.maxSwordStep, Math.hypot(sw[0] - this.lastSword[0], sw[1] - this.lastSword[1], sw[2] - this.lastSword[2]) / (dt * 60));
    this.lastSword = sw;
    const hd = this.an.pose.pos(this.an.body.head);
    if (this.lastHead) this.maxJointStep = Math.max(this.maxJointStep, Math.hypot(hd[0] - this.lastHead[0], hd[1] - this.lastHead[1], hd[2] - this.lastHead[2]) / (dt * 60));
    this.lastHead = hd;
    if (this.phases[this.phases.length - 1] !== s.jump) this.phases.push(s.jump);
    if (this.cape) {
      this.binds.forEach((b, i) => { const p = tw(b.at(this.an.pose)); this.targets[i * 3] = p[0]; this.targets[i * 3 + 1] = p[1]; this.targets[i * 3 + 2] = p[2]; });
      const caps: Capsule[] = fit.proxies.map((c) => { const j = skel.id(c.joint); return { a: tw(mPoint(this.an.pose.world[j]!, c.a)), b: tw(mPoint(this.an.pose.world[j]!, c.b)), r: c.r, core: true }; });
      if (wp.parent === "hand") caps.push({ a: tw(this.an.state.bladeBase), b: tw(this.an.state.bladeTip), r: 0.035, core: true });
      this.cape.update(dt, this.targets, caps, [0, 0, 0], CAPE_TIERS.high);
    }
    this.t += dt;
  }
  run(seconds: number, f: (t: number) => Parameters<Sim["step"]>[1] = () => ({}), dt = 1 / 60): void {
    const t0 = this.t;
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this.step(dt, f(this.t - t0));
  }
  /** hem centre behind the pelvis, in the character's frame (m): + = behind */
  hemBack(): number {
    const c = this.cape!, s = this.ctl.s;
    const i = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2);
    const m = planarFrame(s.x, s.z, s.yaw).toModel(c.pos[i * 3]!, c.pos[i * 3 + 2]!);
    return -m[1];
  }
  hemY(): number {
    const c = this.cape!;
    const i = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2);
    return c.pos[i * 3 + 1]! - this.ctl.s.y;
  }
}
const once = (at: number, dt = 1 / 60) => (t: number) => Math.abs(t - at) < dt / 2;

// ------------------------------------------------------------------------------------------------- jump
// Stage 4-R2 replaced the R1 jump (one 0.9 m jump for everything, velocity at the end of a crouch): these two tests
// now check the R2 design — the take-off speed only when the push-off ends, a height per kind of jump, the phases
// Rising / Apex / Falling from the vertical speed (tests/stage4r2.test.ts holds the rest of the R2 checks).
test("R-01 Jump State Test: Grounded → JumpStart → Takeoff → Rising → Apex → Falling → Landing → Recovery → Grounded; heights 0.65 / 0.75 / 0.9 m; no air jumps", () => {
  const s = new Sim(world());
  let apex = 0;
  const press = once(0.2), again = (t: number) => t > 0.5 && t < 0.8; // mashing in the air
  for (let i = 0; i < 150; i++) { const t = i / 60; s.step(1 / 60, { jump: press(t) || again(t) }); apex = Math.max(apex, s.ctl.s.y); }
  assert.deepEqual(s.phases, ["Grounded", "JumpStart", "Takeoff", "Rising", "Apex", "Falling", "Landing", "Recovery", "Grounded"]);
  assert.ok(Math.abs(apex - JUMP_KINDS.idle.height) < 0.005, `standing apex ${apex}`);
  assert.equal(s.ctl.s.jumps, 1, "no extra jump from presses in the air");
  assert.equal(JUMP.gravity, 9.81);
  const heights: Record<string, number> = {};
  for (const [kind, stick, runB] of [["walk", 1, false], ["run", 1, true]] as const) {
    const m = new Sim(world());
    m.run(1.2, () => ({ y: stick, run: runB }));
    let top = 0;
    m.run(1.6, (t) => { top = Math.max(top, m.ctl.s.y); return { y: stick, run: runB, jump: once(0.02)(t) }; });
    assert.equal(m.ctl.s.jumpKind, kind);
    assert.ok(Math.abs(top - JUMP_KINDS[kind].height) < 0.005, `${kind} apex ${top}`);
    assert.ok(Math.abs(m.ctl.s.jumpV0 - jumpV0(JUMP_KINDS[kind].height)) < 1e-9);
    heights[kind] = r4(top);
  }
  MET.jump = { apexIdleM: r4(apex), apexWalkM: heights.walk, apexRunM: heights.run, airTimeIdleS: r4((2 * jumpV0(JUMP_KINDS.idle.height)) / JUMP.gravity), profiles: JUMP_KINDS, bufferS: JUMP.buffer, coyoteS: JUMP.coyote };
});

test("R-02 jump buffer (~100 ms) and coyote time (~80 ms)", () => {
  // buffer: pressed 0.08 s before touch-down → jumps again right after the landing; pressed 0.2 s before → does not
  const pr = JUMP_KINDS.idle;
  const air = (2 * jumpV0(pr.height)) / JUMP.gravity;
  for (const [before, expect] of [[0.08, 2], [0.2, 1]] as [number, number][]) {
    const s = new Sim(world());
    const tPress = 0.1 + pr.start + pr.takeoff + air - before;
    s.run(2.2, (t) => ({ jump: once(0.1)(t) || once(tPress)(t) }));
    assert.equal(s.ctl.s.jumps, expect, `press ${before}s before landing`);
  }
  // coyote: walk off the end of a 1 m high deck, press shortly after leaving it
  const deck = (x: number, z: number) => (z < 2 ? 1 : null);
  for (const [late, expect] of [[0.05, 1], [0.2, 0]] as [number, number][]) {
    const s = new Sim(world({ deck }));
    s.ctl.teleport(0, 0, 0);
    let left = -1;
    for (let i = 0; i < 400 && s.ctl.s.jumps === 0; i++) {
      const fell = s.ctl.s.jump === "Falling";
      if (fell && left < 0) left = s.t;
      s.step(1 / 120, { y: 1, jump: left >= 0 && Math.abs(s.t - left - late) < 1 / 240 });
      if (left >= 0 && s.t - left > 0.6) break;
    }
    assert.ok(left > 0, "walked off the deck");
    assert.equal(s.ctl.s.jumps, expect, `press ${late}s after the edge`);
  }
});

test("R-03 Jump Collision Test: walls, rocks, deep water and the map edge cannot be jumped; never ends inside an obstacle", () => {
  const box: Box = { c: [0, 1, 3], h: [4, 1, 0.3], yaw: 0 };
  const rock: Circle = { x: 0, z: 3, r: 0.8, h: 0.5 };
  const cases: [string, WorldOpts, (s: Sim) => boolean][] = [
    ["wall", { boxes: [box] }, (s) => s.ctl.s.z < 3 - 0.3 - MOVE.radius + 0.02],
    ["low rock", { circles: [rock] }, (s) => Math.hypot(s.ctl.s.x, s.ctl.s.z - 3) >= rock.r + MOVE.radius - 0.02],
    ["deep water", { water: (_x, z) => (z > 3 ? 1.2 : 0) }, (s) => s.ctl.s.z <= 3.01],
    ["map edge", { bound: 3 }, (s) => s.ctl.s.z <= 3.001],
  ];
  for (const [name, w, ok] of cases) {
    const s = new Sim(world(w));
    // run at it and jump repeatedly
    s.run(6, (t) => ({ y: 1, run: true, jump: Math.floor(t * 60) % 20 === 0 }));
    assert.ok(s.ctl.s.jumps >= 3, `${name}: jumped`);
    assert.ok(ok(s), `${name}: not passed (z=${s.ctl.s.z.toFixed(2)})`);
    assert.ok(Number.isFinite(s.ctl.s.y) && s.ctl.s.y >= -1e-6, `${name}: on the ground`);
  }
});

test("R-04 Landing Test: lands on ground of a different height, stays grounded, ground test keeps working after the jump", () => {
  const height = (_x: number, z: number) => (z > 1.2 ? 0.45 : z < -1.2 ? -0.5 : 0); // a step up ahead (too high to walk, 0.45 > step-up) and a drop behind
  const s = new Sim(world({ height }));
  s.run(0.3);
  s.run(1.6, (t) => ({ y: 1, run: true, jump: once(0.25)(t) }));
  // the step is a wall for walking but can be landed on from a jump only if the arc clears it; either way: on the ground, finite
  const g = height(s.ctl.s.x, s.ctl.s.z);
  assert.ok(Math.abs(s.ctl.s.y - g) < 0.02 || airborne(s.ctl.s.jump), `on the ground: y ${s.ctl.s.y} ground ${g}`);
  s.run(1.2);
  assert.equal(s.ctl.s.jump, "Grounded");
  assert.ok(Math.abs(s.ctl.s.y - height(s.ctl.s.x, s.ctl.s.z)) < 0.01);
  assert.equal(s.ctl.s.grounded, true);
  // jump down the drop: lands lower, landing speed is higher than for a level jump
  const d = new Sim(world({ height: (_x, z) => (z > 1 ? -0.8 : 0) }));
  d.run(2.5, (t) => ({ y: 1, run: true, jump: once(0.05)(t) }));
  assert.ok(Math.abs(d.ctl.s.y + 0.8) < 0.02, `landed low: ${d.ctl.s.y}`);
  const v0 = jumpV0(JUMP_KINDS.run.height);
  assert.ok(d.ctl.s.landSpeed > v0, `fell further: ${d.ctl.s.landSpeed}`);
  MET.landing = { levelLandSpeed: r4(v0), dropLandSpeed: r4(d.ctl.s.landSpeed) };
});

test("R-05 jump animation and Foot IK Recovery Test: crouch with the feet planted → push-off → moderate tuck → reach → cushion; IK off in the air, back smoothly", () => {
  const s = new Sim(world());
  const b = s.an.body;
  let airW = 0, minAnkle = 1e9, hipAtCrouch = 9, hipRest = 0, landDip = 0, toeBeforeLaunch = 0, kneeAirMid = 9, kneeAirMax = 0;
  const ank = () => Math.min(s.an.pose.pos(b.legs[0].foot)[1], s.an.pose.pos(b.legs[1].foot)[1]);
  const toe = () => Math.min(s.an.pose.pos(b.legs[0].toe)[1], s.an.pose.pos(b.legs[1].toe)[1]);
  s.run(0.3);
  hipRest = s.an.pose.pos(b.hip)[1];
  const rest = ank(), toeRest = toe();
  let kneeBendStart = 0;
  const knee = (i: number) => { const l = b.legs[i]!; const a = sub(s.an.pose.pos(l.thigh), s.an.pose.pos(l.calf)), c = sub(s.an.pose.pos(l.foot), s.an.pose.pos(l.calf)); return Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(c))))); };
  for (let i = 0; i < 130; i++) {
    const t = i / 60;
    s.step(1 / 60, { jump: once(0.05)(t) });
    const st = s.an.state, ph = s.ctl.s.jump;
    if (ph === "JumpStart" || ph === "Takeoff") {
      hipAtCrouch = Math.min(hipAtCrouch, s.an.pose.pos(b.hip)[1]);
      kneeBendStart = Math.max(kneeBendStart, knee(0));
      // the body does not float while it gathers itself: the balls of the feet stay on the ground
      assert.equal(s.ctl.s.y, 0, "no lift before the push-off ends");
      toeBeforeLaunch = Math.max(toeBeforeLaunch, toe() - toeRest);
    }
    if (airborne(ph)) {
      airW = Math.max(airW, st.airWeight);
      kneeAirMax = Math.max(kneeAirMax, knee(0), knee(1));
      if (st.jump.u > 0.3 && st.jump.u < 0.7) kneeAirMid = Math.min(kneeAirMid, knee(0), knee(1));
    }
    if (ph === "Landing" || ph === "Recovery") { landDip = Math.max(landDip, hipRest - s.an.pose.pos(b.hip)[1]); minAnkle = Math.min(minAnkle, ank()); }
  }
  assert.ok(hipRest - hipAtCrouch > 0.08, `anticipation: hip drop ${hipRest - hipAtCrouch}`);
  assert.ok(kneeBendStart > 0.7, `knees bend before take-off (${kneeBendStart} rad)`);
  assert.ok(toeBeforeLaunch < 0.025, `balls of the feet stay down until take-off (${toeBeforeLaunch} m)`);
  // legs bent in the air but not drawn up high (no stiff legs, no knees to the chest)
  assert.ok(kneeAirMid > 0.35, `legs not stiff around the apex (smallest knee bend ${kneeAirMid} rad)`);
  assert.ok(kneeAirMax < 1.35, `no exaggerated tuck (${kneeAirMax} rad)`);
  assert.ok(airW > 0.9, `foot IK off in the air (${airW})`);
  assert.ok(landDip > 0.08, `landing cushion (hip dips ${landDip} m)`);
  assert.ok(minAnkle > rest - 0.01, `feet do not sink through the ground on landing (${minAnkle} vs ${rest})`);
  assert.ok(s.an.state.airWeight < 0.02, "foot IK back on after landing");
  assert.ok(Math.abs(s.an.pose.pos(b.hip)[1] - hipRest) < 0.02, "back to the standing height");
  assert.ok(s.maxJointStep < 0.06, `no pose pop (head moves at most ${s.maxJointStep} m per 1/60 s)`);
  MET.jumpAnim = { hipDropBeforeTakeoffM: r4(hipRest - hipAtCrouch), kneeBendCrouchRad: r4(kneeBendStart), toeLiftBeforeTakeoffM: r4(toeBeforeLaunch), kneeBendApexMinRad: r4(kneeAirMid), kneeBendAirMaxRad: r4(kneeAirMax), landingDipM: r4(landDip), maxHeadStepPerFrameM: r4(s.maxJointStep) };
});

test("R-06 jump with the sword drawn / sheathed, walking and running; limited air control", () => {
  for (const drawn of [false, true]) for (const speed of [0, 0.5, 1]) {
    const s = new Sim(world(), false, drawn);
    s.run(1.2, () => ({ y: speed, run: speed === 1 }));
    const v0 = s.ctl.s.speed;
    // (the whole R2 standing jump — anticipation, push-off, flight, landing, recovery — takes ≈ 1.4 s)
    s.run(1.8, (t) => ({ y: speed, run: speed === 1, jump: once(0.02)(t) }));
    assert.equal(s.ctl.s.jumps, 1, `drawn=${drawn} speed=${speed}`);
    assert.equal(s.ctl.s.jump, "Grounded");
    assert.equal(s.wm.state, drawn ? "Drawn" : "Sheathed");
    if (speed > 0) assert.ok(s.ctl.s.z > v0 * 0.7, "carried forward through the jump");
  }
  // air control: from a standing jump the stick moves the character, but far less than on the ground
  const a = new Sim(world());
  a.run(0.2);
  a.step(1 / 60, { jump: true });
  while (!airborne(a.ctl.s.jump)) a.step(1 / 60);
  const z0 = a.ctl.s.z;
  while (airborne(a.ctl.s.jump)) a.step(1 / 60, { y: 1, run: true });
  const airDist = a.ctl.s.z - z0;
  const g = new Sim(world());
  g.run((2 * jumpV0(JUMP_KINDS.idle.height)) / JUMP.gravity, () => ({ y: 1, run: true }));
  assert.ok(airDist > 0.15 && airDist < g.ctl.s.z * 0.6, `air ${airDist} m vs ground ${g.ctl.s.z} m in the same time`);
  MET.airControl = { airDistanceM: r4(airDist), groundDistanceSameTimeM: r4(g.ctl.s.z) };
});

// ------------------------------------------------------------------------------------------------- attacks
const attackRun = (id: AttackId) => {
  const s = new Sim(world(), false, true);
  s.run(0.3);
  const presses = id === "A1" ? [0] : id === "A2" ? [0, 0.2] : [0, 0.2, 0.7];
  const seen: string[] = [];
  let active = 0, total = 0, started = -1, tipPath = 0, lastTip: V3 | null = null;
  const t0 = s.t;
  for (let i = 0; i < 260; i++) {
    const t = s.t - t0;
    s.step(1 / 60, { attack: presses.some((p) => Math.abs(t - p) < 1 / 120) });
    const c = s.cm;
    if (c.attack === id) {
      if (started < 0) started = t;
      total += 1 / 60;
      if (seen[seen.length - 1] !== c.phase) seen.push(c.phase);
      if (c.out().active) {
        active += 1 / 60;
        const tip = s.an.state.bladeTip;
        if (lastTip) tipPath += Math.hypot(tip[0] - lastTip[0], tip[1] - lastTip[1], tip[2] - lastTip[2]);
        lastTip = tip;
      }
    }
  }
  return { s, seen, active, total, started, tipPath };
};

test("R-07 Attack A1 Test: horizontal cut right → left, 0.55–0.65 s, Windup → Active → Recovery", () => {
  const { s, seen, active, total, tipPath } = attackRun("A1");
  assert.deepEqual(seen, ["Windup", "Active", "Recovery"]);
  assert.ok(ATTACKS.A1.duration >= 0.55 && ATTACKS.A1.duration <= 0.65);
  assert.ok(Math.abs(total - ATTACKS.A1.duration) < 0.035, `played ${total}s`);
  assert.equal(s.cm.phase, "Ready");
  // the tip goes from the character's right (−X) to its left (+X) at a roughly constant height
  const a = sampleAttack("A1", ATTACKS.A1.windupEnd), b = sampleAttack("A1", ATTACKS.A1.activeEnd);
  assert.ok(a.twist < -0.5 && b.twist > 0.5, "hips and shoulders turn through the cut");
  assert.ok(a.tip[0] < -0.5 && b.tip[0] > 0.5 && Math.abs(a.tip[1]) < 0.4 && Math.abs(b.tip[1]) < 0.4, "blade sweeps right → left, near horizontal");
  assert.ok(tipPath > 1.2, `tip travels ${tipPath} m while live`);
  MET.A1 = { durationS: ATTACKS.A1.duration, activeS: r4(active), tipPathM: r4(tipPath), twistFromToRad: [r4(a.twist), r4(b.twist)] };
});

test("R-08 Attack A2 Test: rising diagonal cut, chained from A1 without resetting the pose, 0.60–0.75 s", () => {
  const { s, seen, total, started, tipPath } = attackRun("A2");
  assert.deepEqual(seen, ["ComboTransition", "Windup", "Active", "Recovery"]);
  assert.ok(ATTACKS.A2.duration >= 0.6 && ATTACKS.A2.duration <= 0.75);
  assert.ok(Math.abs(total - ATTACKS.A2.duration) < 0.035);
  // not before A1's hand-over point
  assert.ok(started >= ATTACKS.A1.duration * ATTACKS.A1.cancel - 0.02, `A2 at ${started}s`);
  // the first key of A2 is the pose A1 is in at its hand-over point (no snap back to the guard)
  const end1 = sampleAttack("A1", ATTACKS.A1.cancel), start2 = sampleAttack("A2", 0);
  assert.ok(Math.hypot(...sub(end1.grip, start2.grip)) < 0.03 && Math.abs(end1.twist - start2.twist) < 0.05);
  const lo = sampleAttack("A2", ATTACKS.A2.windupEnd), hi = sampleAttack("A2", ATTACKS.A2.activeEnd);
  assert.ok(hi.grip[1] - lo.grip[1] > 0.5 && lo.grip[0] > 0.1 && hi.grip[0] < -0.1, "from low left to high right");
  assert.ok(lo.pelvis[1] < hi.pelvis[1] - 0.05, "weight rises out of the legs");
  // a teleport from the scabbard to the hand would be ≥ 0.5 m in one frame; the fastest part of a cut is ~0.25
  assert.ok(s.maxSwordStep < 0.3, `sword moves continuously (${s.maxSwordStep} m per 1/60 s)`);
  MET.A2 = { durationS: ATTACKS.A2.duration, startsAtS: r4(started), tipPathM: r4(tipPath), handRiseM: r4(hi.grip[1] - lo.grip[1]) };
});

test("R-09 Attack A3 Test: overhead chop with wind-up, hips drop, full recovery to the guard, 0.85–1.0 s", () => {
  const { s, seen, total, tipPath } = attackRun("A3");
  assert.deepEqual(seen, ["ComboTransition", "Windup", "Active", "Recovery"]);
  assert.ok(ATTACKS.A3.duration >= 0.85 && ATTACKS.A3.duration <= 1.0);
  assert.ok(Math.abs(total - ATTACKS.A3.duration) < 0.035);
  const up = sampleAttack("A3", ATTACKS.A3.windupEnd), down = sampleAttack("A3", ATTACKS.A3.activeEnd);
  assert.ok(up.grip[1] > 0.3 && up.tip[1] > 0.5 && up.twoHand > 0.9, "raised above the head with both hands");
  assert.ok(down.grip[1] < -0.3 && down.tip[2] > 0.8 && down.tip[1] < -0.2, "ends low in front");
  assert.ok(down.pelvis[1] < -0.12 && down.lean > 0.25, "centre of mass drops, body folds forward");
  assert.equal(s.cm.phase, "Ready");
  assert.equal(s.cm.count.combos, 1);
  assert.ok(s.an.state.attackWeight < 0.01, "back in the guard");
  MET.A3 = { durationS: ATTACKS.A3.duration, tipPathM: r4(tipPath), hipDropM: r4(-down.pelvis[1]), leanRad: r4(down.lean) };
});

test("R-10 Combo Buffer Test: one press = A1 only; buffered presses chain at the hand-over point; mashing cannot stack or skip recovery", () => {
  // one press: A1, then the guard
  const one = new Sim(world(), false, true);
  one.run(2, (t) => ({ attack: once(0.1)(t) }));
  assert.deepEqual(one.attacks.map((a) => a.id), ["A1"]);
  // a press early in A1 is kept and used at the hand-over point
  const two = new Sim(world(), false, true);
  two.run(2.5, (t) => ({ attack: once(0.1)(t) || once(0.16)(t) }));
  assert.deepEqual(two.attacks.map((a) => a.id), ["A1", "A2"]);
  assert.ok(two.attacks[1]!.at - two.attacks[0]!.at >= ATTACKS.A1.duration * ATTACKS.A1.cancel - 0.02);
  // mashing: 30 presses per second for 4 s
  const mash = new Sim(world(), false, true);
  mash.run(4, (t) => ({ attack: Math.floor(t * 60) % 2 === 0 }));
  const ids = mash.attacks.map((a) => a.id);
  for (let i = 1; i < mash.attacks.length; i++) {
    const prev = mash.attacks[i - 1]!, gap = mash.attacks[i]!.at - prev.at, d = ATTACKS[prev.id as AttackId];
    assert.ok(gap >= d.duration * d.cancel - 0.02, `${prev.id} → ${ids[i]} after ${gap}s (hand-over at ${d.duration * d.cancel}s)`);
  }
  assert.deepEqual(ids.slice(0, 4), ["A1", "A2", "A3", "A1"]);
  assert.ok(mash.cm.count.dropped > 50, "extra presses are dropped, not queued");
  // A3 has no hand-over: its recovery always plays out
  const a3 = mash.attacks.findIndex((a) => a.id === "A3");
  assert.ok(mash.attacks[a3 + 1]!.at - mash.attacks[a3]!.at >= ATTACKS.A3.duration - 0.02);
  // a press long after the hand-over window starts a new A1, not A2
  const late = new Sim(world(), false, true);
  late.run(3, (t) => ({ attack: once(0.1)(t) || once(1.5)(t) }));
  assert.deepEqual(late.attacks.map((a) => a.id), ["A1", "A1"]);
  MET.combo = { mashedPresses: 120, attacksStartedIn4s: ids.length, dropped: mash.cm.count.dropped, bufferS: COMBAT.buffer, handOver: { A1: ATTACKS.A1.cancel, A2: ATTACKS.A2.cancel } };
});

test("R-11 Auto Draw Attack Test: attack while sheathed plays the whole draw, then A1 — the sword never jumps", () => {
  const s = new Sim(world());
  s.run(0.3);
  s.run(3.2, (t) => ({ attack: once(0.05)(t) }));
  assert.equal(s.attacks.length, 1);
  assert.equal(s.attacks[0]!.id, "A1");
  assert.ok(s.attacks[0]!.at - 0.35 >= 1.2 - 0.03, `A1 only after the 1.2 s draw (started ${s.attacks[0]!.at - 0.35}s after the press)`);
  assert.equal(s.wm.state, "Drawn");
  assert.ok(s.maxSwordStep < 0.3, `sword position continuous: at most ${s.maxSwordStep} m per 1/60 s`);
  // pressing attack while sheathing does nothing
  const sh = new Sim(world(), false, true);
  sh.run(0.2);
  sh.run(2, (t) => ({ sword: once(0)(t), attack: once(0.5)(t) }));
  assert.equal(sh.attacks.length, 0);
  assert.equal(sh.wm.state, "Sheathed");
  MET.autoDraw = { a1StartsAfterPressS: r4(s.attacks[0]!.at - 0.35), maxSwordStepPerFrameM: r4(s.maxSwordStep) };
});

test("R-12 Attack Recovery Test and exclusions: no air attacks, no jump or sheathe mid-attack, limited movement and turning", () => {
  // attack in the air is refused
  const air = new Sim(world(), false, true);
  air.run(1.6, (t) => ({ jump: once(0.1)(t), attack: t > 0.3 && t < 0.8 && Math.floor(t * 60) % 6 === 0 }));
  assert.equal(air.attacks.length, 0);
  assert.ok(air.cm.count.refusedAir > 0);
  // jump and sheathe during an attack are refused
  const busy = new Sim(world(), false, true);
  busy.run(0.75, (t) => ({ attack: once(0.05)(t), jump: t > 0.15 && t < 0.5, sword: once(0.3)(t) }));
  assert.equal(busy.ctl.s.jumps, 0);
  assert.equal(busy.wm.state, "Drawn");
  // movement: no stick travel while winding up / cutting, only the authored step; no instant 180° turn
  const mv = new Sim(world(), false, true);
  mv.run(0.3);
  const yaw0 = mv.ctl.s.yaw;
  let zActive = 0, yawActive = 0;
  mv.run(ATTACKS.A1.duration * ATTACKS.A1.activeEnd + 0.03, (t) => ({ attack: once(0)(t), y: -1, run: true })); // stick pulled straight back
  zActive = mv.ctl.s.z; yawActive = Math.abs(mv.ctl.s.yaw - yaw0);
  mv.run(ATTACKS.A1.duration * (1 - ATTACKS.A1.activeEnd));
  const slide = mv.an.state.slide; // metres a planted foot moved over the ground during the whole attack
  assert.ok(zActive > ATTACKS.A1.lunge * 0.8 && zActive < ATTACKS.A1.lunge * 1.2, `only the step: ${zActive} m (authored ${ATTACKS.A1.lunge})`);
  assert.ok(yawActive < 0.9, `no flip while the blade is live (${yawActive} rad)`);
  // after the attack: back to the guard, then free movement
  mv.run(1.5, () => ({ y: 1 }));
  assert.equal(mv.cm.phase, "Ready");
  assert.ok(mv.ctl.s.speed > 1.4);
  // feet: the stance foot does not slide during the step (leg IK keeps the authored ankle targets, the root carries the step)
  assert.ok(slide < 0.03, `planted feet slid ${slide} m during the attack`);
  MET.attackMove = { a1StepM: r4(zActive), yawChangeWhileAttackingRad: r4(yawActive), plantedFootSlideM: r4(slide) };
});

test("R-13 blade path QA: never through the head or chest, hilt stays in the hand, elbows and wrists inside their range, scabbard fixed", () => {
  const s = new Sim(world(), false, true);
  s.run(0.3);
  const b = s.an.body, arm = b.arms[1];
  const cap = (name: string) => { const c = fit.proxies.find((p) => p.name === name)!; const j = skel.id(c.joint); return { a: mPoint(s.an.pose.world[j]!, c.a), b: mPoint(s.an.pose.world[j]!, c.b), r: c.r }; };
  const hand0 = s.an.pose.rot(arm.hand), fore0 = s.an.pose.rot(arm.fore);
  const restRel = qMul(qConj(fore0), hand0);
  const scab0 = mPoint(s.an.socket("SOCKET_Scabbard"), [0, 0, 0]), hip0 = s.an.pose.pos(b.hip);
  let minHead = 9, minChest = 9, maxHilt = 0, minElbow = 9, maxElbow = 0, maxWrist = 0, maxScab = 0;
  const per: Record<string, { head: number; chest: number }> = {};
  s.run(3.2, (t) => {
    if (s.cm.attack) {
      const base = s.an.state.bladeBase, tip = s.an.state.bladeTip;
      const h = cap("head"), c = cap("upperBack");
      const dh = segSegDist(base, tip, h.a, h.b) - h.r, dc = segSegDist(base, tip, c.a, c.b) - c.r;
      const p = (per[s.cm.attack] ??= { head: 9, chest: 9 });
      p.head = Math.min(p.head, dh); p.chest = Math.min(p.chest, dc);
      minHead = Math.min(minHead, dh); minChest = Math.min(minChest, dc);
      const grip = mPoint(s.an.sword, [0, 0, 0]), sock = mPoint(s.an.socket("SOCKET_Hand_R"), [0, 0, 0]);
      maxHilt = Math.max(maxHilt, Math.hypot(...sub(grip, sock)));
      const u = norm(sub(s.an.pose.pos(arm.upper), s.an.pose.pos(arm.fore))), f = norm(sub(s.an.pose.pos(arm.hand), s.an.pose.pos(arm.fore)));
      const elbow = Math.acos(Math.max(-1, Math.min(1, dot(u, f)))); // π = straight arm
      minElbow = Math.min(minElbow, elbow); maxElbow = Math.max(maxElbow, elbow);
      maxWrist = Math.max(maxWrist, qAngle(qMul(qConj(s.an.pose.rot(arm.fore)), s.an.pose.rot(arm.hand)), restRel));
      const sc = mPoint(s.an.socket("SOCKET_Scabbard"), [0, 0, 0]), hp = s.an.pose.pos(b.hip);
      maxScab = Math.max(maxScab, Math.abs(Math.hypot(...sub(sc, hp)) - Math.hypot(...sub(scab0, hip0))));
    }
    return { attack: once(0)(t) || once(0.2)(t) || once(0.7)(t) };
  });
  assert.deepEqual(s.attacks.map((a) => a.id), ["A1", "A2", "A3"]);
  MET.bladeQA = { clearanceHeadM: r4(minHead), clearanceChestM: r4(minChest), perAttack: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { head: r4(v.head), chest: r4(v.chest) }])), hiltToHandSocketM: r4(maxHilt), elbowAngleRad: [r4(minElbow), r4(maxElbow)], wristFromRestRad: r4(maxWrist), scabbardToHipDriftM: r4(maxScab) };
  assert.ok(minHead > 0, `blade clears the head by ${minHead} m`);
  assert.ok(minChest > 0, `blade clears the chest by ${minChest} m`);
  assert.ok(maxHilt < 1e-6, "hilt on the hand socket");
  assert.ok(minElbow > 0.35, `elbow never folds past its limit (${minElbow} rad between the bones)`);
  assert.ok(maxScab < 1e-6, "scabbard rides on the pelvis");
  assert.ok(maxWrist < 2.1, `wrist stays within ${maxWrist} rad of its guard pose`);
});

test("R-14 hit sweep: catches a thin target between two frames of a fast swing; misses what is out of reach", () => {
  const target = { a: [0, 0, 1] as V3, b: [0, 2, 1] as V3, r: 0.1 };
  // two frames of a blade that jumps across the target
  const f0 = { base: [-0.6, 1, 0.6] as V3, tip: [-1.2, 1, 1.0] as V3 }, f1 = { base: [0.6, 1, 0.6] as V3, tip: [1.2, 1, 1.0] as V3 };
  assert.equal(bladeSweepHits(null, f0, target), false);
  assert.equal(bladeSweepHits(null, f1, target), false);
  assert.equal(bladeSweepHits(f0, f1, target), true, "the sweep between the frames hits");
  assert.equal(bladeSweepHits(f0, f1, { a: [0, 0, 4], b: [0, 2, 4], r: 0.1 }), false);
  // the real swings reach a dummy one sword-length in front (where the Character Lab puts it)
  const s = new Sim(world(), false, true);
  s.run(0.3);
  const dummy = { a: [0, 0.0, 1.15] as V3, b: [0, 1.7, 1.15] as V3, r: 0.15 };
  const hits: Record<string, number> = { A1: 0, A2: 0, A3: 0 };
  let last: { base: V3; tip: V3 } | null = null, hitThis = false;
  s.run(3.2, (t) => {
    const o = s.cm.out();
    const fr = planarFrame(s.ctl.s.x, s.ctl.s.z, s.ctl.s.yaw);
    const tw = (p: V3): V3 => { const [a, c] = fr.toWorld(p[0], p[2]); return [a, p[1], c]; };
    if (o.active && s.cm.attack) {
      const cur = { base: tw(s.an.state.bladeBase), tip: tw(s.an.state.bladeTip) };
      if (!hitThis && bladeSweepHits(last, cur, dummy)) { hits[s.cm.attack]!++; hitThis = true; }
      last = cur;
    } else { last = null; hitThis = false; }
    return { attack: once(0)(t) || once(0.2)(t) || once(0.7)(t) };
  });
  assert.deepEqual(hits, { A1: 1, A2: 1, A3: 1 }, "each cut of the combo hits the dummy once");
  // the game's own tracker, at 60, 30, 20 and 10 frames per second (10 = the 0.1 s step clamp, the worst case)
  const byRate: Record<string, Record<string, number>> = {};
  for (const hz of [60, 30, 20, 10]) {
    const g = new Sim(world(), false, true);
    g.inPlace = true; // as in the Character Lab, where the dummy stands
    g.run(0.3);
    const tr = new HitTracker();
    const h: Record<string, number> = { A1: 0, A2: 0, A3: 0 };
    let t = 0, pressed = 0;
    while (t < 3.4) {
      // one press at the start, then one whenever the next cut can be queued
      const o0 = g.cm.out();
      const want = pressed === 0 || (o0.attack !== null && !o0.queued && pressed < 3 && o0.attack === (["A1", "A2"] as const)[pressed - 1]);
      if (want) pressed++;
      g.step(1 / hz, { attack: want });
      t += 1 / hz;
      const o = g.cm.out();
      const fr = planarFrame(g.ctl.s.x, g.ctl.s.z, g.ctl.s.yaw);
      const tw = (p: V3): V3 => { const [a, c] = fr.toWorld(p[0], p[2]); return [a, p[1] + g.ctl.s.y, c]; };
      const got = tr.update(o, { base: tw(g.an.state.bladeBase), tip: tw(g.an.state.bladeTip) }, dummy, [g.ctl.s.x, g.ctl.s.y + 1.4, g.ctl.s.z]);
      if (got) h[got]!++;
    }
    byRate[`${hz}Hz`] = h;
    assert.deepEqual(h, { A1: 1, A2: 1, A3: 1 }, `one hit per cut at ${hz} frames per second`);
  }
  MET.hitSweep = { perCut: hits, byFrameRate: byRate };
});

// ------------------------------------------------------------------------------------------------- cape
test("R-15 Cape Jump Test: the cloth lags on take-off, lifts while falling, settles after landing; no stretch or NaN", () => {
  const s = new Sim(world(), true);
  s.run(2);
  const restY = s.hemY();
  let minY = 9, maxY = -9;
  s.run(1.6, (t) => { minY = Math.min(minY, s.hemY()); maxY = Math.max(maxY, s.hemY()); return { jump: once(0.05)(t) }; });
  s.run(2);
  const c = s.cape!;
  assert.ok(restY - minY > 0.03, `hem is left behind on the way up (${restY - minY} m lower relative to the body)`);
  assert.ok(maxY - restY > 0.05, `hem floats up while falling (${maxY - restY} m)`);
  assert.ok(Math.abs(s.hemY() - restY) < 0.03, "hangs again after landing");
  assert.ok(c.stats.maxStretch < 1.12 && c.stats.nanResets === 0, `stretch ${c.stats.maxStretch}`);
  MET.capeJump = { hemLagM: r4(restY - minY), hemLiftM: r4(maxY - restY), maxStretch: r4(c.stats.maxStretch), maxPenetrationM: r4(c.stats.maxPenetration), nanResets: c.stats.nanResets };
});

test("R-16 Cape Attack Test: the cloth follows the turn of each cut and the stop; simulation stays on, bounded", () => {
  const s = new Sim(world(), true, true);
  s.run(2);
  const rest = s.hemBack();
  const i = (capeJ.rows - 1) * capeJ.cols + Math.floor(capeJ.cols / 2);
  // excursion of the hem centre in the character's frame (side, height, depth) during each cut
  const per: Record<string, { lo: V3; hi: V3 }> = {};
  s.run(3.4, (t) => {
    if (s.cm.attack) {
      const m = planarFrame(s.ctl.s.x, s.ctl.s.z, s.ctl.s.yaw).toModel(s.cape!.pos[i * 3]!, s.cape!.pos[i * 3 + 2]!);
      const q: V3 = [m[0], s.cape!.pos[i * 3 + 1]! - s.ctl.s.y, m[1]];
      const p = (per[s.cm.attack] ??= { lo: [9, 9, 9], hi: [-9, -9, -9] });
      for (let k = 0; k < 3; k++) { p.lo[k] = Math.min(p.lo[k]!, q[k]!); p.hi[k] = Math.max(p.hi[k]!, q[k]!); }
    }
    return { attack: once(0)(t) || once(0.2)(t) || once(0.7)(t) };
  });
  const c = s.cape!;
  const sway = Object.fromEntries(Object.entries(per).map(([k, v]) => [k, r4(Math.hypot(v.hi[0] - v.lo[0], v.hi[1] - v.lo[1], v.hi[2] - v.lo[2]))]));
  MET.capeAttack = { hemSwayM: sway, maxStretch: r4(c.stats.maxStretch), maxPenetrationM: r4(c.stats.maxPenetration), nanResets: c.stats.nanResets, enabled: c.enabled };
  assert.equal(c.enabled, true, "cape physics is not switched off for the attacks");
  for (const id of ["A1", "A2", "A3"]) assert.ok((sway[id] ?? 0) > 0.04, `${id}: hem moves ${sway[id]} m`);
  assert.ok(c.stats.maxStretch < 1.12 && c.stats.nanResets === 0);
  assert.ok(c.stats.maxPenetration < 0.03, `penetration ${c.stats.maxPenetration}`);
  s.run(2.5);
  assert.ok(Math.abs(s.hemBack() - rest) < 0.08, "settles after the combo");
});

// ------------------------------------------------------------------------------------------------- camera
test("R-17 Camera Obstruction Test: only the soft objects on the line of sight are faded, held briefly, capped; solid ones pull the arm in and it eases back", () => {
  const crown: SoftOccluder = { id: "tree:7", c: [0, 3.2, -2.4], r: 2.2 }; // a crown between the camera (behind, −Z) and the character
  const aside: SoftOccluder = { id: "tree:8", c: [9, 3.2, -2.4], r: 2.2 };
  const banner: SoftOccluder = { id: "mesh:forest:banner:0", c: [0, 1.6, -1.5], h: [0.5, 0.9, 0.05], yaw: 0 };
  const w = world({ soft: [crown, aside, banner] });
  const ctl = new CharacterController(w);
  ctl.teleport(0, 0, 0);
  const cam = new FollowCamera(w);
  cam.snap(ctl.s);
  for (let i = 0; i < 30; i++) cam.update(1 / 60, ctl.s);
  assert.deepEqual(cam.s.fade, ["mesh:forest:banner:0", "tree:7"], "crown and banner on the sight line; the tree to the side is untouched");
  assert.ok(Math.abs(cam.s.dist - CAM.dist) < 0.05, "soft objects do not push the camera");
  // turn the camera so the line of sight is clear: stays faded for the hold time, then solid again
  cam.rotate(Math.PI, 0);
  cam.update(1 / 60, ctl.s);
  assert.ok(cam.s.fade.length === 2, "held (no flicker)");
  for (let i = 0; i < 40; i++) cam.update(1 / 60, ctl.s);
  assert.deepEqual(cam.s.fade, []);
  // many crowns: never more than CAM.softMax at once
  const many = world({ soft: Array.from({ length: 12 }, (_, k) => ({ id: `tree:${k}`, c: [0, 2.2, -0.6 - k * 0.3] as V3, r: 1.5 })) });
  const c2 = new FollowCamera(many);
  c2.snap(ctl.s);
  c2.update(1 / 60, ctl.s);
  assert.equal(c2.s.fade.length, CAM.softMax);
  // spring arm: a wall behind the character pulls the camera in quickly and lets it out slowly
  const wall = world({ boxes: [{ c: [0, 2, -2], h: [3, 2, 0.2], yaw: 0 }] });
  const c3 = new FollowCamera(wall);
  c3.snap(ctl.s);
  for (let i = 0; i < 20; i++) c3.update(1 / 60, ctl.s);
  const pulled = c3.s.dist;
  assert.ok(pulled < 2 && c3.s.hit === "box", `retracted to ${pulled} m`);
  assert.ok(c3.s.pz > -2 + 0.2, "camera stays on the character's side of the wall");
  c3.rotate(Math.PI, 0); // wall no longer behind the camera
  c3.update(1 / 60, ctl.s);
  const justAfter = c3.s.dist;
  for (let i = 0; i < 240; i++) c3.update(1 / 60, ctl.s);
  assert.ok(justAfter < pulled + 0.5 && c3.s.dist > CAM.dist - 0.1, `eases back out (${justAfter} → ${c3.s.dist})`);
  MET.camera = { fadedOnSightLine: 2, softMax: CAM.softMax, holdS: CAM.softHold, retractedToM: r4(pulled), distAfterOneFrameM: r4(justAfter) };
});

// ------------------------------------------------------------------------------------------------- dynamic resolution
test("R-18 Dynamic Resolution Test: steps down under load, up with headroom, hysteresis, no thrash, hitches ignored", () => {
  // a phone model: frame time grows with the pixel count; 34.5 FPS at 100 % (the R1 baseline), fixed part 9 ms
  const base = 1000 / 34.5, fixed = 9;
  const fpsAt = (scale: number) => Math.min(60, 1000 / (fixed + (base - fixed) * scale * scale));
  const run = (seconds: number, fps: (scale: number, t: number) => number, d = new DynamicResolution()) => {
    const changes: { t: number; s: number }[] = [];
    let t = 0;
    while (t < seconds) {
      const dt = 1000 / fps(d.scale, t);
      const r = d.update(dt);
      t += dt / 1000;
      if (r !== null) changes.push({ t, s: r });
    }
    return { d, changes };
  };
  const a = run(60, (s) => fpsAt(s));
  assert.ok(a.d.scale < 1 && (fpsAt(a.d.scale) >= DYNRES.lowFps || a.d.scale === DYNRES.min), `stops at the first scale that reaches 45 FPS, or at the floor (${a.d.scale} → ${fpsAt(a.d.scale).toFixed(1)} FPS)`);
  assert.ok(fpsAt(clampScale(a.d.scale + 0.05)) < DYNRES.lowFps, "does not go lower than needed");
  assert.ok(a.changes.length <= 5, `at most one change per step (${a.changes.length})`);
  for (let i = 1; i < a.changes.length; i++) assert.ok(a.changes[i]!.t - a.changes[i - 1]!.t >= DYNRES.cooldownDown - 0.05, "never faster than the cooldown");
  // headroom: 60 FPS at every scale → climbs back to 100 %, slowly
  const up = new DynamicResolution();
  up.reset(0.75);
  const b = run(60, () => 60, up);
  assert.equal(b.d.scale, 1);
  for (let i = 1; i < b.changes.length; i++) assert.ok(b.changes[i]!.t - b.changes[i - 1]!.t >= DYNRES.cooldownUp - 0.05);
  // the awkward case: 60 FPS up to 85 %, 40 FPS above — must settle, not bounce
  const c = run(300, (s) => (s <= 0.85 ? 60 : 40));
  assert.ok(c.d.scale <= 0.85 + 1e-9 || c.changes.length <= 14);
  assert.ok(c.changes.length <= 14, `settles: ${c.changes.length} changes in 5 minutes`);
  const last60 = c.changes.filter((x) => x.t > 240).length;
  assert.ok(last60 <= 2, `quiet at the end (${last60} changes in the last minute)`);
  // inside the band (45–57 FPS): nothing happens
  const band = run(60, () => 50);
  assert.equal(band.changes.length, 0);
  // hitches and background frames are ignored
  const h = new DynamicResolution();
  for (let i = 0; i < 400; i++) h.update(i % 3 === 0 ? 900 : 16.7);
  assert.equal(h.adjustments, 0);
  // bounds and sizes (100 % = 1748×696, the iPhone baseline)
  assert.equal(clampScale(0.5), 0.75);
  assert.equal(clampScale(1.3), 1);
  assert.deepEqual(scaledSize(1748, 696, 0.9), [1573, 626]);
  assert.deepEqual(scaledSize(1748, 696, 0.85), [1485, 591]);
  assert.deepEqual(scaledSize(1748, 696, 0.8), [1398, 556]);
  assert.deepEqual(scaledSize(1748, 696, 0.75), [1311, 522]);
  const fit = fitPixelCost([1, 0.9, 0.85, 0.8, 0.75].map((s) => ({ megapixels: 1.2166 * s * s, frameMs: fixed + (base - fixed) * s * s })))!;
  assert.ok(Math.abs(fit.fixedMs - fixed) < 0.01 && fit.r2 > 0.999);
  MET.dynRes = { modelBaselineFps: 34.5, settlesAtScale: a.d.scale, changesToSettle: a.changes.length, changesIn5minBorderline: c.changes.length, sizesFor1748x696: { "90": scaledSize(1748, 696, 0.9), "85": scaledSize(1748, 696, 0.85), "80": scaledSize(1748, 696, 0.8), "75": scaledSize(1748, 696, 0.75) } };
});

// ------------------------------------------------------------------------------------------------- stress
test("R-19 stress: 100 jumps, 100 full combos, run+jump, attack+move, draw+sheathe, low FPS, 10 minutes of mixed play", () => {
  // 100 jumps in a row
  const j = new Sim(world(), true);
  let guard = 0;
  while (j.ctl.s.jumps < 100 && guard++ < 60 * 400) j.step(1 / 60, { jump: j.ctl.s.jump === "Grounded" });
  assert.equal(j.ctl.s.jumps, 100);
  j.run(1.6);
  assert.equal(j.ctl.s.jump, "Grounded");
  assert.ok(Math.abs(j.ctl.s.y) < 1e-6 && j.cape!.stats.nanResets === 0 && j.cape!.stats.maxStretch < 1.15);
  // 100 full three-hit combos
  const c = new Sim(world(), true, true);
  guard = 0;
  while (c.cm.count.combos < 100 && guard++ < 60 * 400) c.step(1 / 60, { attack: guard % 9 === 0 });
  assert.equal(c.cm.count.combos, 100);
  assert.ok(c.cm.count.A1 >= 100 && c.cm.count.A2 >= 100 && c.cm.count.A3 === 100);
  assert.ok(c.cape!.stats.nanResets === 0 && c.cape!.stats.maxStretch < 1.15 && c.maxSwordStep < 0.3);
  // run + jump alternating, attack + move alternating, draw + sheathe alternating
  const m = new Sim(world(), true);
  m.run(40, (t) => ({ y: 1, run: Math.floor(t / 2) % 2 === 0, jump: Math.floor(t * 60) % 70 === 0 }));
  assert.ok(m.ctl.s.jumps > 25 && m.ctl.s.z > 60);
  m.run(40, (t) => ({ y: Math.floor(t) % 2 === 0 ? 1 : 0, attack: Math.floor(t * 60) % 45 === 0 }));
  assert.ok(m.cm.count.A1 > 10);
  m.run(40, (t) => ({ sword: Math.floor(t * 60) % 100 === 0 }));
  assert.ok(m.wm.transitions > 10);
  assert.ok(m.cape!.stats.nanResets === 0 && m.cape!.stats.maxStretch < 1.15);
  // low FPS (10 FPS, dt clamp) — everything at once
  const low = new Sim(world(), true, true);
  low.run(60, (t) => ({ y: 1, run: true, jump: Math.floor(t * 10) % 17 === 0, attack: Math.floor(t * 10) % 13 === 0 }), 0.1);
  assert.ok(low.cape!.stats.nanResets === 0 && low.cape!.stats.maxStretch < 1.2);
  assert.ok(low.ctl.s.jumps > 10 && low.cm.count.A1 > 5);
  // 10 minutes of mixed exploration with obstacles (seeded pseudo-random input)
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ex = new Sim(world({ circles: Array.from({ length: 40 }, (_, k) => ({ x: Math.cos(k * 2.4) * (6 + k), z: Math.sin(k * 2.4) * (6 + k), r: 0.6, h: 3 })), boxes: [{ c: [10, 1, 10], h: [3, 1, 2], yaw: 0.4 }], bound: 60 }), true);
  let dir = 0, mode = 0;
  for (let i = 0; i < 60 * 600; i++) {
    if (i % 90 === 0) { dir = rnd() * Math.PI * 2; mode = Math.floor(rnd() * 4); }
    ex.step(1 / 60, { x: Math.sin(dir) * (mode ? 1 : 0), y: Math.cos(dir) * (mode ? 1 : 0), run: mode === 2, jump: rnd() < 0.006, attack: rnd() < 0.01, sword: rnd() < 0.002 });
  }
  assert.ok(Number.isFinite(ex.ctl.s.x + ex.ctl.s.y + ex.ctl.s.z) && Math.abs(ex.ctl.s.x) <= 60 && Math.abs(ex.ctl.s.z) <= 60);
  assert.ok(ex.cape!.stats.nanResets === 0 && ex.cape!.stats.maxStretch < 1.2);
  assert.ok(ex.ctl.travelled > 300, `travelled ${ex.ctl.travelled}`);
  MET.stress = {
    jumps100: { finalY: j.ctl.s.y, capeMaxStretch: r4(j.cape!.stats.maxStretch) },
    combos100: { A1: c.cm.count.A1, A2: c.cm.count.A2, A3: c.cm.count.A3, capeMaxStretch: r4(c.cape!.stats.maxStretch), maxSwordStepPerFrameM: r4(c.maxSwordStep) },
    mixed: { jumps: m.ctl.s.jumps, attacks: m.cm.count.A1 + m.cm.count.A2 + m.cm.count.A3, weaponTransitions: m.wm.transitions, capeMaxStretch: r4(m.cape!.stats.maxStretch) },
    lowFps10: { capeMaxStretch: r4(low.cape!.stats.maxStretch), jumps: low.ctl.s.jumps },
    tenMinutes: { travelledM: Math.round(ex.ctl.travelled), jumps: ex.ctl.s.jumps, attacks: ex.cm.count.A1 + ex.cm.count.A2 + ex.cm.count.A3, capeMaxStretch: r4(ex.cape!.stats.maxStretch), capeMaxPenetrationM: r4(ex.cape!.stats.maxPenetration), nanResets: ex.cape!.stats.nanResets },
  };
});
