/**
 * Stage 4-R3 unit tests (pure modules; node): the reworked three-step attack — trunk turn that really happens, head
 * on the target, arm that extends without locking, wrist and forearm inside their range, blade on the authored
 * path, timing (wind-up → load → strike → follow-through), no orientation pops, feet that stay put on the ground and
 * step one at a time, clearance from body / scabbard / cape, hand-over between attacks, low frame rates.
 * Evidence class: 程式邏輯 (60 Hz simulation of the game's own controller + combat + animator + cape; no browser,
 * no iPhone). Measured values go to docs/stage4/data/r3_unit_metrics.json when STAGE4_METRICS=1.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { traceCombo, summarize, type ARow } from "../scripts/stage4r3-attack-trace.ts";
import { lowFpsTrials } from "../scripts/stage4r3-hit-lowfps.ts";
import { ATTACKS, ATTACK_KEYS, attackWarp, sampleAttack, type AttackId } from "../src/character/combat.ts";
import { ATTACK_ARM, ATTACK_TRUNK } from "../src/character/animator.ts";

const MET: Record<string, unknown> = {};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
test.after(() => { if (process.env.STAGE4_METRICS === "1") writeFileSync("docs/stage4/data/r3_unit_metrics.json", JSON.stringify(MET, null, 1)); });

const IDS: AttackId[] = ["A1", "A2", "A3"];
const DEG = 180 / Math.PI;
const stand = traceCombo();
const S = summarize(stand.rows) as Record<AttackId, Record<string, number>>;
const full = (id: AttackId): ARow[] => stand.rows.filter((r) => r.atk === id && r.w > 0.99);
MET.standing = Object.fromEntries(IDS.map((id) => [id, Object.fromEntries(Object.entries(S[id]).map(([k, v]) => [k, typeof v === "number" ? r3(v) : v]))]));

test("R3-01 trunk: the chest really turns and leans as far as the keys say (R1: about a quarter)", () => {
  // cumulative shares: the chest ends at the full turn / lean
  assert.deepEqual(ATTACK_TRUNK[ATTACK_TRUNK.length - 1], [1, 1]);
  for (const id of IDS) {
    const s = S[id];
    assert.ok(Math.abs(s.chestTurnDeg! - s.authoredTurnDeg!) <= 0.1 * s.authoredTurnDeg!, `${id}: chest turns ${s.chestTurnDeg}° of ${s.authoredTurnDeg}°`);
    assert.ok(s.pelvisTurnDeg! > 0.25 * s.authoredTurnDeg! && s.pelvisTurnDeg! < 0.5 * s.authoredTurnDeg!, `${id}: pelvis leads with part of the turn (${s.pelvisTurnDeg}°)`);
  }
  assert.ok(S.A3.chestLeanMaxDeg! > 18, `A3 folds forward over the chop (${S.A3.chestLeanMaxDeg}°)`);
});

test("R3-12 cape: the pinned collar is not stretched by the attack (shoulder follow kept small; R1 limit < 1.15)", () => {
  for (const dt of [1 / 60, 0.1]) {
    const t = traceCombo({ dt });
    const ms = Math.max(...t.rows.map((x) => x.capeStretch));
    assert.ok(ms < 1.1, `dt ${dt}: cape stretch ${ms}`);
    (MET.capeStretch ??= {} as Record<string, number>) as Record<string, number>;
    (MET.capeStretch as Record<string, number>)[dt === 0.1 ? "dt100ms" : "dt60Hz"] = r3(ms);
  }
});

test("R3-02 head: follows the chest part of the way, never turns against it", () => {
  for (const id of IDS) {
    const r = full(id);
    for (const x of r) {
      if (Math.abs(x.chestYaw) < 0.05) continue;
      assert.ok(Math.sign(x.headYaw) === Math.sign(x.chestYaw), `${id} u=${x.u.toFixed(2)}: head ${x.headYaw * DEG}° vs chest ${x.chestYaw * DEG}°`);
      assert.ok(Math.abs(x.headYaw) <= 0.45 * Math.abs(x.chestYaw) + 0.02, `${id}: head keeps the eyes forward`);
    }
  }
});

test("R3-03 sword arm: extends into the cut without locking", () => {
  for (const id of IDS) {
    const s = S[id];
    assert.ok(s.elbowMinDeg! >= 22, `${id}: elbow never locks straight (min bend ${s.elbowMinDeg}°; R1: 6°)`);
    assert.ok(s.reachMax! <= ATTACK_ARM.reachMax + 0.005, `${id}: reach ${s.reachMax} of the arm`);
  }
  // at the hit the arm is long (not a bent, stabbing arm)
  for (const id of IDS) {
    const hit = full(id).filter((x) => x.u >= ATTACKS[id].windupEnd && x.u <= ATTACKS[id].activeEnd);
    assert.ok(Math.min(...hit.map((x) => x.elbow)) < 45, `${id}: arm reaches out during the cut (${Math.min(...hit.map((x) => x.elbow))}°)`);
  }
});

test("R3-04 wrist and forearm: bend and roll inside what a wrist can do; the blade still follows the keys", () => {
  for (const id of IDS) {
    const s = S[id];
    assert.ok(s.wristSwingMaxDeg! <= ATTACK_ARM.swingMax * DEG + 0.5, `${id}: wrist bend ${s.wristSwingMaxDeg}° (R1: up to 139°)`);
    assert.ok(s.wristMaxDeg! <= ATTACK_ARM.comboMax * DEG + 0.5, `${id}: hand turned ${s.wristMaxDeg}° from its rest on the forearm`);
    assert.ok(s.bladeErrMaxDeg! <= 12, `${id}: blade within ${s.bladeErrMaxDeg}° of the authored direction`);
  }
});

test("R3-05 timing: slower wind-up, loaded pause, fastest in the live window, follow-through instead of a dead stop", () => {
  for (const id of IDS) {
    const s = S[id], d = ATTACKS[id];
    assert.ok(s.windupToStrikeSpeed! <= 0.55, `${id}: wind-up at ${s.windupToStrikeSpeed} of the strike's speed`);
    assert.ok(s.tipSpeedPeakAtU! >= d.windupEnd && s.tipSpeedPeakAtU! <= d.activeEnd, `${id}: fastest at u=${s.tipSpeedPeakAtU}`);
    assert.ok(s.tipSpeedPeak! <= 50, `${id}: tip peak ${s.tipSpeedPeak} m/s`);
    assert.ok(s.tipSpeedStepMax! <= 16, `${id}: tip speed changes by at most ${s.tipSpeedStepMax} m/s per frame (R1: 33.5)`);
    // the blade is still moving when the live window ends (follow-through), and comes to rest within the recovery
    const r = full(id);
    const atEnd = r.find((x) => x.u >= d.activeEnd)!;
    assert.ok(atEnd.tipSpeed > 3, `${id}: follow-through at the end of the cut (${atEnd.tipSpeed} m/s)`);
  }
  // the speed profile keeps the phase borders where the keys put them (hit window covers the same part of the cut)
  for (const id of IDS) {
    const d = ATTACKS[id];
    for (const u of [0, d.windupEnd, d.activeEnd, 1, ...(d.next ? [d.cancel] : [])]) assert.ok(Math.abs(attackWarp(id, u) - u) < 0.004, `${id}: u=${u} stays pinned`);
    let prev = -1;
    for (let i = 0; i <= 400; i++) { const w = attackWarp(id, i / 400); assert.ok(w >= prev - 1e-9, `${id}: time never runs backwards`); prev = w; }
  }
  MET.timing = Object.fromEntries(IDS.map((id) => [id, { windupToStrike: r3(S[id].windupToStrikeSpeed!), peakMs: r3(S[id].tipSpeedPeak!), peakAtU: r3(S[id].tipSpeedPeakAtU!), maxStepMsPerFrame: r3(S[id].tipSpeedStepMax!) }]));
});

test("R3-06 no pops: the sword's orientation and the forearm roll change smoothly from frame to frame", () => {
  for (const id of IDS) assert.ok(S[id].swordTurnMaxDegPerFrame! <= 35, `${id}: sword turns at most ${S[id].swordTurnMaxDegPerFrame}° per frame (R1: up to 76°)`);
  const r = stand.rows.filter((x) => x.atk);
  let maxRoll = 0;
  for (let i = 1; i < r.length; i++) if (r[i]!.atk === r[i - 1]!.atk) maxRoll = Math.max(maxRoll, Math.abs(r[i]!.useTw - r[i - 1]!.useTw));
  assert.ok(maxRoll <= 20, `forearm roll changes by at most ${maxRoll}° per frame`);
  MET.pops = { swordTurnMaxDegPerFrame: Object.fromEntries(IDS.map((id) => [id, r3(S[id].swordTurnMaxDegPerFrame!)])), forearmRollMaxDegPerFrame: r3(maxRoll) };
});

test("R3-07 feet: a foot on the ground stays put while the body lunges; steps are lifted and one at a time", () => {
  for (const id of IDS) {
    assert.ok(S[id].footSlideMax! <= 0.005, `${id}: foot on the ground moves ${S[id].footSlideMax} m per frame (R1: 0.025)`);
    assert.equal(S[id].bothFeetUpFrames, 0, `${id}: never both feet in the air`);
    assert.ok(S[id].footLagMax! <= 0.12, `${id}: feet stay within ${S[id].footLagMax} m of the authored footwork`);
  }
  const all = Math.max(...stand.rows.map((x) => x.footSlide));
  assert.ok(all <= 0.015, `blend in / out of the attack: at most ${all} m per frame`);
  MET.feet = { slidePerFrameM: Object.fromEntries(IDS.map((id) => [id, r3(S[id].footSlideMax!)])), slideIncludingBlendM: r3(all), lagM: Object.fromEntries(IDS.map((id) => [id, r3(S[id].footLagMax!)])) };
});

test("R3-08 clearance: blade off the body and scabbard, off the cape", () => {
  for (const id of IDS) {
    assert.ok(S[id].bladeClearMin! >= 0.05, `${id}: blade ${S[id].bladeClearMin} m from ${S[id].bladeClearPart} (R1 A2: −0.044 through the scabbard)`);
    assert.ok(S[id].capeClearMin! >= 0.05 && S[id].capeCloseFrames === 0, `${id}: blade ${S[id].capeClearMin} m from the cape (R1 A2: 0.011)`);
  }
  MET.clearance = Object.fromEntries(IDS.map((id) => [id, { bodyM: r3(S[id].bladeClearMin!), part: S[id].bladeClearPart, capeM: r3(S[id].capeClearMin!) }]));
});

test("R3-09 hand-over: each chained attack starts from the pose the previous one is in; ends back in the guard", () => {
  for (const [a, b] of [["A1", "A2"], ["A2", "A3"]] as const) {
    const end = sampleAttack(a, ATTACKS[a].cancel), start = sampleAttack(b, 0);
    assert.ok(Math.hypot(end.grip[0] - start.grip[0], end.grip[1] - start.grip[1], end.grip[2] - start.grip[2]) < 0.01, `${a}→${b} grip`);
    assert.ok(Math.abs(end.twist - start.twist) < 0.02, `${a}→${b} turn`);
  }
  const last = ATTACK_KEYS.A3[ATTACK_KEYS.A3.length - 1]!;
  assert.equal(last.u, 1);
  const tail = stand.rows.filter((x) => !x.atk && x.t > 2.6);
  assert.ok(tail.length > 0 && tail.every((x) => x.footSlide < 1e-3), "back in the guard, standing still");
});

test("R3-10 moving: attacks started walking or running plant the body (no glide) and are not worse than R1", () => {
  const res: Record<string, unknown> = {};
  for (const [name, o] of [["walk", { stick: 1 }], ["run", { stick: 1, run: true }], ["fromSheathed", { sheathed: true, presses: [0.5, 1.3, 1.8], seconds: 3.8 }]] as const) {
    const t = traceCombo(o);
    const a = t.rows.filter((x) => x.atk);
    const slide = Math.max(...a.map((x) => x.footSlide)), over = a.filter((x) => x.footSlide > 0.03).length, both = a.filter((x) => x.footH[0]! > 0.01 && x.footH[1]! > 0.01).length;
    res[name] = { slideMaxM: r3(slide), framesOver3cm: over, bothFeetUpFrames: both, frames: a.length };
    // R1 measured with the same trace (docs/stage4/data/r3_trace_r1_baseline.json): walk 0.134 m / 5 / 20, run 0.144 m / 11 / 30
    const lim = name === "walk" ? { s: 0.134, o: 5, b: 20 } : name === "run" ? { s: 0.144, o: 11, b: 30 } : { s: 0.025, o: 0, b: 0 };
    assert.ok(slide <= lim.s && over <= lim.o && both <= lim.b, `${name}: ${JSON.stringify(res[name])}`);
    if (name === "fromSheathed") assert.deepEqual([...new Set(a.map((x) => x.atk))], ["A1", "A2"], "auto-draw, then A1 and A2");
  }
  MET.moving = res;
});

test("R3-11 low frame rates: the Lab dummy is hit once per cut at 50–100 ms frames (R1: A2 missed 7 / 450)", () => {
  const a = lowFpsTrials(150, 0.05, 0.1, 1), b = lowFpsTrials(150, 0.05, 0.1, 7), c = lowFpsTrials(150, 1 / 60, 0.05, 3);
  for (const m of [a, b, c]) assert.deepEqual(m, { A1: 0, A2: 0, A3: 0 });
  MET.lowFps = { "50-100ms_seed1": a, "50-100ms_seed7": b, "17-50ms_seed3": c, combosEach: 150 };
});
