import { test } from "node:test";
import assert from "node:assert/strict";
import { toSunFromAzEl, lightDirFromAzEl, azElFromLightDir, kelvinToLinearRgb, SUN_PRESETS, clampSun, parseSunState, sunStateFromPreset, azimuthOf, sunColorOf } from "../src/lighting/sunMath.ts";
import { DEFAULT_SHADOW, cascadeSplits, needsRebuild, supportOf, clampShadow, shadowTargetBytes, shadowModeKey, type ShadowCaps } from "../src/lighting/shadowConfig.ts";

// [程式邏輯測試] Stage 1.2 sun & shadow model — no WebGL involved.
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test("SH-L01 azimuth/elevation → light direction (az 0 = sun towards +Z, 90 = +X; light travels away from sun)", () => {
  const t = toSunFromAzEl(90, 0);
  close(t[0], 1); close(t[1], 0); close(t[2], 0, 1e-12);
  const d = lightDirFromAzEl(0, 90);
  close(d[0], 0, 1e-12); close(d[1], -1); close(d[2], 0, 1e-12);
  const d2 = lightDirFromAzEl(0, 30);
  close(Math.hypot(...d2), 1);
  assert.ok(d2[2] < 0 && d2[1] < 0, "sun at +Z above → light travels towards −Z and down");
});

test("SH-L02 direction ↔ azimuth/elevation round trip over the full range", () => {
  for (let az = 0; az < 360; az += 17) for (const el of [3, 11, 32, 52, 85]) {
    const r = azElFromLightDir(lightDirFromAzEl(az, el));
    close(r.azimuthDeg, az, 1e-9); close(r.elevationDeg, el, 1e-9);
    close(azimuthOf(toSunFromAzEl(az, el)), az, 1e-9);
  }
});

test("SH-L03 colour temperature: 6600 K ≈ white, lower K warmer (R ≥ G > B), higher K cooler", () => {
  const w = kelvinToLinearRgb(6600);
  assert.ok(w.every((c) => c > 0.93), `6600 K ${w}`);
  const warm = kelvinToLinearRgb(3400);
  assert.ok(warm[0] === 1 && warm[1] < 1 && warm[2] < warm[1], `3400 K ${warm}`);
  const cool = kelvinToLinearRgb(9000);
  assert.ok(cool[2] === 1 && cool[0] < 1, `9000 K ${cool}`);
  assert.ok(kelvinToLinearRgb(3400)[2] < kelvinToLinearRgb(5000)[2] && kelvinToLinearRgb(5000)[2] < kelvinToLinearRgb(5600)[2], "blue rises with K");
});

test("SH-L04 sun presets: baseline + A morning / B afternoon / C low warm; C is lowest and warmest", () => {
  assert.deepEqual(SUN_PRESETS.map((p) => p.id), ["hdri", "morning", "afternoon", "low"]);
  const m = SUN_PRESETS.filter((p) => p.mode === "manual");
  const low = SUN_PRESETS.find((p) => p.id === "low")!;
  assert.ok(m.every((p) => p.elevationDeg >= low.elevationDeg && p.kelvin >= low.kelvin));
  assert.ok(SUN_PRESETS.find((p) => p.id === "afternoon")!.elevationDeg > SUN_PRESETS.find((p) => p.id === "morning")!.elevationDeg);
  assert.equal(SUN_PRESETS[0]!.intensity, 2.2, "baseline keeps the accepted Stage 1.1 intensity");
  assert.deepEqual(sunColorOf(sunStateFromPreset("hdri")), [1.0, 0.94, 0.86], "baseline keeps the accepted Stage 1.1 colour");
  assert.deepEqual(sunColorOf({ kelvin: 3400, fixedColor: null }), kelvinToLinearRgb(3400));
});

test("SH-L05 sun state clamp + save/restore parsing rejects malformed data", () => {
  const c = clampSun({ ...sunStateFromPreset("morning"), elevationDeg: 120, azimuthDeg: -30, intensity: 99, kelvin: 500 });
  assert.equal(c.elevationDeg, 85); assert.equal(c.azimuthDeg, 330); assert.equal(c.intensity, 5); assert.equal(c.kelvin, 2000);
  const s = sunStateFromPreset("low");
  assert.deepEqual(parseSunState(JSON.stringify(s)), s);
  assert.equal(parseSunState("{bad"), null);
  assert.equal(parseSunState(JSON.stringify({ ...s, elevationDeg: "x" })), null);
  assert.equal(parseSunState(JSON.stringify({ ...s, mode: "auto" })), null);
  assert.equal(parseSunState(null), null);
});

