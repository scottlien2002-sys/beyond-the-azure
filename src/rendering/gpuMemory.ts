/**
 * GPU memory ESTIMATES (not measurements: WebGL exposes no allocation sizes).
 * bytes = Σ faces × w × h × bytesPerTexel, mip chain adds ≈ 1/3.
 * RGB 8-bit images are counted as 4 bytes/texel (drivers pad RGB8 to RGBA8).
 */

export type TexelFormat = "rgba8" | "rgba16f" | "rgba32f" | "astc4x4" | "etc2rgba";

const BYTES: Record<TexelFormat, number> = { rgba8: 4, rgba16f: 8, rgba32f: 16, astc4x4: 1, etc2rgba: 1 };

export interface TextureEstimateInput {
  width: number;
  height: number;
  cube?: boolean;
  mipmaps?: boolean;
  format?: TexelFormat;
}

export function estimateTextureBytes(t: TextureEstimateInput): number {
  if (!(t.width > 0) || !(t.height > 0)) return 0;
  const faces = t.cube ? 6 : 1;
  const base = faces * t.width * t.height * BYTES[t.format ?? "rgba8"];
  return Math.round(t.mipmaps === false ? base : (base * 4) / 3);
}

export function mb(bytes: number): number {
  return bytes / (1024 * 1024);
}

/** Babylon Constants.TEXTURETYPE_* → texel format (UNSIGNED_BYTE=0, FLOAT=1, HALF_FLOAT=2). */
export function formatFromBabylonType(type: number | undefined): TexelFormat {
  if (type === 1) return "rgba32f";
  if (type === 2) return "rgba16f";
  return "rgba8";
}
