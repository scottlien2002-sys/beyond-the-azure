import type { Scene } from "@babylonjs/core/scene";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";
import { COLOR_GRADES, gradeById, type ColorGrade, type ToneMapping } from "../lighting/colorGrading.ts";

export interface PostFxSettings {
  /** FXAA post-process anti-aliasing (Stage 1.5 quality tiers) */
  fxaa: boolean;
  /** allow bloom when the grade asks for it (quality tiers may forbid it) */
  bloomAllowed: boolean;
  /** MSAA samples of the pipeline's HDR render target (the canvas MSAA does not apply inside it) */
  samples: number;
}

export interface ColorInfo {
  gradeId: string;
  label: string;
  toneMapping: ToneMapping;
  toneMappingApplied: string;
  khrNeutralSupported: boolean;
  exposure: number;
  contrast: number;
  curves: boolean;
  bloom: { threshold: number; weight: number; kernel: number; scale: number } | null;
  vignette: number | null;
  fxaa: boolean;
  samples: number;
  pipelineActive: boolean;
  pipelineBuilds: number;
  pipelineDisposals: number;
  lastSwitchMs: number | null;
  manual: boolean;
}

/** Babylon 9 constant (KHR_materials… PBR Neutral); read dynamically so older type defs do not break the build. */
function khrNeutralConstant(): number | null {
  const v = (ImageProcessingConfiguration as unknown as Record<string, unknown>).TONEMAPPING_KHR_PBR_NEUTRAL;
  return typeof v === "number" ? v : null;
}

/**
 * Applies a colour grade (tone mapping, exposure, contrast, colour curves, vignette) and owns the
 * optional DefaultRenderingPipeline used for bloom / FXAA. The pipeline only exists while bloom or
 * FXAA is actually used, so the accepted baseline keeps the cheaper in-material image processing.
 */
export class ColorPipeline {
  grade: ColorGrade = COLOR_GRADES[0]!;
  post: PostFxSettings = { fxaa: false, bloomAllowed: true, samples: 1 };
  pipeline: DefaultRenderingPipeline | null = null;
  pipelineBuilds = 0;
  pipelineDisposals = 0;
  lastSwitchMs: number | null = null;
  /** true once the user picked a grade by hand (area defaults no longer override it) */
  manual = false;

  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
  ) {}

  setGrade(id: string, manual = false): void {
    const g = gradeById(id);
    if (!g) throw new Error(`unknown grade ${id}`);
    const t0 = performance.now();
    this.grade = g;
    if (manual) this.manual = true;
    this.apply();
    this.lastSwitchMs = performance.now() - t0;
  }

  setPost(p: Partial<PostFxSettings>): void {
    this.post = { ...this.post, ...p };
    this.apply();
  }

  private toneMappingConstant(t: ToneMapping): { value: number; applied: string } {
    if (t === "khrNeutral") {
      const k = khrNeutralConstant();
      if (k !== null) return { value: k, applied: "KHR PBR Neutral" };
      return { value: ImageProcessingConfiguration.TONEMAPPING_ACES, applied: "ACES（KHR Neutral 不支援，退回）" };
    }
    if (t === "standard") return { value: ImageProcessingConfiguration.TONEMAPPING_STANDARD, applied: "Standard" };
    return { value: ImageProcessingConfiguration.TONEMAPPING_ACES, applied: "ACES" };
  }

  apply(): void {
    const g = this.grade;
    const ip = this.scene.imageProcessingConfiguration;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = this.toneMappingConstant(g.toneMapping).value;
    ip.exposure = g.exposure;
    ip.contrast = g.contrast;
    if (g.curves) {
      const c = new ColorCurves();
      const z = g.curves;
      c.globalHue = z.global.hue;
      c.globalDensity = z.global.density;
      c.globalSaturation = z.global.saturation;
      c.globalExposure = z.global.exposure;
      c.highlightsHue = z.highlights.hue;
      c.highlightsDensity = z.highlights.density;
      c.highlightsSaturation = z.highlights.saturation;
      c.highlightsExposure = z.highlights.exposure;
      c.midtonesHue = z.midtones.hue;
      c.midtonesDensity = z.midtones.density;
      c.midtonesSaturation = z.midtones.saturation;
      c.midtonesExposure = z.midtones.exposure;
      c.shadowsHue = z.shadows.hue;
      c.shadowsDensity = z.shadows.density;
      c.shadowsSaturation = z.shadows.saturation;
      c.shadowsExposure = z.shadows.exposure;
      ip.colorCurves = c;
      ip.colorCurvesEnabled = true;
    } else {
      ip.colorCurvesEnabled = false;
    }
    if (g.vignette) {
      ip.vignetteEnabled = true;
      ip.vignetteWeight = g.vignette.weight;
      ip.vignetteStretch = 0.2;
      ip.vignetteCameraFov = 0.8;
    } else {
      ip.vignetteEnabled = false;
    }
    const wantBloom = !!g.bloom && this.post.bloomAllowed;
    const wantPipeline = wantBloom || this.post.fxaa;
    if (wantPipeline && !this.pipeline) {
      // hdr=true keeps the scene in half-float until image processing (needed for bloom thresholds > 1)
      this.pipeline = new DefaultRenderingPipeline("bta:post", true, this.scene, [this.camera]);
      this.pipelineBuilds++;
    } else if (!wantPipeline && this.pipeline) {
      this.pipeline.dispose();
      this.pipeline = null;
      this.pipelineDisposals++;
    }
    const p = this.pipeline;
    if (p) {
      p.imageProcessingEnabled = true;
      // without this the pipeline RT has no MSAA and the scene loses the canvas's native AA
      if (p.samples !== this.post.samples) p.samples = this.post.samples;
      p.fxaaEnabled = this.post.fxaa;
      p.bloomEnabled = wantBloom;
      if (wantBloom && g.bloom) {
        p.bloomThreshold = g.bloom.threshold;
        p.bloomWeight = g.bloom.weight;
        p.bloomKernel = g.bloom.kernel;
        p.bloomScale = g.bloom.scale;
      }
    }
  }

  info(): ColorInfo {
    const g = this.grade;
    const tm = this.toneMappingConstant(g.toneMapping);
    return {
      gradeId: g.id,
      label: g.label,
      toneMapping: g.toneMapping,
      toneMappingApplied: tm.applied,
      khrNeutralSupported: khrNeutralConstant() !== null,
      exposure: g.exposure,
      contrast: g.contrast,
      curves: !!g.curves,
      bloom: g.bloom && this.post.bloomAllowed ? { ...g.bloom } : null,
      vignette: g.vignette ? g.vignette.weight : null,
      fxaa: this.post.fxaa,
      samples: this.pipeline ? this.pipeline.samples : 0,
      pipelineActive: !!this.pipeline,
      pipelineBuilds: this.pipelineBuilds,
      pipelineDisposals: this.pipelineDisposals,
      lastSwitchMs: this.lastSwitchMs,
      manual: this.manual,
    };
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.pipeline = null;
  }
}
