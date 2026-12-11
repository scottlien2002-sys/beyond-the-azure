import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTerrain, TerrainQuery, MILL_RACE, RACE_HALF } from "../src/world/emeraldTerrain.ts";
import { WaterQuery, DROPS, RAPIDS_END, buildStreamMesh, buildRaceMesh, buildFallMesh, splashPoints, raceLevelAt } from "../src/world/emeraldWater.ts";

// [程式邏輯測試] Stage 3.1 stream / race / waterfall (engine-independent).
const q = new TerrainQuery(buildTerrain());
const w = new WaterQuery(q);
const P = w.p;

test("W-01 water level: above the bed everywhere, never rising downstream, 0.3–1.2 m drops at the lips", () => {
  for (let k = 0; k < P.s.length; k++) {
    assert.ok(Number.isFinite(P.level[k]!) && P.level[k]! - P.bed[k]! >= 0.1, `depth at s=${P.s[k]}`);
    if (k) assert.ok(P.level[k]! <= P.level[k - 1]! + 1e-6, `rises at s=${P.s[k]}`);
  }
  const d = w.drops();
  assert.equal(d.length, DROPS.length);
  for (const x of d) assert.ok(x.height >= 0.3 && x.height <= 1.2, `drop ${x.s}: ${x.height.toFixed(2)} m`);
  // pools are deeper than the rapids
  const mid = P.s.findIndex((s) => s > 60);
  assert.ok(P.level[mid]! - P.bed[mid]! > 0.5);
  assert.ok(P.level[5]! - P.bed[5]! < 0.2 && P.s[5]! < RAPIDS_END);
});

test("W-02 flow direction: along the centre line downstream (north → south), faster in the rapids", () => {
  for (let k = 0; k < P.pts.length - 1; k++) {
    const dx = P.pts[k + 1]![0] - P.pts[k]![0], dz = P.pts[k + 1]![1] - P.pts[k]![1];
    assert.ok(P.tan[k]![0] * dx + P.tan[k]![1] * dz > 0);
  }
  const s = w.waterAt(28.4, -12)!;
  assert.ok(s && s.flow[1] < -0.9, "southward");
  assert.ok(P.speed[3]! > P.speed[80]!);
});

test("W-03 water query: centre wet, banks dry, race wet with eastward flow, NaN-free", () => {
  for (let k = 0; k < P.pts.length; k += 3) {
    const r = w.waterAt(P.pts[k]![0], P.pts[k]![1]);
    assert.ok(r && r.depth > 0.05 && Number.isFinite(r.y + r.depth + r.speed), `centre s=${P.s[k]}`);
  }
  assert.equal(w.waterAt(10, 20), null);
  assert.equal(w.waterAt(40, -30), null);
  const race = w.waterAt(19.5, -3.8)!;
  assert.ok(race && race.body === "race" && race.flow[0] > 0.95 && race.depth > 0.3, JSON.stringify(race));
  assert.ok(Math.abs(race.y - raceLevelAt(7.3)) < 0.05);
});

test("W-04 meshes: finite, upward faces, surface at the water level, overlap into the banks", () => {
  for (const [name, m, up] of [["stream", buildStreamMesh(w), true], ["race", buildRaceMesh(w), true], ["fall", buildFallMesh(w), true]] as const) {
    assert.ok(m.positions.every(Number.isFinite) && m.water.every(Number.isFinite) && m.waterUV.every(Number.isFinite), name);
    assert.equal(m.positions.length / 3, m.water.length / 4);
    for (let i = 0; i < m.indices.length; i += 3) {
      const [a, b, c] = [m.indices[i]!, m.indices[i + 1]!, m.indices[i + 2]!].map((v) => [m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!]);
      // Babylon front face: (p1 − p2) × (p3 − p2)
      const u = [a![0]! - b![0]!, a![1]! - b![1]!, a![2]! - b![2]!], v = [c![0]! - b![0]!, c![1]! - b![1]!, c![2]! - b![2]!];
      const ny = u[2]! * v[0]! - u[0]! * v[2]!;
      if (up) assert.ok(ny >= -1e-9, `${name} triangle ${i / 3} faces down`);
    }
  }
  // the outermost columns sit inside the banks (terrain above the water) for most rows
  const m = buildStreamMesh(w);
  let hidden = 0, rows = 0;
  for (let v = 0; v < m.positions.length / 3; v += 7) {
    rows++;
    const x = m.positions[v * 3]!, y = m.positions[v * 3 + 1]!, z = m.positions[v * 3 + 2]!;
    if (q.heightAt(x, z) > y) hidden++;
  }
  assert.ok(hidden / rows > 0.85, `waterline hidden ${hidden}/${rows}`);
});

test("W-05 bridge, wheel and waterfall clearances", () => {
  const atBridge = w.waterAt(28.2, 4.5)!;
  assert.ok(atBridge, "water under the bridge");
  assert.ok(q.heightAt(22.6, 2.6) - atBridge.y > 0.9, `deck clearance ${(q.heightAt(22.6, 2.6) - atBridge.y).toFixed(2)}`);
  // the bridge cascade (REF-001) is just downstream of the bridge centre line
  const lip = w.drops()[1]!;
  assert.ok(lip.z < 4 && lip.z > -6, `bridge drop at z ${lip.z.toFixed(1)}`);
  const race = w.waterAt(19.5, -3.8)!;
  assert.ok(race.depth >= 0.4 && race.depth <= 0.6);
  const f = buildFallMesh(w);
  const ys = f.positions.filter((_, i) => i % 3 === 1);
  assert.ok(Math.max(...ys) - Math.min(...ys) >= 5, "fall drop ≥ 5 m");
  assert.ok(splashPoints(w).length === DROPS.length + 1);
  assert.ok(MILL_RACE.length >= 4 && RACE_HALF > 0.5);
});
