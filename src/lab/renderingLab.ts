/**
 * Stage 1.1 Rendering Lab — technical / art acceptance test field. NOT a game map.
 * Zones along X (camera looks towards +Z):
 *   A matrix  (x=-18): 5×5 spheres, metallic 0→1 (columns), roughness 0→1 (rows, bottom→top)
 *   B natural (x=-6) : rock / weathered wood / mossy stone on sphere, box and plane
 *   C normal  (x=+6) : same rock material at normal strength 0 / 0.5 / 1 / 2
 *   D colour  (x=+18): neutral grey, white, black, green, wood brown, rock grey swatches
 * Test geometry (spheres/boxes/planes) is never a formal scene asset.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { CharacterSystem } from "../character/characterSystem.ts";
import { BattleSystem } from "../battle/battleSystem.ts";
import { WIND } from "../world/windMaterial.ts";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { ShadowSystem } from "./shadowSystem.ts";
import { SunLighting } from "./sunLighting.ts";
import { ColorPipeline } from "./colorPipeline.ts";
import { DEFAULT_GAME_GRADE } from "../lighting/colorGrading.ts";
import { GroundLab } from "./groundLab.ts";
import { ShowcaseArea } from "./showcaseArea.ts";
import { EmeraldForest } from "../world/emeraldForest.ts";
import { FOREST_VIEWS, alphaForBearing, type ForestViewId } from "../world/emeraldViews.ts";
import { SHOWCASE_ZONES, SHOWCASE_CAMERAS, type ShowcaseZoneId } from "./showcaseLayout.ts";
import { QualityManager } from "./qualityManager.ts";
import { AreaResidency } from "./areaResidency.ts";
import type { Material } from "@babylonjs/core/Materials/material";
import { GROUND_ZONES, GROUND_CAMERAS, type GroundZoneId } from "./groundLayout.ts";
import { DEFAULT_SHADOW, type ShadowConfig } from "../lighting/shadowConfig.ts";
import { buildShadowLab, SHADOW_ZONES, SHADOW_CAMERAS, RANGE_EYE_Z, type ShadowZoneId, type BuiltShadowLab } from "./shadowLab.ts";

const RANGE_LABEL_Z = RANGE_EYE_Z - 14;
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { InternalTextureSource, type InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { EngineInstrumentation } from "@babylonjs/core/Instrumentation/engineInstrumentation";
import { TextureCache } from "./textureCache.ts";
import { MaterialFactory, describePbr, type MaterialDescription } from "./materialFactory.ts";
import { EnvironmentLighting, type EnvInfo } from "./environmentLighting.ts";
import { HDRI_PRESETS, NORMAL_LEVELS, BASELINE, SWATCHES, ZONES, matrixValues, hexToLinear, type HdriPresetId, type ZoneId } from "./labPresets.ts";
import type { LabManifest, LabAsset } from "../assets/labAssets.ts";
import { auditMemory, type MemoryAudit } from "../rendering/memoryAudit.ts";
import { identifyFormat, estimateBytes, mipLevelsFull, expectedUastcTarget } from "../rendering/textureFormats.ts";
import { configureKtx2, setForceRGBA, type Ktx2SetupInfo } from "./ktx2Setup.ts";
import type { TextureRecord } from "./textureCache.ts";

export type TextureMode = "ktx2" | "original";

export interface LabState {
  /** "ktx2" = normal game mode; "original" = comparison mode (original JPG maps) */
  textureMode: TextureMode;
  preset: HdriPresetId;
  iblEnabled: boolean;
  backgroundEnabled: boolean;
  rotationDeg: number;
  normalLevel: number;
  zone: ZoneId | ShadowZoneId | GroundZoneId | ShowcaseZoneId | ForestViewId;
}

export interface SwitchTiming {
  label: string;
  ms: number;
}

export interface MemoryBreakdown {
  /** PBR material maps (cache) — format actually reported after upload */
  materialTextureBytes: number;
  environmentBytes: number;
  labelBytes: number;
  otherTextureBytes: number;
  renderTargetBytes: number;
  /** all GPU textures + render targets (what the ≤ 64 MB budget refers to) */
  totalBytes: number;
  /** network: material maps (resource timing or manifest) */
  materialDownloadBytes: number;
  /** Estimated transient CPU memory to decode the current material maps */
  cpuDecodeTempEstimateBytes: number;
  /** Estimated totals per mode, from the manifest dimensions and the formats in use */
  modeEstimates: { ktx2Bytes: number; originalBytes: number; switchPeakBytes: number; ktx2Family: string };
  breakdown: { name: string; category: string; w: number; h: number; cube: boolean; format: string; levels: number; bytes: number }[];
}

export interface LabMetrics {
  materials: number;
  textures: number;
  textureGpuBytes: number;
  textureGpuBreakdown: { name: string; w: number; h: number; cube: boolean; format: string; bytes: number }[];
  shaderCompileMs: number;
  shaderCompileCount: number;
  assetLoads: { url: string; kind: string; ms: number | null }[];
  lastSwitch: SwitchTiming | null;
  maxSwitch: SwitchTiming | null;
  switches: number;
  cache: ReturnType<TextureCache["stats"]>;
  memory: MemoryBreakdown;
  textures2: TextureRecord[];
  ktx2: { setup: Ktx2SetupInfo | null; expectedFamily: string; actualFamilies: Record<string, number>; compressed: number; uncompressed: number; lastModeSwitch: { mode: TextureMode; ms: number; peakBytes: number } | null };
  hdri: { name: string; polyhavenId: string; originalResolution: string; gameResolution: string; iblFileBytes: number; bgFileBytes: number } | null;
}

const NATURAL = ["rock", "wood", "moss"] as const;
type NaturalId = (typeof NATURAL)[number];
const NATURAL_LAB_ID: Record<NaturalId, string> = { rock: "LAB-TEX-ROCK", wood: "LAB-TEX-WOOD", moss: "LAB-TEX-MOSS" };
const NATURAL_LABEL: Record<NaturalId, string> = { rock: "自然岩石", wood: "風化木材", moss: "青苔石材" };

export type Area = "lab" | "shadow" | "ground" | "showcase" | "forest";
export type ResidentAreaId = "ground" | "showcase" | "forest";

/** vegetation / rock LOD distance factor while the third-person camera is active (see applyDetail) */
export const PLAY_LOD_SCALE = 0.75;

export class RenderingLab {
  /** Vector3 constructor exposed for test hooks (avoids importing Babylon in main.ts). */
  static readonly V = Vector3;
  readonly cache: TextureCache;
  readonly factory: MaterialFactory;
  env: EnvironmentLighting | null = null;
  readonly state: LabState = { textureMode: "ktx2", preset: "mid", iblEnabled: true, backgroundEnabled: true, rotationDeg: BASELINE.defaultRotationDeg, normalLevel: 1, zone: "overview" };
  readonly meshes: Mesh[] = [];
  private readonly labelMats: StandardMaterial[] = [];
  private readonly engineInst: EngineInstrumentation;
  private pendingSwitch: { label: string; t0: number } | null = null;
  lastSwitch: SwitchTiming | null = null;
  maxSwitch: SwitchTiming | null = null;
  switches = 0;
  manifest: LabManifest | null = null;
  error: string | null = null;
  ready = false;
  ktx2Setup: Ktx2SetupInfo | null = null;
  lastModeSwitch: { mode: TextureMode; ms: number; peakBytes: number } | null = null;
  switching = false;
  readonly sunLighting: SunLighting;
  readonly color: ColorPipeline;
  shadowLab: BuiltShadowLab | null = null;
  /** meshes per enable group: "lab" (Stage 1.1 zones), "shadow" (Stage 1.2 Shadow Lab), "common" */
  private readonly groupOf = new Map<Mesh, Area | "common">();
  activeArea: Area = "lab";
  readonly ground: GroundLab;
  readonly showcase: ShowcaseArea;
  /** Stage 2: the formal Emerald Forest map */
  readonly forest: EmeraldForest;
  readonly character: CharacterSystem;
  readonly battle: BattleSystem;
  /** last load error per resident area */
  readonly areaErrors: Partial<Record<ResidentAreaId, string>> = {};
  groundBuilding = false;
  groundError: string | null = null;
  /** Stage 1.5: quality tiers and area residency (one region resident at a time) */
  readonly quality: QualityManager;
  readonly residency: AreaResidency;
  private readonly areaCasters = new Set<Mesh>();
  private readonly offClear: Color4;