test("SH-L06 CSM splits follow Babylon's practical split scheme; last split = shadowMaxZ", () => {
  const s = cascadeSplits(0.1, 2000, 60, 3, 0.7);
  assert.equal(s.length, 3);
  close(s[2]!, 60, 1e-9);
  assert.ok(s[0]! < s[1]! && s[1]! < s[2]!);
  // lambda 0 = uniform, 1 = logarithmic
  const u = cascadeSplits(0.1, 2000, 60, 2, 0);
  close(u[0]!, 0.1 + (60 - 0.1) / 2, 1e-9);
  const l = cascadeSplits(0.1, 2000, 60, 2, 1);
  close(l[0]!, 0.1 * Math.sqrt(60 / 0.1), 1e-9);
  // shadowMaxZ beyond far → far
  close(cascadeSplits(0.1, 100, 500, 2, 0.5)[1]!, 100, 1e-9);
});

test("SH-L07 rebuild only for structural changes (technique / map size / cascades / CSM filter)", () => {
  const a = DEFAULT_SHADOW;
  assert.equal(needsRebuild(a, { ...a, bias: 0.001 }), false);
  assert.equal(needsRebuild(a, { ...a, normalBias: 0.02, quality: "high", distance: 100 }), false);
  assert.equal(needsRebuild(a, { ...a, mapSize: 2048 }), true);
  assert.equal(needsRebuild(a, { ...a, technique: "pcss" }), true);
  const csm = { ...a, technique: "csm" as const };
  assert.equal(needsRebuild(csm, { ...csm, cascades: 2 }), true);
  assert.equal(needsRebuild(csm, { ...csm, csmFilter: "pcss" }), true);
  assert.equal(needsRebuild(a, { ...a, cascades: 2 }), false, "cascade count is irrelevant for a single map");
  assert.equal(needsRebuild(a, { ...a, redTarget: true }), true, "render-target format change needs a new generator");
});

test("SH-L08 support matrix: PCF/PCSS/CSM need WebGL2 depth comparison; oversize maps rejected with a reason", () => {
  const full: ShadowCaps = { webgl2: true, depthTextureComparison: true, maxTextureSize: 4096, textureFloatRender: true, textureHalfFloatRender: true };
  for (const t of ["hard", "pcf", "pcss", "csm"] as const) assert.equal(supportOf({ technique: t, csmFilter: "pcf", mapSize: 2048 }, full).ok, true);
  const gl1: ShadowCaps = { ...full, webgl2: false, depthTextureComparison: false };
  assert.equal(supportOf({ technique: "pcf", csmFilter: "pcf", mapSize: 1024 }, gl1).ok, false);
  assert.equal(supportOf({ technique: "csm", csmFilter: "none", mapSize: 1024 }, gl1).ok, false);
  assert.equal(supportOf({ technique: "hard", csmFilter: "none", mapSize: 1024 }, gl1).ok, true);
  const small = supportOf({ technique: "pcf", csmFilter: "pcf", mapSize: 4096 }, { ...full, maxTextureSize: 2048 });
  assert.equal(small.ok, false); assert.match(small.reason, /4096/);
  assert.equal(supportOf({ technique: "pcf", csmFilter: "pcf", mapSize: 1024, redTarget: true }, full).ok, true);
  assert.equal(supportOf({ technique: "pcf", csmFilter: "pcf", mapSize: 1024, redTarget: true }, { ...full, textureFloatRender: false, textureHalfFloatRender: false }).ok, false, "compact target needs float colour rendering");
});

test("SH-L09 shadow defaults: Stage 1.1 technique/resolution, study-derived biases; clamp keeps values in range", () => {
  assert.equal(DEFAULT_SHADOW.technique, "pcf"); assert.equal(DEFAULT_SHADOW.mapSize, 1024); assert.equal(DEFAULT_SHADOW.quality, "medium");
  assert.equal(DEFAULT_SHADOW.bias, 0.002); assert.equal(DEFAULT_SHADOW.normalBias, 0.03);
  const c = clampShadow({ ...DEFAULT_SHADOW, mapSize: 3000, cascades: 9, bias: -1, distance: 1 });
  assert.equal(c.mapSize, 1024); assert.equal(c.cascades, 4); assert.equal(c.bias, 0); assert.equal(c.distance, 5);
});

test("SH-L10 shadow render-target bytes and mode keys", () => {
  assert.equal(shadowTargetBytes(1024, 8), 8 * 1024 * 1024);
  assert.equal(shadowTargetBytes(2048, 2, 3), 2048 * 2048 * 2 * 3);
  assert.equal(shadowModeKey(DEFAULT_SHADOW), "pcf-1024");
  assert.equal(shadowModeKey({ ...DEFAULT_SHADOW, technique: "csm", cascades: 2, csmFilter: "pcss" }), "csm2-pcss-1024");
  assert.equal(shadowModeKey({ ...DEFAULT_SHADOW, technique: "off" }), "off");
  assert.equal(shadowModeKey({ ...DEFAULT_SHADOW, redTarget: true }), "pcf-1024-r");
  assert.equal(DEFAULT_SHADOW.redTarget, false, "RGBA16F (accepted on iPhone in Stage 1.1) until R target is verified on iPhone");
});
