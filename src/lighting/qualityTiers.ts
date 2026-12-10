/**
 * Stage 1.5 — quality tiers (engine-independent, unit-tested).
 *
 * Provisional: none of these is an iPhone-verified "best" configuration. "medium" is the default
 * because it keeps the cost of the configuration already measured on iPhone in Stage 0/1.1
 * (device-pixel-ratio cap 2, native MSAA, single 1024 PCF shadow map, no post-process pipeline).
 */
import type { ShadowConfig } from "./shadowConfig.ts";

export type QualityTier = "low" | "medium" | "high";

export interface QualityProfile {
  id: QualityTier;
  label: string;
  /** render resolution: hardware scaling = 1 / min(devicePixelRatio, dprCap) */
  dprCap: number;
  shadow: Partial<ShadowConfig>;
  /** texture anisotropic filtering level for material maps */
  anisotropy: number;
  /** anti-aliasing: native canvas MSAA is always on; when the post pipeline exists it gets `pipelineSamples` */
  aa: { nativeMsaa: true; fxaa: boolean; pipelineSamples: number };
  /** post-processing */
  bloom: boolean;
  textures: "ktx2";
  /** Stage 2 forest: LOD distance and ground-cover radius multipliers (vegetation is never removed from the map) */
  vegetation: { lodScale: number; groundRadiusScale: number };
  /** shadow distance shown in docs (m) */
  notes: string;
}

export const QUALITY_TIERS: Record<QualityTier, QualityProfile> = {
  low: {
    id: "low",
    label: "低畫質",
    dprCap: 1.5,
    shadow: { technique: "pcf", mapSize: 1024, quality: "low", distance: 30, cascades: 2, redTarget: false },
    anisotropy: 1,
    aa: { nativeMsaa: true, fxaa: false, pipelineSamples: 1 },
    bloom: false,
    textures: "ktx2",
    vegetation: { lodScale: 0.75, groundRadiusScale: 0.7 },
    notes: "解析度上限 1.5×DPR；單張 PCF 1024（低）30 m；無後處理管線（保留原生 MSAA）",
  },
  medium: {
    id: "medium",
    label: "中畫質（預設）",
    dprCap: 2,
    shadow: { technique: "pcf", mapSize: 1024, quality: "medium", distance: 30, cascades: 2, redTarget: false },
    anisotropy: 4,
    aa: { nativeMsaa: true, fxaa: false, pipelineSamples: 1 },
    bloom: false,
    textures: "ktx2",
    vegetation: { lodScale: 1, groundRadiusScale: 1 },
    notes: "與 Stage 0/1.1 iPhone 實測配置同成本：2×DPR、單張 PCF 1024（中）、原生 MSAA、無後處理管線",
  },
  high: {
    id: "high",
    label: "高畫質（待 iPhone 驗證）",
    dprCap: 2,
    shadow: { technique: "csm", csmFilter: "pcf", mapSize: 1024, quality: "medium", cascades: 2, distance: 60, redTarget: false },
    anisotropy: 8,
    aa: { nativeMsaa: true, fxaa: false, pipelineSamples: 4 },
    bloom: true,
    textures: "ktx2",
    vegetation: { lodScale: 1.05, groundRadiusScale: 1.05 },
    notes: "2×DPR、CSM 2 層 PCF 1024 60 m、各向異性 8、HDR 管線（Bloom＋4× MSAA RT）",
  },
};

export const DEFAULT_TIER: QualityTier = "medium";

export function hardwareScaling(dpr: number, tier: QualityTier): number {
  return 1 / Math.max(1, Math.min(dpr || 1, QUALITY_TIERS[tier].dprCap));
}

/** Estimated colour + depth framebuffer bytes at a CSS size (native MSAA ×4 counted as 4 samples). */
export function framebufferBytes(cssW: number, cssH: number, dpr: number, tier: QualityTier): number {
  const s = 1 / hardwareScaling(dpr, tier);
  const px = Math.round(cssW * s) * Math.round(cssH * s);
  const native = px * (4 + 4) * 4; // RGBA8 + D24S8, 4× MSAA
  const p = QUALITY_TIERS[tier];
  // HDR pipeline: half-float scene RT (+ MSAA renderbuffer) and the bloom chain at ½ scale
  const pipeline = p.bloom || p.aa.fxaa ? px * 8 * (p.aa.pipelineSamples > 1 ? 1 + p.aa.pipelineSamples : 1) + (p.bloom ? (px / 4) * 8 * 3 : 0) + px * 4 : 0;
  return native + pipeline;
}

export function parseTier(v: string | null | undefined): QualityTier | null {
  return v === "low" || v === "medium" || v === "high" ? v : null;
}
