/**
 * Stage 3.2–3.5 runtime: stone bridge, water-mill (house + rotating undershot wheel), distant castle
 * on its crag with the great waterfall, rope fences, banners, light shafts, chimney smoke, wheel splash.
 * Geometry is pure and unit-tested (bridgeGeom / millGeom / castleGeom / propsGeom); this class turns
 * it into Babylon meshes (one mesh per material, LOD0 / LOD1), PBR materials with CC0 textures
 * (Poly Haven, scripts/fetch-structures.py) multiplied by per-block vertex colour, and cheap effects.
 * Missing structure textures fall back to untextured PBR (vertex colour only) and are reported.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import "@babylonjs/core/Particles/particleSystemComponent";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { TextureCache, TexRequest } from "../lab/textureCache.ts";
import type { TerrainQuery } from "./emeraldTerrain.ts";
import type { WaterQuery } from "./emeraldWater.ts";
import type { MeshKit } from "./meshKit.ts";
import { buildBridge, bridgeDeckHeightAt, type BridgeModel } from "./bridgeGeom.ts";
import { buildMill, buildWheel, WHEEL, type MillModel } from "./millGeom.ts";
import { buildCrag, buildCastle, buildGreatFall, greatFallLip, CASTLE_SITE } from "./castleGeom.ts";
import { fenceRuns, buildFences, bannerSites, buildBanner, SHAFT_SITES } from "./propsGeom.ts";
import { WindPlugin, WIND } from "./windMaterial.ts";
import { WaterPlugin, WATER_TIER } from "./waterMaterial.ts";
import { WATER_LOOK } from "./forestWater.ts";

interface TexSet {
  albedo: { ktx2: string; fallback: string; bytes: number; levels: number };
  normal: { ktx2: string; fallback: string; bytes: number; levels: number };
  orm?: { ktx2: string; fallback: string; bytes: number; levels: number };
  /** metres per texture repeat */
  sizeM: number;
}
export interface StructureManifest {
  materials: Record<"stone" | "rubble" | "wood" | "plaster" | "roof", TexSet & { id: string }>;
}

export interface StructuresInfo {
  built: boolean;
  textured: boolean;
  status: string;
  meshes: number;
  triangles: Record<string, number>;
  colliders: number;
  wheelAngle: number;
  wheelOmega: number;
  particles: { systems: number; alive: number };
  shafts: boolean;
  entrance: { x: number; y: number; z: number; facingDeg: number } | null;
}