  constructor(
    private readonly scene: Scene,
    private readonly camera: ArcRotateCamera,
    readonly sun: DirectionalLight,
    readonly shadows: ShadowSystem,
    private readonly baseUrl: string,
  ) {
    this.sunLighting = new SunLighting(sun);
    this.color = new ColorPipeline(scene, camera);
    this.cache = new TextureCache(scene);
    this.factory = new MaterialFactory(scene, this.cache);
    const areaHooks = (area: ResidentAreaId) =>
      [
        (m: Mesh, cast: boolean) => {
          this.groupOf.set(m, area);
          m.receiveShadows = true;
          if (cast) {
            this.shadows.addCaster(area, m);
            this.areaCasters.add(m);
          }
          m.setEnabled(this.activeArea === area);
        },
        (m: Mesh) => {
          this.groupOf.delete(m);
          this.areaCasters.delete(m);
          this.shadows.removeCaster(area, m);
        },
      ] as const;
    this.ground = new GroundLab(scene, this.factory, baseUrl, ...areaHooks("ground"));
    this.showcase = new ShowcaseArea(scene, this.factory, baseUrl, ...areaHooks("showcase"), "show:");
    this.forest = new EmeraldForest(scene, this.cache, baseUrl, ...areaHooks("forest"));
    // Stage 4: the player character lives in the forest area (same residency, shadows and shader prewarm)
    this.character = new CharacterSystem(scene, this.cache, baseUrl, ...areaHooks("forest"), camera, () => [WIND.dirX * 1.2 * WIND.strength, 0, WIND.dirZ * 1.2 * WIND.strength]);
    this.cache.onReplaced((o, n) => this.character.replaceTexture(o, n));
    // Stage 5: enemies, hit resolution, battle HUD (lives with the character in the forest area)
    this.battle = new BattleSystem(scene, this.character, camera, ...areaHooks("forest"));
    // Stage 2.6: keep the orbit camera above the forest terrain (touch rotate / pinch / minimap)
    scene.onBeforeCameraRenderObservable.add(() => {
      if (this.activeArea !== "forest" || !this.forest.query || this.character.playing) return;
      const c = this.camera;
      for (let i = 0; i < 6; i++) {
        const p = c.position;
        const g = this.forest.query.heightAt(Math.max(-74.9, Math.min(74.9, p.x)), Math.max(-74.9, Math.min(74.9, p.z)));
        if (!(p.y < g + 0.6) || c.beta <= 0.15) break;
        c.beta = Math.max(0.15, c.beta - 0.04);
        c.getViewMatrix(true); // recompute position for the next test
      }
      // Stage 3: never orbit into the mill house, the wheel or the bridge parapets — pull the camera in
      const st = this.forest.structures;
      if (st)
        for (let i = 0; i < 24 && c.radius > 1.2; i++) {
          const p = c.position;
          if (!st.blocks(p.x, p.y, p.z)) break;
          c.radius = Math.max(1.2, c.radius * 0.88);
          c.getViewMatrix(true);
        }
    });
    this.quality = new QualityManager(scene, shadows, this.color, this.cache);
    // Stage 4.10: the follow camera sits at ground level and looks across the map, which shows more geometry than
    // any Stage 3 lab viewpoint; while playing, tree / rock / shrub LOD distances are scaled by PLAY_LOD_SCALE so the
    // full scene + character stays inside the 300k visible-triangle budget (measured: e2e C11)
    let tierDetail = { lodScale: 1, groundRadiusScale: 1 };
    const applyDetail = () => this.forest.setDetail({ lodScale: tierDetail.lodScale * (this.character.playing ? PLAY_LOD_SCALE : 1), groundRadiusScale: tierDetail.groundRadiusScale });
    this.quality.setVegetationDetail = (d) => { tierDetail = { ...d }; applyDetail(); };
    this.character.onPlayingChanged = applyDetail;
    // Stage 4-R1.3: only the objects between the follow camera and the character are faded
    scene.onBeforeRenderObservable.add(() => {
      this.setLabelsLive(this.activeArea !== "forest");
      if (this.activeArea !== "forest" || !this.forest.query) return;
      this.cameraFade = this.forest.applyCameraFade(this.character.fadeIds(), Math.min(0.1, scene.getEngine().getDeltaTime() / 1000));
    });
    // Stage 4.10: trees beyond the active shadow distance do not need to be drawn into the shadow map
    scene.onBeforeRenderObservable.add(() => {
      const v = this.forest.vegetation;
      if (!v) return;
      const c = this.shadows.config;
      const reach = c.technique === "off" ? 0 : c.distance;
      // where shadows fall: along the light direction projected on the ground, H / tan(elevation) long
      const d = this.shadows.light.direction;
      const h = Math.hypot(d.x, d.z), f = v.shadowFall;
      const fx = h > 1e-6 ? d.x / h : 0, fz = h > 1e-6 ? d.z / h : 0, perM = Math.min(6, h / Math.max(0.05, Math.abs(d.y)));
      if (reach !== v.shadowReach || Math.abs(fx - f.x) + Math.abs(fz - f.z) + Math.abs(perM - f.perM) > 1e-3) {
        v.shadowReach = reach;
        v.shadowFall = { x: fx, z: fz, perM };
        v.invalidate();
      }
    });
    this.quality.setWorldTier = (t) => {
      this.forest.setWorldTier(t);
      this.character.setTier(t);
    };
    // shader prewarm: compile each mesh's material (incl. shadow-receiving defines) before it is shown
    this.residency = new AreaResidency(async (m) => {
      const mesh = m as unknown as Mesh;
      const mat = mesh.material as Material | null;
      if (mat) await mat.forceCompilationAsync(mesh);
      // casters also need the shadow-depth effect of the current generator
      const gen = this.shadows.gen;
      if (gen && this.areaCasters.has(mesh)) {
        for (let i = 0; i < 600; i++) {
          if (mesh.subMeshes.every((sm) => gen.isReady(sm, false, !!mat?.needAlphaBlendingForMesh(mesh)))) break;
          await new Promise((r) => setTimeout(r, 16));
        }
      }
    });
    this.residency.register({
      id: "ground",
      load: () => this.ground.build(),
      release: () => this.ground.release(),
      meshesForPrewarm: () => this.ground.meshes,
    });
    this.residency.register({
      id: "showcase",
      load: () => this.showcase.build(),
      release: () => this.showcase.release(),
      meshesForPrewarm: () => this.showcase.meshes,
    });
    this.residency.register({
      id: "forest",
      load: async () => {
        await this.forest.build();
        // a character failure must not take the accepted forest down: it is reported and the map still shows
        // (the failure stays on character.loadError and is shown by the game entry screen — never silent)
        try {
          await this.character.load(this.forest.worldQuery());
          this.battle.attach(this.forest.worldQuery(), (x, z, r) => this.forest.vegetation?.brush(x, z, r) ?? 0, (st) => this.forest.vegetation?.setSight(st));
          this.character.setTier(this.quality.tier);
        } catch (e) {
          console.error(`character load failed: ${String(e)}`);
        }
      },
      release: () => {
        this.character.release();
        this.forest.release();
      },
      meshesForPrewarm: () => [...this.forest.allMeshes(), ...this.character.allMeshes()],
    });
    this.engineInst = new EngineInstrumentation(scene.getEngine());
    this.engineInst.captureShaderCompilationTime = true;
    shadows.compileTime = () => this.engineInst.shaderCompilationTimeCounter.total;
    const off = hexToLinear(BASELINE.offClearColor);
    this.offClear = new Color4(off[0], off[1], off[2], 1).toGammaSpace();
    scene.onAfterRenderObservable.add(() => this.checkSwitch());
  }

