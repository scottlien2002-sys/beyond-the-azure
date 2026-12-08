/**
 * GPU texture format identification and memory estimation for compressed (KTX2-transcoded)
 * and uncompressed textures. Engine-independent; unit-tested.
 *
 * Estimates, not measurements: WebGL exposes no allocation sizes. Compressed formats are
 * computed per mip level from block counts; uncompressed RGB8 is counted as 4 bytes/texel.
 */

export interface GpuFormatInfo {
  name: string;
  compressed: boolean;
  /** block footprint in texels (1×1 for uncompressed) */
  blockW: number;
  blockH: number;
  /** bytes per block (bytes per texel for uncompressed) */
  blockBytes: number;
  srgb: boolean;
  family: "ASTC" | "BC7" | "ETC2" | "ETC1" | "S3TC" | "PVRTC" | "RGBA8" | "RGBA16F" | "RGBA32F" | "UNKNOWN";
}

/** WebGL compressed-format enums (as used by Babylon InternalTexture.format for KTX2 uploads). */
const GL: Record<number, GpuFormatInfo> = {
  0x93b0: { name: "ASTC 4×4 RGBA", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: false, family: "ASTC" },
  0x93d0: { name: "ASTC 4×4 sRGB8_A8", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: true, family: "ASTC" },
  0x8e8c: { name: "BC7 RGBA (BPTC)", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: false, family: "BC7" },
  0x8e8d: { name: "BC7 sRGB_A (BPTC)", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: true, family: "BC7" },
  0x9278: { name: "ETC2 RGBA8 EAC", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: false, family: "ETC2" },
  0x9279: { name: "ETC2 sRGB8_A8 EAC", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: true, family: "ETC2" },
  0x9274: { name: "ETC2 RGB8", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: false, family: "ETC2" },
  0x9275: { name: "ETC2 sRGB8", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: true, family: "ETC2" },
  0x8d64: { name: "ETC1 RGB", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: false, family: "ETC1" },
  0x83f0: { name: "BC1 RGB (DXT1)", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: false, family: "S3TC" },
  0x83f1: { name: "BC1 RGBA (DXT1)", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: false, family: "S3TC" },
  0x83f3: { name: "BC3 RGBA (DXT5)", compressed: true, blockW: 4, blockH: 4, blockBytes: 16, srgb: false, family: "S3TC" },
  0x8c02: { name: "PVRTC RGBA 4bpp", compressed: true, blockW: 4, blockH: 4, blockBytes: 8, srgb: false, family: "PVRTC" },
};

const UNCOMPRESSED_RGBA8: GpuFormatInfo = { name: "RGBA8（未壓縮）", compressed: false, blockW: 1, blockH: 1, blockBytes: 4, srgb: false, family: "RGBA8" };
const RGBA16F: GpuFormatInfo = { name: "RGBA16F", compressed: false, blockW: 1, blockH: 1, blockBytes: 8, srgb: false, family: "RGBA16F" };
const RGBA32F: GpuFormatInfo = { name: "RGBA32F", compressed: false, blockW: 1, blockH: 1, blockBytes: 16, srgb: false, family: "RGBA32F" };

/**
 * Identify the GPU format from Babylon's InternalTexture.format / .type.
 * Babylon TEXTURETYPE: 0 = UNSIGNED_BYTE, 1 = FLOAT, 2 = HALF_FLOAT.
 */
export function identifyFormat(format: number | undefined, type: number | undefined): GpuFormatInfo {
  if (format !== undefined && GL[format]) return GL[format]!;
  if (type === 2) return RGBA16F;
  if (type === 1) return RGBA32F;
  return format !== undefined && format > 0x1000 && !GL[format] && format !== 0x8058 && format !== 0x1908 && format !== 0x8c43
    ? { ...UNCOMPRESSED_RGBA8, name: `未知格式 0x${format.toString(16)}`, family: "UNKNOWN" }
    : UNCOMPRESSED_RGBA8;
}

export function mipLevelsFull(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(1, width, height))) + 1;
}

/** Exact block-based size of a mip chain (levels counted from the full-size level). */
export function estimateBytes(width: number, height: number, f: GpuFormatInfo, levels: number, faces = 1): number {
  let total = 0;
  for (let l = 0; l < levels; l++) {
    const w = Math.max(1, width >> l);
    const h = Math.max(1, height >> l);
    total += Math.ceil(w / f.blockW) * Math.ceil(h / f.blockH) * f.blockBytes;
  }
  return total * faces;
}

export interface Ktx2Caps {
  astc: boolean;
  bptc: boolean;
  etc2: boolean;
  s3tc: boolean;
}

export interface Ktx2DecoderPrefs {
  forceRGBA?: boolean;
  useRGBAIfASTCBC7NotAvailableWhenUASTC?: boolean;
}

/**
 * Expected transcode target for UASTC sources (mirrors Babylon's KTX2 decoder priority):
 * ASTC 4×4 → BC7 → (ETC2 RGBA unless RGBA is preferred) → uncompressed RGBA8.
 * Used only to DISPLAY the expectation next to the format actually reported by the GPU upload.
 */
export function expectedUastcTarget(caps: Ktx2Caps, prefs: Ktx2DecoderPrefs = {}): GpuFormatInfo["family"] {
  if (prefs.forceRGBA) return "RGBA8";
  if (caps.astc) return "ASTC";
  if (caps.bptc) return "BC7";
  if (prefs.useRGBAIfASTCBC7NotAvailableWhenUASTC) return "RGBA8";
  if (caps.etc2) return "ETC2";
  return "RGBA8";
}

export function mib(bytes: number): number {
  return bytes / 1048576;
}
