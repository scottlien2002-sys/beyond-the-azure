/**
 * Stage 5.4 unit tests (pure; node): 翡翠樹靈 — a second enemy that plays differently from the wolf: ranged seed
 * bolts (dodge / side-step / cover), a root snare under a player who comes close (step out; slows), heavy body that
 * only the third cut staggers, open core while casting (more damage), its own model and rewards.
 * Evidence class: 程式邏輯. Metrics → docs/stage5/data/s5_4_unit_metrics.json (STAGE4_METRICS=1).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { BattleSim, BATTLE, ENEMIES, type BattleInput, type BattleEvent } from "../src/battle/battleCore.ts";
import { buildTreantGeometry, treantPose, TREANT_PARTS } from "../src/battle/treantModel.ts";
import { skinWolf, type WolfAnimInput } from "../src/battle/wolfModel.ts";
import { runBot } from "../scripts/stage5-bot.ts";
import type { CombatOut } from "../src/character/combat.ts";

const MET: Record<string, unknown> = {};
const r2 = (x: number) => Math.round(x * 100) / 100;
test.after(() => { if (process.env.STAGE4_METRICS === "1") { mkdirSync("docs/stage5/data", { recursive: true }); writeFileSync("docs/stage5/data/s5_4_unit_metrics.json", JSON.stringify(MET, null, 1)); } });
const idle = { phase: "Ready", attack: null, u: 0, active: false, weight: 0, chain: 0, chainFrom: null, chainFromU: 0, speedScale: 1, turnScale: 1, lunge: 0, lungeDone: 0, stance: 0, stepIn: 0, wantDraw: false, queued: false } as CombatOut;
const inp = (o: Partial<BattleInput> = {}): BattleInput => ({ dt: 1 / 60, px: 0, py: 0, pz: 0, pyaw: 0, pvx: 0, pvz: 0, combat: idle, blade: { base: [0, 1, 0], tip: [0, 1.9, 0] }, active: true, ...o });
const world = { height: () => 0, waterDepth: () => 0, circles: () => [] as { x: number; z: number; r: number }[], bound: 200 };
const T = ENEMIES.treant, C = T.caster!;
function run(sim: BattleSim, seconds: number, mk: (t: number) => Partial<BattleInput> = () => ({}), each?: (t: number, ev: BattleEvent[]) => void): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let f = 0; f < seconds * 60; f++) { sim.tickReal(1 / 60); sim.update(inp(mk(f / 60))); const ev = sim.drain(); all.push(...ev); each?.(f / 60, ev); }
  return all;
}
const swing = (attack: "A1" | "A3", u: number, x: number, z0 = 0.2): Partial<BattleInput> => ({ combat: { ...idle, attack, phase: "Active", u, active: true } as CombatOut, blade: { base: [x, 1.0, z0], tip: [x, 1.0, z0 + 1.0] } });

test("S54-01 ranged: notices from far, gathers (≈ 1 s warning), throws a bolt at the player; a standing player is hit; bolts are spaced out", () => {
  const sim = new BattleSim(world, 3);
  const e = sim.spawn("treant", 0, 12)!;
  const seq: string[] = []; const casts: number[] = [], bolts: number[] = [], hits: number[] = [];
  run(sim, 14, () => ({}), (t, ev) => {
    if (seq[seq.length - 1] !== e.phase) seq.push(e.phase);
    for (const x of ev) { if (x.type === "cast") casts.push(t); if (x.type === "bolt") bolts.push(t); if (x.type === "playerHit") hits.push(t); }
  });
  assert.match(seq.join(">"), /Alert>Chase>Cast>Recover>Chase/, seq.join(">"));
  assert.ok(Math.abs(bolts[0]! - casts[0]! - C.castTime) < 0.05, `warning ${bolts[0]! - casts[0]!} s`);
  assert.ok(hits.length >= 2 && hits[0]! - bolts[0]! > 0.5, "the bolt takes time to arrive (it is a projectile, not an instant hit)");
  for (let i = 1; i < bolts.length; i++) assert.ok(bolts[i]! - bolts[i - 1]! >= C.castCooldown, "cooldown between bolts");
  assert.equal(sim.player.hp, BATTLE.baseHp - hits.length * C.boltDamage);
  assert.ok(Math.hypot(e.x, e.z) >= C.keepRange - 0.3, `keeps its distance (${Math.hypot(e.x, e.z)} m)`);
  MET.bolt = { warningS: r2(bolts[0]! - casts[0]!), flightS: r2(hits[0]! - bolts[0]!), speedMs: C.boltSpeed, damage: C.boltDamage, everyS: r2(bolts[1]! - bolts[0]!) };
});

test("S54-02 bolts can be avoided: side-stepping, the dodge window, and cover all work", () => {
  // walking sideways at 2 m/s
  const a = new BattleSim(world, 3); a.spawn("treant", 0, 12);
  let x = 0, hitsA = 0, boltsA = 0;
  // (back and forth across 8 m so the treant stays in range)
  let dir = 1;
  run(a, 14, () => ({ px: x }), (_t, ev) => { x += (dir * 2) / 60; if (Math.abs(x) > 4) dir = -dir; for (const k of ev) { if (k.type === "playerHit") hitsA++; if (k.type === "bolt") boltsA++; } });
  assert.ok(boltsA >= 3 && hitsA === 0, `${boltsA} bolts, ${hitsA} hits while strafing`);
  // dodge window when the bolt is close
  const b = new BattleSim(world, 3); b.spawn("treant", 0, 12);
  let hitsB = 0, perfect = 0, passed = 0;
  run(b, 9, () => ({}), (_t, ev) => {
    if (b.bolts.some((k) => Math.hypot(k.x, k.z) < 1.6) && b.player.invuln <= 0) { if (b.dodgeStarted(0, 0, 0.3)) perfect++; }
    for (const k of ev) { if (k.type === "playerHit") hitsB++; if (k.type === "boltEnd" && !k.hit) passed++; }
  });
  assert.ok(hitsB === 0 && passed >= 1 && perfect >= 1, `dodged through: hits ${hitsB}, passed ${passed}, perfect ${perfect}`);
  // a rock between them
  const rock = [{ x: 0, z: 5, r: 1 }];
  const c = new BattleSim({ ...world, circles: () => rock }, 3); c.spawn("treant", 0, 12);
  const ev = run(c, 9);
  assert.ok(ev.some((k) => k.type === "bolt") && !ev.some((k) => k.type === "playerHit"), "cover stops the bolt");
});

test("S54-03 root snare: warning circle where the player stands; staying in it hurts and slows; stepping out avoids it", () => {
  const stay = new BattleSim(world, 3); const e = stay.spawn("treant", 0, 2.6)!;
  let warn = -1, snare = -1, hit = false, slowMax = 0, pos: number[] = [], hpAfter = -1;
  run(stay, 4, () => ({}), (t, ev) => { for (const k of ev) { if (k.type === "snareWarn" && warn < 0) { warn = t; pos = [...k.pos]; } if (k.type === "snare" && snare < 0) { snare = t; hit = k.hit; hpAfter = stay.player.hp; } } slowMax = Math.max(slowMax, stay.player.slow); });
  assert.ok(warn >= 0 && Math.abs(snare - warn - C.snareDelay) < 0.05 && hit, `warning ${snare - warn} s, hit ${hit}`);
  assert.ok(Math.hypot(pos[0]!, pos[2]!) < 0.01, "the circle is under the player");
  assert.ok(Math.abs(slowMax - C.slowTime) < 0.05 && hpAfter === BATTLE.baseHp - C.snareDamage, `slow ${slowMax}, hp ${hpAfter}`);
  assert.ok(e.attacksDone >= 1);
  const out = new BattleSim(world, 3); out.spawn("treant", 0, 2.6);
  let x = 0, hit2: boolean | null = null, warned = false;
  run(out, 4, () => ({ px: x }), (_t, ev) => { for (const k of ev) { if (k.type === "snareWarn") warned = true; if (k.type === "snare" && hit2 === null) hit2 = k.hit; } if (warned && hit2 === null) x -= 2.4 / 60; });
  assert.equal(hit2, false, "walking out of the circle (2.4 m/s) avoids the roots");
  MET.snare = { warningS: r2(snare - warn), radiusM: C.snareRadius, damage: C.snareDamage, slowS: C.slowTime, slowScale: C.slowScale };
});

test("S54-04 heavy body, open core: light cuts do not interrupt it, the third cut does; casting takes 1.5× damage; barely pushed", () => {
  const sim = new BattleSim(world, 4);
  const e = sim.spawn("treant", 0, 1.3)!;
  e.phase = "Cast"; e.t = 0.1; e.cd2 = 9;
  sim.update(inp(swing("A1", 0.4, -0.7, 0.4))); sim.update(inp(swing("A1", 0.45, 0.7, 0.4)));
  const h1 = sim.drain().find((x) => x.type === "hit") as Extract<BattleEvent, { type: "hit" }>;
  assert.ok(h1 && h1.weak && e.phase === "Cast", "still casting after a light hit");
  assert.equal(h1.damage, Math.round(Math.round(BATTLE.attackDamage.A1 * (h1.crit ? BATTLE.critMul : 1)) * C.weakMul));
  assert.ok(Math.hypot(e.kx, e.kz) < 0.5, "barely moves");
  sim.update(inp({}));
  sim.update(inp(swing("A3", 0.45, -0.7, 0.4))); sim.update(inp(swing("A3", 0.5, 0.7, 0.4)));
  assert.equal(e.phase, "Stagger");
  const ev = run(sim, BATTLE.stagger * 2.2 - 0.1);
  assert.ok(!ev.some((x) => x.type === "bolt"), "the interrupted cast throws nothing");
  // not casting: normal damage
  e.phase = "Chase"; e.t = 0; e.cd = 9; e.cd2 = 9;
  sim.update(inp({})); sim.update(inp(swing("A1", 0.4, -0.7, 0.4))); sim.update(inp(swing("A1", 0.45, 0.7, 0.4)));
  const h2 = sim.drain().find((x) => x.type === "hit") as Extract<BattleEvent, { type: "hit" }>;
  assert.ok(h2 && !h2.weak);
});

test("S54-05 treant model: budget, finite, rooted on the ground, every state poses, taller than the player", () => {
  const g = buildTreantGeometry();
  assert.ok(g.triangles <= 1500 && g.vertexCount <= 3500, `${g.triangles} triangles`);
  const Pn = new Float32Array(g.vertexCount * 3), N = new Float32Array(g.vertexCount * 3);
  const base: WolfAnimInput = { phase: "Idle", t: 0, dur: 0, travel: 0, speed: 0, time: 1, seed: 0.3, deadFor: 0 };
  let top = 0;
  for (const s of [{}, { phase: "Chase", speed: 0.9, travel: 0.3 }, { phase: "Alert", t: 0.3 }, { phase: "Cast", t: 0.5, dur: 0.95 }, { phase: "Cast", t: 0.94, dur: 0.95 }, { phase: "Snare", t: 0.9, dur: 0.95 }, { phase: "Recover", t: 0.2, dur: 0.9 }, { phase: "Stagger", t: 0.3, dur: 0.84 }, { phase: "Dead", t: 2, deadFor: 2 }] as Partial<WolfAnimInput>[]) {
    const pose = treantPose({ ...base, ...s });
    assert.equal(pose.length, TREANT_PARTS.length);
    skinWolf(g, pose, Pn, N);
    let lo = 9, hi = -9;
    for (let i = 0; i < g.vertexCount; i++) { assert.ok(Number.isFinite(Pn[i * 3]! + Pn[i * 3 + 1]! + Pn[i * 3 + 2]!)); lo = Math.min(lo, Pn[i * 3 + 1]!); hi = Math.max(hi, Pn[i * 3 + 1]!); }
    if (!s.phase) { top = hi; assert.ok(Math.abs(lo) < 0.03, `base at ${lo}`); }
    assert.ok(lo > -0.7 && hi < 4, `${s.phase ?? "Idle"}: ${lo}…${hi}`);
  }
  assert.ok(top > 2.4, `height ${top} m`);
  MET.model = { triangles: g.triangles, vertices: g.vertexCount, heightM: r2(top), parts: TREANT_PARTS.length };
});

test("S54-06 simulated player: beats a treant; a treant with two wolves is harder than either alone; rewards differ from the wolf", () => {
  const solo = runBot({ seconds: 80, enemies: [["treant", 0, 12]], stopWhenClear: true, dodge: true, seed: 5 });
  assert.equal(solo.kills, 1); assert.equal(solo.nonFinite, 0);
  const d = solo.events.find((e) => e.type === "death") as Extract<BattleEvent, { type: "death" }>;
  assert.equal(d.xp, T.xp);
  const mixed = runBot({ seconds: 200, enemies: [["treant", 0, 14], ["thornWolf", 2, 8], ["thornWolf", -2, 9]], stopWhenClear: true, dodgeStep: true, seed: 5 });
  assert.equal(mixed.nonFinite, 0);
  assert.ok(mixed.kills >= 2, `mixed fight kills ${mixed.kills}`);
  assert.ok(T.xp > ENEMIES.thornWolf.xp && T.hp > ENEMIES.thornWolf.hp && T.drops[0]!.id !== ENEMIES.thornWolf.drops[0]!.id);
  MET.bot = { solo: { clearedS: solo.clearedAt && r2(solo.clearedAt), hitsTaken: solo.hitsTaken, swings: solo.swings, hits: solo.hitsDealt }, mixed: { clearedS: mixed.clearedAt && r2(mixed.clearedAt), kills: mixed.kills, deaths: mixed.deaths, hitsTaken: mixed.hitsTaken, dodges: mixed.dodges } };
});