  async build(): Promise<void> {
    try {
      const r = await fetch(`${this.baseUrl}assets/lab/lab-assets.json`);
      if (!r.ok) throw new Error(`lab-assets.json HTTP ${r.status}`);
      this.manifest = (await r.json()) as LabManifest;
      this.cache.registerManifest(this.manifest, this.baseUrl);
    } catch (e) {
      this.error = `外部資產清單無法載入：${String(e)}`;
      throw e;
    }
    this.ktx2Setup = configureKtx2(this.manifest, this.baseUrl);
    const hasKtx2 = this.manifest.assets.some((a) => a.files.some((f) => f.ktx2));
    if (!this.ktx2Setup.configured || !hasKtx2) this.state.textureMode = "original";
    const hdri = this.manifest.assets.find((a) => a.kind === "hdri");
    const ibl = hdri?.derived.find((d) => d.role === "ibl");
    const bg = hdri?.derived.find((d) => d.role === "bg");
    if (!hdri || !ibl || !bg) {
      this.error = "lab-assets.json 缺少 HDRI 或 .env";
      throw new Error(this.error);
    }
    // Sun colour / intensity / direction come from the SunLighting module; its "hdri" baseline is
    // exactly the accepted Stage 1.1 sun (linear [1, 0.94, 0.86], 2.2, HDRI dominant direction).
    this.env = new EnvironmentLighting(this.scene, `${this.baseUrl}${ibl.path}`, `${this.baseUrl}${bg.path}`, null, this.offClear);
    this.sunLighting.attachEnvironment(this.env);

    this.buildGround();
    this.buildMatrix();
    this.buildNatural();
    this.buildNormal();
    this.buildColor();
    this.buildShadowLab();
    this.color.setGrade("baseline");
    this.applyPreset("mid");
    this.setZone("overview");
    this.ready = true;
    // a tier saved on this browser is restored after boot (default medium = the boot configuration)
    const saved = this.quality.stored();
    if (saved && saved !== this.quality.tier) {
      this.quality.apply(saved).catch((e: unknown) => console.error(`restore quality tier failed: ${String(e)}`));
    }
  }

  private tex(asset: LabAsset | undefined, role: string, mode: TextureMode = "original"): string | undefined {
    const f = asset?.files.find((x) => x.role === role);
    if (mode === "ktx2" && f?.ktx2) return `${this.baseUrl}${f.ktx2.path}`;
    return f?.committedPath ? `${this.baseUrl}${f.committedPath}` : undefined;
  }

  private fileOf(asset: LabAsset | undefined, role: string) {
    return asset?.files.find((x) => x.role === role);
  }

  private asset(labId: string): LabAsset | undefined {
    return this.manifest?.assets.find((a) => a.labId === labId);
  }

  private add(m: Mesh, castShadow = false, group: "lab" | "shadow" | "common" = "lab"): Mesh {
    this.meshes.push(m);
    this.groupOf.set(m, group);
    m.receiveShadows = true;
    if (castShadow) this.shadows.addCaster(group === "shadow" ? "shadow" : "lab", m);
    m.freezeWorldMatrix();
    return m;
  }

  private buildShadowLab(): void {
    const grey = this.factory.get({ name: "shadow:grey", baseColor: hexToLinear("#8a8a8a"), metallic: 0, roughness: 0.75 });
    const byName = (n: string) => this.scene.getMaterialByName(n);
    const built = buildShadowLab(this.scene, { grey, rock: byName("lab:rock"), wood: byName("lab:wood"), moss: byName("lab:moss") }, SWATCHES.map((w) => hexToLinear(w.srgb)));
    for (const m of built.meshes) this.add(m, built.casters.includes(m), "shadow");
    for (const z of SHADOW_ZONES) {
      const lines: Record<ShadowZoneId, string[]> = {
        sEdge: ["S1 陰影邊緣：接地球／立方體／圓柱", "懸空 0.3 / 1 / 2 m、4 m 柱、1.5 m 懸空板（測試幾何）"],
        sContact: ["S2 接地感：岩石／木材／石材（既有 PBR）", "堆疊、斜靠、2 cm 縫隙（測試幾何）"],
        sFoliage: ["S3 植被斑駁：程序生成葉片遮罩（Alpha Cutout）", "右側 8×8 棋盤鏤空板＝50% 覆蓋（非正式森林資產）"],
        sRange: ["S4 遠近走廊：2 / 5 / 10 / 20 / 40 / 80 / 150 m", "150 m 僅為測試尺度"],
        sColor: ["S5 色彩比較：18% 灰卡、白／黑／鉻球、色票、既有 PBR 與葉片", "固定鏡頭比較 Tone Mapping／曝光／色彩方案"],
      };
      // behind the test objects (beyond where their shadows fall) and inside the zone camera's view
      this.label(z.id, lines[z.id], z.x + (z.id === "sRange" ? 0 : 1.5), z.id === "sRange" ? 4.2 : 2.9, 6, z.id === "sRange" ? RANGE_LABEL_Z : 7.5, "shadow", z.id === "sRange" ? Math.PI : 0);
    }
    this.shadowLab = built;
    this.setArea("lab");
  }

  /** Manual sun with HDRI alignment owns the HDRI rotation; keep the lab state in step. */
  private syncSun(): void {
    this.sunLighting.apply();
    if (this.env) this.state.rotationDeg = this.env.state.rotationDeg;
  }

  /** Enable one area's meshes (and casters); the other area is disabled (never both rendered). */
  private setArea(area: Area): void {
    const prev = this.activeArea;
    this.activeArea = area;
    // residency: an area's materials / GPU textures live only while it is shown (one region at a time)
    if ((prev === "ground" || prev === "showcase") && area !== prev) this.residency.release(prev);
    for (const [m, g] of this.groupOf) if (g !== "common") m.setEnabled(g === area);
    this.character.setActive(area === "forest"); // re-applies the character LOD selection over the group toggle
    // the showcase has its own (larger) ground: the grey lab floor would z-fight with it far away
    this.scene.getMeshByName("lab:ground")?.setEnabled(area !== "showcase" && area !== "forest");
    // the 150 m map needs a wider orbit than the test areas
    this.camera.upperRadiusLimit = area === "forest" ? 140 : 60;
    // the distant mountains reach 3 km
    this.camera.maxZ = area === "forest" ? 3500 : 2000;
    // Stage 2.4: the forest shows its formal sky (pure-sky HDRI + aerial perspective)
    if (area === "forest" || prev === "forest") {
      const labSky = this.scene.getMeshByName("env:skybox") as Mesh | null;
      // Stage 3.6: the lab HDRI is not shown in the formal map — release it there, reload on the way out
      if (area !== "forest") this.env?.resume();
      this.forest.activateSky(area === "forest", () => this.env?.apply(), labSky);
      if (area === "forest" && this.forest.skyReady()) this.env?.suspend();
    }
    if (area === "ground") this.ground.setVariation(this.ground.variationEnabled);
    this.shadows.setActiveGroup(area);
  }

  /** busy while an area or texture set is being (re)built — tests wait on this */
  busy(): boolean {
    return this.switching || this.groundBuilding || this.residency.loading() || (this.env !== null && this.env !== undefined && !this.env.isReady());
  }

  /**
   * Stage 2.6 free exploration: move the camera target to a map point (minimap tap), keeping the
   * current viewing direction and a walking-height orbit. Coordinates are clamped to the map.
   */
  forestGoto(x: number, z: number): boolean {
    if (this.activeArea !== "forest" || !this.forest.query || this.character.playing) return false;
    const cx = Math.max(-72, Math.min(72, x)), cz = Math.max(-72, Math.min(72, z));
    const h = this.forest.query.heightAt(cx, cz);
    if (!Number.isFinite(h)) return false;
    const c = this.camera;
    this.placeCamera({ target: [cx, h + 1.6, cz], r: Math.min(Math.max(c.radius, 6), 30), alpha: c.alpha, beta: Math.min(c.beta, 1.45) });
    return true;
  }

  private placeCamera(v: { target: [number, number, number]; r: number; alpha: number; beta: number }): void {
    const c = this.camera;
    c.inertialAlphaOffset = 0;
    c.inertialBetaOffset = 0;
    c.inertialRadiusOffset = 0;
    c.inertialPanningX = 0;
    c.inertialPanningY = 0;
    c.setTarget(new Vector3(...v.target));
    c.alpha = v.alpha;
    c.beta = v.beta;
    c.radius = v.r;
  }

