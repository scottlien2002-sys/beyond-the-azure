import { test } from "node:test";
import assert from "node:assert/strict";
import { uvRepeats, makeNoise, groundMask, GROUND_ZONES, GROUND_SLOT_IDS } from "../src/lab/groundLayout.ts";

// [程式邏輯測試] Stage 1.4 ground layout, real-world UV scale and procedural masks.

test("GR-L01 UV repeats follow real-world texture size", () => {
  assert.deepEqual(uvRepeats([4, 4], [2, 2]), [2, 2]);
  assert.deepEqual(uvRepeats([12, 6], [3, 1.5]), [4, 4]);
});

test("GR-L02 noise is deterministic, in range and seed-dependent", () => {
  const a = makeNoise(1), b = makeNoise(1), c = makeNoise(2);
  let diff = 0;
  for (let i = 0; i < 200; i++) {
    const x = i * 0.137, y = i * 0.311;
    assert.equal(a(x, y), b(x, y));
    assert.ok(a(x, y) >= 0 && a(x, y) <= 1);
    diff += Math.abs(a(x, y) - c(x, y));
  }
  assert.ok(diff > 1, "different seeds differ");
});

test("GR-L03 masks: soft transitions (many intermediate values), sensible coverage", () => {
  for (const k of ["blend", "pathEdge", "pathWear", "variation", "patches", "grassAroundPath"] as const) {
    const m = groundMask(k, 64, 3);
    const mid = m.filter((v) => v > 0.05 && v < 0.95).length / m.length;
    const mean = m.reduce((t, v) => t + v, 0) / m.length;
    assert.ok(m.every((v) => v >= 0 && v <= 1), k);
    assert.ok(mean > 0.02 && mean < 0.9, `${k} coverage ${mean}`);
    if (k === "blend" || k === "pathEdge") assert.ok(mid > 0.03, `${k} has a soft transition band (${mid})`);
  }
  const path = groundMask("pathEdge", 64), grass = groundMask("grassAroundPath", 64);
  let overlap = 0;
  for (let i = 0; i < path.length; i++) overlap += path[i]! * grass[i]!;
  assert.ok(overlap / path.length < 0.02, "grass does not grow on the path");
});

test("GR-L04 five ground zones and five formal material slots", () => {
  assert.equal(GROUND_ZONES.length, 5);
  assert.deepEqual(Object.values(GROUND_SLOT_IDS), ["GRD-GRASS", "GRD-DIRT", "GRD-ROCK", "GRD-MOSS", "GRD-PATH"]);
});
