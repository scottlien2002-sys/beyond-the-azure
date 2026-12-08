import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateManifest, type AssetEntry, type Manifest } from "../src/assets/assetManifest.ts";
import { ErrorMonitor } from "../src/debug/errorMonitor.ts";

const real = JSON.parse(readFileSync("public/assets/manifest.json", "utf8")) as Manifest;

test("project manifest is valid", () => {
  assert.deepEqual(validateManifest(real), []);
});

test("every asset has all required manifest fields", () => {
  for (const a of real.assets) {
    for (const k of ["id", "name", "purpose", "sizeMeters", "forward", "pivot", "textureResolution", "lod", "collision", "acceptance", "neededBy", "source", "licenseStatus", "delivery", "artReview"] as const) {
      assert.ok(a[k] !== undefined && a[k] !== "", `${a.id} missing ${k}`);
    }
  }
});

test("no art asset is marked PASS in Stage 0", () => {
  assert.ok(real.assets.every((a) => a.artReview === "PENDING"));
});

const base: AssetEntry = {
  id: "VEG-TST-001", name: "t", purpose: "t", category: "vegetation", sizeMeters: "1", forward: "+Z", pivot: "base",
  triangleBudget: 100, textureResolution: "1024", materialCount: 1, lod: "LOD0", collision: "none", acceptance: "t", neededBy: "Stage 2",
  source: "licensed", licenseStatus: "pending", delivery: "planned", artReview: "PENDING",
};

test("licensed asset cannot be integrated before license is verified", () => {
  const p = validateManifest({ schemaVersion: 1, assets: [{ ...base, delivery: "integrated" }] });
  assert.ok(p.some((x) => x.includes("license is not verified")));
});

test("verified license needs source, author, license and known commercial terms", () => {
  const p = validateManifest({ schemaVersion: 1, assets: [{ ...base, licenseStatus: "verified",
    license: { sourceUrl: "", author: "", license: "", commercialUse: "unknown", modification: "allowed", attributionRequired: false } }] });
  assert.ok(p.some((x) => x.includes("needs sourceUrl")));
  assert.ok(p.some((x) => x.includes("cannot be 'unknown'")));
});

test("commercial-use-forbidden assets are rejected", () => {
  const p = validateManifest({ schemaVersion: 1, assets: [{ ...base, licenseStatus: "verified",
    license: { sourceUrl: "https://x", author: "a", license: "CC-BY-NC", commercialUse: "forbidden", modification: "allowed", attributionRequired: true } }] });
  assert.ok(p.some((x) => x.includes("commercial use forbidden")));
});

test("duplicate ids and bad id format are caught", () => {
  const p = validateManifest({ schemaVersion: 1, assets: [base, base, { ...base, id: "bad" }] });
  assert.ok(p.some((x) => x.includes("duplicate")));
  assert.ok(p.some((x) => x.startsWith("bad:")));
});

test("ErrorMonitor records NaN and context loss", () => {
  const m = new ErrorMonitor(5);
  assert.equal(m.assertFinite("cam", 1, 2, 3), true);
  assert.equal(m.assertFinite("cam", 1, NaN), false);
  m.record("contextlost", "x");
  assert.equal(m.count("nan"), 1);
  assert.equal(m.count("contextlost"), 1);
  for (let i = 0; i < 10; i++) m.record("error", String(i));
  assert.equal(m.entries.length, 5);
});

test("every asset has a unique priority and a non-empty acceptance", () => {
  const pr = real.assets.map((a) => a.priority);
  assert.equal(new Set(pr).size, pr.length, "priorities must be unique");
  assert.ok(real.assets.every((a) => a.acceptance.trim().length >= 10));
});

test("render features must have zero triangle budget", () => {
  const p = validateManifest({ schemaVersion: 1, assets: [{ ...base, id: "REN-TST-001", category: "render", source: "claude-shader", licenseStatus: "not-required", triangleBudget: 5 }] });
  assert.ok(p.some((x) => x.includes("0 for non-mesh")));
});
