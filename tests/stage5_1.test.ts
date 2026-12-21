/**
 * Stage 5.1 unit tests (pure; node): dodge step — distance, timing, stamina, buffering; attacks pass through during
 * the window; perfect dodge (last-moment) gives slow motion and a stronger critical next hit; simulated player with
 * the dodge button; the accepted jump / attack code is untouched (covered by the R1–R3 suites).
 * Evidence class: 程式邏輯. Metrics → docs/stage5/data/s5_1_unit_metrics.json (STAGE4_METRICS=1).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { DodgeMachine, DODGE } from "../src/battle/dodge.ts";
import { BattleSim, BATTLE, ENEMIES, type BattleInput } from "../src/battle/battleCore.ts";
import { traceDodge } from "../scripts/stage5-dodge-trace.ts";
import { runBot } from "../scripts/stage5-bot.ts";
import type { CombatOut } from "../src/character/combat.ts";

const MET: Record<string, unknown> = {};
const r2 = (x: number) => Math.round(x * 100) / 100;
test.after(() => { if (process.env.STAGE4_METRICS === "1") { mkdirSync("docs/stage5/data", { recursive: true }); writeFileSync("docs/stage5/data/s5_1_unit_metrics.json", JSON.stringify(MET, null, 1)); } });
const idle = { phase: "Ready", attack: null, u: 0, active: false, weight: 0, chain: 0, chainFrom: null, chainFromU: 0, speedScale: 1, turnScale: 1, lunge: 0, lungeDone: 0, stance: 0, stepIn: 0, wantDraw: false, queued: false } as CombatOut;
const inp = (o: Partial<BattleInput> = {}): BattleInput => ({ dt: 1 / 60, px: 0, py: 0, pz: 0, pyaw: 0, pvx: 0, pvz: 0, combat: idle, blade: { base: [0, 1, 0], tip: [0, 1.9, 0] }, active: true, ...o });
const world = { height: () => 0, waterDepth: () => 0, circles: () => [], bound: 200 };

test("S51-01 dodge machine: covers its distance in 0.4 s, costs stamina, refuses when empty, regenerates, buffers a press", () => {
  const d = new DodgeMachine();
  let dist = 0, frames = 0, inv = 0;
  d.press();
  for (let i = 0; i < 60; i++) { const o = d.update(1 / 60, true, true); if (o.active) { dist += o.speed / 60; frames++; if (o.invulnerable) inv++; } }
  assert.ok(Math.abs(dist - DODGE.dist) < 0.12, `distance ${dist}`);
  assert.ok(Math.abs(frames / 60 - DODGE.dur) < 0.03, `duration ${frames / 60}`);
  assert.ok(Math.abs(inv / 60 - DODGE.invuln) < 0.04, `invulnerable ${inv / 60} s`);
  assert.equal(d.stamina > DODGE.stamina - DODGE.cost - 1e-6, true);
  // three more in a row: the fourth has no stamina left (100 → 70 → 40 → 10)
  const e = new DodgeMachine(); let started = 0;
  for (let k = 0; k < 4; k++) { e.press(); for (let i = 0; i < 26; i++) if (e.update(1 / 60, true, true).started) started++; }
  assert.equal(started, 3); assert.equal(e.refused, 1);
  for (let i = 0; i < 60 * 5; i++) e.update(1 / 60, true, true);
  assert.equal(e.stamina, DODGE.stamina, "full again after a rest");
  // a press during an attack recovery is used as soon as possible (within the buffer), dropped after it
  const b = new DodgeMachine(); b.press();
  for (let i = 0; i < 12; i++) assert.equal(b.update(1 / 60, false, true).active, false);
  assert.equal(b.update(1 / 60, true, true).started, true);
  const c = new DodgeMachine(); c.press();
  for (let i = 0; i < 30; i++) c.update(1 / 60, false, true);
  assert.equal(c.update(1 / 60, true, true).started, false);
  // no stick → back-step, shorter
  const k = new DodgeMachine(); k.press(); let bd = 0, back = false;
  for (let i = 0; i < 60; i++) { const o = k.update(1 / 60, true, false); if (o.active) { bd += o.speed / 60; back = o.back; } }
  assert.ok(back && Math.abs(bd - DODGE.backDist) < 0.12, `back-step ${bd}`);
  MET.dodge = { distanceM: r2(dist), backStepM: r2(bd), durationS: r2(frames / 60), invulnerableS: r2(inv / 60), staminaCost: DODGE.cost, inARow: 3, regenPerS: DODGE.regen };
});

test("S51-02 in the game's controller: the character really travels the distance and ends standing; no NaN", () => {
  for (const back of [false, true]) {
    const r = traceDodge({ back });
    assert.equal(r.nan, false);
    assert.ok(Math.abs(r.distance - (back ? DODGE.backDist : DODGE.dist)) < 0.25, `${back ? "back" : "dash"} ${r.distance} m`);
    const after = r.rows.filter((x) => x.t > 1.4);
    assert.ok(after.every((x) => x.speed < 0.05), "standing still afterwards");
    (MET.controller ??= {} as Record<string, unknown>) as Record<string, unknown>;
    (MET.controller as Record<string, unknown>)[back ? "back" : "dash"] = { distanceM: r2(r.distance), footSlideMaxMPerFrame: r2(r.slideMax) };
  }
});

test("S51-03 attacks pass through during the dodge window; without it the same pounce hits", () => {
  const W = ENEMIES.thornWolf;
  for (const dodge of [false, true]) {
    const sim = new BattleSim(world, 5);
    const e = sim.spawn("thornWolf", 0, 8)!;
    let taken = 0, pounces = 0, done = false;
    for (let f = 0; f < 60 * 6 && pounces < 1 || (pounces === 1 && e.phase === "Pounce"); f++) {
      sim.tickReal(1 / 60); sim.update(inp());
      // the button is pressed when the flying wolf is 2 m away (it arrives well inside the window); the player stays put
      if (dodge && !done && e.phase === "Pounce" && Math.hypot(e.x, e.z) < 2) { done = true; sim.dodgeStarted(0, 0, DODGE.invuln); }
      for (const ev of sim.drain()) { if (ev.type === "playerHit") taken++; if (ev.type === "pounce") pounces++; }
    }
    assert.equal(pounces, 1);
    assert.equal(taken, dodge ? 0 : 1, dodge ? "window open when it arrives: the pounce passes through" : "no dodge: hit");
    assert.ok(W.pounceTime > DODGE.invuln * 0.9, "the window is about as long as the pounce, not much longer");
  }
});

test("S51-04 perfect dodge: only at the last moment; slow motion; next hit critical and stronger; bonus expires", () => {
  const sim = new BattleSim(world, 5);
  const e = sim.spawn("thornWolf", 0, 8)!;
  // early in the warning: an ordinary dodge
  while (e.phase !== "Telegraph") { sim.tickReal(1 / 60); sim.update(inp()); }
  assert.equal(sim.dodgeStarted(0, 0, DODGE.invuln), false);
  assert.equal(sim.player.perfect, 0);
  while ((e.phase as string) !== "Pounce") { sim.tickReal(1 / 60); sim.update(inp()); }
  assert.equal(sim.dodgeStarted(0, 0, DODGE.invuln), true);
  assert.equal(sim.timeScale(), BATTLE.perfectScale);
  assert.ok(sim.drain().some((x) => x.type === "perfectDodge"));
  let slow = 0;
  while (sim.timeScale() !== 1) { sim.tickReal(1 / 60); slow += 1 / 60; }
  assert.ok(Math.abs(slow - BATTLE.perfectSlow) < 0.03, `slow motion ${slow} s`);
  // the next hit
  e.x = 0; e.z = 1.2; e.phase = "Recover"; e.t = 0;
  const swing = (u: number, x: number): Partial<BattleInput> => ({ combat: { ...idle, attack: "A1", phase: "Active", u, active: true } as CombatOut, blade: { base: [x, 0.7, 0.2], tip: [x, 0.7, 1.2] } });
  sim.update(inp(swing(0.4, -0.6))); sim.update(inp(swing(0.45, 0.6)));
  const hit = sim.drain().find((x) => x.type === "hit") as { damage: number; crit: boolean };
  assert.ok(hit.crit && hit.damage === Math.round(Math.round(BATTLE.attackDamage.A1 * BATTLE.critMul) * BATTLE.perfectBonus), `damage ${hit.damage}`);
  assert.equal(sim.player.perfect, 0, "used up");
  sim.player.perfect = BATTLE.perfectReady;
  for (let i = 0; i < 60 * 3; i++) sim.update(inp({ px: 50 }));
  assert.equal(sim.player.perfect, 0, "expires");
  MET.perfect = { windowS: { warningEnd: 0.15, afterLaunch: BATTLE.perfectWindow }, slowMotionS: r2(slow), scale: BATTLE.perfectScale, nextHit: hit.damage, normalHit: BATTLE.attackDamage.A1 };
});

test("S51-05 simulated player using the dodge button against a pack: takes fewer hits than without dodging, still wins", () => {
  const pack: ["thornWolf", number, number][] = [["thornWolf", 0, 9], ["thornWolf", 3, 10], ["thornWolf", -3, 11]];
  const a = runBot({ seconds: 150, enemies: pack, stopWhenClear: true, seed: 3 });
  const b = runBot({ seconds: 150, enemies: pack, dodgeStep: true, stopWhenClear: true, seed: 3 });
  assert.equal(b.nonFinite, 0);
  assert.ok(b.dodges >= 5 && b.perfect >= 1, `${b.dodges} dodges, ${b.perfect} perfect`);
  assert.ok(b.kills === 3, `kills ${b.kills}`);
  assert.ok(b.hitsTaken / Math.max(1, b.pounces) < a.hitsTaken / Math.max(1, a.pounces), `hit by ${b.hitsTaken}/${b.pounces} pounces with the button, ${a.hitsTaken}/${a.pounces} without`);
  MET.bot = { noDodge: { clearedS: a.clearedAt && r2(a.clearedAt), hitsTaken: a.hitsTaken, pounces: a.pounces }, dodgeButton: { clearedS: b.clearedAt && r2(b.clearedAt), hitsTaken: b.hitsTaken, pounces: b.pounces, dodges: b.dodges, perfect: b.perfect } };
});

test("S52-01 packs settle in clearings (B-008): the most open free spot nearby, never close to the player's spawn, with room to fight", () => {
  // crowns everywhere except an open patch around (8, 2); a pond at x < −4; a rock at the wanted point
  const cover = (x: number, z: number): number => Math.min(3, Math.hypot(x - 8, z - 2) * 0.6);
  const sim = new BattleSim({ height: () => 0, waterDepth: (x: number) => (x < -4 ? 1 : 0), circles: () => [{ x: 0, z: 0, r: 1 }], cover, bound: 200 }, 1);
  const c = sim.clearing(0, 0, 14, [20, 2], 9);
  assert.ok(Math.hypot(c[0] - 8, c[1] - 2) < 3.5, `settled at ${c} (open patch at 8, 2)`);
  assert.ok(cover(c[0], c[1]) < cover(0, 4) && sim.free(c[0], c[1], 0.8));
  assert.ok(Math.hypot(c[0] - 20, c[1] - 2) >= 9, "keeps away from the player's spawn");
  // with the spawn right next to the open patch, it settles elsewhere but still dry and free
  const d = sim.clearing(0, 0, 14, [8, 2], 9);
  assert.ok(Math.hypot(d[0] - 8, d[1] - 2) >= 9 && sim.free(d[0], d[1], 0.8) && d[0] >= -4);
  // no cover information: the wanted point itself (moved off the rock)
  const plain = new BattleSim({ height: () => 0, waterDepth: () => 0, circles: () => [], bound: 200 }, 1);
  assert.deepEqual(plain.clearing(5, 5, 14, [100, 100], 9), [5, 5]);
});
