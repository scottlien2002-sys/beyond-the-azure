import type { Scene } from "@babylonjs/core/scene";
import type { ShadowSystem } from "./shadowSystem.ts";
import type { ColorPipeline } from "./colorPipeline.ts";
import type { TextureCache } from "./textureCache.ts";
import { QUALITY_TIERS, DEFAULT_TIER, framebufferBytes, hardwareScaling, parseTier, type QualityTier } from "../lighting/qualityTiers.ts";

const STORE_KEY = "bta.quality.v1";

export interface QualityInfo {
  tier: QualityTier;
  label: string;
  hardwareScaling: number;
  expectedScaling: number;
  renderWidth: number;
  renderHeight: number;
  anisotropy: number;
  appliedAnisotropy: number[];
  shadowLabel: string;
  bloom: boolean;
  pipelineSamples: number;
  framebufferEstimateBytes: number;
  lastSwitchMs: number | null;
  switches: number;
  saved: boolean;
}

/**
 * Applies a quality tier across the renderer in one place: render resolution, shadow
 * configuration, post-processing (bloom / MSAA samples of the HDR pipeline), texture filtering.
 * Switching is idempotent and never creates a second engine, scene or render loop.
 */
export class QualityManager {
  tier: QualityTier = DEFAULT_TIER;
  lastSwitchMs: number | null = null;
  switches = 0;
  private saved = false;
  private busy = false;
  /** set by the engine boot: applies the render-resolution cap (and keeps it across resize / rotation) */
  setDprCap: (cap: number) => void = () => {};
  /** Stage 4-R1.2: 3D render scale on top of the tier's resolution (set by the engine boot) */
  private applyRenderScale: (s: number) => void = () => {};
  renderScale = 1;
  set setRenderScale(fn: (s: number) => void) { this.applyRenderScale = fn; }
  /** 1 = the tier's own resolution; the tier itself (materials, geometry, shadows) is not touched */
  useRenderScale(s: number): void {
    if (Math.abs(s - this.renderScale) < 1e-6) return;
    this.renderScale = s;
    this.applyRenderScale(s);
  }
  /** set by the lab: Stage 2 forest vegetation detail (LOD distances, ground-cover radius) */
  setVegetationDetail: (d: { lodScale: number; groundRadiusScale: number }) => void = () => {};
  /** set by the lab: Stage 3 world features that scale by tier (water ripples, particles, light shafts) */
  setWorldTier: (t: QualityTier) => void = () => {};

  constructor(
    private readonly scene: Scene,
    private readonly shadows: ShadowSystem,
    private readonly color: ColorPipeline,
    private readonly cache: TextureCache,
  ) {
    // boot state = the default tier (no apply() needed: medium equals the engine/shadow boot config)
    const p = QUALITY_TIERS[this.tier];
    color.post = { fxaa: p.aa.fxaa, bloomAllowed: p.bloom, samples: p.aa.pipelineSamples };
    cache.anisotropy = p.anisotropy;
  }

  isBusy(): boolean {
    return this.busy;
  }

  async apply(tier: QualityTier): Promise<{ ms: number }> {
    if (this.busy) throw new Error("quality switch already in progress");
    this.busy = true;
    const t0 = performance.now();
    try {
      const p = QUALITY_TIERS[tier];
      this.tier = tier;
      this.setDprCap(p.dprCap);
      this.cache.setAnisotropy(p.anisotropy);
      this.setVegetationDetail(p.vegetation);
      this.setWorldTier(tier);
      this.color.setPost({ fxaa: p.aa.fxaa, bloomAllowed: p.bloom, samples: p.aa.pipelineSamples });
      await this.shadows.apply({ ...p.shadow });
      const ms = performance.now() - t0;
      this.lastSwitchMs = ms;
      this.switches++;
      return { ms };
    } finally {
      this.busy = false;
    }
  }

  save(): boolean {
    try {
      localStorage.setItem(STORE_KEY, this.tier);
      this.saved = true;
      return true;
    } catch {
      return false;
    }
  }

  stored(): QualityTier | null {
    try {
      return parseTier(localStorage.getItem(STORE_KEY));
    } catch {
      return null;
    }
  }

  info(): QualityInfo {
    const p = QUALITY_TIERS[this.tier];
    const e = this.scene.getEngine();
    return {
      tier: this.tier,
      label: p.label,
      hardwareScaling: e.getHardwareScalingLevel(),
      expectedScaling: hardwareScaling(window.devicePixelRatio || 1, this.tier) / this.renderScale,
      renderWidth: e.getRenderWidth(),
      renderHeight: e.getRenderHeight(),
      anisotropy: this.cache.anisotropy,
      appliedAnisotropy: this.cache.anisotropyLevels(),
      shadowLabel: this.shadows.info().label,
      bloom: p.bloom,
      pipelineSamples: p.aa.pipelineSamples,
      framebufferEstimateBytes: framebufferBytes(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, this.tier),
      lastSwitchMs: this.lastSwitchMs,
      switches: this.switches,
      saved: this.saved,
    };
  }
}
