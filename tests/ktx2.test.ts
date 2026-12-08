import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { identifyFormat, estimateBytes, mipLevelsFull, expectedUastcTarget } from "../src/rendering/textureFormats.ts";
import { parseKtx2, checkKtx2ForRole, isKtx2, KTX2_IDENTIFIER } from "../src/assets/ktx2Header.ts";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";

// [程式邏輯測試] Stage 1.1-R1 KTX2 — no WebGL involved.

test("K-L01 ASTC/BC7/ETC2 1024² full mip chain = 1,398,128 bytes; RGBA8 = 5,592,404 bytes", () => {
  const astc = identifyFormat(0x93b0, 0);
  assert.equal(astc.family, "ASTC");
  assert.equal(mipLevelsFull(1024, 1024), 11);
  assert.equal(estimateBytes(1024, 1024, astc, 11), 1398128);
  assert.equal(estimateBytes(1024, 1024, identifyFormat(0x8e8c, 0), 11), 1398128);
  assert.equal(estimateBytes(1024, 1024, identifyFormat(0x9278, 0), 11), 1398128);
  assert.equal(estimateBytes(1024, 1024, identifyFormat(0x8058, 0), 11), 5592404);
  // ETC2 RGB (no alpha) is half the size
  assert.equal(estimateBytes(1024, 1024, identifyFormat(0x9274, 0), 1), 524288);
  // cube faces multiply
  assert.equal(estimateBytes(256, 256, identifyFormat(undefined, 2), 9, 6), 6 * 8 * [256, 128, 64, 32, 16, 8, 4, 2, 1].reduce((t, s) => t + s * s, 0));
});

test("K-L02 sRGB compressed variants are recognised as sRGB", () => {
  assert.equal(identifyFormat(0x93d0, 0).srgb, true);
  assert.equal(identifyFormat(0x8e8d, 0).srgb, true);
  assert.equal(identifyFormat(0x9279, 0).srgb, true);
  assert.equal(identifyFormat(0x93b0, 0).srgb, false);
  assert.equal(identifyFormat(undefined, 0).compressed, false);
});

test("K-L03 capability selection for UASTC: ASTC > BC7 > ETC2 > RGBA8; forceRGBA honoured", () => {
  const none = { astc: false, bptc: false, etc2: false, s3tc: false };
  assert.equal(expectedUastcTarget({ ...none, astc: true, bptc: true, etc2: true }), "ASTC"); // iPhone
  assert.equal(expectedUastcTarget({ ...none, bptc: true, s3tc: true }), "BC7"); // desktop
  assert.equal(expectedUastcTarget({ ...none, etc2: true }), "ETC2"); // Android-class
  assert.equal(expectedUastcTarget({ ...none, etc2: true }, { useRGBAIfASTCBC7NotAvailableWhenUASTC: true }), "RGBA8");
  assert.equal(expectedUastcTarget(none), "RGBA8"); // fallback
  assert.equal(expectedUastcTarget({ ...none, astc: true }, { forceRGBA: true }), "RGBA8");
});

