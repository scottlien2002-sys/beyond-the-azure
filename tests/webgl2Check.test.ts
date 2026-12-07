import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeContext, REQUIRED_LIMITS, type GLLike } from "../src/rendering/webgl2Check.ts";

const env = { userAgent: "test", devicePixelRatio: 3, screen: { width: 844, height: 390 } };

function mockGL(limits: Record<number, number>, exts: string[]): GLLike {
  return {
    getParameter: (p: number) => limits[p] ?? ({ 0x1f02: "WebGL 2.0", 0x8b8c: "WebGL GLSL ES 3.00", 0x1f00: "Apple Inc.", 0x1f01: "Apple GPU" } as Record<number, string>)[p] ?? null,
    getSupportedExtensions: () => exts,
    getExtension: (n: string) => (exts.includes(n) ? {} : null),
  };
}

const goodLimits = Object.fromEntries(REQUIRED_LIMITS.map((l) => [l.pname, l.min * 2]));

test("null context (no WebGL2) fails with WebGL2 missing", () => {
  const r = analyzeContext(null, env);
  assert.equal(r.pass, false);
  assert.deepEqual(r.missingRequired, ["WebGL2"]);
});

test("iPhone-like context with ASTC passes and reports no recommended gaps for listed exts", () => {
  const r = analyzeContext(mockGL(goodLimits, ["EXT_color_buffer_half_float", "EXT_texture_filter_anisotropic", "WEBGL_compressed_texture_astc"]), env);
  assert.equal(r.pass, true);
  assert.deepEqual(r.missingRequired, []);
  assert.deepEqual(r.missingRecommended, []);
  assert.equal(r.renderer, "Apple GPU");
});

test("limit below minimum is a required failure", () => {
  const limits = { ...goodLimits, 0x0d33: 2048 }; // MAX_TEXTURE_SIZE too small
  const r = analyzeContext(mockGL(limits, []), env);
  assert.equal(r.pass, false);
  assert.ok(r.missingRequired.includes("MAX_TEXTURE_SIZE"));
});

test("non-numeric limit values are treated as 0, never NaN", () => {
  const r = analyzeContext(mockGL({}, []), env);
  for (const v of Object.values(r.limits)) assert.equal(v, 0);
  assert.equal(r.pass, false);
});

test("missing optional extensions do not fail the check", () => {
  const r = analyzeContext(mockGL(goodLimits, []), env);
  assert.equal(r.pass, true);
  assert.ok(r.missingRecommended.includes("WEBGL_compressed_texture_astc"));
});
