/**
 * Shadow configuration model (engine-independent, unit-tested). Stage 1.2.
 *
 * Technique = how shadows are filtered on a single shadow map; CSM = how the view range is split
 * over several maps (cascades), combined with one of the filters CSM supports in Babylon.js.
 */

export type ShadowTechnique = "off" | "hard" | "pcf" | "pcss" | "csm";
export type CsmFilter = "none" | "pcf" | "pcss";
export type ShadowQuality = "low" | "medium" | "high";

export interface ShadowConfig {
  technique: ShadowTechnique;
  /** filter used inside the cascades when technique = "csm" */
  csmFilter: CsmFilter;
  mapSize: number;
  cascades: number;
  /**
   * Effective shadow distance in metres. CSM: shadowMaxZ (view depth). Single map: only casters
   * within this horizontal distance of the camera target are rendered into the map.
   */
  distance: number;
  bias: number;
  normalBias: number;
  quality: ShadowQuality;
  /** PCSS penumbra size (Babylon contactHardeningLightSizeUVRatio) */
  lightSizeUV: number;
  /** CSM split blend between log (1) and uniform (0) */
  lambda: number;
  stabilize: boolean;
  /** CSM cascade blend percentage (0–1) */
  blend: number;
  /**
   * Store shadow depth in a single-channel (R) colour target instead of RGBA (Babylon
   * useRedTextureType): ¼ of the colour-RT memory, same depth values. Off by default until verified
   * on iPhone (the accepted Stage 1.1 used RGBA16F).
   */
  redTarget: boolean;
}

export const MAP_SIZES = [512, 1024, 2048] as const;
/** diagnostic only — never a default without iPhone acceptance */
export const DIAGNOSTIC_MAP_SIZES = [4096] as const;
export const CASCADE_COUNTS = [2, 3] as const;
export const DIAGNOSTIC_CASCADE_COUNTS = [4] as const;
export const DISTANCES = [20, 30, 40, 60, 100, 150] as const;

/**
 * Lab default: same technique / resolution as the accepted Stage 1.1 (single 1024 map, PCF medium).
 * Biases come from the Stage 1.2 CI bias study (reports/stage1-2-shadow-e2e.json → biasStudy):
 * Stage 1.2 fits the light depth range tightly around the casters (~21 m in the Shadow Lab instead
 * of the camera's 0.1–2000 m), so Babylon's default bias 0.00005 now shows acne. bias 0.002 +
 * normalBias 0.03 is the smallest pair in the study that is acne-free for Hard, PCF, PCSS and CSM
 * while the cube contact shadow stays attached (no Peter Panning at the 6 cm contact probe).
 */
export const DEFAULT_SHADOW: ShadowConfig = {
  technique: "pcf",
  csmFilter: "pcf",
  mapSize: 1024,
  cascades: 3,
  // single map: casters within 30 m of the camera focus (1024 map ≈ 6 cm texels); CSM tests use 60 m
  distance: 30,
  bias: 0.002,
  normalBias: 0.03,
  quality: "medium",
  // PCSS penumbra as a fraction of the shadow-map width: 0.1 gave metre-wide noisy penumbrae in CI
  lightSizeUV: 0.02,
  lambda: 0.7,
  stabilize: true,
  blend: 0.1,
  redTarget: false,
};

export const BIAS_STEPS = [0, 0.00005, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.02] as const;
export const NORMAL_BIAS_STEPS = [0, 0.01, 0.02, 0.03, 0.05, 0.1] as const;
export const LIGHT_SIZE_STEPS = [0.005, 0.01, 0.02, 0.05, 0.1] as const;

export function clampShadow(c: ShadowConfig): ShadowConfig {
  const sizes = [...MAP_SIZES, ...DIAGNOSTIC_MAP_SIZES] as number[];
  return {
    ...c,
    mapSize: sizes.includes(c.mapSize) ? c.mapSize : DEFAULT_SHADOW.mapSize,
    cascades: Math.max(2, Math.min(4, Math.round(c.cascades))),
    distance: Math.max(5, Math.min(400, c.distance)),
    bias: Math.max(0, Math.min(0.1, c.bias)),
    normalBias: Math.max(0, Math.min(0.5, c.normalBias)),
    lightSizeUV: Math.max(0.005, Math.min(1, c.lightSizeUV)),
    lambda: Math.max(0, Math.min(1, c.lambda)),
    blend: Math.max(0, Math.min(1, c.blend)),
  };
}