  /** Stage 4-R1.2: the nine lab label textures (9 MB uncompressed) are not needed in the forest — they are freed
   * while the forest is the active area and drawn again on the way back */
  private labelSpecs: { name: string; lines: string[]; mat: StandardMaterial }[] = [];
  private labelsLive = true;
  private setLabelsLive(on: boolean): void {
    if (on === this.labelsLive) return;
    this.labelsLive = on;
    for (const s of this.labelSpecs) {
      if (on) s.mat.emissiveTexture = this.drawLabel(s.name, s.lines);
      else {
        s.mat.emissiveTexture?.dispose();
        s.mat.emissiveTexture = null;
      }
    }
  }
  private drawLabel(name: string, lines: string[]): DynamicTexture {
    const h = 256;
    const dt = new DynamicTexture(`label:${name}`, { width: 1024, height: h }, this.scene, false);
    const ctx = dt.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = "#0d1823";
    ctx.fillRect(0, 0, 1024, h);
    ctx.fillStyle = "#e8eef5";
    const family = `-apple-system, "PingFang TC", "Noto Sans TC", sans-serif`;
    let fs = Math.min(64, Math.floor(h / (lines.length + 0.6)));
    // shrink until the longest line fits inside the 1024 px canvas
    for (;;) {
      ctx.font = `${fs}px ${family}`;
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      if (widest <= 1024 - 48 || fs <= 18) break;
      fs -= 2;
    }
    lines.forEach((l, i) => ctx.fillText(l, 24, fs * (i + 1.05)));
    dt.update();
    return dt;
  }

  private label(name: string, lines: string[], x: number, y: number, width: number, z = 0.6, group: "lab" | "shadow" = "lab", rotY = 0): void {
    const dt = this.drawLabel(name, lines);
    const mat = new StandardMaterial(`labelMat:${name}`, this.scene);
    mat.emissiveTexture = dt;
    mat.disableLighting = true;
    mat.backFaceCulling = true;
    this.labelMats.push(mat);
    this.labelSpecs.push({ name, lines, mat });
    const p = MeshBuilder.CreatePlane(`label:${name}`, { width, height: width / 4 }, this.scene);
    p.position.set(x, y, z);
    p.rotation.y = rotY;
    p.material = mat;
    p.isPickable = false;
    this.add(p, false, group);
  }

  private buildGround(): void {
    const g = MeshBuilder.CreateGround("lab:ground", { width: 200, height: 200 }, this.scene);
    g.material = this.factory.get({ name: "lab:ground", baseColor: hexToLinear("#767676"), metallic: 0, roughness: 0.92 });
    this.add(g, false, "common");
  }

  private buildMatrix(): void {
    const zx = ZONES.find((z) => z.id === "matrix")!.x;
    for (const v of matrixValues(5)) {
      const s = MeshBuilder.CreateSphere(`matrix:m${v.metallic}:r${v.roughness}`, { diameter: 0.8, segments: 32 }, this.scene);
      s.position.set(zx + (v.col - 2) * 1.0, 0.6 + v.row * 1.0, 0);
      s.material = this.factory.get({ name: `matrix:m${v.metallic}:r${v.roughness}`, baseColor: [0.8, 0.8, 0.8], metallic: v.metallic, roughness: v.roughness });
      this.add(s);
    }
    this.label("matrix", ["A 金屬 / 粗糙度矩陣（Base Color 線性 0.8）", "橫軸 Metallic 0 · 0.25 · 0.5 · 0.75 · 1（左→右）", "縱軸 Roughness 0 · 0.25 · 0.5 · 0.75 · 1（下→上）"], zx, 6.0, 6);
  }

  private naturalSpec(id: NaturalId, normalLevel: number, nameSuffix = "", mode: TextureMode = this.state.textureMode) {
    const a = this.asset(NATURAL_LAB_ID[id]);
    const k = mode === "ktx2";
    return {
      name: `lab:${id}${nameSuffix}`,
      baseColorTex: this.tex(a, "albedo", mode)!,
      normalTex: this.tex(a, "normal", mode)!,
      ormTex: this.tex(a, "orm", mode)!,
      normalStrength: normalLevel,
      ...(k ? { fallback: { baseColor: this.tex(a, "albedo"), normal: this.tex(a, "normal"), orm: this.tex(a, "orm") }, levels: this.fileOf(a, "albedo")?.ktx2?.levels ?? 1, fileBytes: { baseColor: this.fileOf(a, "albedo")?.ktx2?.bytes, normal: this.fileOf(a, "normal")?.ktx2?.bytes, orm: this.fileOf(a, "orm")?.ktx2?.bytes } } : { fileBytes: { baseColor: this.fileOf(a, "albedo")?.bytes, normal: this.fileOf(a, "normal")?.bytes, orm: this.fileOf(a, "orm")?.bytes } }),
    };
  }

  private normalSpec(lvl: number, nameSuffix = "", mode: TextureMode = this.state.textureMode) {
    const rock = this.asset(NATURAL_LAB_ID.rock);
    const k = mode === "ktx2";
    return {
      name: `lab:rock:normal${lvl}${nameSuffix}`,
      baseColor: [0.36, 0.33, 0.3] as const,
      normalTex: this.tex(rock, "normal", mode)!,
      normalStrength: lvl,
      metallic: 0,
      roughness: 0.7,
      ...(k ? { fallback: { normal: this.tex(rock, "normal") }, levels: this.fileOf(rock, "normal")?.ktx2?.levels ?? 1, fileBytes: { normal: this.fileOf(rock, "normal")?.ktx2?.bytes } } : { fileBytes: { normal: this.fileOf(rock, "normal")?.bytes } }),
    };
  }

  private buildNatural(): void {
    const zx = ZONES.find((z) => z.id === "natural")!.x;
    NATURAL.forEach((id, i) => {
      const mat = this.factory.get(this.naturalSpec(id, this.state.normalLevel) as Parameters<MaterialFactory["get"]>[0]);
      const x = zx + (i - 1) * 2.4;
      const sphere = MeshBuilder.CreateSphere(`natural:${id}:sphere`, { diameter: 1.2, segments: 48 }, this.scene);
      sphere.position.set(x, 0.6, -1.3);
      const box = MeshBuilder.CreateBox(`natural:${id}:box`, { size: 1.0 }, this.scene);
      box.position.set(x, 0.5, 0);
      box.rotation.y = Math.PI / 8;
      const plane = MeshBuilder.CreatePlane(`natural:${id}:plane`, { size: 1.6 }, this.scene);
      plane.position.set(x, 1.0, 1.4);
      for (const m of [sphere, box, plane]) {
        m.material = mat;
        this.add(m, true);
      }
    });
    this.label("natural", ["B 自然材質（Poly Haven CC0，1k）", "左 自然岩石 · 中 風化木材 · 右 青苔石材", "前 球體 · 中 立方體 · 後 平面（測試載體）"], zx, 2.9, 6.5);
  }

  private buildNormal(): void {
    const zx = ZONES.find((z) => z.id === "normal")!.x;
    // Uniform base colour + rock normal map only: isolates the normal map so strength,
    // orientation (inversion) and sharpness can be judged without albedo/AO detail.
    NORMAL_LEVELS.forEach((lvl, i) => {
      const mat = this.factory.get(this.normalSpec(lvl) as Parameters<MaterialFactory["get"]>[0]);
      const s = MeshBuilder.CreateSphere(`normal:${lvl}`, { diameter: 1.3, segments: 48 }, this.scene);
      s.position.set(zx + (i - 1.5) * 1.6, 0.75, 0);
      s.material = mat;
      this.add(s);
    });
    this.label("normal", ["C Normal Map 強度（岩石法線，均勻底色以凸顯法線）", "左→右：關閉 0 · 低 0.5 · 標準 1.0 · 高 2.0", "OpenGL(+Y) 法線，glTF 慣例；光從畫面左前方"], zx, 2.2, 6.5);
  }

  private buildColor(): void {
    const zx = ZONES.find((z) => z.id === "color")!.x;
    SWATCHES.forEach((sw, i) => {
      const b = MeshBuilder.CreateBox(`color:${sw.id}`, { width: 1.0, height: 1.0, depth: 0.1 }, this.scene);
      b.position.set(zx + (i - 2.5) * 1.25, 1.0, 0);
      b.material = this.factory.get({ name: `color:${sw.id}`, baseColor: hexToLinear(sw.srgb), metallic: 0, roughness: 0.85 });
      this.add(b);
    });
    this.label("color", ["D 色彩空間（albedo 以 sRGB 值換算為線性）", "中性灰18% · 白0.8 · 黑0.04 · 綠 · 木棕 · 岩灰", "roughness 0.85，metallic 0"], zx, 2.3, 7);
  }

