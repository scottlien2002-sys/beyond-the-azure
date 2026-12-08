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
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { EngineInstrumentation } from "@babylonjs/core/Instrumentation/engineInstrumentation";
import { TextureCache } from "./textureCache.ts";
import { MaterialFactory, describePbr, type MaterialDescription } from "./materialFactory.ts";
import { EnvironmentLighting, type EnvInfo } from "./environmentLighting.ts";
import { HDRI_PRESETS, NORMAL_LEVELS, BASELINE, SWATCHES, ZONES, matrixValues, hexToLinear, type HdriPresetId, type ZoneId } from "./labPresets.ts";
import type { LabManifest, LabAsset } from "../assets/labAssets.ts";
import { estimateTextureBytes, formatFromBabylonType } from "../rendering/gpuMemory.ts";

export interface LabState {
  preset: HdriPresetId;
  iblEnabled: boolean;
  backgroundEnabled: boolean;
  rotationDeg: number;
  normalLevel: number;
  zone: ZoneId;
}

export interface SwitchTiming {
  label: string;
  ms: number;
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
  hdri: { name: string; polyhavenId: string; originalResolution: string; gameResolution: string; iblFileBytes: number; bgFileBytes: number } | null;
}

const NATURAL = ["rock", "wood", "moss"] as const;
type NaturalId = (typeof NATURAL)[number];
const NATURAL_LAB_ID: Record<NaturalId, string> = { rock: "LAB-TEX-ROCK", wood: "LAB-TEX-WOOD", moss: "LAB-TEX-MOSS" };
const NATURAL_LABEL: Record<NaturalId, string> = { rock: "自然岩石", wood: "風化木材", moss: "青苔石材" };

export class RenderingLab {
  /** Vector3 constructor exposed for test hooks (avoids importing Babylon in main.ts). */
  static readonly V = Vector3;
  readonly cache: TextureCache;
  readonly factory: MaterialFactory;
  env: EnvironmentLighting | null = null;
  readonly state: LabState = { preset: "mid", iblEnabled: true, backgroundEnabled: true, rotationDeg: BASELINE.defaultRotationDeg, normalLevel: 1, zone: "overview" };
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
  private readonly offClear: Color4;

  constructor(
    private readonly scene: Scene,
    private readonly camera: ArcRotateCamera,
    private readonly sun: DirectionalLight,
    private readonly shadows: ShadowGenerator,
    private readonly baseUrl: string,
  ) {
    this.cache = new TextureCache(scene);
    this.factory = new MaterialFactory(scene, this.cache);
    this.engineInst = new EngineInstrumentation(scene.getEngine());
    this.engineInst.captureShaderCompilationTime = true;
    const off = hexToLinear(BASELINE.offClearColor);
    this.offClear = new Color4(off[0], off[1], off[2], 1).toGammaSpace();
    scene.onAfterRenderObservable.add(() => this.checkSwitch());
  }

  async build(): Promise<void> {
    try {
      const r = await fetch(`${this.baseUrl}assets/lab/lab-assets.json`);
      if (!r.ok) throw new Error(`lab-assets.json HTTP ${r.status}`);
      this.manifest = (await r.json()) as LabManifest;
    } catch (e) {
      this.error = `外部資產清單無法載入：${String(e)}`;
      throw e;
    }
    const hdri = this.manifest.assets.find((a) => a.kind === "hdri");
    const ibl = hdri?.derived.find((d) => d.role === "ibl");
    const bg = hdri?.derived.find((d) => d.role === "bg");
    if (!hdri || !ibl || !bg) {
      this.error = "lab-assets.json 缺少 HDRI 或 .env";
      throw new Error(this.error);
    }
    this.sun.intensity = BASELINE.sunIntensity;
    this.sun.diffuse = new Color3(...BASELINE.sunColor);
    this.sun.specular = new Color3(...BASELINE.sunColor);
    this.env = new EnvironmentLighting(this.scene, `${this.baseUrl}${ibl.path}`, `${this.baseUrl}${bg.path}`, this.sun, this.offClear);

    this.buildGround();
    this.buildMatrix();
    this.buildNatural();
    this.buildNormal();
    this.buildColor();
    this.applyPreset("mid");
    this.setZone("overview");
    this.ready = true;
  }

  private tex(asset: LabAsset | undefined, role: string): string | undefined {
    const f = asset?.files.find((x) => x.role === role);
    return f?.committedPath ? `${this.baseUrl}${f.committedPath}` : undefined;
  }

  private asset(labId: string): LabAsset | undefined {
    return this.manifest?.assets.find((a) => a.labId === labId);
  }

