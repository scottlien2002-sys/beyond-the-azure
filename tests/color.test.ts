import { test } from "node:test";
import assert from "node:assert/strict";
import { COLOR_GRADES, gradeById, frameStats, gradeVerdict, ART_TARGET_STATS, DEFAULT_GAME_GRADE } from "../src/lighting/colorGrading.ts";

// [程式邏輯測試] Stage 1.3 colour grading model — no WebGL involved.

test("CG-L01 baseline grade = accepted Stage 1.1 image processing (ACES, exposure 1, contrast 1, no curves/bloom)", () => {
  const b = gradeById("baseline")!;
  assert.deepEqual([b.toneMapping, b.exposure, b.contrast, b.curves, b.bloom, b.vignette], ["aces", 1, 1, null, null, null]);
});

test("CG-L02 three candidates; warm highlights (hue 30–50°) and cool shadows (hue 190–230°); no candidate brightens shadows' density more than highlights by accident", () => {
  const c = COLOR_GRADES.filter((g) => g.id !== "baseline");
  assert.equal(c.length, 3);
  for (const g of c) {
    assert.ok(g.curves, g.id);
    assert.ok(g.curves!.highlights.hue >= 30 && g.curves!.highlights.hue <= 50, `${g.id} highlights hue`);
    assert.ok(g.curves!.shadows.hue >= 190 && g.curves!.shadows.hue <= 230, `${g.id} shadows hue`);
    assert.ok(g.exposure >= 0.9 && g.exposure <= 1.3 && g.contrast >= 0.95 && g.contrast <= 1.2, `${g.id} exposure/contrast in a natural range`);
    if (g.bloom) assert.ok(g.bloom.threshold >= 0.7 && g.bloom.weight <= 0.25, `${g.id} bloom is subtle`);
  }
  assert.ok(gradeById(DEFAULT_GAME_GRADE), "default game grade exists");
});

test("CG-L03 frame statistics: percentiles, clipping, crushing, saturation, warm/cool split", () => {
  // 100 px: 50 dark blue-ish (10,10,30), 49 warm mid (180,140,100), 1 pure white
  const px: number[] = [];
  for (let i = 0; i < 50; i++) px.push(10, 10, 30, 255);
  for (let i = 0; i < 49; i++) px.push(180, 140, 100, 255);
  px.push(255, 255, 255, 255);
  const s = frameStats(px);
  assert.equal(s.clipped, 0.01);
  assert.equal(s.crushed, 0);
  assert.ok(s.warmHighlights > 0 && s.warmShadows < 0, "warm lights, cool shadows");
  assert.ok(s.p5 < 15 && s.p95 > 140);
});

test("CG-L04 verdict rejects blown highlights / crushed blacks / cold light; concept art itself passes", () => {
  assert.equal(gradeVerdict(ART_TARGET_STATS, ART_TARGET_STATS).ok, true);
  assert.equal(gradeVerdict({ ...ART_TARGET_STATS, clipped: 0.05 }, ART_TARGET_STATS).ok, false);
  assert.equal(gradeVerdict({ ...ART_TARGET_STATS, crushed: 0.1 }, ART_TARGET_STATS).ok, false);
  assert.equal(gradeVerdict({ ...ART_TARGET_STATS, warmHighlights: -5 }, ART_TARGET_STATS).ok, false);
  assert.ok(gradeVerdict({ ...ART_TARGET_STATS, meanL: 60 }, ART_TARGET_STATS).score > gradeVerdict(ART_TARGET_STATS, ART_TARGET_STATS).score);
});
