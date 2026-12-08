import { Vector3 } from "@babylonjs/core/Maths/math";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Observer } from "@babylonjs/core/Misc/observable";
import {
  DEFAULT_SHADOW,
  clampShadow,
  needsRebuild,
  supportOf,
  cascadeSplits,
  techniqueLabel,
  shadowModeKey,
  type ShadowConfig,
  type ShadowCaps,
  type Support,
} from "../lighting/shadowConfig.ts";

export interface ShadowInfo {
  config: ShadowConfig;
  label: string;
  modeKey: string;
  support: Support;
  generator: "none" | "ShadowGenerator" | "CascadedShadowGenerator";
  mapSize: number;
  /** number of shadow maps (cascades for CSM, 1 for a single map, 0 when off) */
  mapCount: number;
  cascades: number | null;
  /** split depths (view-space metres): formula (same as Babylon) and Babylon's own values when readable */
  splitsComputed: number[] | null;
  splitsBabylon: number[] | null;
  distance: number;
  activeCasters: number;
  groupCasters: number;
  /** draw calls issued while rendering the shadow map(s) last frame (measured from the engine counter) */
  shadowDrawCalls: number | null;
  /** depth range of the single-map light projection (bias is a fraction of it) */
  lightDepthRange: number | null;
  biasWorldEstimate: number | null;
  lastSwitchMs: number | null;
  lastSwitchCompileMs: number | null;
  rebuilds: number;
  disposedGenerators: number;
  ready: boolean;
  redFallbacks: string[];
}

type Gen = ShadowGenerator | CascadedShadowGenerator;

const QUALITY = { low: ShadowGenerator.QUALITY_LOW, medium: ShadowGenerator.QUALITY_MEDIUM, high: ShadowGenerator.QUALITY_HIGH } as const;

/**
 * Owns the ONE shadow generator of the main sun. Switching technique / map size / cascades
 * disposes the previous generator (and its render target) before creating the next, so
 * shadow modes are never resident together. Stage 1.2.
 */
export class ShadowSystem {
  config: ShadowConfig = { ...DEFAULT_SHADOW };
  gen: Gen | null = null;
  private readonly groups = new Map<string, AbstractMesh[]>();
  activeGroup = "lab";
  private lastFocus = new Vector3(Number.NaN, 0, 0);
  private listDirty = true;
  private drawCounterStart = 0;
  private drawCallsThisFrame = 0;
  shadowDrawCalls: number | null = null;
  private rtObservers: { before: Observer<unknown> | null; after: Observer<unknown> | null } = { before: null, after: null };
  lastSwitchMs: number | null = null;
  lastSwitchCompileMs: number | null = null;
  rebuilds = 0;
  disposedGenerators = 0;
  /** returns cumulative shader compile time (ms) — injected (EngineInstrumentation) */
  compileTime: () => number = () => 0;

  constructor(
    private readonly scene: Scene,
    readonly light: DirectionalLight,
    private readonly camera: ArcRotateCamera,
  ) {
    scene.onBeforeRenderObservable.add(() => this.beforeRender());
    scene.onAfterRenderObservable.add(() => {
      this.shadowDrawCalls = this.drawCounter() === null ? null : this.drawCallsThisFrame;
      this.drawCallsThisFrame = 0;
    });
    this.create();
  }

  caps(): ShadowCaps {
    const e = this.scene.getEngine();
    const c = e.getCaps();
    // Engine (WebGL) exposes webGLVersion; AbstractEngine's type does not declare it
    const glv = (e as unknown as { webGLVersion?: number }).webGLVersion ?? 0;
    return {
      webgl2: glv >= 2,
      depthTextureComparison: glv >= 2,
      maxTextureSize: c.maxTextureSize,
      textureFloatRender: !!c.textureFloatRender,
      textureHalfFloatRender: !!c.textureHalfFloatRender,
    };
  }

  support(c: Partial<ShadowConfig> = {}): Support {
    return supportOf({ ...this.config, ...c }, this.caps());
  }

  // ---------- casters ----------
  addCaster(group: string, mesh: AbstractMesh): void {
    const g = this.groups.get(group) ?? [];
    g.push(mesh);
    this.groups.set(group, g);
    this.listDirty = true;
  }

  removeCaster(group: string, mesh: AbstractMesh): void {
    const g = this.groups.get(group);
    if (!g) return;
    const i = g.indexOf(mesh);
    if (i >= 0) g.splice(i, 1);
    const list = this.gen?.getShadowMap()?.renderList;
    if (list) {
      const j = list.indexOf(mesh);
      if (j >= 0) list.splice(j, 1);
    }
    this.listDirty = true;
  }

  setActiveGroup(group: string): void {
    if (this.activeGroup === group) return;
    this.activeGroup = group;
    this.listDirty = true;
  }