function fakeKtx2(opts: { w: number; h: number; levels: number; model: number; transfer: number }): Uint8Array {
  const levelIndex = 80;
  const dfdOff = levelIndex + opts.levels * 24;
  const dfdLen = 44;
  const dataOff = dfdOff + dfdLen;
  const sizes = Array.from({ length: opts.levels }, (_, i) => Math.ceil(Math.max(1, opts.w >> i) / 4) * Math.ceil(Math.max(1, opts.h >> i) / 4) * 16);
  const total = dataOff + sizes.reduce((a, b) => a + b, 0);
  const b = new Uint8Array(total);
  b.set(KTX2_IDENTIFIER, 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(20, opts.w, true);
  dv.setUint32(24, opts.h, true);
  dv.setUint32(36, 1, true);
  dv.setUint32(40, opts.levels, true);
  dv.setUint32(44, 2, true);
  dv.setUint32(48, dfdOff, true);
  dv.setUint32(52, dfdLen, true);
  let off = dataOff;
  // level index lists largest level first; data placement order does not matter for the parser
  for (let i = 0; i < opts.levels; i++) {
    dv.setBigUint64(levelIndex + i * 24, BigInt(off), true);
    dv.setBigUint64(levelIndex + i * 24 + 8, BigInt(sizes[i]!), true);
    dv.setBigUint64(levelIndex + i * 24 + 16, BigInt(sizes[i]!), true);
    off += sizes[i]!;
  }
  dv.setUint32(dfdOff, dfdLen, true);
  b[dfdOff + 12] = opts.model;
  b[dfdOff + 13] = 1;
  b[dfdOff + 14] = opts.transfer;
  return b;
}

test("K-L04 KTX2 parser: header, level index and DFD colour model / transfer", () => {
  const f = fakeKtx2({ w: 1024, h: 1024, levels: 11, model: 166, transfer: 2 });
  assert.equal(isKtx2(f), true);
  const i = parseKtx2(f);
  assert.equal(i.width, 1024);
  assert.equal(i.levelCount, 11);
  assert.equal(i.levels.length, 11);
  assert.equal(i.colorModel, 166);
  assert.equal(i.transferFunction, 2);
  assert.equal(i.supercompressionScheme, 2);
  assert.throws(() => parseKtx2(new Uint8Array(20)));
});

test("K-L05 role checks: albedo must be sRGB, normal/ORM linear, full mip chain, UASTC", () => {
  const ok = fakeKtx2({ w: 1024, h: 1024, levels: 11, model: 166, transfer: 1 });
  assert.deepEqual(checkKtx2ForRole(parseKtx2(ok), "normal", 1024, 1024, ok.length), []);
  assert.ok(checkKtx2ForRole(parseKtx2(ok), "albedo", 1024, 1024, ok.length).some((x) => x.includes("transfer")));
  const noMips = fakeKtx2({ w: 1024, h: 1024, levels: 1, model: 166, transfer: 1 });
  assert.ok(checkKtx2ForRole(parseKtx2(noMips), "orm", 1024, 1024, noMips.length).some((x) => x.includes("mip levels")));
  const etc1s = fakeKtx2({ w: 1024, h: 1024, levels: 11, model: 163, transfer: 1 });
  assert.ok(checkKtx2ForRole(parseKtx2(etc1s), "orm", 1024, 1024, etc1s.length).some((x) => x.includes("UASTC")));
  const small = fakeKtx2({ w: 512, h: 512, levels: 10, model: 166, transfer: 1 });
  assert.ok(checkKtx2ForRole(parseKtx2(small), "normal", 1024, 1024, small.length).some((x) => x.includes("size")));
});

// ---- real committed files (present after the CI encode step) ----
const LAB = "public/assets/lab/lab-assets.json";
const lab: LabManifest | null = existsSync(LAB) ? JSON.parse(readFileSync(LAB, "utf8")) : null;
const hasKtx2 = !!lab?.assets.some((a) => a.files.some((f) => f.ktx2));
const inCi = process.env.CI === "true";

test("K-L06 committed KTX2 files: 9 maps, full mips, UASTC, correct transfer per role, same size as originals", { skip: !hasKtx2 && !inCi ? "KTX2 files not generated in this checkout (generated by CI)" : false }, () => {
  assert.ok(lab && hasKtx2, "KTX2 entries must exist in CI");
  let n = 0;
  for (const a of lab!.assets.filter((x) => x.kind === "texture")) {
    for (const f of a.files) {
      const k = f.ktx2!;
      const buf = new Uint8Array(readFileSync(`public/${k.path}`));
      const info = parseKtx2(buf);
      assert.deepEqual(checkKtx2ForRole(info, f.role, f.width!, f.height!, buf.length), [], `${a.labId}/${f.role}`);
      assert.equal(info.levelCount, k.levels);
      assert.equal(buf.length, k.bytes);
      n++;
    }
  }
  assert.equal(n, 9);
});

test("K-L07 licence/provenance incl. KTX2 encoder + self-hosted decoder records complete", { skip: !hasKtx2 && !inCi ? "KTX2 records not generated in this checkout (generated by CI)" : false }, () => {
  assert.deepEqual(validateLabManifest(lab!, { requireKtx2: true }), []);
  // originals are kept
  for (const a of lab!.assets.filter((x) => x.kind === "texture")) for (const f of a.files) assert.ok(existsSync(`public/${f.committedPath}`), `original kept: ${f.committedPath}`);
});
