import { test } from "node:test";
import assert from "node:assert/strict";
import { QUALITY_TIERS, DEFAULT_TIER, hardwareScaling, framebufferBytes, parseTier } from "../src/lighting/qualityTiers.ts";
import { supportOf, type ShadowConfig } from "../src/lighting/shadowConfig.ts";
import { AreaResidency, type ResidentArea } from "../src/lab/areaResidency.ts";

// [程式邏輯測試] Stage 1.5 quality tiers and area residency (no engine, no browser).

test("QT-L01 default tier is medium and keeps the iPhone-measured Stage 1.1 cost (2×DPR, PCF 1024, no post pipeline)", () => {
  assert.equal(DEFAULT_TIER, "medium");
  const m = QUALITY_TIERS.medium;
  assert.equal(m.dprCap, 2);
  assert.equal(m.shadow.technique, "pcf");
  assert.equal(m.shadow.mapSize, 1024);
  assert.equal(m.bloom, false);
  assert.equal(m.aa.fxaa, false);
});

test("QT-L02 tiers are ordered: cost never decreases from low → medium → high", () => {
  const order = ["low", "medium", "high"] as const;
  for (let i = 1; i < order.length; i++) {
    const a = QUALITY_TIERS[order[i - 1]!], b = QUALITY_TIERS[order[i]!];
    assert.ok(b.dprCap >= a.dprCap);
    assert.ok(b.anisotropy >= a.anisotropy);
    assert.ok((b.shadow.distance ?? 0) >= (a.shadow.distance ?? 0));
    assert.ok(framebufferBytes(844, 390, 3, b.id) >= framebufferBytes(844, 390, 3, a.id));
  }
});

test("QT-L03 hardware scaling: DPR capped per tier, never upscaled above 1:1", () => {
  assert.equal(hardwareScaling(3, "medium"), 0.5);
  assert.equal(hardwareScaling(3, "low"), 1 / 1.5);
  assert.equal(hardwareScaling(1, "high"), 1);
  assert.equal(hardwareScaling(0.5, "high"), 1);
});

test("QT-L04 every tier's shadow config is valid on the WebGL2 capability set", () => {
  const caps = { webgl2: true, depthTextureComparison: true, maxTextureSize: 4096, textureFloatRender: true, textureHalfFloatRender: true };
  for (const t of Object.values(QUALITY_TIERS)) {
    const cfg = { technique: "pcf", mapSize: 1024, quality: "medium", distance: 30, cascades: 2, csmFilter: "pcf", bias: 0.002, normalBias: 0.03, lightSizeUV: 0.02, redTarget: false, ...t.shadow } as ShadowConfig;
    const s = supportOf(cfg, caps);
    assert.ok(s.ok, `${t.id}: ${s.ok ? "" : s.reason}`);
    assert.equal(t.shadow.redTarget, false, "compact RT stays off without iPhone evidence");
  }
});

test("QT-L05 parseTier rejects unknown values", () => {
  assert.equal(parseTier("high"), "high");
  assert.equal(parseTier("ultra"), null);
  assert.equal(parseTier(null), null);
});

function fakeArea(id: string, log: string[], delay = 5): ResidentArea & { loaded: number } {
  return {
    id,
    loaded: 0,
    async load() {
      log.push(`load:${id}`);
      await new Promise((r) => setTimeout(r, delay));
      this.loaded++;
    },
    release() {
      log.push(`release:${id}`);
      this.loaded--;
    },
    meshesForPrewarm: () => [{ material: 1 }, { material: 2 }],
  };
}

test("RS-L01 concurrent requests share one load (duplicate-load protection) and prewarm runs once per mesh", async () => {
  const log: string[] = [];
  let prewarms = 0;
  const r = new AreaResidency(async () => {
    prewarms++;
  });
  const a = fakeArea("g", log);
  r.register(a);
  const res = await Promise.all([r.request("g"), r.request("g"), r.request("g")]);
  assert.deepEqual(res, [true, true, true]);
  assert.equal(a.loaded, 1);
  assert.deepEqual(log, ["load:g"]);
  assert.equal(prewarms, 2);
  const info = r.info()[0]!;
  assert.equal(info.loads, 1);
  assert.equal(info.sharedRequests, 2);
  assert.equal(info.state, "resident");
  assert.equal(await r.request("g"), true, "already resident: no reload");
  assert.equal(a.loaded, 1);
});

test("RS-L02 release during load is honoured after the load; repeated cycles do not leak", async () => {
  const log: string[] = [];
  const r = new AreaResidency(null);
  const a = fakeArea("g", log);
  r.register(a);
  const p = r.request("g");
  r.release("g");
  assert.equal(await p, false);
  assert.equal(r.state("g"), "unloaded");
  assert.equal(a.loaded, 0);
  for (let i = 0; i < 20; i++) {
    await r.request("g");
    r.release("g");
  }
  assert.equal(a.loaded, 0);
  assert.equal(r.info()[0]!.loads, 21);
  assert.equal(r.info()[0]!.releases, 21);
});

test("RS-L03 keepOnly streams one region at a time; failed loads are released and reported", async () => {
  const log: string[] = [];
  const r = new AreaResidency(null);
  const a = fakeArea("a", log), b = fakeArea("b", log);
  r.register(a);
  r.register(b);
  await r.request("a");
  r.keepOnly(["b"]);
  await r.request("b");
  assert.equal(a.loaded, 0);
  assert.equal(b.loaded, 1);
  const bad: ResidentArea = { id: "bad", load: async () => Promise.reject(new Error("404")), release: () => log.push("release:bad"), meshesForPrewarm: () => [] };
  r.register(bad);
  await assert.rejects(r.request("bad"));
  assert.equal(r.state("bad"), "failed");
  assert.ok(log.includes("release:bad"));
  assert.throws(() => r.register(a), /already registered/);
});

test("RS-L04 a prewarm that never finishes times out instead of blocking the area", async () => {
  const r = new AreaResidency(() => new Promise(() => {}), 30);
  r.register(fakeArea("g", []));
  assert.equal(await r.request("g"), true);
  assert.equal(r.info()[0]!.prewarmTimeouts, 1);
});