  groupCasters(group = this.activeGroup): AbstractMesh[] {
    return this.groups.get(group) ?? [];
  }

  private focus(): Vector3 {
    return this.camera.target;
  }

  private refreshList(): void {
    const map = this.gen?.getShadowMap();
    if (!map) return;
    const list = map.renderList ?? [];
    list.length = 0;
    const casters = this.groupCasters().filter((m) => m.isEnabled());
    if (this.config.technique === "csm") {
      // CSM fits each cascade to the view frustum up to shadowMaxZ: all casters of the active area
      list.push(...casters);
    } else {
      const f = this.focus();
      const r = this.config.distance;
      for (const m of casters) {
        const c = m.getBoundingInfo().boundingSphere.centerWorld;
        if (Math.hypot(c.x - f.x, c.z - f.z) - m.getBoundingInfo().boundingSphere.radiusWorld <= r) list.push(m);
      }
    }
    if (!map.renderList) map.renderList = list;
    this.lastFocus.copyFrom(this.focus());
    this.listDirty = false;
  }

  private beforeRender(): void {
    if (!this.gen) return;
    if (this.listDirty || Vector3.DistanceSquared(this.lastFocus, this.focus()) > 0.0625) this.refreshList();
    if (this.config.technique !== "csm") {
      // keep the light "eye" in front of every caster around the focus (direction-only light)
      const d = this.light.direction.clone().normalize();
      this.light.position = this.focus().subtract(d.scale(Math.max(200, this.config.distance * 2)));
    }
  }

  private drawCounter(): { current: number } | null {
    const c = (this.scene.getEngine() as unknown as { _drawCalls?: { current: number } })._drawCalls;
    return c && typeof c.current === "number" ? c : null;
  }

  // ---------- generator lifecycle ----------
  private create(): void {
    const c = this.config;
    if (c.technique === "off" || !this.support().ok) {
      this.gen = null;
      return;
    }
    let g: Gen;
    if (c.technique === "csm") {
      const csm = new CascadedShadowGenerator(c.mapSize, this.light, undefined, this.camera, c.redTarget);
      csm.numCascades = c.cascades;
      csm.autoCalcDepthBounds = false;
      g = csm;
    } else {
      g = new ShadowGenerator(c.mapSize, this.light, undefined, undefined, c.redTarget);
      this.light.autoUpdateExtends = true;
      this.light.autoCalcShadowZBounds = true;
    }
    const filter = c.technique === "csm" ? c.csmFilter : c.technique;
    if (filter === "pcf") g.usePercentageCloserFiltering = true;
    else if (filter === "pcss") g.useContactHardeningShadow = true;
    else g.filter = ShadowGenerator.FILTER_NONE;
    this.gen = g;
    this.applyParams();
    const map = g.getShadowMap();
    if (map) {
      const ctr = () => this.drawCounter()?.current ?? 0;
      this.rtObservers.before = map.onBeforeRenderObservable.add(() => {
        this.drawCounterStart = ctr();
      }) as Observer<unknown>;
      this.rtObservers.after = map.onAfterRenderObservable.add(() => {
        this.drawCallsThisFrame += Math.max(0, ctr() - this.drawCounterStart);
      }) as Observer<unknown>;
    }
    this.listDirty = true;
    this.refreshList();
  }

  private applyParams(): void {
    const g = this.gen;
    if (!g) return;
    const c = this.config;
    g.bias = c.bias;
    g.normalBias = c.normalBias;
    g.filteringQuality = QUALITY[c.quality];
    g.contactHardeningLightSizeUVRatio = c.lightSizeUV;
    if (g instanceof CascadedShadowGenerator) {
      g.lambda = c.lambda;
      g.shadowMaxZ = c.distance;
      g.stabilizeCascades = c.stabilize;
      g.cascadeBlendPercentage = c.blend;
      g.splitFrustum();
    }
    this.listDirty = true;
  }

  private disposeGen(): void {
    if (!this.gen) return;
    const map = this.gen.getShadowMap();
    if (map) {
      if (this.rtObservers.before) map.onBeforeRenderObservable.remove(this.rtObservers.before as never);
      if (this.rtObservers.after) map.onAfterRenderObservable.remove(this.rtObservers.after as never);
    }
    this.rtObservers = { before: null, after: null };
    this.gen.dispose();
    this.gen = null;
    this.disposedGenerators++;
  }

