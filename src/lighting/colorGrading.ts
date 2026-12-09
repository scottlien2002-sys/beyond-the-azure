/**
 * Stage 1.3 — cinematic colour, exposure and tone mapping model (engine-independent, unit-tested).
 *
 * Everything here maps 1:1 onto Babylon.js ImageProcessingConfiguration / ColorCurves /
 * DefaultRenderingPipeline settings (applied by src/lab/colorPipeline.ts).
 */

export type ToneMapping = "standard" | "aces" | "khrNeutral";

/** ColorCurves zone: hue in degrees (0–360), density 0–100 (tint strength), saturation −100…100, exposure −100…100 */
export interface CurveZone {
  hue: number;
  density: number;
  saturation: number;
  exposure: number;
}

export interface ColorGrade {
  id: string;
  label: string;
  toneMapping: ToneMapping;
  exposure: number;
  contrast: number;
  curves: { global: CurveZone; highlights: CurveZone; midtones: CurveZone; shadows: CurveZone } | null;
  bloom: { threshold: number; weight: number; kernel: number; scale: number } | null;
  vignette: { weight: number } | null;
}

const Z = (hue = 0, density = 0, saturation = 0, exposure = 0): CurveZone => ({ hue, density, saturation, exposure });

/**
 * Candidate grades. "baseline" is the accepted Stage 1.1/1.2 look (neutral reference for material
 * checks). A/B/C are the Stage 1.3 candidates compared on a fixed camera. Global hue/density is
 * the white balance (warm, because the blue HDRI sky otherwise gives sunlit ground a cool cast:
 * lit ground R−B was −6 under the neutral baseline in CI); warm highlights
 * (hue ≈ 35–45°, orange) and cool shadows (hue ≈ 200–220°, blue) follow ART_DIRECTION.
 */
export const COLOR_GRADES: readonly ColorGrade[] = [
  { id: "baseline", label: "基準（Stage 1.1）", toneMapping: "aces", exposure: 1.0, contrast: 1.0, curves: null, bloom: null, vignette: null },
  {
    id: "natural",
    label: "A 自然寫實",
    toneMapping: "khrNeutral",
    exposure: 1.0,
    contrast: 1.08,
    curves: { global: Z(35, 6, 6, 0), highlights: Z(40, 10, 0, 0), midtones: Z(0, 0, 4, 0), shadows: Z(210, 10, -4, 0) },
    bloom: null,
    vignette: null,
  },
  {
    id: "cinematic",
    label: "B 電影暖陽",
    toneMapping: "aces",
    exposure: 1.12,
    contrast: 1.12,
    curves: { global: Z(35, 10, 10, 0), highlights: Z(38, 20, 4, 0), midtones: Z(30, 6, 8, 0), shadows: Z(215, 16, -6, 6) },
    bloom: { threshold: 0.85, weight: 0.12, kernel: 48, scale: 0.5 },
    vignette: { weight: 1.2 },
  },
  {
    id: "fantasy",
    label: "C 柔和奇幻",
    toneMapping: "aces",
    exposure: 1.18,
    contrast: 1.04,
    curves: { global: Z(38, 8, 16, 0), highlights: Z(45, 14, 6, 0), midtones: Z(90, 4, 12, 0), shadows: Z(200, 20, 0, 10) },
    bloom: { threshold: 0.75, weight: 0.22, kernel: 64, scale: 0.5 },
    vignette: { weight: 0.8 },
  },
];

/**
 * Grade used by the game-facing areas (S5 colour zone, ground area, Stage 1.6 showcase). Neutral lab
 * areas use "baseline". Provisional default = A 自然寫實: on the three natural showcase views it is
 * the closest to the concept-art statistics (mean L 98.4 vs 100.2) with no clipping / crushed
 * blacks, no post-process pipeline cost and no vignette (docs/decisions/STAGE1_3_COLOR.md).
 */
export const DEFAULT_GAME_GRADE = "natural";

export function gradeById(id: string): ColorGrade | undefined {
  return COLOR_GRADES.find((g) => g.id === id);
}

/** Tonal statistics of a frame (8-bit sRGB). Computed by the browser tests and by the in-game self test. */
export interface FrameStats {
  meanL: number;
  p5: number;
  p50: number;
  p95: number;
  /** fraction of pixels with luminance ≥ 250 */
  clipped: number;
  /** fraction of pixels with luminance ≤ 6 */
  crushed: number;
  /** mean HSV saturation 0–1 */
  saturation: number;
  /** mean (R − B) over the brightest 20 % (positive = warm) */
  warmHighlights: number;
  /** mean (R − B) over the darkest 20 % */
  warmShadows: number;
}

export function frameStats(rgba: ArrayLike<number>, stride = 1): FrameStats {
  const L: number[] = [];
  const RB: number[] = [];
  let sat = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4 * stride) {
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    L.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
    RB.push(r - b);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sat += mx > 0 ? (mx - mn) / mx : 0;
  }
  const n = L.length || 1;
  const idx = L.map((_, i) => i).sort((a, b) => L[a]! - L[b]!);
  const pct = (p: number) => L[idx[Math.min(n - 1, Math.floor(p * n))]!]!;
  const lo = idx.slice(0, Math.max(1, Math.floor(0.2 * n)));
  const hi = idx.slice(Math.floor(0.8 * n));
  const avg = (ix: number[], a: number[]) => ix.reduce((t, i) => t + a[i]!, 0) / Math.max(1, ix.length);
  return {
    meanL: L.reduce((t, v) => t + v, 0) / n,
    p5: pct(0.05),
    p50: pct(0.5),
    p95: pct(0.95),
    clipped: L.filter((v) => v >= 250).length / n,
    crushed: L.filter((v) => v <= 6).length / n,
    saturation: sat / n,
    warmHighlights: avg(hi, RB),
    warmShadows: avg(lo, RB),
  };
}

/**
 * Hard limits from ART_DIRECTION (no blown highlights, no crushed shadows, warm light) and a
 * distance to the concept art's tonal statistics. Lower score = closer. A grade that breaks a
 * limit is never selected, whatever its score.
 */
export function gradeVerdict(s: FrameStats, target: FrameStats): { ok: boolean; violations: string[]; score: number } {
  const v: string[] = [];
  if (s.clipped > 0.01) v.push(`過曝 ${(s.clipped * 100).toFixed(2)}% > 1%`);
  if (s.crushed > 0.02) v.push(`死黑 ${(s.crushed * 100).toFixed(2)}% > 2%`);
  if (s.warmHighlights <= 0) v.push("亮部不偏暖");
  if (s.saturation > target.saturation * 1.35) v.push(`飽和度過高 ${s.saturation.toFixed(3)}`);
  const score =
    Math.abs(s.meanL - target.meanL) / 40 +
    Math.abs(s.p95 - target.p95) / 40 +
    Math.abs(s.p5 - target.p5) / 30 +
    Math.abs(s.saturation - target.saturation) / 0.1 +
    // light-vs-shadow temperature contrast: warmer highlights than shadows is the art direction
    Math.max(0, s.warmShadows - s.warmHighlights) / 20;
  return { ok: v.length === 0, violations: v, score };
}

/** Concept-art statistics of docs/references/BTA_ART_TARGET_001.png (measured 2026-12-09, 640 px wide). */
export const ART_TARGET_STATS: FrameStats = {
  meanL: 100.2,
  p5: 26.4,
  p50: 88.7,
  p95: 210.5,
  clipped: 0.0047,
  crushed: 0.0054,
  saturation: 0.374,
  warmHighlights: 13.3,
  warmShadows: 16.4,
};