export class ForestStructures {
  readonly meshes: Mesh[] = [];
  private readonly materials: (PBRMaterial | StandardMaterial)[] = [];
  private readonly acquired: Texture[] = [];
  private readonly systems: { ps: ParticleSystem; base: number }[] = [];
  private readonly owned: (Texture | TransformNode)[] = [];
  private wheelNode: TransformNode | null = null;
  private wheelOmega = 0;
  private obs: Observer<Scene> | null = null;
  private shaftMeshes: Mesh[] = [];
  private tier: "low" | "medium" | "high" = "medium";
  bridge: BridgeModel | null = null;
  mill: MillModel | null = null;
  private status = "未建立";
  private textured = false;

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly q: TerrainQuery,
    private readonly water: WaterQuery,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
    /** the forest's stone-path ground layer (deck slabs share its GPU textures) */
    private readonly pathLayer: { albedo: Texture; normal: Texture } | null,
  ) {}

  private tex(f: { ktx2: string; fallback: string; bytes: number; levels: number }, kind: TexRequest["kind"], sizeM: number): Texture {
    const t = this.cache.acquire({ url: `${this.baseUrl}${f.ktx2}`, kind, fallbackUrl: `${this.baseUrl}${f.fallback}`, levels: f.levels, fileBytes: f.bytes });
    this.acquired.push(t);
    void sizeM;
    return t;
  }

  private pbr(name: string, set: (TexSet & { id: string }) | null, roughness: number, opts: { twoSided?: boolean } = {}): PBRMaterial {
    const m = new PBRMaterial(`forest:struct:${name}`, this.scene);
    m.metallic = 0;
    m.roughness = roughness;
    if (set) {
      m.albedoTexture = this.tex(set.albedo, "color", set.sizeM);
      m.bumpTexture = this.tex(set.normal, "normal", set.sizeM);
      if (set.orm) {
        m.metallicTexture = this.tex(set.orm, "data", set.sizeM);
        m.useAmbientOcclusionFromMetallicTextureRed = true;
        m.useRoughnessFromMetallicTextureGreen = true;
        m.useMetallnessFromMetallicTextureBlue = true;
        m.metallic = 1;
        m.roughness = 1;
      }
    }
    if (opts.twoSided) m.backFaceCulling = false;
    this.materials.push(m);
    return m;
  }

  private kitMesh(name: string, k: MeshKit, mat: PBRMaterial | StandardMaterial, cast: boolean, parent?: TransformNode): Mesh {
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = k.positions;
    vd.normals = k.normals;
    vd.uvs = k.uvs;
    vd.colors = k.colors;
    vd.indices = k.indices;
    vd.applyToMesh(m, false);
    m.material = mat;
    m.isPickable = false;
    m.receiveShadows = true;
    if (parent) m.parent = parent;
    else m.freezeWorldMatrix();
    this.register(m, cast);
    this.meshes.push(m);
    return m;
  }

  /** LOD0 mesh with an LOD1 swap at `dist` (both registered for residency / prewarm) */
  // ---- Stage 4-R1.3 camera: banners and the mill roof may hide the character; they are faded one by one
  private softList: { id: string; meshes: Mesh[]; c: [number, number, number]; h: [number, number, number]; vis: number }[] | null = null;
  softOccluders(): { id: string; c: [number, number, number]; h: [number, number, number]; yaw: number }[] {
    if (!this.softList) {
      const groups = new Map<string, Mesh[]>();
      for (const m of this.meshes) {
        const k = /^forest:banner:\d+$/.test(m.name) ? m.name : m.name.startsWith("forest:mill:roof") ? "forest:mill:roof" : null;
        if (k) groups.set(k, [...(groups.get(k) ?? []), m]);
      }
      this.softList = [...groups].map(([id, meshes]) => {
        const m = meshes[0]!;
        m.computeWorldMatrix(true);
        const bb = m.getBoundingInfo().boundingBox, c = bb.centerWorld, e = bb.extendSizeWorld;
        return { id: `mesh:${id}`, meshes, c: [c.x, c.y, c.z], h: [e.x, e.y, e.z], vis: 1 };
      });
    }
    return this.softList.map((s) => ({ id: s.id, c: s.c, h: s.h, yaw: 0 }));
  }
  /** ease the listed objects to see-through and everything else back to solid */
  applyFade(ids: Set<string>, dt: number): number {
    if (!this.softList) return 0;
    const k = 1 - Math.exp(-9 * dt);
    let n = 0;
    for (const s of this.softList) {
      const want = ids.has(s.id) ? 0.22 : 1;
      if (want < 1) n++;
      s.vis += (want - s.vis) * k;
      const v = s.vis > 0.995 ? 1 : s.vis;
      for (const m of s.meshes) m.visibility = v;
    }
    return n;
  }

  private lodPair(name: string, k0: MeshKit, k1: MeshKit, mat: PBRMaterial, dist: number): void {
    const hi = this.kitMesh(name, k0, mat, true);
    const lo = this.kitMesh(`${name}:lod1`, k1, mat, false);
    hi.addLODLevel(dist, lo);
  }

  async build(): Promise<void> {
    let M: StructureManifest | null = null;
    try {
      const r = await fetch(`${this.baseUrl}assets/structures/structures.json`);
      M = r.ok ? (JSON.parse(await r.text()) as StructureManifest) : null;
    } catch {
      M = null;
    }
    this.textured = !!M;
    this.status = M ? "已建立（CC0 PBR 貼圖）" : "已建立（缺少 structures.json：僅頂點色，貼圖待產生）";
    const S = (k: keyof StructureManifest["materials"]) => M?.materials[k] ?? null;
    const stone = this.pbr("stone", S("stone"), 0.9);
    const rubble = this.pbr("rubble", S("rubble"), 0.92);
    const wood = this.pbr("wood", S("wood"), 0.8);
    const plaster = this.pbr("plaster", S("plaster"), 0.95);
    const roof = this.pbr("roof", S("roof"), 0.75);
    const mortar = this.pbr("mortar", null, 1);
    const deck = this.pbr("deck", null, 0.9);
    if (this.pathLayer) {
      deck.albedoTexture = this.pathLayer.albedo;
      deck.bumpTexture = this.pathLayer.normal;
    }
    const glass = new PBRMaterial("forest:struct:windowGlow", this.scene);
    glass.albedoColor.set(0.05, 0.04, 0.03);
    glass.emissiveColor = new Color3(1.0, 0.6, 0.3);
    glass.emissiveIntensity = 1.6;
    glass.roughness = 0.25;
    glass.metallic = 0;
    this.materials.push(glass);

    // --- 3.2 bridge ---
    this.bridge = buildBridge(this.q, this.water, 0);
    const b1 = buildBridge(this.q, this.water, 1);
    this.lodPair("forest:bridge:stone", this.bridge.stone, b1.stone, stone, 45);
    this.lodPair("forest:bridge:deck", this.bridge.deck, b1.deck, deck, 45);
    this.lodPair("forest:bridge:wood", this.bridge.wood, b1.wood, wood, 45);
    this.kitMesh("forest:bridge:mortar", this.bridge.mortar, mortar, false);

    // --- 3.3 mill house + wheel ---
    this.mill = buildMill(this.q, 0);
    const m1 = buildMill(this.q, 1);
    this.lodPair("forest:mill:stone", this.mill.stone, m1.stone, rubble, 50);
    this.lodPair("forest:mill:plaster", this.mill.plaster, m1.plaster, plaster, 50);
    this.lodPair("forest:mill:timber", this.mill.timber, m1.timber, wood, 50);
    this.lodPair("forest:mill:roof", this.mill.roof, m1.roof, roof, 50);
    this.kitMesh("forest:mill:windows", this.mill.glass, glass, false);
    const wheel = buildWheel(0);
    this.wheelOmega = wheel.omega;
    this.wheelNode = new TransformNode("forest:mill:wheelPivot", this.scene);
    this.wheelNode.position.set(...wheel.axle);
    this.owned.push(this.wheelNode);
    this.kitMesh("forest:mill:wheel", wheel.wood, wood, true, this.wheelNode);
    const iron = this.pbr("iron", null, 0.55);
    iron.metallic = 0.8;
    this.kitMesh("forest:mill:wheelIron", wheel.iron, iron, false, this.wheelNode);

    // --- 3.4 distant crag, castle and the great waterfall (vertex colour, no textures) ---
    const far = new PBRMaterial("forest:struct:far", this.scene);
    far.metallic = 0;
    far.roughness = 0.95;
    far.backFaceCulling = false;
    this.materials.push(far);
    this.kitMesh("forest:far:crag", buildCrag(), far, false);
    this.kitMesh("forest:far:castle", buildCastle(1), far, false);
    {
      const g = buildGreatFall();
      const fm = new Mesh("forest:far:greatFall", this.scene);
      const vd = new VertexData();
      vd.positions = g.positions;
      vd.normals = g.normals;
      vd.indices = g.indices;
      vd.applyToMesh(fm, false);
      fm.setVerticesData("btaWater", g.water, false, 4);
      fm.setVerticesData("btaWaterUV", g.waterUV, false, 4);
      const wm = new PBRMaterial("forest:far:greatFall:mat", this.scene);
      wm.metallic = 0;
      wm.roughness = 0.3;
      wm.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      wm.backFaceCulling = false;
      new WaterPlugin(wm, { ...WATER_LOOK, ...WATER_TIER.low, normalStrength: 0.4 });
      this.materials.push(wm);
      fm.material = wm;
      fm.isPickable = false;
      fm.freezeWorldMatrix();
      this.register(fm, false);
      this.meshes.push(fm);
    }

    // --- 3.5 details: rope fences, banners, light shafts ---
    const fences = buildFences(this.q, fenceRuns(this.water, this.bridge.frame), 0);
    this.kitMesh("forest:fence:posts", fences.wood, wood, true);
    this.kitMesh("forest:fence:rope", fences.rope, wood, false);
    this.buildBanners(wood);
    this.buildShafts();
    this.buildEffects();

    this.obs = this.scene.onBeforeRenderObservable.add(() => {
      if (this.wheelNode) this.wheelNode.rotation.z = (this.wheelOmega * WindPlugin.time) % (Math.PI * 2);
    });
  }

  private buildBanners(poleMat: PBRMaterial): void {
    // original emblem: an eight-point silver star on deep azure, gold border (no third-party IP)
    const dt = new DynamicTexture("forest:banner:cloth", { width: 128, height: 256 }, this.scene, true);
    const ctx = dt.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#1d3566";
    ctx.fillRect(0, 0, 128, 256);
    ctx.strokeStyle = "#c9a646";
    ctx.lineWidth = 7;
    ctx.strokeRect(6, 6, 116, 244);
    ctx.fillStyle = "#e9e6dc";
    const cx = 64, cy = 100;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const r = i % 2 ? 13 : 38;
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#c9a646";
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
    dt.update();
    this.owned.push(dt);
    const cloth = new PBRMaterial("forest:banner:mat", this.scene);
    cloth.albedoTexture = dt;
    cloth.metallic = 0;
    cloth.roughness = 0.85;
    cloth.backFaceCulling = false;
    cloth.twoSidedLighting = true;
    new WindPlugin(cloth, { sway: 0.32, flutter: 0.06, freq: 0.6 });
    this.materials.push(cloth);
    for (const [i, s] of bannerSites(this.bridge!.frame).entries()) {
      const g = this.q.heightAt(s.x, s.z);
      const pole = new MeshKitLite();
      pole.add(s.x, g, s.z, s.yaw);
      this.kitMesh(`forest:banner:pole${i}`, pole.kit, poleMat, true);
      const b = buildBanner();
      const m = new Mesh(`forest:banner:${i}`, this.scene);
      const vd = new VertexData();
      vd.positions = b.positions;
      vd.normals = b.normals;
      vd.uvs = b.uvs;
      vd.indices = b.indices;
      vd.applyToMesh(m, false);
      m.setVerticesData("btaWind", b.wind, false, 4);
      m.material = cloth;
      m.position.set(s.x + Math.cos(s.yaw) * 0.55, g + 3.55, s.z - Math.sin(s.yaw) * 0.55);
      // face across the wind so the cloth swings with the trees (WIND.dir)
      m.rotation.y = s.yaw;
      m.isPickable = false;
      this.register(m, true);
      this.meshes.push(m);
    }
    void WIND;
  }

  private buildShafts(): void {
    // soft 2D falloff (no hard card edges): sin² across, rising then fading along the beam; additive, unlit
    const N = 64, M = 32, px = new Uint8Array(4 * N * M);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < M; i++) {
        const v = j / (N - 1), u = i / (M - 1);
        const a = Math.round(255 * Math.sin(v * Math.PI) ** 1.5 * (0.35 + 0.65 * v) * Math.sin(u * Math.PI) ** 2);
        px.set([a, Math.round(a * 0.93), Math.round(a * 0.78), a], (j * M + i) * 4);
      }
    const grad = RawTexture.CreateRGBATexture(px, M, N, this.scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    grad.wrapU = grad.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.owned.push(grad);
    const mat = new StandardMaterial("forest:shafts:mat", this.scene);
    mat.disableLighting = true;
    mat.emissiveTexture = grad;
    mat.opacityTexture = grad;
    mat.emissiveColor = new Color3(0.16, 0.145, 0.11);
    mat.alphaMode = Constants.ALPHA_ADD;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    this.materials.push(mat);
    // sun direction (from the sun to the ground) is the lab's light; shafts lean along it
    const sun = this.scene.lights.find((l) => (l as unknown as { direction?: Vector3 }).direction) as unknown as { direction: Vector3 } | undefined;
    const d = sun ? sun.direction.normalizeToNew() : new Vector3(-0.4, -0.8, -0.45).normalize();
    for (const [i, [x, z]] of SHAFT_SITES.entries()) {
      const g = this.q.heightAt(x, z);
      const len = 16, wdt = 2.4;
      const top = new Vector3(x - d.x * len * 0.7, g + 14, z - d.z * len * 0.7);
      const bot = new Vector3(x, g, z);
      const m = new Mesh(`forest:shaft:${i}`, this.scene);
      const ax = bot.subtract(top).normalize();
      const side = Vector3.Cross(ax, Vector3.Up()).normalize().scale(wdt / 2);
      const side2 = Vector3.Cross(ax, side).normalize().scale(wdt / 2);
      const P: number[] = [], U: number[] = [], I: number[] = [];
      for (const [k, s] of [side, side2].entries()) {
        const b = k * 4;
        for (const p of [top.subtract(s), top.add(s), bot.add(s), bot.subtract(s)]) P.push(p.x, p.y, p.z);
        U.push(0, 1, 1, 1, 1, 0, 0, 0);
        I.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const vd = new VertexData();
      vd.positions = P;
      vd.uvs = U;
      vd.indices = I;
      vd.normals = new Array(P.length).fill(0).map((_, j) => (j % 3 === 1 ? 1 : 0));
      vd.applyToMesh(m, false);
      m.material = mat;
      m.isPickable = false;
      m.alphaIndex = 3;
      this.register(m, false);
      this.meshes.push(m);
      this.shaftMeshes.push(m);
    }
  }

  private buildEffects(): void {
    const N = 32, px = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(i - N / 2 + 0.5, j - N / 2 + 0.5) / (N / 2);
        px.set([255, 255, 255, Math.round(Math.max(0, 1 - d) ** 1.8 * 255)], (j * N + i) * 4);
      }
    const dot = RawTexture.CreateRGBATexture(px, N, N, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    this.owned.push(dot);
    // chimney smoke: thin, slow, drifting with the wind
    const top = this.mill!.chimneyTop;
    const smoke = new ParticleSystem("forest:mill:smoke", 60, this.scene);
    smoke.particleTexture = dot;
    smoke.emitter = new Vector3(top[0], top[1], top[2]);
    smoke.minEmitBox = new Vector3(-0.15, 0, -0.15);
    smoke.maxEmitBox = new Vector3(0.15, 0.1, 0.15);
    smoke.direction1 = new Vector3(WIND.dirX * 0.2, 0.7, WIND.dirZ * 0.2);
    smoke.direction2 = new Vector3(WIND.dirX * 0.6, 1.1, WIND.dirZ * 0.6);
    smoke.minLifeTime = 4;
    smoke.maxLifeTime = 7;
    smoke.minSize = 0.5;
    smoke.maxSize = 1.4;
    smoke.minScaleX = smoke.minScaleY = 1;
    smoke.addSizeGradient(0, 0.5);
    smoke.addSizeGradient(1, 2.6);
    smoke.minEmitPower = 0.25;
    smoke.maxEmitPower = 0.45;
    smoke.color1 = new Color4(0.78, 0.78, 0.8, 0.16);
    smoke.color2 = new Color4(0.7, 0.7, 0.72, 0.1);
    smoke.colorDead = new Color4(0.75, 0.75, 0.78, 0);
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.emitRate = 6;
    smoke.start();
    this.systems.push({ ps: smoke, base: 6 });
    // splash where the paddles meet the race (downstream side of the wheel bottom)
    const wy = this.wheelNode!.position.y - WHEEL.radius + 0.35;
    const splash = new ParticleSystem("forest:mill:wheelSplash", 50, this.scene);
    splash.particleTexture = dot;
    splash.emitter = new Vector3(WHEEL.x + 0.5, wy, WHEEL.z);
    splash.minEmitBox = new Vector3(-0.3, 0, -0.35);
    splash.maxEmitBox = new Vector3(0.3, 0.05, 0.35);
    splash.direction1 = new Vector3(0.6, 1.2, -0.3);
    splash.direction2 = new Vector3(1.2, 2.0, 0.3);
    splash.gravity = new Vector3(0, -9.8, 0);
    splash.minLifeTime = 0.25;
    splash.maxLifeTime = 0.5;
    splash.minSize = 0.04;
    splash.maxSize = 0.12;
    splash.minEmitPower = 0.5;
    splash.maxEmitPower = 1.0;
    splash.color1 = new Color4(0.95, 0.97, 1, 0.5);
    splash.color2 = new Color4(0.85, 0.9, 0.95, 0.35);
    splash.colorDead = new Color4(0.9, 0.95, 1, 0);
    splash.emitRate = 30;
    splash.start();
    this.systems.push({ ps: splash, base: 30 });
    // mist at the foot of the great fall (few huge, faint puffs; seen from 1.5 km)
    const lip = greatFallLip();
    const g = buildGreatFall();
    const mist = new ParticleSystem("forest:far:fallMist", 24, this.scene);
    mist.particleTexture = dot;
    mist.emitter = new Vector3(lip.x + (lip.x - CASTLE_SITE.x) * 0.3, lip.y - g.height + 6, lip.z + (lip.z - CASTLE_SITE.z) * 0.3);
    mist.minEmitBox = new Vector3(-12, 0, -12);
    mist.maxEmitBox = new Vector3(12, 8, 12);
    mist.direction1 = new Vector3(-1, 2, -1);
    mist.direction2 = new Vector3(1, 4, 1);
    mist.minLifeTime = 4;
    mist.maxLifeTime = 7;
    mist.minSize = 9;
    mist.maxSize = 18;
    mist.minEmitPower = 0.5;
    mist.maxEmitPower = 1;
    mist.color1 = new Color4(0.9, 0.93, 0.96, 0.12);
    mist.color2 = new Color4(0.88, 0.92, 0.95, 0.08);
    mist.colorDead = new Color4(0.9, 0.93, 0.97, 0);
    mist.emitRate = 4;
    mist.start();
    this.systems.push({ ps: mist, base: 4 });
  }

  setTier(t: "low" | "medium" | "high"): void {
    this.tier = t;
    // light shafts: medium / high only (cheap additive cards; off on low)
    for (const m of this.shaftMeshes) m.setEnabled(t !== "low");
    const k = t === "low" ? 0.5 : t === "high" ? 1.25 : 1;
    for (const s of this.systems) s.ps.emitRate = s.base * k;
  }

  setActive(on: boolean): void {
    for (const s of this.systems) {
      if (on && !s.ps.isStarted()) s.ps.start();
      if (!on) {
        // stop emitting and drop live particles so nothing lingers over another area
        if (s.ps.isStarted()) s.ps.stop();
        s.ps.reset();
      }
    }
  }

  texturesReady(): boolean {
    return this.acquired.every((t) => this.cache.isReady(t));
  }

  replaceTexture(o: Texture, n: Texture): void {
    for (const m of this.materials)
      if (m instanceof PBRMaterial) {
        if (m.albedoTexture === o) m.albedoTexture = n;
        if (m.bumpTexture === o) m.bumpTexture = n;
        if (m.metallicTexture === o) m.metallicTexture = n;
      }
    const k = this.acquired.indexOf(o);
    if (k >= 0) this.acquired[k] = n;
  }

  /** true if a point is inside (or within `pad` m of) a building / bridge collider — camera clearance */
  blocks(x: number, y: number, z: number, pad = 0.35): boolean {
    const all = [...(this.bridge?.colliders ?? []), ...(this.mill?.colliders ?? [])];
    for (const b of all) {
      const dx = x - b.c[0], dy = y - b.c[1], dz = z - b.c[2];
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
      // inverse of MeshKit.box: world = (lx·c + lz·s, ly, −lx·s + lz·c)
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) < b.h[0] + pad && Math.abs(dy) < b.h[1] + pad && Math.abs(lz) < b.h[2] + pad) return true;
    }
    return false;
  }

  private boxCache: { c: [number, number, number]; h: [number, number, number]; yaw: number }[] | null = null;
  /** Stage 4.8: oriented boxes that block the character and the camera (mill house, wheel, bridge parapets) */
  colliderBoxes(): { c: [number, number, number]; h: [number, number, number]; yaw: number }[] {
    if (!this.boxCache) this.boxCache = [...(this.bridge?.colliders ?? []), ...(this.mill?.colliders ?? [])].map((b) => ({ c: [b.c[0], b.c[1], b.c[2]], h: [b.h[0], b.h[1], b.h[2]], yaw: b.yaw }));
    return this.boxCache;
  }

  /** walkable bridge deck height (null outside the deck) */
  deckHeightAt(x: number, z: number): number | null {
    return this.bridge ? bridgeDeckHeightAt(this.bridge.frame, x, z) : null;
  }

  info(): StructuresInfo {
    const tri: Record<string, number> = {};
    for (const m of this.meshes) {
      const fam = m.name.split(":").slice(1, 2).join(":");
      tri[fam] = (tri[fam] ?? 0) + Math.round(m.getTotalIndices() / 3);
    }
    return {
      built: !!this.bridge,
      textured: this.textured,
      status: this.status,
      meshes: this.meshes.length,
      triangles: tri,
      colliders: (this.bridge?.colliders.length ?? 0) + (this.mill?.colliders.length ?? 0),
      wheelAngle: this.wheelNode?.rotation.z ?? 0,
      wheelOmega: this.wheelOmega,
      particles: { systems: this.systems.length, alive: this.systems.reduce((t, s) => t + s.ps.getActiveCount(), 0) },
      shafts: this.shaftMeshes.some((m) => m.isEnabled()),
      entrance: this.mill?.entrance ?? null,
    };
  }

  release(): void {
    if (this.obs) this.scene.onBeforeRenderObservable.remove(this.obs);
    this.obs = null;
    for (const s of this.systems) s.ps.dispose(false);
    this.systems.length = 0;
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    this.softList = null;
    this.shaftMeshes.length = 0;
    for (const m of this.materials) m.dispose(false, false);
    this.materials.length = 0;
    for (const t of this.acquired) this.cache.release(t);
    this.acquired.length = 0;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.wheelNode = null;
    this.bridge = null;
    this.mill = null;
    this.boxCache = null;
    void this.tier;
  }
}

/** banner pole: post + crossbar (oak), built with the MeshKit */
import { MeshKit as Kit } from "./meshKit.ts";
class MeshKitLite {
  kit = new Kit(0.8);
  add(x: number, g: number, z: number, yaw: number): void {
    this.kit.cylinder([x, g - 0.4, z], [x, g + 4.1, z], 0.09, 0.075, 6, [0.45, 0.36, 0.27]);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.kit.cylinder([x - c * 0.05, g + 3.6, z + s * 0.05], [x + c * 1.0, g + 3.6, z - s * 1.0], 0.04, 0.04, 5, [0.45, 0.36, 0.27]);
    this.kit.cylinder([x, g + 4.1, z], [x, g + 4.3, z], 0.12, 0, 6, [0.62, 0.52, 0.32]);
  }
}
