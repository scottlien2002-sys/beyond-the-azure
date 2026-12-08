import { test } from "node:test";
import assert from "node:assert/strict";
import { Telemetry, buildDiagnosticReport, REPORT_HEADER } from "../src/debug/telemetry.ts";
import { FrameHistogram } from "../src/performance/frameHistogram.ts";
import { PerfSampler } from "../src/performance/perfSampler.ts";

/** Deterministic clock for tests. */
function fakeClock(start = 1000) {
  let t = start;
  return { now: () => t, epoch: () => 1_800_000_000_000 + t, advance: (ms: number) => (t += ms) };
}

function setup() {
  const clock = fakeClock();
  const tel = new Telemetry(clock);
  tel.renderState = () => ({ renderWidth: 1688, renderHeight: 780, activeRenderLoops: 1 });
  tel.pageState = () => ({ visibilityState: "visible", hidden: false, orientation: "landscape", dpr: 3 });
  return { clock, tel };
}

test("T01 one context loss is counted once", () => {
  const { tel } = setup();
  tel.ctx.domLost();
  const t = tel.totals();
  assert.equal(t.naturalLost + t.testLost, 1);
  assert.equal(tel.log.count("contextlost"), 1);
});

test("T02 DOM + Babylon events for the same loss are not double counted", () => {
  const { tel, clock } = setup();
  tel.ctx.domLost();
  tel.ctx.engineLost(); // Babylon observable, diagnostics only
  clock.advance(10);
  tel.ctx.domRestored();
  tel.ctx.engineRestored();
  const t = tel.totals();
  assert.equal(t.naturalLost, 1);
  assert.equal(t.naturalRestored, 1);
  assert.equal(tel.log.count("contextlost"), 1);
  assert.equal(tel.log.count("contextrestored"), 1);
  const ev = tel.lossEvents()[0]!;
  assert.equal(ev.babylonLostSeen, true);
  assert.equal(ev.cause, "Unknown");
});

test("T03 manual vs natural classification (only armed, in-window losses are tests)", () => {
  const { tel, clock } = setup();
  tel.ctx.armTest("HUD 按鈕");
  clock.advance(5);
  const a = tel.ctx.domLost()!;
  clock.advance(100);
  tel.ctx.domRestored();
  tel.ctx.frameRendered();
  assert.equal(a.kind, "test");
  assert.equal(a.trigger?.source, "HUD 按鈕");
  assert.ok(a.trigger && a.trigger.requestId > 0);

  // unarmed loss -> natural
  const b = tel.ctx.domLost()!;
  tel.ctx.domRestored();
  assert.equal(b.kind, "natural");
  assert.equal(b.trigger, null);

  // armed but expired (> 3 s before the loss) -> natural, never assumed to be a test
  tel.ctx.armTest("HUD 按鈕");
  clock.advance(5000);
  const c = tel.ctx.domLost()!;
  assert.equal(c.kind, "natural");
  const t = tel.totals();
  assert.equal(t.testLost, 1);
  assert.equal(t.naturalLost, 2);
  assert.equal(t.expiredTestRequests, 1);
});

test("T04 restore pairs with its loss and records timings", () => {
  const { tel, clock } = setup();
  const ev = tel.ctx.domLost()!;
  clock.advance(1500);
  const r = tel.ctx.domRestored()!;
  assert.equal(r.id, ev.id);
  assert.equal(r.restoreMs, 1500);
  clock.advance(40);
  tel.ctx.frameRendered();
  const t = tel.totals();
  assert.equal(t.unrecovered, 0);
  assert.equal(t.lastRecoveryMs, 1540);
  assert.equal(t.maxRecoveryMs, 1540);
  assert.equal(tel.lossEvents()[0]!.recovered, true);
});

test("T05 duplicate lost/restored callbacks do not add counts", () => {
  const { tel } = setup();
  tel.ctx.domLost();
  tel.ctx.domLost(); // duplicate while open
  tel.ctx.domRestored();
  tel.ctx.domRestored(); // orphan
  tel.ctx.frameRendered();
  tel.ctx.frameRendered(); // no second recovery
  const t = tel.totals();
  assert.equal(t.naturalLost, 1);
  assert.equal(t.naturalRestored, 1);
  assert.equal(t.naturalRecovered, 1);
  assert.equal(t.duplicateLostCallbacks, 1);
  assert.equal(t.orphanRestoreCallbacks, 1);
  assert.equal(t.unrecovered, 0);
});

test("T06 more than 200 events: cumulative totals stay exact", () => {
  const { tel, clock } = setup();
  for (let i = 0; i < 250; i++) {
    if (i % 2) tel.ctx.armTest("automation");
    tel.ctx.domLost();
    clock.advance(1);
    tel.ctx.domRestored();
    tel.ctx.frameRendered();
  }
  const t = tel.totals();
  assert.equal(t.naturalLost, 125);
  assert.equal(t.testLost, 125);
  assert.equal(t.naturalRestored + t.testRestored, 250);
  assert.equal(t.unrecovered, 0);
  assert.equal(tel.log.count("contextlost"), 250);
  assert.ok(tel.log.entries.length <= 200, "ring buffer stays bounded");
  assert.ok(tel.lossEvents().length <= 50, "event log stays bounded");
});

test("T07 JS error total is not limited by the ring buffer", () => {
  const { tel } = setup();
  for (let i = 0; i < 230; i++) tel.log.record("error", `e${i}`);
  assert.equal(tel.totals().jsErrors, 230);
  assert.equal(tel.log.entries.length, 200);
});

