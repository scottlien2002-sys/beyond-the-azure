/** 蒼穹之境 Beyond the Azure — global project constants (Stage 0). */
export const PROJECT = {
  nameZh: "蒼穹之境",
  nameEn: "Beyond the Azure",
  repository: "beyond-the-azure",
  stage: "Stage 4.10",
  version: "0.4.10-stage4-10",
} as const;

/** 1 Babylon unit = 1 meter. */
export const WORLD_UNITS_PER_METER = 1;

/** Initial engineering targets (NOT measured results). See docs/PERFORMANCE_BUDGET.md. */
export const PERFORMANCE_BUDGET = {
  targetFpsMin: 45,
  targetFpsMax: 60,
  onePercentLowFpsMin: 30,
  drawCallsMax: 250,
  visibleTrianglesMax: 300_000,
  gpuTextureMemoryMBMax: 128,
  shadowLightsMax: 1,
  shadowMapSizeMin: 1024,
  shadowMapSizeMax: 2048,
  soakTestMinutes: 15,
} as const;

/** Device pixel ratio cap for iPhone (render resolution budget). Tunable after real-device tests. */
export const MAX_HARDWARE_SCALING_DPR = 2;
