import { test } from "node:test";
import assert from "node:assert/strict";
import { HDRI_PRESETS, NORMAL_LEVELS, BASELINE, SWATCHES, ZONES, matrixValues, hexToLinear, srgbToLinear } from "../src/lab/labPresets.ts";
import { estimateTextureBytes, formatFromBabylonType, mb } from "../src/rendering/gpuMemory.ts";
import { imageSize } from "../src/assets/imageSize.ts";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";
import { SegmentedStats } from "../src/lab/presetPerf.ts";

// [程式邏輯測試] — these run in Node and do not touch WebGL.

test("L01 HDRI presets: A off has no HDRI; B < C < D intensity", () => {
  const [a, b, c, d] = HDRI_PRESETS;
  assert.equal(a!.id, "off");
  assert.equal(a!.useHdri, false);
  assert.equal(a!.iblIntensity, 0);
  assert.ok(b!.iblIntensity > 0 && b!.iblIntensity < c!.iblIntensity && c!.iblIntensity < d!.iblIntensity);
  assert.ok(b!.backgroundLevel < c!.backgroundLevel && c!.backgroundLevel < d!.backgroundLevel);
});

test("L02 metallic/roughness matrix covers 0..1 in both axes (25 unique pairs)", () => {
  const v = matrixValues(5);
  assert.equal(v.length, 25);
  assert.equal(new Set(v.map((x) => `${x.metallic}/${x.roughness}`)).size, 25);
  assert.deepEqual([...new Set(v.map((x) => x.metallic))].sort(), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual([...new Set(v.map((x) => x.roughness))].sort(), [0, 0.25, 0.5, 0.75, 1]);
});

test("L03 normal levels are off / low / standard / high", () => {
  assert.deepEqual([...NORMAL_LEVELS], [0, 0.5, 1, 2]);
});

test("L04 colour-space swatches convert sRGB → linear correctly", () => {
  assert.ok(Math.abs(srgbToLinear(0.5) - 0.214) < 0.001);
  const g = Object.fromEntries(SWATCHES.map((s) => [s.id, hexToLinear(s.srgb)]));
  assert.ok(Math.abs(g.grey18![0] - 0.18) < 0.01, `grey ${g.grey18}`);
  assert.ok(Math.abs(g.white![0] - 0.8) < 0.01, `white ${g.white}`);
  assert.ok(Math.abs(g.black![0] - 0.04) < 0.005, `black ${g.black}`);
  for (const id of ["grey18", "white", "black"]) assert.ok(g[id]![0] === g[id]![1] && g[id]![1] === g[id]![2], `${id} must be neutral`);
  assert.ok(g.green![1] > g.green![0] && g.green![1] > g.green![2], "green dominant");
});

test("L05 baseline values are fixed and documented", () => {
  assert.equal(BASELINE.toneMapping, "ACES");
  assert.equal(BASELINE.exposure, 1);
  assert.equal(BASELINE.shadowMapSize, 1024);
  assert.equal(ZONES.length, 5);
});

test("L06 GPU memory estimates (2D/cube, mips, formats)", () => {
  assert.equal(estimateTextureBytes({ width: 1024, height: 1024 }), Math.round((1024 * 1024 * 4 * 4) / 3));
  assert.equal(estimateTextureBytes({ width: 1024, height: 1024, mipmaps: false }), 1024 * 1024 * 4);
  assert.equal(estimateTextureBytes({ width: 256, height: 256, cube: true, format: "rgba16f" }), Math.round((6 * 256 * 256 * 8 * 4) / 3));
  assert.equal(estimateTextureBytes({ width: 0, height: 10 }), 0);
  assert.equal(formatFromBabylonType(2), "rgba16f");
  assert.equal(formatFromBabylonType(0), "rgba8");
  assert.ok(Math.abs(mb(1048576) - 1) < 1e-12);
});

test("L07 image size parser reads PNG and JPEG headers", () => {
  const png = new Uint8Array(32);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, 1024);
  new DataView(png.buffer).setUint32(20, 512);
  assert.deepEqual(imageSize(png), { width: 1024, height: 512, format: "png" });
  // SOI, APP0 (len 4), SOF0 with h=768, w=1024
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x00, 0x04, 0x00, 0x03, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), { width: 1024, height: 768, format: "jpg" });
  assert.equal(imageSize(new Uint8Array([1, 2, 3])), null);
});