test("T08 NaN/Infinity total is not limited by the ring buffer", () => {
  const { tel } = setup();
  for (let i = 0; i < 150; i++) tel.checkFinite("x", NaN);
  for (let i = 0; i < 150; i++) tel.checkFinite("y", Infinity);
  for (let i = 0; i < 10; i++) tel.log.record("unhandledrejection", "r");
  const t = tel.totals();
  assert.equal(t.nonFinite, 300);
  assert.equal(t.rejections, 10);
});

test("T17 frame statistics: avg, 1% Low, P95, P99, max", () => {
  const h = new FrameHistogram();
  for (let i = 0; i < 990; i++) h.add(1000 / 60);
  for (let i = 0; i < 10; i++) h.add(50);
  const s = h.stats();
  assert.equal(s.frames, 1000);
  assert.ok(Math.abs(s.onePercentLowFps - 1000 / 50.05) < 0.05, `1%L ${s.onePercentLowFps}`); // bucket centre 50.05 ms
  assert.ok(Math.abs(s.p95FrameMs - 16.7) < 0.11, `p95 ${s.p95FrameMs}`);
  assert.ok(Math.abs(s.p99FrameMs - 16.7) < 0.11, `p99 ${s.p99FrameMs}`); // rank 990 is still a 16.7 ms frame
  assert.equal(s.maxFrameMs, 50);
  assert.ok(Math.abs(s.sampleSec - (990 / 60 + 0.5)) < 1e-6);
  assert.ok(Math.abs(s.avgFps - 1000 / (s.sampleSec)) < 1e-6);
  // frames ≥ 1000 ms are kept exactly
  const big = new FrameHistogram();
  big.add(2500);
  assert.equal(big.stats().p99FrameMs, 2500);
  assert.equal(big.stats().onePercentLowFps, 0.4);
  assert.equal(h.add(NaN), false);
});

test("T17b stable stats exclude load, warm-up, background and context loss; recovery is separate", () => {
  const p = new PerfSampler({ warmupMs: 1000, recoveryWarmupMs: 500 });
  let t = 0;
  const run = (n: number, dt: number) => {
    for (let i = 0; i < n; i++) p.tick((t += dt));
  };
  run(10, 100); // loading: session only
  assert.equal(p.snapshot().stable.frames, 0);
  p.markLoaded();
  run(10, 100); // 1000 ms warm-up
  assert.equal(p.state, "sampling");
  run(50, 20); // sampled
  p.setBackground(true);
  t += 60_000; // long background gap
  run(3, 20); // frames while hidden are not sampled anywhere
  p.setBackground(false);
  run(11, 20); // first tick re-arms; 10 sampled
  p.contextLost();
  t += 3000;
  p.contextRestored();
  run(26, 20); // first re-arms, 25 × 20 = 500 ms recovery
  assert.equal(p.state, "sampling");
  run(5, 40); // normal foreground hitch frames are NOT excluded
  const s = p.snapshot();
  assert.equal(s.stable.frames, 65);
  assert.equal(s.stable.maxFrameMs, 40);
  assert.equal(s.recovery.frames, 25);
  assert.equal(s.recoveryWindows, 1);
  assert.ok(s.session.maxFrameMs < 1000, "background/context-loss gaps are never recorded as frames");
  assert.equal(s.session.frames, 9 + 10 + 50 + 10 + 25 + 5);
});

test("T18 resetting perf sampling does not touch error / context-loss totals", () => {
  const { tel } = setup();
  tel.ctx.domLost();
  tel.log.record("error", "boom");
  tel.checkFinite("z", NaN);
  const p = new PerfSampler({ warmupMs: 0 });
  p.markLoaded();
  for (let i = 0; i < 20; i++) p.tick(i * 16);
  p.resetSampling();
  assert.equal(p.snapshot().session.frames, 0);
  assert.equal(p.snapshot().resets, 1);
  const t = tel.totals();
  assert.equal(t.naturalLost, 1);
  assert.equal(t.jsErrors, 1);
  assert.equal(t.nonFinite, 1);
});

test("T19 diagnostic report contains summary + parseable JSON", () => {
  const { tel, clock } = setup();
  tel.lifecycle.engineInits = 1;
  tel.lifecycle.sceneInits = 1;
  tel.ctx.armTest("HUD 按鈕");
  tel.ctx.domLost();
  clock.advance(800);
  tel.ctx.domRestored();
  tel.ctx.frameRendered();
  const p = new PerfSampler();
  const text = buildDiagnosticReport({
    build: { stage: "Stage 0-R2", commit: "abcdef1234", builtAt: "x" },
    generatedAtIso: "2026-12-08T00:00:00Z",
    uptimeSec: 12,
    userAgent: "test",
    device: { dpr: 3 },
    caps: { astc: true },
    perf: p.snapshot(),
    telemetry: tel,
  });
  assert.ok(text.startsWith(REPORT_HEADER));
  assert.match(text, /Context Lost 自然 0 \/ 測試 1/);
  const json = JSON.parse(text.split("---JSON---\n")[1]!);
  assert.equal(json.totals.testLost, 1);
  assert.equal(json.contextLossEvents[0].cause, "Unknown");
  assert.equal(json.contextLossEvents[0].diag.orientation, "landscape");
  assert.equal(json.lifecycle.engineInits, 1);
});

test("T03b a request armed by the code that performs the loss may use a longer window", () => {
  const { tel, clock } = setup();
  tel.ctx.armTest("HUD 按鈕", 31_500); // simulateContextLoss: restore delay + 30 s
  clock.advance(8_000); // long SwiftShader frame delayed the queued DOM event
  const e = tel.ctx.domLost()!;
  assert.equal(e.kind, "test");
  // default window is unchanged: an unarmed / default-armed late event is still natural
  tel.ctx.domRestored();
  tel.ctx.armTest("HUD 按鈕");
  clock.advance(8_000);
  assert.equal(tel.ctx.domLost()!.kind, "natural");
});