  // ---------- controls ----------
  private beginSwitch(label: string): void {
    this.pendingSwitch = { label, t0: performance.now() };
  }

  private checkSwitch(): void {
    const p = this.pendingSwitch;
    if (!p || !this.scene.isReady()) return;
    this.pendingSwitch = null;
    const ms = performance.now() - p.t0;
    this.lastSwitch = { label: p.label, ms };
    if (!this.maxSwitch || ms > this.maxSwitch.ms) this.maxSwitch = { label: p.label, ms };
    this.switches++;
  }

  applyPreset(id: HdriPresetId): void {
    const p = HDRI_PRESETS.find((x) => x.id === id)!;
    this.beginSwitch(`HDRI ${p.label}`);
    this.state.preset = id;
    this.state.iblEnabled = p.useHdri;
    this.state.backgroundEnabled = p.useHdri;
    this.env?.set({ iblEnabled: p.useHdri, backgroundEnabled: p.useHdri, iblIntensity: p.iblIntensity, backgroundLevel: p.backgroundLevel, rotationDeg: this.state.rotationDeg });
    this.syncSun();
  }

  setIbl(on: boolean): void {
    this.beginSwitch(`IBL ${on ? "開" : "關"}`);
    this.state.iblEnabled = on;
    const p = HDRI_PRESETS.find((x) => x.id === this.state.preset)!;
    this.env?.set({ iblEnabled: on, iblIntensity: p.useHdri ? p.iblIntensity : HDRI_PRESETS[2]!.iblIntensity });
  }

  setBackground(on: boolean): void {
    this.beginSwitch(`背景 ${on ? "開" : "關"}`);
    this.state.backgroundEnabled = on;
    const p = HDRI_PRESETS.find((x) => x.id === this.state.preset)!;
    this.env?.set({ backgroundEnabled: on, backgroundLevel: p.useHdri ? p.backgroundLevel : HDRI_PRESETS[2]!.backgroundLevel });
  }

  rotate(deltaDeg: number): void {
    this.state.rotationDeg = (((this.state.rotationDeg + deltaDeg) % 360) + 360) % 360;
    this.env?.set({ rotationDeg: this.state.rotationDeg });
    this.syncSun();
  }

  setNormalLevel(level: number): void {
    this.beginSwitch(`Normal ${level}`);
    this.state.normalLevel = level;
    for (const id of NATURAL) this.factory.setNormalStrength(`lab:${id}`, level);
  }

  /** Show a resident area: load (shared, prewarmed) on first entry, then enable it. */
  private enterResident(area: ResidentAreaId, stillWanted: () => boolean): void {
    if (this.residency.state(area) === "resident") {
      this.setArea(area);
      return;
    }
    delete this.areaErrors[area];
    if (area === "ground") {
      this.groundBuilding = true;
      this.groundError = null;
    }
    this.residency
      .request(area)
      .then((resident) => {
        // the user may have moved on while textures loaded
        if (!resident) return;
        if (stillWanted()) this.setArea(area);
        else this.residency.release(area);
      })
      .catch((e: unknown) => {
        this.areaErrors[area] = String(e);
        if (area === "ground") this.groundError = String(e);
        console.error(`${area} area build failed: ${String(e)}`);
      })
      .finally(() => {
        if (area === "ground") this.groundBuilding = false;
      });
  }

  setZone(id: ZoneId | ShadowZoneId | GroundZoneId | ShowcaseZoneId | ForestViewId): void {
    this.state.zone = id;
    const c = this.camera;
    const sz = SHADOW_ZONES.find((x) => x.id === id);
    const gz = GROUND_ZONES.find((x) => x.id === id);
    const shz = SHOWCASE_ZONES.find((x) => x.id === id);
    const fv = FOREST_VIEWS.find((x) => x.id === id);
    // neutral grade for material / shadow evaluation; the game grade for game-facing areas
    if (!this.color.manual) {
      const want = sz?.id === "sColor" || gz || shz || fv ? DEFAULT_GAME_GRADE : "baseline";
      if (this.color.grade.id !== want) this.color.setGrade(want);
    }
    if (fv) {
      const place = () => {
        const h = this.forest.query?.heightAt(fv.x, fv.z) ?? 5;
        this.camera.upperRadiusLimit = 140;
        this.placeCamera({ target: [fv.x, h + fv.eye, fv.z], r: fv.r, alpha: alphaForBearing(fv.bearingDeg), beta: fv.beta });
      };
      if (this.forest.query) place();
      this.enterResident("forest", () => {
        const ok = FOREST_VIEWS.some((z) => z.id === this.state.zone);
        if (ok) place();
        return ok;
      });
      return;
    }
    if (gz) {
      this.placeCamera(GROUND_CAMERAS[gz.id]);
      this.enterResident("ground", () => GROUND_ZONES.some((z) => z.id === this.state.zone));
      return;
    }
    if (shz) {
      this.placeCamera(SHOWCASE_CAMERAS[shz.view]);
      this.enterResident("showcase", () => SHOWCASE_ZONES.some((z) => z.id === this.state.zone));
      return;
    }
    if (sz) {
      this.setArea("shadow");
      const v = SHADOW_CAMERAS[sz.id];
      c.inertialAlphaOffset = 0;
      c.inertialBetaOffset = 0;
      c.inertialRadiusOffset = 0;
      c.inertialPanningX = 0;
      c.inertialPanningY = 0;
      c.setTarget(new Vector3(...v.target));
      c.alpha = v.alpha;
      c.beta = v.beta;
      c.radius = v.r;
      return;
    }
    this.setArea("lab");
    const z = ZONES.find((x) => x.id === id)!;
    const preset: Record<ZoneId, { y: number; r: number; beta: number }> = {
      overview: { y: 1.5, r: 30, beta: 1.22 },
      matrix: { y: 2.6, r: 8.5, beta: 1.45 },
      natural: { y: 0.9, r: 7.5, beta: 1.2 },
      normal: { y: 0.9, r: 6.5, beta: 1.35 },
      color: { y: 1.0, r: 6.5, beta: 1.45 },
    };
    const v = preset[id as ZoneId];
    // cancel any remaining drag/zoom inertia, otherwise the camera keeps drifting after a reset
    c.inertialAlphaOffset = 0;
    c.inertialBetaOffset = 0;
    c.inertialRadiusOffset = 0;
    c.inertialPanningX = 0;
    c.inertialPanningY = 0;
    c.setTarget(new Vector3(z.x, v.y, 0));
    c.alpha = -Math.PI / 2;
    c.beta = v.beta;
    c.radius = v.r;
  }

  /** Test hook: disable the baseline sun to observe IBL alone. */
  setSunEnabled(on: boolean): void {
    this.sunLighting.set({ enabled: on });
  }

  // ---------- Stage 1.2 sun & shadow ----------
  async setShadow(partial: Partial<ShadowConfig>): Promise<{ ms: number; rebuilt: boolean; compileMs: number }> {
    return this.shadows.apply(partial);
  }

  /** Restore the accepted defaults: baseline sun, Stage 1.1 shadow config, HDRI C, rotation 180°. */
  async resetLighting(): Promise<void> {
    this.sunLighting.resetDefaults();
    this.state.rotationDeg = BASELINE.defaultRotationDeg;
    this.applyPreset("mid");
    await this.shadows.apply({ ...DEFAULT_SHADOW });
  }

  /** World points used by the browser tests (ground projection along the current light). */
  shadowProbes(): Record<string, [number, number, number] | number | [number, number, number][]> | null {
    const lab = this.shadowLab;
    if (!lab) return null;
    const d = this.sun.direction.clone().normalize();
    const toGround = (p: Vector3) => {
      const t = p.y / -d.y;
      return p.add(d.scale(t));
    };
    const v = (p: Vector3): [number, number, number] => [p.x, p.y, p.z];
    // ground point 6 cm beside the cube's camera-visible +X face, near its front edge: inside the
    // cube's contact shadow for suns from the −X half (afternoon / low presets); used by bias tests
    const sideOfCube = lab.probes.cubeBase.add(new Vector3(0.56, 0, -0.2));
    return {
      cubeBase: v(lab.probes.cubeBase),
      cubeShadowContact: v(sideOfCube),
      holesShadowCenter: v(toGround(lab.probes.holesCardCenter)),
      holesCardSize: lab.probes.holesCardSize,
      poleTopShadow: v(toGround(lab.probes.edgePole.add(new Vector3(0, 2, 0)))),
      rangePosts: lab.probes.rangePosts.map((p) => v(p.pos)),
    };
  }

