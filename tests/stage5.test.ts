/**
 * Stage 5 unit tests (pure modules; node): enemies that can be met, fought and beaten for rewards — wolf behaviour
 * (notice, chase, warning, pounce, opening, flanking, leash), hit resolution with the real animated blade, damage /
 * hit stop / knock-back, player health, defeat and return, experience / levels / loot / save, the wolf model, and a
 * simulated player. Evidence class: 程式邏輯. Metrics → docs/stage5/data/s5_unit_metrics.json (STAGE4_METRICS=1).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { BattleSim, BATTLE, ENEMIES, xpToNext, maxHpAt, type BattleInput, type BattleEvent } from "../src/battle/battleCore.ts";
import { buildWolfGeometry, wolfPose, skinWolf, WOLF_PARTS, type WolfAnimInput } from "../src/battle/wolfModel.ts";
import { runBot } from "../scripts/stage5-bot.ts";
import type { CombatOut } from "../src/character/combat.ts";

const MET: Record<string, unknown> = {};
const r2 = (x: number) => Math.round(x * 100) / 100;
test.after(() => { if (process.env.STAGE4_METRICS === "1") { mkdirSync("docs/stage5/data", { recursive: true }); writeFileSync("docs/stage5/data/s5_unit_metrics.json", JSON.stringify(MET, null, 1)); } });

const world = { height: () => 0, waterDepth: () => 0, circles: () => [], bound: 200 };
const idle: CombatOut = { phase: "Ready", attack: null, u: 0, active: false, weight: 0, chain: 0, chainFrom: null, chainFromU: 0, speedScale: 1, turnScale: 1, lunge: 0, lungeDone: 0, stance: 0, stepIn: 0, wantDraw: false, queued: false } as CombatOut;
const inp = (o: Partial<BattleInput> = {}): BattleInput => ({ dt: 1 / 60, px: 0, py: 0, pz: 0, pyaw: 0, pvx: 0, pvz: 0, combat: idle, blade: { base: [0, 1, 0], tip: [0, 1.9, 0] }, active: true, ...o });
const W = ENEMIES.thornWolf;
function run(sim: BattleSim, seconds: number, mk: (t: number) => Partial<BattleInput> = () => ({}), each?: (t: number, ev: BattleEvent[]) => void): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let f = 0; f < seconds * 60; f++) { sim.tickReal(1 / 60); sim.update(inp(mk(f / 60))); const ev = sim.drain(); all.push(...ev); each?.(f / 60, ev); }
  return all;
}

test("S5-01 at rest: a wolf idles and wanders near its home, never notices a player out of sight", () => {
  const sim = new BattleSim(world, 3);
  const e = sim.spawn("thornWolf", 40, 40)!;
  let maxHome = 0; const phases = new Set<string>();
  run(sim, 60, () => ({}), () => { maxHome = Math.max(maxHome, Math.hypot(e.x - e.home[0], e.z - e.home[1])); phases.add(e.phase); });
  assert.ok(phases.has("Wander") && phases.has("Idle") && !phases.has("Chase"), [...phases].join(","));
  assert.ok(maxHome < 6.5, `stays within ${maxHome} m of home`);
});

test("S5-02 attack is readable: notice → chase → warning (≥ 0.5 s, direction frozen at the end) → pounce → opening", () => {
  const sim = new BattleSim(world, 5);
  const e = sim.spawn("thornWolf", 0, 10)!;
  const seq: string[] = []; let teleAt = -1, pounceAt = -1, yawAtFreeze = 0, yawAtPounce = 0;
  run(sim, 8, () => ({}), (t, ev) => {
    if (seq[seq.length - 1] !== e.phase) seq.push(e.phase);
    for (const x of ev) { if (x.type === "telegraph" && teleAt < 0) teleAt = t; if (x.type === "pounce" && pounceAt < 0) { pounceAt = t; yawAtPounce = e.aimYaw; } }
    if (pounceAt < 0 && e.phase === "Telegraph" && e.t <= W.telegraph - 0.18) yawAtFreeze = e.yaw;
  });
  const s = seq.join(">");
  assert.match(s, /Alert>Chase>Telegraph>Pounce>Recover>Circle>Chase/, s);
  assert.ok(pounceAt - teleAt >= 0.5 && pounceAt - teleAt <= 0.8, `warning ${pounceAt - teleAt} s`);
  assert.ok(Math.abs(yawAtPounce - yawAtFreeze) < 1e-6, "direction frozen 0.18 s before the jump");
  assert.ok(W.recover >= 0.7, "opening after the pounce");
  MET.wolf = { warningS: r2(pounceAt - teleAt), freezeBeforeJumpS: 0.18, openingS: W.recover, pounceReachM: r2(W.pounceSpeed * W.pounceTime * 0.8) };
});

test("S5-03 standing still gets hit: damage, brief invulnerability, defeat, return with full health", () => {
  const sim = new BattleSim(world, 9);
  sim.spawn("thornWolf", 0, 8);
  const hits: number[] = []; let died = -1, back = -1;
  run(sim, 60, () => ({}), (t, ev) => { for (const x of ev) { if (x.type === "playerHit") hits.push(t); if (x.type === "playerDeath" && died < 0) died = t; if (x.type === "playerRespawn" && back < 0) back = t; } });
  assert.ok(hits.length >= Math.ceil(BATTLE.baseHp / W.damage), `${hits.length} hits`);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i]! - hits[i - 1]! >= BATTLE.playerInvuln, "no double hits inside the invulnerability");
  assert.ok(died > 0 && back - died >= BATTLE.respawnAfter - 0.02, `died ${died}, back ${back}`);
  assert.equal(sim.player.deaths >= 1, true);
  MET.defeat = { hitsToDefeat: Math.ceil(BATTLE.baseHp / W.damage), firstHitAtS: r2(hits[0]!), defeatedAtS: r2(died), respawnAfterS: r2(back - died) };
});

test("S5-04 the pounce can be dodged by stepping aside during the warning", () => {
  const sim = new BattleSim(world, 11);
  const e = sim.spawn("thornWolf", 0, 8)!;
  let x = 0, taken = 0, pounces = 0;
  run(sim, 20, () => ({ px: x, pvx: 0 }), (_t, ev) => {
    // run sideways (4 m/s, the player's run speed) while a wolf winds up or flies
    if (e.phase === "Telegraph" || e.phase === "Pounce") x += (4 / 60) * (e.x > x ? -1 : 1);
    for (const k of ev) { if (k.type === "playerHit") taken++; if (k.type === "pounce") pounces++; }
  });
  assert.ok(pounces >= 3, `${pounces} pounces`);
  assert.equal(taken, 0, "side-stepping avoids every pounce");
  MET.dodge = { pounces, hitsTaken: taken };
});

test("S5-05 simulated player with the real blade: kills a wolf; one hit per swing; damage table; hit stop; rewards", () => {
  const r = runBot({ seconds: 40, enemies: [["thornWolf", 0, 9]], stopWhenClear: true, seed: 21 });
  assert.equal(r.kills, 1);
  assert.ok(r.clearedAt !== null && r.clearedAt < 20, `time to kill ${r.clearedAt}`);
  const hits = r.events.filter((e): e is Extract<BattleEvent, { type: "hit" }> => e.type === "hit");
  assert.ok(hits.length <= r.swings, `${hits.length} hits from ${r.swings} swings`);
  for (const h of hits) assert.equal(h.damage, Math.round(BATTLE.attackDamage[h.attack] * (h.crit ? BATTLE.critMul : 1)), `${h.attack} ${h.damage}`);
  assert.ok(r.maxHitStop >= BATTLE.hitStop.A1 * 0.9 && r.maxHitStop <= 0.15, `hit stop ${r.maxHitStop}`);
  const d = r.events.find((e) => e.type === "death") as Extract<BattleEvent, { type: "death" }>;
  assert.equal(d.xp, W.xp);
  assert.ok(d.gold >= W.gold[0] && d.gold <= W.gold[1]);
  assert.equal(r.sim.player.gold, d.gold);
  assert.equal(r.nonFinite, 0);
  MET.duel = { timeToKillS: r2(r.clearedAt!), swings: r.swings, hits: hits.length, hitsTaken: r.hitsTaken, damageTaken: r.damageTaken };
});

test("S5-06 hit reactions: light hits stagger and push back, the heavy third cut knocks down, a flying wolf is not interrupted", () => {
  const sim = new BattleSim(world, 2);
  const e = sim.spawn("thornWolf", 0, 1.2)!;
  const swing = (attack: "A1" | "A3", u: number, tipX: number): Partial<BattleInput> => ({ combat: { ...idle, attack, phase: "Active", u, active: true } as CombatOut, blade: { base: [tipX, 0.7, 0.2], tip: [tipX, 0.7, 1.2] } });
  sim.update(inp(swing("A1", 0.4, -0.6))); sim.update(inp(swing("A1", 0.45, 0.6)));
  assert.equal(e.phase, "Stagger"); assert.ok(e.kz > 1, "pushed away");
  const hp1 = e.hp;
  sim.update(inp(swing("A1", 0.5, -0.6)));
  assert.equal(e.hp, hp1, "the same swing does not hit twice");
  sim.update(inp({})); e.x = 0; e.z = 1.2; e.kx = e.kz = 0;
  sim.update(inp(swing("A3", 0.45, -0.6))); sim.update(inp(swing("A3", 0.5, 0.6)));
  assert.equal(e.phase, "Down");
  sim.update(inp({})); e.x = 0; e.z = 1.2; e.kx = e.kz = 0; e.phase = "Pounce"; e.t = 0.1; e.hitPlayer = true;
  sim.update(inp(swing("A1", 0.4, -0.6))); sim.update(inp(swing("A1", 0.45, 0.6)));
  assert.equal(e.phase, "Pounce", "committed attack is not cancelled by a light hit (trade or dodge)");
});

test("S5-07 growth: experience curve, level-up heals and raises health and damage, loot, save round trip", () => {
  assert.ok(xpToNext(1) === 40 && xpToNext(2) > xpToNext(1) && xpToNext(10) < 900, `curve ${xpToNext(1)}, ${xpToNext(2)}, ${xpToNext(10)}`);
  const r = runBot({ seconds: 120, enemies: [["thornWolf", 0, 9], ["thornWolf", 30, 9], ["thornWolf", 60, 9]], stopWhenClear: true, dodge: true, seed: 4 });
  const p = r.sim.player;
  assert.equal(r.kills, 3);
  assert.equal(p.level, 2, "three wolves (66 xp) reach level 2");
  assert.equal(p.maxHp, maxHpAt(2));
  assert.ok(r.sim.damageOf("A1", false) > BATTLE.attackDamage.A1);
  assert.ok(r.events.some((e) => e.type === "levelUp"));
  const save = r.sim.save();
  const again = new BattleSim(world, 1);
  again.load(JSON.parse(JSON.stringify(save)));
  assert.deepEqual({ l: again.player.level, x: again.player.xp, g: again.player.gold, k: again.player.kills, i: again.player.items }, { l: p.level, x: p.xp, g: p.gold, k: p.kills, i: p.items });
  again.load({ v: 1, level: 999, xp: -5, gold: -1, hp: -3, kills: 0, deaths: 0, items: {} });
  assert.ok(again.player.level === BATTLE.maxLevel && again.player.xp === 0 && again.player.hp > 0, "a damaged save is clamped");
  MET.growth = { xpToNext: [1, 2, 3, 5, 10].map((l) => [l, xpToNext(l)]), wolvesToLevel2: Math.ceil(xpToNext(1) / W.xp), hpAtLevel: [1, 2, 5, 10].map((l) => [l, maxHpAt(l)]) };
});

test("S5-08 leash and return: a wolf gives up far from home, walks back and recovers; it respawns only when the player is away", () => {
  const sim = new BattleSim(world, 6);
  const e = sim.spawn("thornWolf", 0, 8)!;
  let z = 0; const ph = new Set<string>();
  // the player runs away along −Z at 5.9 m/s (a little faster than the wolf)
  run(sim, 14, () => ({ pz: z }), () => { z -= 5.9 / 60; ph.add(e.phase); });
  assert.ok(ph.has("Chase") && ph.has("Return"), [...ph].join(","));
  run(sim, 12, () => ({ pz: z }));
  assert.ok(Math.hypot(e.x - e.home[0], e.z - e.home[1]) < 7 && (e.phase === "Idle" || e.phase === "Wander"), `back home (${e.phase})`);
  e.hp = 0; e.phase = "Dead"; e.deadFor = 0;
  run(sim, W.respawn + 2, () => ({ px: e.home[0], pz: e.home[1] + 5 }));
  assert.equal(e.phase, "Dead", "no respawn in the player's face");
  run(sim, 1, () => ({ px: 100, pz: 100 }));
  assert.ok(e.phase !== "Dead" && e.hp === W.hp, "respawns when the player is far");
});

test("S5-09 pack: at most two wolves attack at once; they keep apart; obstacles and water are respected", () => {
  const circles = [{ x: 0, z: 5, r: 1.2 }];
  const sim = new BattleSim({ height: () => 0, waterDepth: (x: number) => (x > 6 ? 1 : 0), circles: () => circles, bound: 200 }, 8);
  for (const [x, z] of [[0, 9], [2, 10], [-2, 10], [1, 12]] as const) sim.spawn("thornWolf", x, z);
  let maxAtk = 0, minGap = 9, inRock = 0, wet = 0;
  run(sim, 40, () => ({}), () => {
    const es = sim.enemies;
    maxAtk = Math.max(maxAtk, es.filter((e) => e.phase === "Telegraph" || e.phase === "Pounce").length);
    for (let i = 0; i < es.length; i++) {
      if (Math.hypot(es[i]!.x, es[i]!.z - 5) < 1.2 + W.radius - 0.02) inRock++;
      if (es[i]!.x > 6.3) wet++;
      for (let j = i + 1; j < es.length; j++) if (es[i]!.phase !== "Pounce" && es[j]!.phase !== "Pounce") minGap = Math.min(minGap, Math.hypot(es[i]!.x - es[j]!.x, es[i]!.z - es[j]!.z));
    }
  });
  assert.ok(maxAtk <= BATTLE.maxAttackers, `${maxAtk} attacking at once`);
  assert.ok(minGap > 0.5, `closest pair ${minGap} m`);
  assert.equal(inRock, 0); assert.equal(wet, 0);
});

test("S5-10 wolf model: budget, finite, stands on the ground, every state poses, parts stay attached", () => {
  const g = buildWolfGeometry();
  assert.ok(g.triangles <= 1500 && g.vertexCount <= 3500, `${g.triangles} triangles, ${g.vertexCount} vertices`);
  const P = new Float32Array(g.vertexCount * 3), N = new Float32Array(g.vertexCount * 3);
  const base: WolfAnimInput = { phase: "Idle", t: 0, dur: 0, travel: 0, speed: 0, time: 1, seed: 0.3, deadFor: 0 };
  const states: Partial<WolfAnimInput>[] = [{}, { phase: "Wander", speed: 1.3, travel: 0.4 }, { phase: "Chase", speed: 5.6, travel: 1.1 }, { phase: "Alert", t: 0.2 }, { phase: "Telegraph", t: 0.5, dur: 0.62 }, { phase: "Pounce", t: 0.2, dur: 0.42 }, { phase: "Recover", t: 0.2, dur: 0.85 }, { phase: "Stagger", t: 0.1, dur: 0.38 }, { phase: "Down", t: 0.5, dur: 1 }, { phase: "Dead", t: 2, deadFor: 2 }];
  const minY: number[] = [];
  for (const s of states) {
    const pose = wolfPose({ ...base, ...s });
    assert.equal(pose.length, WOLF_PARTS.length);
    skinWolf(g, pose, P, N);
    let lo = 9, hi = -9;
    for (let i = 0; i < g.vertexCount; i++) { assert.ok(Number.isFinite(P[i * 3]! + P[i * 3 + 1]! + P[i * 3 + 2]!)); lo = Math.min(lo, P[i * 3 + 1]!); hi = Math.max(hi, P[i * 3 + 1]!); }
    minY.push(lo);
    assert.ok(hi < 2.2 && lo > -0.25, `${s.phase ?? "Idle"}: y ${lo}…${hi}`);
  }
  // standing and walking: the lowest point is the paws, on the ground
  assert.ok(Math.abs(minY[0]!) < 0.05 && Math.abs(minY[1]!) < 0.06, `paws at ${minY[0]}, ${minY[1]}`);
  // gait continuity: a small step in distance moves no vertex far
  const A = new Float32Array(P.length), B = new Float32Array(P.length);
  let maxStep = 0;
  for (let k = 0; k < 120; k++) {
    skinWolf(g, wolfPose({ ...base, phase: "Chase", speed: 5.6, travel: k * 0.093 }), A, N);
    skinWolf(g, wolfPose({ ...base, phase: "Chase", speed: 5.6, travel: (k + 1) * 0.093 }), B, N);
    for (let i = 0; i < A.length; i++) maxStep = Math.max(maxStep, Math.abs(A[i]! - B[i]!));
  }
  assert.ok(maxStep < 0.3, `run cycle moves a vertex at most ${maxStep} m per frame at 60 Hz`);
  MET.wolfModel = { triangles: g.triangles, vertices: g.vertexCount, parts: WOLF_PARTS.length, pawHeightIdleM: r2(minY[0]!), runMaxVertexStepM: r2(maxStep) };
});

test("S5-11 simulated player, 10 minutes against respawning packs: stable, winnable, not trivial", () => {
  const res = [1, 2, 3].map((seed) => runBot({ seconds: 200, enemies: [["thornWolf", 0, 9], ["thornWolf", 3, 11], ["thornWolf", 25, 0], ["thornWolf", 28, 3], ["thornWolf", -25, 5], ["thornWolf", 0, -25]], dodge: seed !== 2, seed }));
  for (const r of res) { assert.equal(r.nonFinite, 0); assert.ok(r.kills >= 4, `kills ${r.kills}`); }
  const tot = res.reduce((a, r) => ({ k: a.k + r.kills, d: a.d + r.deaths, t: a.t + r.hitsTaken, h: a.h + r.hitsDealt, s: a.s + r.swings }), { k: 0, d: 0, t: 0, h: 0, s: 0 });
  assert.ok(tot.t > 0, "the wolves do land hits (not trivial)");
  assert.ok(tot.d <= 3, `deaths ${tot.d} in 10 minutes of bot play`);
  MET.botSession = { minutes: 10, kills: tot.k, deaths: tot.d, hitsTaken: tot.t, hitsDealt: tot.h, swings: tot.s, hitRate: r2(tot.h / tot.s), levels: res.map((r) => r.sim.player.level) };
});
