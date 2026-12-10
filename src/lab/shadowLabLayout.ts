/** Stage 1.2 Shadow Lab layout (engine-independent; shared by the lab and the browser tests). */
export type ShadowZoneId = "sEdge" | "sContact" | "sFoliage" | "sRange" | "sColor";

export const SHADOW_ZONES: readonly { id: ShadowZoneId; label: string; x: number }[] = [
  { id: "sEdge", label: "S1 陰影邊緣", x: 38 },
  { id: "sContact", label: "S2 接地感", x: 50 },
  { id: "sFoliage", label: "S3 植被斑駁", x: 62 },
  { id: "sRange", label: "S4 遠近走廊", x: 78 },
  { id: "sColor", label: "S5 色彩比較（Stage 1.3）", x: 92 },
];

/** Camera placements (ArcRotate): target, radius, alpha, beta. */
export const SHADOW_CAMERAS: Record<ShadowZoneId, { target: [number, number, number]; r: number; alpha: number; beta: number }> = {
  sEdge: { target: [39.5, 0.8, 1.6], r: 10, alpha: -Math.PI / 2, beta: 1.12 },
  sContact: { target: [50, 0.5, 1.4], r: 7.5, alpha: -Math.PI / 2, beta: 1.15 },
  sFoliage: { target: [63.5, 1.4, 1.8], r: 10, alpha: -Math.PI / 2, beta: 1.1 },
  sRange: { target: [78, 1.2, -10], r: 12, alpha: Math.PI / 2, beta: 1.48 },
  sColor: { target: [92, 0.75, 1.4], r: 8.2, alpha: -Math.PI / 2 + 0.12, beta: 1.2 },
};

/** Range corridor: camera eye z (from SHADOW_CAMERAS.sRange) and post distances (m). */
export const RANGE_EYE_Z = -10 + 12 * Math.sin(1.48);
export const RANGE_DISTANCES = [2, 5, 10, 20, 40, 80, 150] as const;