  /** Stage 4.10-HF1: load the character again after a failure, the forest stays resident */
  async retryCharacter(): Promise<void> {
    if (this.residency.state("forest") !== "resident" || !this.forest.query) throw new Error("翡翠森林尚未載入");
    this.character.release();
    await this.character.load(this.forest.worldQuery());
          this.battle.attach(this.forest.worldQuery(), (x, z, r) => this.forest.vegetation?.brush(x, z, r) ?? 0, (st) => this.forest.vegetation?.setSight(st));
    this.character.setTier(this.quality.tier);
    this.character.setActive(this.activeArea === "forest");
  }

  /** what the game entry needs to know about the world */
  worldState(): { labReady: boolean; labError: string | null; forestState: string; forestError: string | null; forestActive: boolean; zoneIsForest: boolean; busy: boolean } {
    const rec = this.residency.info().find((r) => r.id === "forest");
    return {
      labReady: this.ready,
      labError: this.error,
      forestState: rec?.state ?? "unknown",
      forestError: this.areaErrors.forest ?? rec?.error ?? null,
      forestActive: this.activeArea === "forest",
      zoneIsForest: FOREST_VIEWS.some((z) => z.id === this.state.zone),
      busy: this.busy(),
    };
  }

  cameraFade = { trees: 0, objects: 0 };

  // ---- Stage 4-R1.1: switches for the on-device A/B bottleneck test (each one is restored by the caller)
  private abSaved: { ground?: { lodScale: number; groundRadiusScale: number } } = {};
  abGroundCover(on: boolean): void {
    const v = this.forest.vegetation;
    if (!v) return;
    if (!on) { this.abSaved.ground = { ...v.detail }; this.forest.setDetail({ lodScale: v.detail.lodScale, groundRadiusScale: 0 }); }
    else if (this.abSaved.ground) { this.forest.setDetail(this.abSaved.ground); delete this.abSaved.ground; }
  }
  abMeshes(prefix: string, on: boolean): number {
    let n = 0;
    for (const m of this.scene.meshes) if (m.name.startsWith(prefix)) { m.setEnabled(on); n++; }
    return n;
  }
  abWater(on: boolean): number {
    const ms = this.forest.water?.meshes ?? [];
    for (const m of ms) m.setEnabled(on);
    return ms.length;
  }

  resetCamera(): void {
    this.setZone(this.state.zone);
  }

  // ---------- inspection ----------
  describe(name: string): MaterialDescription | null {
    return this.factory.describe(name);
  }

  envInfo(): EnvInfo | null {
    return this.env?.info() ?? null;
  }

  allMaterialsReady(): boolean {
    for (const m of this.meshes) if (m.material && !m.material.isReady(m)) return false;
    return true;
  }

  /** Exact-as-possible GPU memory estimate by category, from formats actually in use. */
  /** Stage 2 §10 — categorised GPU memory audit (Estimated values; see memoryAudit.ts). */
  memoryAudit(): MemoryAudit {
    const mem = this.memory();
    const engine = this.scene.getEngine();
    let geo = 0;
    for (const g of this.scene.geometries) {
      const nv = g.getTotalVertices();
      for (const k of g.getVerticesDataKinds()) geo += nv * (g.getVertexBuffer(k)?.getSize() ?? 0) * 4;
      geo += g.getTotalIndices() * 4;
    }
    for (const m of this.scene.meshes) {
      const st = (m as unknown as { _thinInstanceDataStorage?: { matrixData?: Float32Array | null } })._thinInstanceDataStorage;
      if (st?.matrixData) geo += st.matrixData.byteLength;
    }
    const gl = (engine as unknown as { _gl?: WebGLRenderingContext })._gl;
    const attrs = gl?.getContextAttributes?.() ?? null;
    // WebGL does not expose the default framebuffer's sample count; browsers use 4× when antialias is on
    const samples = attrs?.antialias ? 4 : 1;
    return auditMemory(mem.breakdown, {
      framebuffer: { width: engine.getRenderWidth(), height: engine.getRenderHeight(), samples, depth: attrs?.depth !== false },
      geometryBytes: geo,
      cpuBytes: mem.cpuDecodeTempEstimateBytes,
    });
  }

  memory(): MemoryBreakdown {
    const records = this.cache.records();
    const cacheIts = this.cache.internalTextures();
    const seen = new Set<unknown>();
    const breakdown: MemoryBreakdown["breakdown"] = [];
    let material = 0, env = 0, labels = 0, other = 0, rts = 0;
    for (const r of records) {
      if (r.sharedGpu) continue; // same GPU texture as an earlier record (not a second copy)
      material += r.gpuBytes;
      breakdown.push({ name: r.url.split("/").pop()!, category: "material", w: r.width, h: r.height, cube: false, format: r.gpuFormat, levels: r.levels, bytes: r.gpuBytes });
    }
    const est = (it: InternalTexture, isRt: boolean) => {
      const layers = it.isCube ? 6 : it.is2DArray ? Math.max(1, it.depth) : 1;
      const depthBpp = depthFormatBytes(it.format);
      if (depthBpp !== null) return { bytes: it.width * it.height * depthBpp * layers, format: depthFormatName(it.format), levels: 1, layers };
      let f = identifyFormat(it.format, it.type);
      // uncompressed Babylon formats: honour the channel count (e.g. a single-channel shadow target)
      const ch = uncompressedChannels(it.format);
      if (!f.compressed && ch !== null && ch !== 4) {
        const bpc = it.type === Constants.TEXTURETYPE_HALF_FLOAT ? 2 : it.type === Constants.TEXTURETYPE_FLOAT ? 4 : 1;
        const suffix = bpc === 2 ? "16F" : bpc === 4 ? "32F" : "8";
        f = { ...f, name: `${["R", "RG", "RGB"][ch - 1]}${suffix}`, blockW: 1, blockH: 1, blockBytes: ch * bpc };
      }
      const levels = isRt ? 1 : it.isCube || it.generateMipMaps ? mipLevelsFull(it.width, it.height) : 1;
      return { bytes: estimateBytes(it.width, it.height, f, levels, layers), format: f.name, levels, layers };
    };
    for (const t of this.scene.textures) {
      const it = t.getInternalTexture();
      if (!it || seen.has(it) || cacheIts.has(it)) continue;
      seen.add(it);
      const isRt = !!(t as unknown as { isRenderTarget?: boolean }).isRenderTarget;
      const { bytes, format, levels } = est(it, isRt);
      const f = { name: format };
      const category = isRt ? "renderTarget" : t.name.startsWith("env:") ? "environment" : t.name.startsWith("label:") ? "label" : "other";
      if (category === "renderTarget") rts += bytes;
      else if (category === "environment") env += bytes;
      else if (category === "label") labels += bytes;
      else other += bytes;
      breakdown.push({ name: t.name, category, w: it.width, h: it.height, cube: it.isCube, format: f.name, levels, bytes });
    }
    // Engine-level textures not owned by a scene texture (e.g. the depth texture a PCF/PCSS
    // shadow map compares against, BRDF LUT, render-target attachments). Renderbuffers are not
    // textures and are not included (Unavailable).
    for (const it of this.scene.getEngine().getLoadedTexturesCache()) {
      if (seen.has(it) || cacheIts.has(it)) continue;
      seen.add(it);
      const rtSources: number[] = [InternalTextureSource.RenderTarget, InternalTextureSource.MultiRenderTarget, InternalTextureSource.Depth, InternalTextureSource.DepthStencil];
      const isRt = rtSources.includes(it.source);
      const { bytes, format, levels } = est(it, isRt);
      if (isRt) rts += bytes;
      else other += bytes;
      breakdown.push({ name: `engine:${InternalTextureSource[it.source] ?? it.source}`, category: isRt ? "renderTarget" : "other", w: it.width, h: it.height, cube: it.isCube, format, levels, bytes });
    }
    const nonMaterial = env + labels + other + rts;
    // per-mode estimates for the 9 PBR maps (manifest dimensions)
    const maps = (this.manifest?.assets ?? []).filter((a) => a.kind === "texture").flatMap((a) => a.files);
    const ktxRec = records.find((r) => r.container === "KTX2" && r.compressed);
    const ktxFamily = ktxRec?.gpuFamily ?? "ASTC (expected)";
    const ktxFmt = ktxRec ? identifyFormat(ktxRec.rawFormat ?? undefined, ktxRec.rawType ?? undefined) : identifyFormat(0x93b0, 0);
    const rgba = identifyFormat(undefined, 0);
    let ktx2Maps = 0, origMaps = 0;
    for (const f of maps) {
      const w = f.width ?? 1024, h = f.height ?? 1024;
      ktx2Maps += estimateBytes(w, h, ktxFmt, f.ktx2?.levels ?? mipLevelsFull(w, h));
      origMaps += estimateBytes(w, h, rgba, mipLevelsFull(w, h));
    }
    const download = records.reduce((t, r) => t + (r.downloadBytes ?? 0), 0);
    const cpu = records.reduce((t, r) => t + (r.container === "KTX2" ? 2 * r.gpuBytes + (r.downloadBytes ?? 0) : r.width * r.height * 4), 0);
    return {
      materialTextureBytes: material,
      environmentBytes: env,
      labelBytes: labels,
      otherTextureBytes: other,
      renderTargetBytes: rts,
      totalBytes: material + nonMaterial,
      materialDownloadBytes: download,
      cpuDecodeTempEstimateBytes: cpu,
      modeEstimates: { ktx2Bytes: ktx2Maps + nonMaterial, originalBytes: origMaps + nonMaterial, switchPeakBytes: ktx2Maps + origMaps + nonMaterial, ktx2Family: ktxFamily },
      breakdown,
    };
  }

