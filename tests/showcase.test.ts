import { test } from "node:test";
import assert from "node:assert/strict";
import { SHOWCASE, SHOWCASE_ZONES, SHOWCASE_CAMERAS, PATH_POINTS, PATH_HALF_WIDTH, ROCKS, BUSHES, pathDistance, scatterTufts, showcaseMask, tourAt } from "../src/lab/showcaseLayout.ts";
import { selfTestText, SELF_TEST_PLAN, type SelfTestResult } from "../src/lab/selfTest.ts";

// [程式邏輯測試] Stage 1.6 showcase layout and self-test report formatting.

test("SC-L01 rocks and bushes stay off the path and inside the clearing", () => {
  const half = SHOWCASE.size / 2;
  for (const [x, z, r] of [...ROCKS, ...BUSHES]) {
    assert.ok(Math.abs(x) + r < half && Math.abs(z) + r < half, `inside ${x},${z}`);
    assert.ok(pathDistance(x, z) > PATH_HALF_WIDTH + r * 0.8, `clear of path ${x},${z}`);
  }
  assert.ok(PATH_POINTS.length >= 4);
});

test("SC-L02 tufts are deterministic, avoid path / rocks, and reach the requested count", () => {
  const a = scatterTufts(400, 3), b = scatterTufts(400, 3), c = scatterTufts(400, 4);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.length, 400);
  for (const [x, z] of a) {
    assert.ok(pathDistance(x, z) >= PATH_HALF_WIDTH + 0.6);
    assert.ok(ROCKS.every(([rx, rz, r]) => Math.hypot(x - rx, z - rz) >= r * 1.4));
  }
});

test("SC-L03 masks: stones follow the path centre line, soft edges, verge beside it", () => {
  const n = 256;
  const stones = showcaseMask("stones", n, 9), verge = showcaseMask("verge", n, 7);
  const at = (m: Float32Array, x: number, z: number) => m[Math.floor((z / SHOWCASE.size + 0.5) * n) * n + Math.floor((x / SHOWCASE.size + 0.5) * n)]!;
  // on the path centre the stones are fully covered; 4 m away there are none
  for (const [x, z] of PATH_POINTS.slice(1, -1)) {
    assert.ok(at(stones, x, z) > 0.9, `stones at ${x},${z}`);
  }
  assert.ok(at(stones, 8.6, 2.4) < 0.05, "no stones under the big rock");
  const mid = stones.filter((v) => v > 0.05 && v < 0.95).length;
  assert.ok(mid > 50, "soft edge texels");
  assert.ok(verge.reduce((t, v) => t + v, 0) / verge.length < 0.5, "verge does not cover the clearing");
  for (const k of ["stones", "wear", "verge", "variation", "rockDirt"] as const) assert.ok(showcaseMask(k, 32, 1).every((v) => v >= 0 && v <= 1), k);
});

test("SC-L04 cameras look at the clearing; tour is continuous and closes the loop", () => {
  for (const z of SHOWCASE_ZONES) {
    const c = SHOWCASE_CAMERAS[z.view];
    assert.ok(Math.hypot(c.target[0] - SHOWCASE.x, c.target[2] - SHOWCASE.z) < SHOWCASE.size / 2);
    assert.ok(c.beta > 0.15 && c.beta < Math.PI / 2 - 0.02 && c.r >= 1.5 && c.r <= 60, "inside camera limits");
  }
  const a = tourAt(0), b = tourAt(1);
  assert.ok(Math.abs(a.radius - b.radius) < 1e-9 && Math.abs(a.beta - b.beta) < 1e-9);
  for (let i = 0; i < 100; i++) {
    const p = tourAt(i / 100), q = tourAt((i + 1) / 100);
    const da = Math.abs(((q.alpha - p.alpha + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
    assert.ok(Math.abs(p.radius - q.radius) < 1 && da < 0.1, "no jumps (alpha modulo 2π)");
    assert.ok(p.beta > 0.15 && p.beta < Math.PI / 2 - 0.02 && p.radius >= 1.5 && p.radius <= 60);
  }
});

test("ST-L01 self-test plan: full mode covers the Stage 1.6 stress counts; text report is complete", () => {
  assert.equal(SELF_TEST_PLAN.full.switches, 20);
  assert.equal(SELF_TEST_PLAN.full.contextLoss, 10);
  assert.ok(SELF_TEST_PLAN.long.longMin >= 10);
  // Stage 2: forest route modes (~5 min quick, ~15 min long)
  assert.ok(SELF_TEST_PLAN.forest.longMin === 0 && SELF_TEST_PLAN.forestLong.longMin >= 10);
  const r: SelfTestResult = {
    version: "v", mode: "full", startedAt: new Date(0).toISOString(), durationSec: 1,
    device: { userAgent: "ua", dpr: 3, screen: "844×390", gpu: "Apple GPU" },
    samples: [{ label: "tier:medium", seconds: 12, frames: 700, avgFps: 58.3, onePercentLowFps: 41.2, maxFrameMs: 40, drawCalls: 60, activeMeshes: 30, gpuMB: 50, renderSize: "1688×780" }, { label: "route:fDense", seconds: 6, frames: 300, avgFps: 50, onePercentLowFps: 33, maxFrameMs: 40, drawCalls: 90, activeMeshes: 40, triangles: 84000, gpuMB: 88, renderSize: "1688×780", extra: "ASTC／樹 115（LOD 11/35/69）" }],
    steps: [{ id: "ctx", label: "Context Lost", ok: true, detail: "10/10", ms: 1 }],
    totals: { jsErrors: 0, rejections: 0, nonFinite: 0, naturalLost: 0, testLost: 10, testRecovered: 10, unrecovered: 0 },
    lifecycle: { engineInits: 1, sceneInits: 1, renderLoops: 1 },
    memory: { startMB: 50, endMB: 50, peakMB: 55, textureEntriesStart: 30, textureEntriesEnd: 30 },
    verdict: { ok: true, failed: [], note: "n" },
    performance: [{ tier: "tier:medium", avgFps: 58.3, onePercentLowFps: 41.2, ok: true }],
  };
  const t = selfTestText(r);
  for (const s of ["58.3 FPS", "1% Low 41.2", "Context Lost", "Engine 1", "工程結果：PASS", "tier:medium 達標", "route:fDense: 50.0 FPS", "84k tris", "LOD 11/35/69"]) assert.ok(t.includes(s), s);
});