/** Changing these needs a new generator (and render target); the rest is applied in place. */
export function needsRebuild(a: ShadowConfig, b: ShadowConfig): boolean {
  return a.technique !== b.technique || a.mapSize !== b.mapSize || a.redTarget !== b.redTarget || (b.technique === "csm" && (a.cascades !== b.cascades || a.csmFilter !== b.csmFilter));
}

export interface ShadowCaps {
  webgl2: boolean;
  /** depth textures usable for comparison sampling (WebGL2) */
  depthTextureComparison: boolean;
  maxTextureSize: number;
  textureFloatRender: boolean;
  textureHalfFloatRender: boolean;
}

export interface Support {
  ok: boolean;
  reason: string;
}

/** Which options are usable on this GPU, with the reason when not (shown in the panel). */
export function supportOf(c: Pick<ShadowConfig, "technique" | "csmFilter" | "mapSize"> & { redTarget?: boolean }, caps: ShadowCaps): Support {
  // single-channel float colour target needs float/half-float colour rendering (the same extension
  // that makes the accepted RGBA16F target renderable); otherwise the RGBA fallback is used
  if (c.redTarget && c.technique !== "off" && !(caps.webgl2 && (caps.textureHalfFloatRender || caps.textureFloatRender))) {
    return { ok: false, reason: "緊湊 RT（R16F/R32F）需要 WebGL2 浮點顏色渲染；請使用 RGBA" };
  }
  if (c.technique !== "off" && c.mapSize > caps.maxTextureSize) return { ok: false, reason: `Shadow Map ${c.mapSize} 超過 GPU 最大貼圖 ${caps.maxTextureSize}` };
  const needsCompare = c.technique === "pcf" || c.technique === "pcss" || (c.technique === "csm" && c.csmFilter !== "none");
  if (needsCompare && !(caps.webgl2 && caps.depthTextureComparison)) return { ok: false, reason: "PCF／PCSS 需要 WebGL2 深度比較貼圖" };
  if (c.technique === "csm" && !caps.webgl2) return { ok: false, reason: "CSM 需要 WebGL2（2D Array 貼圖）" };
  if ((c.technique === "hard" || (c.technique === "csm" && c.csmFilter === "none")) && !caps.textureFloatRender && !caps.textureHalfFloatRender) {
    return { ok: true, reason: "無浮點渲染貼圖：深度精度降為 8-bit 打包" };
  }
  return { ok: true, reason: "" };
}

/**
 * CSM split depths (view-space Z, metres), same formula as Babylon's
 * CascadedShadowGenerator.splitFrustum(): practical split scheme blending log and uniform
 * splits by lambda over [near, min(shadowMaxZ, far)].
 */
export function cascadeSplits(near: number, far: number, shadowMaxZ: number, cascades: number, lambda: number): number[] {
  const cameraRange = far - near;
  const maxDistance = shadowMaxZ < far && shadowMaxZ >= near ? Math.min((shadowMaxZ - near) / cameraRange, 1) : 1;
  const minZ = near;
  const maxZ = near + maxDistance * cameraRange;
  const range = maxZ - minZ;
  const ratio = maxZ / minZ;
  const out: number[] = [];
  for (let i = 0; i < cascades; i++) {
    const p = (i + 1) / cascades;
    const log = minZ * Math.pow(ratio, p);
    const uniform = minZ + range * p;
    out.push(lambda * (log - uniform) + uniform);
  }
  return out;
}

/** Bytes of a shadow render target (no mips); layers = cascades for CSM (2D array). */
export function shadowTargetBytes(size: number, bytesPerTexel: number, layers = 1): number {
  return size * size * bytesPerTexel * layers;
}

export function techniqueLabel(c: Pick<ShadowConfig, "technique" | "csmFilter" | "cascades">): string {
  switch (c.technique) {
    case "off":
      return "關閉";
    case "hard":
      return "Hard（無濾波）";
    case "pcf":
      return "PCF";
    case "pcss":
      return "PCSS（Contact Hardening）";
    case "csm":
      return `CSM ${c.cascades} 層 + ${c.csmFilter === "none" ? "無濾波" : c.csmFilter.toUpperCase()}`;
  }
}

/** Stable key for per-mode performance segments. */
export function shadowModeKey(c: ShadowConfig): string {
  if (c.technique === "off") return "off";
  const r = c.redTarget ? "-r" : "";
  if (c.technique === "csm") return `csm${c.cascades}-${c.csmFilter}-${c.mapSize}${r}`;
  return `${c.technique}-${c.mapSize}${r}`;
}