  metrics(): LabMetrics {
    const mem = this.memory();
    const records = mem.breakdown;
    const hdri = this.manifest?.assets.find((a) => a.kind === "hdri");
    const sc = this.engineInst.shaderCompilationTimeCounter;
    const recs = this.cache.records();
    const fam: Record<string, number> = {};
    for (const r of recs) fam[r.gpuFamily] = (fam[r.gpuFamily] ?? 0) + 1;
    const caps = this.scene.getEngine().getCaps();
    return {
      materials: this.scene.materials.length,
      textures: records.length,
      textureGpuBytes: mem.totalBytes,
      textureGpuBreakdown: records.map((r) => ({ name: r.name, w: r.w, h: r.h, cube: r.cube, format: r.format, bytes: r.bytes })),
      shaderCompileMs: sc.total,
      shaderCompileCount: sc.count,
      assetLoads: this.cache.stats().loads,
      lastSwitch: this.lastSwitch,
      maxSwitch: this.maxSwitch,
      switches: this.switches,
      cache: this.cache.stats(),
      memory: mem,
      textures2: recs,
      ktx2: {
        setup: this.ktx2Setup,
        expectedFamily: expectedUastcTarget({ astc: !!caps.astc, bptc: !!caps.bptc, etc2: !!caps.etc2, s3tc: !!caps.s3tc }, { useRGBAIfASTCBC7NotAvailableWhenUASTC: false }),
        actualFamilies: fam,
        compressed: recs.filter((r) => r.compressed).length,
        uncompressed: recs.filter((r) => !r.compressed).length,
        lastModeSwitch: this.lastModeSwitch,
      },
      hdri: hdri
        ? {
            name: hdri.name,
            polyhavenId: hdri.polyhavenId,
            originalResolution: hdri.originalResolution,
            gameResolution: hdri.gameResolution,
            iblFileBytes: hdri.derived.find((d) => d.role === "ibl")?.bytes ?? 0,
            bgFileBytes: hdri.derived.find((d) => d.role === "bg")?.bytes ?? 0,
          }
        : null,
    };
  }

  /**
   * Switch between KTX2 (normal game mode) and the original JPG maps (comparison mode).
   * New materials are built and fully loaded first, swapped onto the meshes, then the old ones
   * are released (their textures are disposed by the cache) — the two sets coexist only for the
   * duration of the switch. Same HDRI, light, material parameters, normal strength and camera.
   */
  async setTextureMode(mode: TextureMode, timeoutMs = 120_000): Promise<{ ms: number; peakBytes: number }> {
    if (this.switching) throw new Error("texture mode switch already in progress");
    if (mode === "ktx2" && !this.ktx2Setup?.configured) throw new Error("KTX2 not configured");
    this.switching = true;
    const t0 = performance.now();
    try {
      const pairs: [string, string][] = [];
      const tmp = (n: string) => `${n}~${mode}`;
      for (const id of NATURAL) {
        const spec = this.naturalSpec(id, this.state.normalLevel, "", mode);
        this.factory.get({ ...(spec as Parameters<MaterialFactory["get"]>[0]), name: tmp(spec.name) });
        pairs.push([spec.name, tmp(spec.name)]);
      }
      for (const lvl of NORMAL_LEVELS) {
        const spec = this.normalSpec(lvl, "", mode);
        this.factory.get({ ...(spec as Parameters<MaterialFactory["get"]>[0]), name: tmp(spec.name) });
        pairs.push([spec.name, tmp(spec.name)]);
      }
      let peak = 0;
      const start = performance.now();
      while (!pairs.every(([, n]) => this.factory.texturesReady(n))) {
        peak = Math.max(peak, this.memory().totalBytes);
        if (performance.now() - start > timeoutMs) throw new Error(`texture mode switch timed out (${mode})`);
        await new Promise((r) => setTimeout(r, 50));
      }
      peak = Math.max(peak, this.memory().totalBytes);
      for (const [oldName, newName] of pairs) {
        const oldMat = this.scene.getMaterialByName(oldName);
        const newMat = this.scene.getMaterialByName(newName);
        for (const m of this.meshes) if (m.material === oldMat && newMat) m.material = newMat;
        this.factory.release(oldName);
        this.factory.rekey(newName, oldName);
      }
      this.state.textureMode = mode;
      const ms = performance.now() - t0;
      this.lastModeSwitch = { mode, ms, peakBytes: peak };
      return { ms, peakBytes: peak };
    } finally {
      this.switching = false;
    }
  }

  /** [瀏覽器模擬] Reload the KTX2 maps with some GPU capabilities hidden (fallback selection test). */
  async reloadWithCaps(hide: ("astc" | "bptc" | "etc2" | "s3tc" | "etc1")[], forceRGBA = false): Promise<TextureRecord[]> {
    const caps = this.scene.getEngine().getCaps() as unknown as Record<string, unknown>;
    const saved = Object.fromEntries(hide.map((k) => [k, caps[k]]));
    try {
      for (const k of hide) caps[k] = null;
      setForceRGBA(forceRGBA);
      await this.setTextureMode("original");
      await this.setTextureMode("ktx2");
      return this.cache.records();
    } finally {
      for (const k of hide) caps[k] = saved[k];
      setForceRGBA(false);
      await this.setTextureMode("original");
      await this.setTextureMode("ktx2");
    }
  }

  /** Texture sharing / residency audit (test hook): distinct GPU textures used by lab materials. */
  sharingInfo(): { materialTextureSlots: number; distinctInternalTextures: number; cacheEntries: number; ktx2InScene: number; jpgInScene: number; ktx2Urls: number; jpgUrls: number; sceneTextures: number; internalTexturesAlive: number } {
    const its = new Set<unknown>();
    let slots = 0;
    for (const m of this.scene.materials) {
      if (!m.name.startsWith("lab:")) continue;
      for (const t of m.getActiveTextures()) {
        const it = t.getInternalTexture();
        if (!it || !this.cache.internalTextures().has(it)) continue;
        slots++;
        its.add(it);
      }
    }
    const urls = this.scene.textures.map((t) => (t as unknown as { url?: string | null }).url ?? "");
    return {
      materialTextureSlots: slots,
      distinctInternalTextures: its.size,
      cacheEntries: this.cache.stats().entries,
      ktx2InScene: urls.filter((u) => /\.ktx2$/i.test(u)).length,
      jpgInScene: urls.filter((u) => /\.jpe?g$/i.test(u)).length,
      // distinct files (per-material normal-map clones share one URL and one GPU texture)
      ktx2Urls: new Set(urls.filter((u) => /\.ktx2$/i.test(u))).size,
      jpgUrls: new Set(urls.filter((u) => /\.jpe?g$/i.test(u))).size,
      sceneTextures: this.scene.textures.length,
      internalTexturesAlive: this.scene.getEngine().getLoadedTexturesCache().length,
    };
  }

