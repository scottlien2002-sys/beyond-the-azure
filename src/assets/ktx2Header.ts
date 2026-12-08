/**
 * Minimal KTX2 container parser (header, level index, basic Data Format Descriptor).
 * Spec: https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html
 * Used to verify encoded files (mip levels present, colour model, transfer function).
 */

export const KTX2_IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/** KHR_DF_MODEL_* */
export const DF_MODEL = { RGBSDA: 1, ETC1S: 163, UASTC: 166 } as const;
/** KHR_DF_TRANSFER_* */
export const DF_TRANSFER = { LINEAR: 1, SRGB: 2 } as const;
/** supercompressionScheme */
export const SUPERCOMPRESSION = { NONE: 0, BASISLZ: 1, ZSTD: 2, ZLIB: 3 } as const;

export interface Ktx2Level {
  byteOffset: number;
  byteLength: number;
  uncompressedByteLength: number;
}

export interface Ktx2Info {
  vkFormat: number;
  typeSize: number;
  width: number;
  height: number;
  depth: number;
  layerCount: number;
  faceCount: number;
  levelCount: number;
  supercompressionScheme: number;
  levels: Ktx2Level[];
  colorModel: number;
  colorPrimaries: number;
  transferFunction: number;
  flags: number;
}

export function isKtx2(b: Uint8Array): boolean {
  return b.length >= 12 && KTX2_IDENTIFIER.every((v, i) => b[i] === v);
}

export function parseKtx2(b: Uint8Array): Ktx2Info {
  if (!isKtx2(b)) throw new Error("not a KTX2 file (bad identifier)");
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32 = (o: number) => dv.getUint32(o, true);
  const u64 = (o: number) => Number(dv.getBigUint64(o, true));
  const info: Ktx2Info = {
    vkFormat: u32(12),
    typeSize: u32(16),
    width: u32(20),
    height: u32(24),
    depth: u32(28),
    layerCount: u32(32),
    faceCount: u32(36),
    levelCount: u32(40),
    supercompressionScheme: u32(44),
    levels: [],
    colorModel: -1,
    colorPrimaries: -1,
    transferFunction: -1,
    flags: -1,
  };
  const dfdOffset = u32(48);
  const levelCount = Math.max(1, info.levelCount);
  for (let i = 0; i < levelCount; i++) {
    const o = 80 + i * 24;
    if (o + 24 > b.length) throw new Error("truncated level index");
    info.levels.push({ byteOffset: u64(o), byteLength: u64(o + 8), uncompressedByteLength: u64(o + 16) });
  }
  // DFD: uint32 dfdTotalSize, then basic descriptor block:
  // +4 vendorId(17b)/descriptorType(15b), +8 versionNumber(16b)/descriptorBlockSize(16b),
  // +12 colorModel(8) colorPrimaries(8) transferFunction(8) flags(8)
  if (dfdOffset > 0 && dfdOffset + 16 <= b.length) {
    info.colorModel = b[dfdOffset + 12]!;
    info.colorPrimaries = b[dfdOffset + 13]!;
    info.transferFunction = b[dfdOffset + 14]!;
    info.flags = b[dfdOffset + 15]!;
  }
  return info;
}

/** Problems that make a file unsuitable for a given texture role; empty = OK. */
export function checkKtx2ForRole(info: Ktx2Info, role: "albedo" | "normal" | "orm" | string, expectW: number, expectH: number, fileBytes: number): string[] {
  const p: string[] = [];
  if (info.width !== expectW || info.height !== expectH) p.push(`size ${info.width}×${info.height} ≠ ${expectW}×${expectH}`);
  const full = Math.floor(Math.log2(Math.max(expectW, expectH))) + 1;
  if (info.levelCount !== full) p.push(`mip levels ${info.levelCount} ≠ ${full}`);
  info.levels.forEach((l, i) => {
    if (!(l.byteLength > 0)) p.push(`level ${i} empty`);
    if (l.byteOffset + l.byteLength > fileBytes) p.push(`level ${i} out of range`);
  });
  if (info.colorModel !== DF_MODEL.UASTC) p.push(`colour model ${info.colorModel} ≠ UASTC(166)`);
  const wantTf = role === "albedo" ? DF_TRANSFER.SRGB : DF_TRANSFER.LINEAR;
  if (info.transferFunction !== wantTf) p.push(`transfer ${info.transferFunction} ≠ ${wantTf === 2 ? "sRGB(2)" : "linear(1)"}`);
  if (info.faceCount !== 1 || info.layerCount > 1) p.push("unexpected faces/layers");
  return p;
}
