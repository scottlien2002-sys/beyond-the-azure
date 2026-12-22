/**
 * Stage 6 unit tests (pure; node): active skills (energy, cooldowns, timing, damage areas), 荊棘狼王 (guard, chained
 * pounces, slam, howl and called wolves), the effect batch's budget. Evidence class: 程式邏輯.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BattleSim, BATTLE, ENEMIES, JUDGE, NOVA_RADIUS, WAVE, type BattleEvent, type BattleInput } from "../src/battle/battleCore.ts";
import { ENERGY, SKILLS, SKILL_ORDER, SkillMachine, type SkillId } from "../src/battle/skills.ts";
import { FxBatch, FX_MAX_QUADS } from "../src/battle/skillFx.ts";
import { buildWolfGeometry, skinWolf, wolfPose } from "../src/battle/wolfModel.ts";
import { ATTACKS, CombatMachine, type CombatOut } from "../src/character/combat.ts";

const idle = { phase: "Ready", attack: null, u: 0, active: false, weight: 0, chain: 0, chainFrom: null, chainFromU: 0, speedScale: 1, turnScale: 1, lunge: 0, lungeDone: 0, stance: 0, stepIn: 0, wantDraw: false, queued: false } as CombatOut;
const inp = (o: Partial<BattleInput> = {}): BattleInput => ({ dt: 1 / 60, px: 0, py: 0, pz: 0, pyaw: 0, pvx: 0, pvz: 0, combat: idle, blade: { base: [0, 1, 0], tip: [0, 1.9, 0] }, active: true, ...o });
const world = { height: () => 0, waterDepth: () => 0, circles: () => [] as { x: number; z: number; r: number }[], bound: 200 };
function run(sim: BattleSim, seconds: number, o: Partial<BattleInput> = {}, dt = 1 / 60, each?: (t: number) => void): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < seconds; t += dt) { sim.tickReal(dt); sim.update(inp({ ...o, dt })); all.push(...sim.drain()); each?.(t); }
  return all;
}
const hits = (ev: BattleEvent[], s?: SkillId) => ev.filter((e): e is Extract<BattleEvent, { type: "hit" }> => e.type === "hit" && (!s || e.skill === s));

test("S6-01 machine: costs energy, starts its cooldown, refuses without energy or on cooldown, takes effect exactly once at any frame rate", () => {
  for (const dt of [1 / 60, 1 / 30, 0.1]) for (const id of SKILL_ORDER) {
    const m = new SkillMachine(); m.energy = 100; m.press(id);
    let started = 0, cut = 0, released = 0, dist = 0;
    for (let t = 0; t < 2.5; t += dt) { const o = m.update(dt, true, true); if (o.started) started++; if (o.cut) { cut++; assert.equal(o.cut, SKILLS[id].anim); } if (o.released) released++; dist += o.dash * dt; }
    assert.deepEqual([started, cut, released], [1, 1, 1], `${id} at dt ${dt}`);
    assert.ok(Math.abs(dist - SKILLS[id].dashDist) < SKILLS[id].dashDist * 0.13 + 1e-9, `${id}: dashed ${dist} m at dt ${dt}`);
    assert.equal(m.active, null);
    assert.ok(m.cd[id] > 0 && m.energy < 100 - SKILLS[id].cost + ENERGY.regen * 2.7);
  }
  const m = new SkillMachine(); m.energy = 10; m.press("moon"); assert.equal(m.refused?.why, "energy");
  m.energy = 100; m.press("moon"); m.update(1 / 60, true, true); m.press("moon"); assert.equal(m.refused?.why, "cooldown");
});

test("S6-02 machine: a press waits for the sword to be drawn and for a running cut; it is dropped after a moment otherwise", () => {
  const m = new SkillMachine(); m.energy = 100; m.press("moon");
  for (let i = 0; i < 60; i++) assert.equal(m.update(1 / 60, true, false).started, null);
  assert.equal(m.pending, "moon"); assert.equal(m.update(1 / 60, true, true).started, "moon");
  const n = new SkillMachine(); n.energy = 100; n.press("nova");
  for (let i = 0; i < 40; i++) n.update(1 / 60, false, true);
  assert.equal(n.pending, null); assert.ok(n.energy >= 100 && n.cd.nova === 0, "nothing was paid");
});

test("S6-03 cast motions are the accepted cuts: play() starts one, it runs its normal length, the combo can go on from it", () => {
  const c = new CombatMachine(), step = (attack = false) => c.update({ dt: 1 / 60, attack, weapon: "Drawn", grounded: true });
  c.play("A1"); let n = 0; while (step().attack) n++;
  assert.ok(Math.abs(n / 60 - ATTACKS.A1.duration) < 0.05);
  c.play("A1"); for (let i = 0; i < 12; i++) step(); step(true);
  let next = false; for (let i = 0; i < 40; i++) next = next || step().attack === "A2"; assert.ok(next, "A1 → A2");
});

test("S6-04 蒼月斬 pierces a line, hits each enemy once, misses what stands beside it — also at 10 FPS", () => {
  for (const dt of [1 / 60, 0.1]) {
    const s = new BattleSim(world, 5);
    const a = s.spawn("treant", 0, 4)!, b = s.spawn("treant", 0, 9)!, c = s.spawn("treant", 5, 6)!, d = s.spawn("treant", 0, WAVE.range + 5)!;
    s.releaseSkill("moon", 0, 0, 0, 0);
    const h = hits(run(s, 1.5, { active: false }, dt), "moon");
    assert.deepEqual(h.map((x) => x.enemy).sort(), [a.id, b.id].sort(), `dt ${dt}`);
    assert.ok(c.hp === c.def.hp && d.hp === d.def.hp && s.waves.length === 0);
  }
});

test("S6-05 疾風突襲 cuts everything along its path once and protects; 星芒破陣 knocks a whole pack down", () => {
  const s = new BattleSim(world, 5);
  for (const z of [2, 4]) s.spawn("thornWolf", 0.4, z); const far = s.spawn("thornWolf", 4, 3)!;
  s.skillStarted("dash"); assert.ok(s.player.invuln >= 0.4);
  for (let i = 0; i < 6; i++) s.dashSweep(0, i, 0, i + 1, 0);
  assert.equal(hits(s.drain(), "dash").length, 2); assert.equal(far.hp, far.def.hp);
  const n = new BattleSim(world, 6), es = [0, 1, 2, 3, 4].map((i) => n.spawn("thornWolf", Math.sin(i * 1.25) * 2.5, Math.cos(i * 1.25) * 2.5)!), out = n.spawn("thornWolf", 0, -(NOVA_RADIUS + 2))!;
  n.releaseSkill("nova", 0, 0, 0, 0);
  assert.ok(es.every((e) => e.phase === "Down" || e.phase === "Dead")); assert.equal(out.phase, "Idle");
  const r0 = es.map((e) => Math.hypot(e.x, e.z)); run(n, 0.3, { active: false }); es.forEach((e, i) => assert.ok(Math.hypot(e.x, e.z) > r0[i]! + 0.3, "thrown outwards"));
});

test("S6-06 天穹裁決: a rain of blades, then one big one; clears a pack; stops when the player falls", () => {
  const s = new BattleSim(world, 7); const es = [[0, 6], [1.5, 7], [-1.5, 7]].map(([x, z]) => s.spawn("thornWolf", x!, z!)!);
  s.releaseSkill("judge", 0, 0, 0, 0);
  assert.equal(s.strikes.length, JUDGE.count + 1);
  let big = -1; const ev: BattleEvent[] = [];
  for (let t = 0; t < 3; t += 1 / 60) { s.tickReal(1 / 60); s.update(inp({ active: false })); const e = s.drain(); if (e.some((x) => x.type === "strike" && x.big)) big = t; ev.push(...e); }
  assert.equal(ev.filter((e) => e.type === "strike").length, JUDGE.count + 1);
  assert.ok(Math.abs(big - JUDGE.bigAt) < 0.05); assert.ok(es.every((e) => e.phase === "Dead")); assert.equal(s.judgeAt, null);
  const k = new BattleSim(world, 7); k.spawn("thornWolf", 0, 2); k.releaseSkill("judge", 0, 0, 40, 0); k.player.hp = 1;
  run(k, 6); if (k.player.deaths) assert.equal(k.strikes.length, 0);
});

test("S6-07 狼王: not interrupted by hits, guard breaks → down and vulnerable; chained pounces; slam can be jumped or left; howl calls exactly two wolves", () => {
  const s = new BattleSim(world, 11); const K = ENEMIES.thornKing, E = K.elite!; const k = s.spawn("thornKing", 0, 6)!;
  s.player.maxHp = s.player.hp = 1e6;
  const seq: string[] = []; const ev = run(s, 40, {}, 1 / 60, () => { if (seq[seq.length - 1] !== k.phase) seq.push(k.phase); });
  const str = seq.join(">");
  assert.match(str, /Pounce>Recover>Telegraph>Pounce/, str); assert.match(str, /Slam/, str);
  assert.ok(ev.filter((e) => e.type === "slam").length >= 2 && ev.some((e) => e.type === "playerHit" && e.damage === E.slamDamage));
  // guard
  k.phase = "Chase"; k.t = 0; k.guard = 20; s.drain();
  s.releaseSkill("nova", k.x, 0, k.z - 1, 0);
  assert.equal(k.phase, "Down"); assert.ok(s.drain().some((e) => e.type === "guardBreak"));
  s.dashSweep(k.x, k.z - 1, k.x, k.z + 1, 0); assert.ok(hits(s.drain())[0]!.weak, "open: takes more damage");
  run(s, E.breakTime - 0.6, { active: false }); assert.equal(k.phase, "Down");
  // howls
  k.phase = "Chase"; k.hp = K.hp * 0.65; const h = run(s, 12);
  assert.equal(h.filter((e) => e.type === "howl").length, 1); assert.equal(h.filter((e) => e.type === "summon").length, 2);
  assert.equal(s.enemies.filter((e) => e.called).length, 2);
  k.hp = K.hp * 0.35; for (const e of s.enemies) if (e.called) { e.hp = 0; e.phase = "Dead"; }
  run(s, 12); assert.equal(s.enemies.filter((e) => e.called).length, 2, "called wolves are reused, not piled up");
  assert.ok(s.enraged(k));
  // jumping over the slam
  const j = new BattleSim(world, 11); const q = j.spawn("thornKing", 0, 2)!; q.phase = "Slam"; q.t = 0; const hp = j.player.hp; run(j, E.slamDelay + 0.05, { py: 0.6 }); assert.equal(j.player.hp, hp);
});

test("S6-08 the king's poses stay on the ground and finite", () => {
  const g = buildWolfGeometry(), P = new Float32Array(g.vertexCount * 3), N = new Float32Array(g.vertexCount * 3);
  for (const phase of ["Howl", "Slam"] as const) for (let k = 0; k <= 1; k += 0.1) {
    skinWolf(g, wolfPose({ phase, t: k, dur: 1, travel: 0, speed: 0, time: k * 3, seed: 0.4, deadFor: 0 }), P, N);
    let lo = 9; for (let i = 0; i < P.length; i++) { assert.ok(Number.isFinite(P[i]!)); if (i % 3 === 1) lo = Math.min(lo, P[i]!); }
    assert.ok(lo > -0.12 && lo < 0.12, `${phase} ${k.toFixed(1)}: lowest point ${lo.toFixed(2)}`);
  }
});

test("S6-09 effects: everything at once stays inside the one batch, all numbers finite, and it empties itself", () => {
  const s = new BattleSim(world, 3), fx = new FxBatch(() => 0), at = (): [number, number, number] => [0, 0, 0]; let max = 0;
  s.releaseSkill("moon", 0, 0, 0, 0); s.releaseSkill("judge", 0, 0, 0, 0);
  for (const id of SKILL_ORDER) { fx.cast(id, at); fx.skill(id, [0, 0, 0], 0.3); }
  fx.slam([0, 0, 0], 4); fx.howl([0, 0, 0]);
  for (let f = 0; f < 360; f++) {
    s.update(inp({ active: false })); if (f < 18) fx.dashTrail(0, f * 0.3, 0, f * 0.3 + 0.3, 0);
    for (const e of s.drain()) if (e.type === "strike") fx.strike(e.pos, e.r, e.big);
    max = Math.max(max, fx.build(1 / 60, s, [0, 3, -5], [1, 0, 0], [0, 1, 0]));
    for (let i = 0; i < fx.quads * 12; i++) if (!Number.isFinite(fx.pos[i]!)) assert.fail("non-finite position");
  }
  assert.ok(max > 200 && max <= FX_MAX_QUADS, `${max} quads`); assert.equal(fx.busy, false); assert.equal(fx.quads, 0);
  console.log(`# S6-09 max quads ${max}, dropped ${fx.dropped}`);
});