  /** [瀏覽器模擬] Load a missing KTX2 file with an original-image fallback; returns the record, then releases it. */
  async ktx2FailureTest(): Promise<{ record: TextureRecord | null; failuresDelta: number; fallbacksDelta: number; released: boolean }> {
    const before = this.cache.stats();
    const fallbackUrl = this.tex(this.asset(NATURAL_LAB_ID.rock), "albedo");
    const url = `${this.baseUrl}assets/textures/lab-ktx2/__missing__/missing_1k.ktx2`;
    const req = { url, kind: "color" as const, ...(fallbackUrl ? { fallbackUrl } : {}) };
    this.cache.acquire(req);
    const start = performance.now();
    let rec: TextureRecord | null = null;
    while (performance.now() - start < 60_000) {
      rec = this.cache.records().find((r) => r.requestUrl === url) ?? null;
      if (rec?.usedFallback && rec.loaded) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const after = this.cache.stats();
    this.cache.releaseRequest(req);
    const released = !this.cache.records().some((r) => r.requestUrl === url);
    return { record: rec, failuresDelta: after.failures - before.failures, fallbacksDelta: after.fallbacks - before.fallbacks, released };
  }

  /** Loads a tiny glTF that uses the same rock textures and compares the loader's material conventions. */
  async gltfCompat(): Promise<{ ok: boolean; factory: MaterialDescription | null; loader: MaterialDescription | null; diffs: string[] }> {
    await import("@babylonjs/loaders/glTF/2.0");
    const { SceneLoader } = await import("@babylonjs/core/Loading/sceneLoader");
    const rock = this.asset("LAB-TEX-ROCK");
    const abs = (role: string) => new URL(this.tex(rock, role)!, location.href).href;
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
    const bin = new Uint8Array(pos.byteLength + nrm.byteLength + uv.byteLength);
    bin.set(new Uint8Array(pos.buffer), 0);
    bin.set(new Uint8Array(nrm.buffer), 36);
    bin.set(new Uint8Array(uv.buffer), 72);
    let s = "";
    bin.forEach((b) => (s += String.fromCharCode(b)));
    const gltf = {
      asset: { version: "2.0" },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: 0 }] }],
      materials: [{ name: "gltf:rock", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } }, normalTexture: { index: 2 }, occlusionTexture: { index: 1 } }],
      textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
      images: [{ uri: abs("albedo") }, { uri: abs("orm") }, { uri: abs("normal") }],
      buffers: [{ byteLength: 96, uri: `data:application/octet-stream;base64,${btoa(s)}` }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 36 }, { buffer: 0, byteOffset: 72, byteLength: 24 }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
      ],
    };
    const container = await SceneLoader.LoadAssetContainerAsync("", `data:${JSON.stringify(gltf)}`, this.scene, undefined, ".gltf");
    const lm = container.materials.find((m) => m.name === "gltf:rock") as Parameters<typeof describePbr>[0] | undefined;
    await new Promise<void>((resolve) => {
      const tick = () => (container.textures.every((t) => t.isReady()) ? resolve() : setTimeout(tick, 50));
      tick();
    });
    const loader = lm ? describePbr(lm) : null;
    const factory = this.describe("lab:rock");
    const diffs: string[] = [];
    if (!loader || !factory) diffs.push("missing material");
    else {
      const cmp = (k: string, a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b) && diffs.push(`${k}: factory=${JSON.stringify(a)} loader=${JSON.stringify(b)}`);
      cmp("invertNormalMapX", factory.invertNormalMapX, loader.invertNormalMapX);
      cmp("invertNormalMapY", factory.invertNormalMapY, loader.invertNormalMapY);
      cmp("forceIrradianceInFragment", factory.forceIrradianceInFragment, loader.forceIrradianceInFragment);
      cmp("roughnessFromGreen", factory.roughnessFromGreen, loader.roughnessFromGreen);
      cmp("metallicFromBlue", factory.metallicFromBlue, loader.metallicFromBlue);
      cmp("albedoSRGB", factory.albedoSRGB, loader.albedoSRGB);
      // Babylon never gamma-decodes normal / metallic-roughness maps in the shader (gammaSpace is
      // ignored for them); what matters is that neither uses hardware sRGB decoding.
      cmp("bumpSRGBBuffer", factory.bumpSRGBBuffer, loader.bumpSRGBBuffer);
      cmp("metallicSRGBBuffer", factory.metallicSRGBBuffer, loader.metallicSRGBBuffer);
      if (factory.bumpSRGBBuffer !== false) diffs.push("normal map must not use sRGB decoding");
      if (factory.metallicSRGBBuffer !== false) diffs.push("ORM map must not use sRGB decoding");
    }
    container.dispose();
    return { ok: diffs.length === 0, factory, loader, diffs };
  }

  project(meshName: string): { x: number; y: number; r: number; visible: boolean } | null {
    const m = this.scene.getMeshByName(meshName);
    const cam = this.scene.activeCamera;
    if (!m || !cam) return null;
    const eng = this.scene.getEngine();
    const w = eng.getRenderWidth();
    const h = eng.getRenderHeight();
    const bs = m.getBoundingInfo().boundingSphere;
    const vp = cam.viewport.toGlobal(w, h);
    const tm = this.scene.getTransformMatrix();
    const c = Vector3.Project(bs.centerWorld, Matrix.IdentityReadOnly, tm, vp);
    const edge = Vector3.Project(bs.centerWorld.add(cam.getDirection(Vector3.Right()).scale(bs.radiusWorld)), Matrix.IdentityReadOnly, tm, vp);
    return { x: c.x / w, y: c.y / h, r: Math.abs(edge.x - c.x) / w, visible: c.z > 0 && c.z < 1 };
  }

  zoneLabel(): string {
    return [...ZONES, ...SHADOW_ZONES, ...GROUND_ZONES, ...SHOWCASE_ZONES, ...FOREST_VIEWS].find((z) => z.id === this.state.zone)?.label ?? String(this.state.zone);
  }

  /** World point → normalised screen position (test hook). */
  projectPoint(x: number, y: number, z: number): { x: number; y: number; visible: boolean } | null {
    const cam = this.scene.activeCamera;
    if (!cam) return null;
    const eng = this.scene.getEngine();
    const w = eng.getRenderWidth();
    const h = eng.getRenderHeight();
    const c = Vector3.Project(new Vector3(x, y, z), Matrix.IdentityReadOnly, this.scene.getTransformMatrix(), cam.viewport.toGlobal(w, h));
    return { x: c.x / w, y: c.y / h, visible: c.z > 0 && c.z < 1 };
  }
}

export { NATURAL_LABEL };

/** bytes per texel for depth formats (null = not a depth format) */
function depthFormatBytes(format: number): number | null {
  switch (format) {
    case Constants.TEXTUREFORMAT_DEPTH16:
      return 2;
    case Constants.TEXTUREFORMAT_DEPTH24:
    case Constants.TEXTUREFORMAT_DEPTH32_FLOAT:
    case Constants.TEXTUREFORMAT_DEPTH24_STENCIL8:
      return 4;
    default:
      return null;
  }
}

function depthFormatName(format: number): string {
  switch (format) {
    case Constants.TEXTUREFORMAT_DEPTH16:
      return "DEPTH16";
    case Constants.TEXTUREFORMAT_DEPTH24:
      return "DEPTH24";
    case Constants.TEXTUREFORMAT_DEPTH32_FLOAT:
      return "DEPTH32F";
    default:
      return "DEPTH24_STENCIL8";
  }
}

/** channels of an uncompressed Babylon texture format (null = not one of these) */
function uncompressedChannels(format: number): number | null {
  switch (format) {
    case Constants.TEXTUREFORMAT_RED:
      return 1;
    case Constants.TEXTUREFORMAT_RG:
      return 2;
    case Constants.TEXTUREFORMAT_RGBA:
      return 4;
    default:
      return null;
  }
}
