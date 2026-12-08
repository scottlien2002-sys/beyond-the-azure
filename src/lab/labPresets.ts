/**
 * Fixed baseline values for the Stage 1.1 Rendering Lab (engine-independent, unit-tested).
 * Tone mapping / exposure are FIXED here; their comparison belongs to Stage 1.3.
 */

export type HdriPresetId = "off" | "low" | "mid" | "high";

export interface HdriPreset {
  id: HdriPresetId;
  label: string;
  /** scene.environmentIntensity for IBL; 0 + no texture for "off" */
  iblIntensity: number;
  /** background sky brightness (texture.level) */
  backgroundLevel: number;
  useHdri: boolean;
}

export const HDRI_PRESETS: readonly HdriPreset[] = [
  { id: "off", label: "A 無 HDRI", iblIntensity: 0, backgroundLevel: 0, useHdri: false },
  { id: "low", label: "B 低強度", iblIntensity: 0.5, backgroundLevel: 0.6, useHdri: true },
  { id: "mid", label: "C 中強度", iblIntensity: 1.0, backgroundLevel: 1.0, useHdri: true },
  { id: "high", label: "D 高強度", iblIntensity: 1.6, backgroundLevel: 1.4, useHdri: true },
];

export const NORMAL_LEVELS = [0, 0.5, 1, 2] as const;
export const NORMAL_LEVEL_LABELS = ["關閉 0", "低 0.5", "標準 1.0", "高 2.0"] as const;

export const BASELINE = {
  toneMapping: "ACES",
  exposure: 1.0,
  contrast: 1.0,
  sunIntensity: 2.2,
  /** warm sun, linear RGB */
  sunColor: [1.0, 0.94, 0.86] as const,
  /** "off" preset clear colour (sRGB hex) */
  offClearColor: "#8fa3b8",
  shadowMapSize: 1024,
  /** 180°: puts this HDRI's sun on the camera side (front-left) so test zones are front-lit */
  defaultRotationDeg: 180,
  rotationStepDeg: 45,
} as const;

/** 5 × 5 metallic / roughness matrix. Row = roughness, column = metallic. */
export function matrixValues(steps = 5): { metallic: number; roughness: number; row: number; col: number }[] {
  const out: { metallic: number; roughness: number; row: number; col: number }[] = [];
  for (let row = 0; row < steps; row++) {
    for (let col = 0; col < steps; col++) {
      out.push({ metallic: col / (steps - 1), roughness: row / (steps - 1), row, col });
    }
  }
  return out;
}

/** Colour-space swatches (sRGB values; converted to linear for albedo). */
export const SWATCHES = [
  { id: "grey18", label: "中性灰 18%", srgb: "#767676" },
  { id: "white", label: "白（反照率 0.8）", srgb: "#e7e7e7" },
  { id: "black", label: "黑（反照率 0.04）", srgb: "#383838" },
  { id: "green", label: "自然綠", srgb: "#5b7432" },
  { id: "wood", label: "木材棕", srgb: "#6e5038" },
  { id: "rock", label: "岩石灰", srgb: "#7d7a72" },
] as const;

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

export type ZoneId = "overview" | "matrix" | "natural" | "normal" | "color";
export const ZONES: readonly { id: ZoneId; label: string; x: number }[] = [
  { id: "overview", label: "總覽", x: 0 },
  { id: "matrix", label: "A 金屬/粗糙度", x: -18 },
  { id: "natural", label: "B 自然材質", x: -6 },
  { id: "normal", label: "C Normal Map", x: 6 },
  { id: "color", label: "D 色彩空間", x: 18 },
];