const goodManifest = (): LabManifest => ({
  schemaVersion: 1,
  generatedAt: "x",
  apiCredit: "Powered by Poly Haven",
  assets: [
    {
      labId: "LAB-HDR-001", kind: "hdri", name: "Kloofendal", polyhavenId: "kloofendal_48d_partly_cloudy", sourceUrl: "https://polyhaven.com/a/kloofendal_48d_partly_cloudy",
      apiInfoUrl: "https://api.polyhaven.com/info/x", authors: [{ name: "Greg Zaal", role: "All" }], license: "CC0 1.0", licenseUrl: "https://polyhaven.com/license",
      commercialUse: "allowed", modification: "allowed", attributionRequired: false, originalResolution: "16k", gameResolution: "256 cube", conversion: "Babylon", use: "IBL",
      candidateFor: "HDR-SKY-001", fetchedAt: "t",
      files: [{ role: "hdr-source", url: "https://dl.polyhaven.org/file/x.hdr", md5: "0123456789abcdef0123456789abcdef", bytes: 10, format: "hdr", resolution: "2k", colorSpace: "linear", committedPath: null }],
      derived: [
        { role: "ibl", path: "assets/hdri/x_ibl_256.env", bytes: 5, size: 256, prefiltered: true, conversion: "c", gpuBytesEstimateRgba8: 1, gpuBytesEstimateRgba16f: 2 },
        { role: "bg", path: "assets/hdri/x_bg_512.env", bytes: 5, size: 512, prefiltered: false, conversion: "c", gpuBytesEstimateRgba8: 1, gpuBytesEstimateRgba16f: 2 },
      ],
    },
    {
      labId: "LAB-TEX-ROCK", kind: "texture", name: "Rock", polyhavenId: "rock_face_03", sourceUrl: "https://polyhaven.com/a/rock_face_03", apiInfoUrl: "a",
      authors: [{ name: "A", role: "Photography" }], license: "CC0 1.0", licenseUrl: "https://polyhaven.com/license", commercialUse: "allowed", modification: "allowed",
      attributionRequired: false, originalResolution: "8k", gameResolution: "1k", conversion: "none", use: "rock", candidateFor: "TEX-TER-003", fetchedAt: "t",
      files: (["albedo", "normal", "orm"] as const).map((role) => ({ role, url: `https://dl.polyhaven.org/file/${role}.jpg`, md5: "0123456789abcdef0123456789abcdef", bytes: 9, format: "jpg", resolution: "1k", colorSpace: role === "albedo" ? "sRGB" : "linear", committedPath: `assets/textures/lab/r/${role}.jpg`, width: 1024, height: 1024, gpuBytesEstimate: 5 })),
      derived: [],
    },
  ],
});

test("L08 lab asset licence record: complete record passes", () => {
  assert.deepEqual(validateLabManifest(goodManifest()), []);
});

test("L09 lab asset licence record: missing author / wrong licence / wrong colour space / missing map fail", () => {
  const m = goodManifest();
  m.assets[1]!.authors = [];
  m.assets[1]!.license = "CC-BY-NC";
  m.assets[1]!.files[1]!.colorSpace = "sRGB";
  m.assets[1]!.files = m.assets[1]!.files.filter((f) => f.role !== "orm");
  m.assets[0]!.derived = m.assets[0]!.derived.filter((d) => d.role !== "ibl");
  const p = validateLabManifest(m);
  assert.ok(p.some((x) => x.includes("authors")));
  assert.ok(p.some((x) => x.includes("CC0")));
  assert.ok(p.some((x) => x.includes("normal: colorSpace")));
  assert.ok(p.some((x) => x.includes("missing orm")));
  assert.ok(p.some((x) => x.includes("prefiltered IBL")));
});

test("L10 per-setting stable stats are segmented and resettable", () => {
  const s = new SegmentedStats();
  s.add(16); // no key yet: ignored
  s.key = "mid";
  for (let i = 0; i < 10; i++) s.add(16);
  s.key = "high";
  for (let i = 0; i < 5; i++) s.add(20);
  const snap = s.snapshot();
  assert.equal(snap.mid!.frames, 10);
  assert.equal(snap.high!.frames, 5);
  assert.equal(snap.high!.maxFrameMs, 20);
  s.reset();
  assert.deepEqual(s.snapshot(), {});
});
