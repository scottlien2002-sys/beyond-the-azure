import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMemory, classifyEntry, type BreakdownEntry } from "../src/rendering/memoryAudit.ts";

const E = (name: string, category: string, format: string, bytes: number, w = 1024, h = 1024, cube = false): BreakdownEntry => ({ name, category, w, h, cube, format, levels: 11, bytes });

test("M-01 classify: compressed / uncompressed / env / shadow / post", () => {
  assert.equal(classifyEntry(E("bark_albedo.ktx2", "material", "ASTC 4x4", 1)), "compressedTextures");
  assert.equal(classifyEntry(E("bark_albedo.jpg", "material", "RGBA8", 1)), "uncompressedTextures");
  assert.equal(classifyEntry(E("env:sky", "environment", "RGBA16F", 1, 256, 256, true)), "environment");
  assert.equal(classifyEntry(E("shadowMap", "renderTarget", "DEPTH24", 1)), "shadowTargets");
  assert.equal(classifyEntry(E("engine:RenderTarget", "renderTarget", "RGBA8", 1)), "postTargets");
});

test("M-02 audit sums without double counting and flags duplicates", () => {
  const b = [E("a.ktx2", "material", "ASTC 4x4", 100), E("env:x", "environment", "RGBA16F", 50), E("shadowMap", "renderTarget", "DEPTH24", 30)];
  const a = auditMemory(b, { framebuffer: { width: 100, height: 50, samples: 4, depth: true }, geometryBytes: 1000, cpuBytes: 7 });
  assert.equal(a.textureAndTargetBytes, 180);
  assert.ok(a.noDoubleCount);
  const fb = a.lines.find((l) => l.category === "framebuffer")!;
  assert.equal(fb.bytes, 100 * 50 * (16 + 16) + 100 * 50 * 4);
  assert.equal(a.gpuTotalBytes, 180 + fb.bytes + 1000);
  assert.ok(!a.lines.some((l) => !Number.isFinite(l.bytes)));
  const d = auditMemory([...b, E("a.ktx2", "material", "ASTC 4x4", 100)]);
  assert.equal(d.duplicates.length, 1);
  assert.ok(!d.noDoubleCount);
  assert.equal(d.lines.find((l) => l.category === "geometry")!.status, "Unavailable");
});