  private add(m: Mesh, castShadow = false): Mesh {
    this.meshes.push(m);
    m.receiveShadows = true;
    if (castShadow) this.shadows.addShadowCaster(m);
    m.freezeWorldMatrix();
    return m;
  }

  private label(name: string, lines: string[], x: number, y: number, width: number): void {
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
    const mat = new StandardMaterial(`labelMat:${name}`, this.scene);
    mat.emissiveTexture = dt;
    mat.disableLighting = true;
    mat.backFaceCulling = true;
    this.labelMats.push(mat);
    const p = MeshBuilder.CreatePlane(`label:${name}`, { width, height: width / 4 }, this.scene);
    p.position.set(x, y, 0.6);
    p.material = mat;
    p.isPickable = false;
    this.add(p);
  }

  private buildGround(): void {
    const g = MeshBuilder.CreateGround("lab:ground", { width: 200, height: 200 }, this.scene);
    g.material = this.factory.get({ name: "lab:ground", baseColor: hexToLinear("#767676"), metallic: 0, roughness: 0.92 });
    this.add(g);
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

  private naturalSpec(id: NaturalId, normalLevel: number, nameSuffix = "") {
    const a = this.asset(NATURAL_LAB_ID[id]);
    return { name: `lab:${id}${nameSuffix}`, baseColorTex: this.tex(a, "albedo"), normalTex: this.tex(a, "normal"), ormTex: this.tex(a, "orm"), normalStrength: normalLevel } as const;
  }

  private buildNatural(): void {
    const zx = ZONES.find((z) => z.id === "natural")!.x;
    NATURAL.forEach((id, i) => {
      const spec = this.naturalSpec(id, this.state.normalLevel);
      const mat = this.factory.get({ ...spec, baseColorTex: spec.baseColorTex!, normalTex: spec.normalTex!, ormTex: spec.ormTex! });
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
    const rock = this.asset(NATURAL_LAB_ID.rock);
    NORMAL_LEVELS.forEach((lvl, i) => {
      const mat = this.factory.get({ name: `lab:rock:normal${lvl}`, baseColor: [0.36, 0.33, 0.3], normalTex: this.tex(rock, "normal")!, normalStrength: lvl, metallic: 0, roughness: 0.7 });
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
  }

  setNormalLevel(level: number): void {
    this.beginSwitch(`Normal ${level}`);
    this.state.normalLevel = level;
    for (const id of NATURAL) this.factory.setNormalStrength(`lab:${id}`, level);
  }

  setZone(id: ZoneId): void {
    this.state.zone = id;
    const z = ZONES.find((x) => x.id === id)!;
    const c = this.camera;
    const preset: Record<ZoneId, { y: number; r: number; beta: number }> = {
      overview: { y: 1.5, r: 30, beta: 1.22 },
      matrix: { y: 2.6, r: 8.5, beta: 1.45 },
      natural: { y: 0.9, r: 7.5, beta: 1.2 },
      normal: { y: 0.9, r: 6.5, beta: 1.35 },
      color: { y: 1.0, r: 6.5, beta: 1.45 },
    };
    const v = preset[id];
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
    this.sun.setEnabled(on);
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

  metrics(): LabMetrics {
    const seen = new Set<unknown>();
    const breakdown: LabMetrics["textureGpuBreakdown"] = [];
    let total = 0;
    for (const t of this.scene.textures) {
      const it = t.getInternalTexture();
      if (!it || seen.has(it)) continue;
      seen.add(it);
      const fmt = formatFromBabylonType(it.type);
      const bytes = estimateTextureBytes({ width: it.width, height: it.height, cube: it.isCube, mipmaps: it.generateMipMaps || it.isCube, format: fmt });
      total += bytes;
      breakdown.push({ name: t.name, w: it.width, h: it.height, cube: it.isCube, format: fmt, bytes });
    }
    const hdri = this.manifest?.assets.find((a) => a.kind === "hdri");
    const sc = this.engineInst.shaderCompilationTimeCounter;
    return {
      materials: this.scene.materials.length,
      textures: seen.size,
      textureGpuBytes: total,
      textureGpuBreakdown: breakdown,
      shaderCompileMs: sc.total,
      shaderCompileCount: sc.count,
      assetLoads: this.cache.stats().loads,
      lastSwitch: this.lastSwitch,
      maxSwitch: this.maxSwitch,
      switches: this.switches,
      cache: this.cache.stats(),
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
    return ZONES.find((z) => z.id === this.state.zone)!.label;
  }
}

export { NATURAL_LABEL };