  /**
   * Apply a configuration. Structural changes rebuild the generator (old one disposed first);
   * parameter changes are applied in place. Resolves when the scene (materials with the new
   * shadow defines + the shadow map) is ready and one frame has rendered.
   */
  async apply(partial: Partial<ShadowConfig>, timeoutMs = 60_000): Promise<{ ms: number; rebuilt: boolean; compileMs: number }> {
    const next = clampShadow({ ...this.config, ...partial });
    const sup = supportOf(next, this.caps());
    if (!sup.ok) throw new Error(`不支援：${sup.reason}`);
    const t0 = performance.now();
    const c0 = this.compileTime();
    const rebuilt = needsRebuild(this.config, next) || (!this.gen && next.technique !== "off");
    this.config = next;
    if (rebuilt) {
      this.disposeGen();
      this.create();
      this.rebuilds++;
    } else {
      this.applyParams();
    }
    await this.whenReady(timeoutMs);
    // Runtime verification of the compact (R) target: the GPU must report no GL error after the
    // first shadow frames and Babylon must really have allocated a single-channel target.
    // Otherwise rebuild with the RGBA target (fallback) and record why.
    if (rebuilt && this.config.redTarget && this.gen) {
      const why = await this.verifyRedTarget();
      if (why) {
        this.redFallbacks.push(why);
        this.config = { ...this.config, redTarget: false };
        this.disposeGen();
        this.create();
        this.rebuilds++;
        await this.whenReady(timeoutMs);
      }
    }
    const ms = performance.now() - t0;
    const compileMs = this.compileTime() - c0;
    this.lastSwitchMs = ms;
    this.lastSwitchCompileMs = compileMs;
    return { ms, rebuilt, compileMs };
  }

  /** reasons the compact (R) target fell back to RGBA in this session */
  readonly redFallbacks: string[] = [];

  private async verifyRedTarget(): Promise<string | null> {
    const gl = (this.scene.getEngine() as unknown as { _gl?: WebGLRenderingContext })._gl;
    for (let i = 0; i < 3; i++) await new Promise<void>((r) => this.scene.onAfterRenderObservable.addOnce(() => r()));
    const err = gl ? gl.getError() : 0;
    if (gl && err !== gl.NO_ERROR) return `GL error 0x${err.toString(16)}`;
    const it = this.gen?.getShadowMap()?.getInternalTexture();
    if (it && it.format !== Constants.TEXTUREFORMAT_RED) return `Babylon 未配置 R 通道（format ${it.format}）`;
    return null;
  }

  private whenReady(timeoutMs: number): Promise<void> {
    const start = performance.now();
    return new Promise((resolve, reject) => {
      const tick = () => {
        const mapOk = !this.gen || !!this.gen.getShadowMap()?.isReady();
        if (mapOk && this.scene.isReady()) {
          this.scene.onAfterRenderObservable.addOnce(() => resolve());
          return;
        }
        if (performance.now() - start > timeoutMs) return reject(new Error("shadow switch timed out"));
        setTimeout(tick, 30);
      };
      tick();
    });
  }

  ready(): boolean {
    return !this.gen || !!this.gen.getShadowMap()?.isReady();
  }

  info(): ShadowInfo {
    const c = this.config;
    const g = this.gen;
    const csm = g instanceof CascadedShadowGenerator ? g : null;
    const babylonSplits = csm ? ((csm as unknown as { _viewSpaceFrustumsZ?: number[] })._viewSpaceFrustumsZ ?? null) : null;
    const near = this.camera.minZ;
    const far = this.camera.maxZ;
    const range = !csm && g ? this.light.shadowMaxZ - this.light.shadowMinZ : null;
    return {
      config: { ...c },
      label: techniqueLabel(c),
      modeKey: shadowModeKey(c),
      support: this.support(),
      generator: !g ? "none" : csm ? "CascadedShadowGenerator" : "ShadowGenerator",
      mapSize: g ? c.mapSize : 0,
      mapCount: !g ? 0 : csm ? csm.numCascades : 1,
      cascades: csm ? csm.numCascades : null,
      splitsComputed: csm ? cascadeSplits(near, far, c.distance, csm.numCascades, c.lambda) : null,
      splitsBabylon: babylonSplits ? babylonSplits.slice(0, csm!.numCascades) : null,
      distance: c.distance,
      activeCasters: g?.getShadowMap()?.renderList?.length ?? 0,
      groupCasters: this.groupCasters().length,
      shadowDrawCalls: g ? this.shadowDrawCalls : 0,
      lightDepthRange: range !== null && Number.isFinite(range) ? range : null,
      biasWorldEstimate: range !== null && Number.isFinite(range) ? range * c.bias : null,
      lastSwitchMs: this.lastSwitchMs,
      lastSwitchCompileMs: this.lastSwitchCompileMs,
      rebuilds: this.rebuilds,
      disposedGenerators: this.disposedGenerators,
      ready: this.ready(),
      redFallbacks: [...this.redFallbacks],
    };
  }

  dispose(): void {
    this.disposeGen();
  }
}
