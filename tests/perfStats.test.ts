import { test } from "node:test";
import assert from "node:assert/strict";
import { computeFrameStats, FrameTimeWindow } from "../src/performance/perfStats.ts";
import { PerfMonitor } from "../src/performance/perfMonitor.ts";

test("steady 60 FPS gives avg ≈ 60 and 1% low ≈ 60", () => {
  const s = computeFrameStats(Array(600).fill(1000 / 60));
  assert.ok(Math.abs(s.avgFps - 60) < 1e-6);
  assert.ok(Math.abs(s.onePercentLowFps - 60) < 1e-6);
  assert.equal(s.frames, 600);
});

test("1% low reflects the slowest 1% of frames", () => {
  const frames = [...Array(990).fill(1000 / 60), ...Array(10).fill(50)]; // 10 hitches of 50ms
  const s = computeFrameStats(frames);
  assert.ok(Math.abs(s.onePercentLowFps - 20) < 1e-6, `got ${s.onePercentLowFps}`);
  assert.ok(s.avgFps < 60 && s.avgFps > 50);
  assert.equal(s.maxFrameMs, 50);
});

test("NaN / Infinity / negative samples are rejected and counted", () => {
  const w = new FrameTimeWindow(10);
  assert.equal(w.push(NaN), false);
  assert.equal(w.push(Infinity), false);
  assert.equal(w.push(-3), false);
  assert.equal(w.push(16), true);
  const s = w.stats();
  assert.equal(s.invalidSamples, 3);
  assert.equal(s.frames, 1);
  assert.ok(Number.isFinite(s.avgFps));
});

test("empty window returns zeros, never NaN", () => {
  const s = computeFrameStats([]);
  for (const v of Object.values(s)) assert.ok(Number.isFinite(v));
});

test("ring buffer keeps only the latest N frames", () => {
  const w = new FrameTimeWindow(3);
  [10, 20, 30, 40].forEach((v) => w.push(v));
  assert.deepEqual(w.values(), [20, 30, 40]);
});

test("PerfMonitor ticks produce frame times from timestamps", () => {
  const m = new PerfMonitor(100);
  for (let i = 0; i <= 60; i++) m.tick(1000 + i * 20);
  const s = m.snapshot(1000 + 60 * 20);
  assert.equal(s.frames, 60);
  assert.ok(Math.abs(s.avgFps - 50) < 1e-6);
  assert.ok(Math.abs(s.elapsedSec - 1.2) < 1e-9);
});

test("currentFps uses recent frames; pause() drops the background gap", () => {
  const m = new PerfMonitor(100);
  for (let i = 0; i <= 30; i++) m.tick(i * 10); // 100 FPS
  m.pause();
  m.tick(60_000); // resumed after a long background pause
  for (let i = 1; i <= 30; i++) m.tick(60_000 + i * 20); // 50 FPS
  const s = m.snapshot(60_600);
  assert.ok(Math.abs(s.currentFps - 50) < 1e-6, `currentFps ${s.currentFps}`);
  assert.equal(s.lastFrameMs, 20);
  assert.ok(s.maxFrameMs <= 20, "background gap must not be recorded as a frame");
  assert.equal(m.totalFrames, 62);
});
