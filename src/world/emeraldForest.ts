/**
 * Stage 2 — Emerald Forest area (resident area "forest"): loads the baked world data and builds the
 * terrain. Later Stage 2 steps add vegetation, rocks, sky and landscape to this area.
 *
 * Terrain: 4×4 chunks (37.5 m) for frustum culling; each chunk has LOD0 (0.586 m cells) and a LOD1
 * (1.17 m cells) used beyond 60 m. One PBR material with the 4-layer terrain plugin (one draw call
 * per visible chunk). The heights come from emerald-heights.bin (verified against the manifest).
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { TextureCache, TexRequest } from "../lab/textureCache.ts";
import type { LabManifest } from "../assets/labAssets.ts";
import { GROUND_SLOT_TINT } from "../lab/groundLayout.ts";
import { TerrainPlugin, type TerrainLayer } from "./terrainMaterial.ts";
import { MAP, TerrainQuery, MILL_RACE, RACE_HALF, polyDistance, type Terrain } from "./emeraldTerrain.ts";
import { ForestVegetation, type VegetationInfo } from "./forestVegetation.ts";
import { LANDSCAPE, ringPoint, landscapeHeight, landscapeColor } from "./emeraldLandscape.ts";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { BackgroundMaterial } from "@babylonjs/core/Materials/Background/backgroundMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Scene as SceneClass } from "@babylonjs/core/scene";
import { unpackPlants, scatterRocks, scatterFlowers } from "./emeraldScatter.ts";
import { ForestRocks, type RockInfo, type RockManifest } from "./forestRocks.ts";
import { ForestWater, type WaterInfo } from "./forestWater.ts";
import { ForestStructures, type StructuresInfo } from "./forestStructures.ts";
import type { WorldQuery } from "../character/controller.ts";
import { SPECIES as SPECIES_SPEC } from "./treeGen.ts";
import { WaterQuery } from "./emeraldWater.ts";
import { bridgeFrame } from "./bridgeGeom.ts";
import { scatterBankRocks } from "./propsGeom.ts";
import type { Observer } from "@babylonjs/core/Misc/observable";

export const TERRAIN_CHUNKS = 4;
export const TERRAIN_LOD_DISTANCE = 36; // Stage 3.6 budget: fOpen measured 340k visible triangles at 45 m (was 60 → 45 → 36)

export interface WorldMeta {
  seed: number;
  heightRes: number;
  cellM: number;
  terrainHash: string;
  splatRes: number;
  files: { heights: { path: string; bytes: number; sha256: string }; splat: { path: string; bytes: number; sha256: string }; plants: { path: string; bytes: number; sha256: string; trees: number; ground: number } };
}

export interface ForestInfo {
  built: boolean;
  builds: number;
  releases: number;
  chunks: number;
  lodMeshes: number;
  terrainTriangles: number;
  terrainHash: string | null;
  layers: string[];
  lastBuildMs: number | null;
  error: string | null;
  skyActive: boolean;
  landscapeTriangles: number;
  vegetation: VegetationInfo | null;
  rocks: RockInfo | null;
  rocksStatus: string;
  water: WaterInfo | null;
  structures: StructuresInfo | null;
}

/** sky dome radius (m): > landscape outer radius (3000), < forest camera far plane (3500) */
export const SKY_DOME_RADIUS = 3250;

/** natural forest-floor grass (Stage 1.4 showcase keeps its own tint [0.55, 1, 0.4]) */
export const FOREST_GRASS_TINT: [number, number, number] = [0.6, 0.86, 0.48];

let groundManifest: Promise<LabManifest | null> | null = null;

export class EmeraldForest {
  built = false;
  builds = 0;
  releases = 0;
  lastBuildMs: number | null = null;
  error: string | null = null;
  meta: WorldMeta | null = null;
  query: TerrainQuery | null = null;
  readonly meshes: Mesh[] = [];
  private readonly lodMeshes: Mesh[] = [];
  private material: PBRMaterial | null = null;
  private splat: Texture | null = null;
  private readonly acquired: Texture[] = [];
  private layerNames: string[] = [];
  vegetation: ForestVegetation | null = null;
  rocks: ForestRocks | null = null;
  water: ForestWater | null = null;
  structures: ForestStructures | null = null;
  private rocksStatus = "未建立";
  private rockObs: Observer<Scene> | null = null;
  /** Stage 2.4 formal sky (pure-sky HDRI: IBL + background) and distant landscape */
  private skyIbl: CubeTexture | null = null;
  private skyBg: CubeTexture | null = null;
  private skybox: Mesh | null = null;
  private landscape: Mesh | null = null;
  skyActive = false;
  landscapeTriangles = 0;

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {
    // TextureCache may swap a failed KTX2 for its fallback image (one listener for the area's life)
    cache.onReplaced((o, n) => {
      this.rocks?.replaceTexture(o, n);
      this.structures?.replaceTexture(o, n);
    });
  }

  private async loadWorld(): Promise<{ meta: WorldMeta; heights: Float32Array }> {
    const meta = (await (await fetch(`${this.baseUrl}assets/world/emerald-world.json`)).json()) as WorldMeta;
    const r = await fetch(`${this.baseUrl}${meta.files.heights.path}`);
    if (!r.ok) throw new Error(`heights ${r.status}`);
    const buf = await r.arrayBuffer();
    if (buf.byteLength !== meta.heightRes * meta.heightRes * 4) throw new Error(`heights size ${buf.byteLength}`);
    const heights = new Float32Array(buf);
    if (!heights.every((h) => Number.isFinite(h))) throw new Error("heights contain NaN / Infinity");
    return { meta, heights };
  }

  private async layers(): Promise<TerrainLayer[]> {
    groundManifest ??= fetch(`${this.baseUrl}assets/ground/ground-assets.json`).then((r) => (r.ok ? (r.json() as Promise<LabManifest>) : null));
    const m = await groundManifest;
    if (!m) throw new Error("ground-assets.json 無法載入");
    this.cache.registerManifest(m, this.baseUrl);
    const slots: [string, keyof typeof GROUND_SLOT_TINT][] = [
      ["GRD-GRASS", "grass"],
      ["GRD-DIRT", "dirt"],
      ["GRD-ROCK", "rock"],
      ["GRD-PATH", "path"],
    ];
    this.layerNames = [];
    return slots.map(([id, slot]) => {
      const a = m.assets.find((x) => x.labId === id);
      if (!a) throw new Error(`${id} missing`);
      this.layerNames.push(a.polyhavenId);
      const f = (role: string) => a.files.find((x) => x.role === role)!;
      const req = (role: string, kind: TexRequest["kind"]): TexRequest => ({ url: `${this.baseUrl}${f(role).ktx2?.path ?? f(role).committedPath}`, kind, fallbackUrl: `${this.baseUrl}${f(role).committedPath}`, levels: f(role).ktx2?.levels ?? 1, fileBytes: f(role).ktx2?.bytes ?? f(role).bytes });
      const albedo = this.cache.acquire(req("albedo", "color"));
      const normal = this.cache.acquire(req("normal", "normal"));
      this.acquired.push(albedo, normal);
      const size = (a as { realSizeM?: [number, number] }).realSizeM?.[0] ?? 2;
      // Stage 2.3: the forest grass is less saturated than the Stage 1.4 showcase lawn tint
      return { albedo, normal, sizeM: size, tint: slot === "grass" ? FOREST_GRASS_TINT : GROUND_SLOT_TINT[slot] };
    });
  }

  private chunkMesh(name: string, H: Float32Array, res: number, cell: number, i0: number, j0: number, n: number, step: number): Mesh {
    const verts = Math.floor(n / step) + 1;
    const pos: number[] = [], idx: number[] = [], uv: number[] = [];
    for (let j = 0; j < verts; j++)
      for (let i = 0; i < verts; i++) {
        const gi = Math.min(res - 1, i0 + i * step), gj = Math.min(res - 1, j0 + j * step);
        pos.push(-MAP.half + gi * cell, H[gj * res + gi]!, -MAP.half + gj * cell);
        uv.push(gi / (res - 1), gj / (res - 1));
      }
    for (let j = 0; j < verts - 1; j++)
      for (let i = 0; i < verts - 1; i++) {
        const a = j * verts + i, b = a + 1, c = a + verts, d = c + 1;
        // Babylon's front-face winding (left-handed): (p1 − p2) × (p3 − p2) must point up
        idx.push(a, b, c, b, d, c);
      }
    // normals from the full-resolution field (consistent across chunk borders and LODs)
    const nor: number[] = [];
    for (let j = 0; j < verts; j++)
      for (let i = 0; i < verts; i++) {
        const gi = Math.min(res - 1, i0 + i * step), gj = Math.min(res - 1, j0 + j * step);
        const hl = H[gj * res + Math.max(0, gi - 1)]!, hr = H[gj * res + Math.min(res - 1, gi + 1)]!;
        const hd = H[Math.max(0, gj - 1) * res + gi]!, hu = H[Math.min(res - 1, gj + 1) * res + gi]!;
        const nx = -(hr - hl) / (2 * cell), nz = -(hu - hd) / (2 * cell);
        const l = Math.hypot(nx, 1, nz);
        nor.push(nx / l, 1 / l, nz / l);
      }
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    vd.indices = idx;
    vd.normals = nor;
    vd.uvs = uv;
    vd.applyToMesh(m, false);
    return m;
  }

  async build(): Promise<void> {
    if (this.built) return;
    const t0 = performance.now();
    this.error = null;
    const { meta, heights } = await this.loadWorld();
    this.meta = meta;
    const terrain: Terrain = { res: meta.heightRes, cell: meta.cellM, heights, roadProfile: [], hash: meta.terrainHash };
    this.query = new TerrainQuery(terrain);
    const layers = await this.layers();
    this.splat = new Texture(`${this.baseUrl}${meta.files.splat.path}`, this.scene, { noMipmap: false, invertY: false, samplingMode: Texture.TRILINEAR_SAMPLINGMODE });
    this.splat.wrapU = this.splat.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.splat.gammaSpace = false;
    const mat = new PBRMaterial("forest:terrain", this.scene);
    mat.metallic = 0;
    mat.roughness = 0.93;
    mat.albedoColor.set(1, 1, 1);
    const plugin = new TerrainPlugin(mat);
    plugin.layers = layers;
    plugin.splat = this.splat;
    this.material = mat;
    // TextureCache may swap a failed KTX2 for its JPG fallback: keep the plugin's references current
    this.cache.onReplaced((oldTex, newTex) => {
      if (this.material !== mat) return; // a released build
      for (const l of plugin.layers) {
        if (l.albedo === oldTex) l.albedo = newTex;
        if (l.normal === oldTex) l.normal = newTex;
      }
      const k = this.acquired.indexOf(oldTex);
      if (k >= 0) this.acquired[k] = newTex;
    });
    const res = meta.heightRes, n = (res - 1) / TERRAIN_CHUNKS;
    for (let cj = 0; cj < TERRAIN_CHUNKS; cj++)
      for (let ci = 0; ci < TERRAIN_CHUNKS; ci++) {
        const hi = this.chunkMesh(`forest:terrain:${ci}_${cj}`, heights, res, meta.cellM, ci * n, cj * n, n, 1);
        const lo = this.chunkMesh(`forest:terrain:${ci}_${cj}:lod1`, heights, res, meta.cellM, ci * n, cj * n, n, 2);
        hi.material = lo.material = mat;
        hi.addLODLevel(TERRAIN_LOD_DISTANCE, lo);
        for (const m of [hi, lo]) {
          m.isPickable = false;
          m.freezeWorldMatrix();
        }
        this.register(hi, false);
        this.register(lo, false);
        this.meshes.push(hi);
        this.lodMeshes.push(lo);
      }
    await this.buildSky();
    this.buildLandscape();
    // vegetation (baked distribution, thin-instanced, LOD + culling)
    const pr = await fetch(`${this.baseUrl}${meta.files.plants.path}`);
    if (!pr.ok) throw new Error(`plants ${pr.status}`);
    const plants = unpackPlants(new Float32Array(await pr.arrayBuffer()));
    const trees = plants.filter((p) => p.kind !== "grassTuft" && p.kind !== "fern" && p.kind !== "shrub" && p.kind !== "flowers");
    this.vegetation = new ForestVegetation(this.scene, this.cache, this.baseUrl, this.register, this.unregister);
    this.vegetation.detail = { ...this.detail };
    // Stage 2-R1: wildflowers + bank / rock ferns (deterministic, runtime) on top of the baked cover
    const rockPlacements = scatterRocks(this.query!, trees);
    // Stage 4.8: obstacle footprints for the character controller and the follow camera
    this.obstacles = [];
    for (const t of trees) {
      const sp = SPECIES_SPEC[t.kind as keyof typeof SPECIES_SPEC];
      if (!sp) continue;
      const r = ((sp.trunkRadius[0] + sp.trunkRadius[1]) / 2) * t.scale;
      if (r < 0.09) continue; // saplings do not block
      this.obstacles.push({ x: t.x, z: t.z, r: r * 1.15, h: t.y + Math.min(8, sp.height[0] * t.scale * 0.6) });
    }
    for (const rk of rockPlacements) if (rk.size >= 0.7) this.obstacles.push({ x: rk.x, z: rk.z, r: rk.size * 0.4, h: rk.y + rk.size * 0.45 });
    this.obstacleGrid.clear();
    for (const o of this.obstacles) {
      const k = `${Math.floor(o.x / 8)},${Math.floor(o.z / 8)}`;
      const l = this.obstacleGrid.get(k);
      if (l) l.push(o);
      else this.obstacleGrid.set(k, [o]);
    }
    const extra = scatterFlowers(this.query!, trees, rockPlacements);
    // Stage 3.1: nothing grows in the water or the mill race (the baked cover predates the race cut)
    const dry = (p: { x: number; z: number }) => polyDistance(p.x, p.z, MILL_RACE).d > RACE_HALF + 0.6;
    await this.vegetation.build(trees, [...plants.filter((p) => !trees.includes(p)), ...extra].filter(dry));
    // Stage 2.3 rocks / stumps (deterministic placement at runtime, scanned CC0 pieces)
    // (a static host may answer a missing file with its HTML fallback page → parse, don't trust 200)
    const rk = await fetch(`${this.baseUrl}assets/forest/rocks.json`).catch(() => null);
    let rockManifest: RockManifest | null = null;
    if (rk?.ok) {
      try {
        rockManifest = JSON.parse(await rk.text()) as RockManifest;
      } catch {
        rockManifest = null;
      }
    }
    if (rockManifest) {
      this.rocks = new ForestRocks(this.scene, this.cache, this.baseUrl, this.register, this.unregister);
      this.rocks.detail = { ...this.detail };
      // Stage 3.5: mossy bank stones and lip stones along the stream
      const wq = new WaterQuery(this.query!);
      await this.rocks.build(rockManifest, [...rockPlacements, ...scatterBankRocks(this.query!, wq, bridgeFrame(this.query!, wq))]);
      this.rockObs = this.scene.onBeforeRenderObservable.add(() => {
        const cam = this.scene.activeCamera;
        if (cam && this.rocks) this.rocks.maybeUpdate(cam, performance.now());
      });
      this.rocksStatus = "已建立";
    } else {
      this.rocksStatus = "缺少 rocks.json（資產尚未產生）";
      console.warn("[forest] rocks.json missing — rocks not built");
    }
    // Stage 3.1 water (stream, mill race, north fall) + splash / mist
    this.water = new ForestWater(this.scene, this.query!, this.register, this.unregister);
    this.water.build();
    this.water.setTier(this.worldTier);
    this.water.setActive(this.skyActive);
    // Stage 3.2–3.5 bridge, mill, castle, fences, banners, shafts, smoke (deck shares the path layer)
    this.structures = new ForestStructures(this.scene, this.cache, this.baseUrl, this.query!, this.water.query, this.register, this.unregister, layers[3] ? { albedo: layers[3].albedo, normal: layers[3].normal } : null);
    await this.structures.build();
    this.structures.setTier(this.worldTier);
    this.structures.setActive(this.skyActive);
    this.built = true;
    this.builds++;
    this.lastBuildMs = performance.now() - t0;
  }

  private async buildSky(): Promise<void> {
    const r = await fetch(`${this.baseUrl}assets/sky/sky-assets.json`);
    if (!r.ok) throw new Error("sky-assets.json 無法載入");
    const m = (await r.json()) as { derived: { role: string; path: string }[] };
    const ibl = m.derived.find((d) => d.role === "ibl")!, bg = m.derived.find((d) => d.role === "bg")!;
    this.skyIbl = CubeTexture.CreateFromPrefilteredData(`${this.baseUrl}${ibl.path}`, this.scene);
    this.skyIbl.name = "forest:sky:ibl";
    this.skyBg = CubeTexture.CreateFromPrefilteredData(`${this.baseUrl}${bg.path}`, this.scene);
    this.skyBg.name = "forest:sky:bg";
    this.skyBg.coordinatesMode = Texture.SKYBOX_MODE;
    // sky dome beyond the 3 km landscape ring and inside the 3.5 km far plane (a 1000 m skybox wrote
    // depth at 500 m and hid every mountain behind it)
    const sky = MeshBuilder.CreateSphere("forest:skybox", { diameter: SKY_DOME_RADIUS * 2, segments: 24, sideOrientation: 1 }, this.scene);
    const mat = new BackgroundMaterial("forest:skyMat", this.scene);
    mat.backFaceCulling = false;
    mat.reflectionTexture = this.skyBg;
    mat.reflectionBlur = 0;
    mat.useRGBColor = false;
    mat.primaryColor = Color3.White();
    sky.material = mat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    sky.applyFog = false;
    sky.setEnabled(false);
    this.skybox = sky;
    await new Promise<void>((res) => {
      let n = 0;
      const done = () => ++n === 2 && res();
      if (this.skyIbl!.isReady()) done();
      else this.skyIbl!.onLoadObservable.addOnce(done);
      if (this.skyBg!.isReady()) done();
      else this.skyBg!.onLoadObservable.addOnce(done);
    });
  }

  private buildLandscape(): void {
    const q = this.query!;
    const S = LANDSCAPE.segments, K = LANDSCAPE.rings;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    for (let k = 0; k <= K; k++)
      for (let i = 0; i <= S; i++) {
        const th = (i / S) * Math.PI * 2;
        const [x, z] = ringPoint(k, th);
        // ring 0 = the true map edge height (no seam); a few centimetres under it to avoid z-fighting
        const h = k === 0 ? q.heightAt(x, z) - 0.05 : landscapeHeight(x, z, MAP.seed, (ex, ez) => q.heightAt(ex, ez));
        pos.push(x, h, z);
      }
    for (let k = 0; k < K; k++)
      for (let i = 0; i < S; i++) {
        const a = k * (S + 1) + i, b = a + 1, c = a + S + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    const nor: number[] = [];
    VertexData.ComputeNormals(pos, idx, nor);
    // keep normals up-facing (winding independent)
    for (let v = 0; v < nor.length; v += 3) if (nor[v + 1]! < 0) {
      nor[v] = -nor[v]!;
      nor[v + 1] = -nor[v + 1]!;
      nor[v + 2] = -nor[v + 2]!;
    }
    for (let v = 0; v < pos.length; v += 3) {
      const slope = (Math.acos(Math.min(1, nor[v + 1]!)) * 180) / Math.PI;
      const c = landscapeColor(pos[v]!, pos[v + 2]!, pos[v + 1]!, slope);
      col.push(c[0], c[1], c[2], 1);
    }
    const m = new Mesh("forest:landscape", this.scene);
    const vd = new VertexData();
    vd.positions = pos;
    vd.indices = idx;
    vd.normals = nor;
    vd.colors = col;
    vd.applyToMesh(m, false);
    const mat = new PBRMaterial("forest:landscapeMat", this.scene);
    mat.metallic = 0;
    mat.roughness = 1;
    mat.albedoColor.set(1, 1, 1);
    mat.backFaceCulling = false;
    m.material = mat;
    m.isPickable = false;
    m.freezeWorldMatrix();
    this.landscape = m;
    this.landscapeTriangles = idx.length / 3;
    this.register(m, false);
  }

  /** the formal sky is loaded (the lab HDRI may then be released while the forest is shown) */
  skyReady(): boolean {
    return !!this.skyIbl && !!this.skybox;
  }

  /** Formal sky + aerial perspective while the forest is shown (restoreLab re-applies the test HDRI). */
  activateSky(on: boolean, restoreLab: () => void, labSkybox: Mesh | null): void {
    this.water?.setActive(on);
    this.structures?.setActive(on);
    if (!this.skyIbl || !this.skybox) return;
    this.skyActive = on;
    this.skybox.setEnabled(on);
    if (on) {
      labSkybox?.setEnabled(false);
      this.scene.environmentTexture = this.skyIbl;
      this.scene.fogMode = SceneClass.FOGMODE_EXP2;
      this.scene.fogDensity = 0.00028;
      this.scene.fogColor = new Color3(0.56, 0.66, 0.78);
    } else {
      this.scene.fogMode = SceneClass.FOGMODE_NONE;
      restoreLab();
    }
  }

  texturesReady(): boolean {
    return (this.vegetation?.texturesReady() ?? false) && (this.rocks?.texturesReady() ?? true) && (this.structures?.texturesReady() ?? true) && this.acquired.every((t) => this.cache.isReady(t));
  }

  obstacles: { x: number; z: number; r: number; h: number }[] = [];
  private readonly obstacleGrid = new Map<string, { x: number; z: number; r: number; h: number }[]>();

  /** Stage 4.8: collision / ground queries for the character controller and the follow camera */
  worldQuery(): WorldQuery {
    const q = this.query!;
    const cl = (v: number) => Math.max(-74.9, Math.min(74.9, v));
    return {
      bound: 73,
      height: (x, z) => q.heightAt(cl(x), cl(z)),
      normal: (x, z) => q.normalAt(cl(x), cl(z)),
      deck: (x, z) => this.structures?.deckHeightAt(x, z) ?? null,
      waterDepth: (x, z) => this.water?.query.waterAt(x, z)?.depth ?? 0,
      circles: (x, z, radius) => {
        const out: { x: number; z: number; r: number; h: number }[] = [];
        const c0 = Math.floor((x - radius - 1.5) / 8), c1 = Math.floor((x + radius + 1.5) / 8), r0 = Math.floor((z - radius - 1.5) / 8), r1 = Math.floor((z + radius + 1.5) / 8);
        for (let cx = c0; cx <= c1; cx++) for (let cz = r0; cz <= r1; cz++) {
          const l = this.obstacleGrid.get(`${cx},${cz}`);
          if (l) for (const o of l) if (Math.hypot(o.x - x, o.z - z) < radius + o.r) out.push(o);
        }
        return out;
      },
      boxes: () => this.structures?.colliderBoxes() ?? [],
      soft: (x, z, radius) => [
        ...(this.vegetation?.canopies(x, z, radius) ?? []),
        ...(this.structures?.softOccluders() ?? []).filter((o) => Math.abs(o.c[0] - x) < radius + o.h[0] && Math.abs(o.c[2] - z) < radius + o.h[2]),
      ],
    };
  }

  /** Stage 4-R1.3: fade exactly the objects the follow camera reports (ids from `soft`), restore all others */
  applyCameraFade(ids: string[], dt: number): { trees: number; objects: number } {
    const trees = ids.filter((i) => i.startsWith("tree:")).map((i) => Number(i.slice(5)));
    this.vegetation?.setFaded(trees, dt);
    const objects = this.structures?.applyFade(new Set(ids.filter((i) => i.startsWith("mesh:"))), dt) ?? 0;
    return { trees: trees.length, objects };
  }

  /** every mesh including LOD levels (shader prewarm / release) */
  allMeshes(): Mesh[] {
    return [...this.meshes, ...this.lodMeshes, ...(this.vegetation?.meshes ?? []), ...(this.rocks?.meshes ?? []), ...(this.water?.meshes ?? []), ...(this.structures?.meshes ?? [])];
  }

  release(): void {
    if (!this.built && this.meshes.length === 0) return;
    this.vegetation?.release();
    this.vegetation = null;
    if (this.rockObs) this.scene.onBeforeRenderObservable.remove(this.rockObs);
    this.rockObs = null;
    this.rocks?.release();
    this.rocks = null;
    this.structures?.release();
    this.structures = null;
    this.water?.release();
    this.water = null;
    if (this.skyActive) this.scene.fogMode = SceneClass.FOGMODE_NONE;
    this.skyActive = false;
    this.skybox?.material?.dispose();
    this.skybox?.dispose();
    this.skybox = null;
    this.skyIbl?.dispose();
    this.skyBg?.dispose();
    this.skyIbl = this.skyBg = null;
    if (this.landscape) {
      this.unregister(this.landscape);
      this.landscape.material?.dispose();
      this.landscape.dispose();
      this.landscape = null;
    }
    for (const m of this.allMeshes()) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    this.lodMeshes.length = 0;
    this.material?.dispose(false, false);
    this.material = null;
    this.splat?.dispose();
    this.splat = null;
    for (const t of this.acquired) this.cache.release(t);
    this.acquired.length = 0;
    this.built = false;
    this.releases++;
  }

  private worldTier: "low" | "medium" | "high" = "medium";
  setWorldTier(t: "low" | "medium" | "high"): void {
    this.worldTier = t;
    this.water?.setTier(t);
    this.structures?.setTier(t);
  }

  /** quality-tier vegetation detail; forces a re-bucket on the next frame */
  private detail = { lodScale: 1, groundRadiusScale: 1 };
  setDetail(d: { lodScale: number; groundRadiusScale: number }): void {
    this.detail = { ...d };
    if (this.vegetation) {
      this.vegetation.detail = { ...d };
      this.vegetation.invalidate();
    }
    if (this.rocks) {
      this.rocks.detail = { ...d };
      this.rocks.invalidate();
    }
  }

  info(): ForestInfo {
    const tris = this.meshes.reduce((t, m) => t + m.getTotalIndices() / 3, 0);
    return { built: this.built, builds: this.builds, releases: this.releases, chunks: this.meshes.length, lodMeshes: this.lodMeshes.length, terrainTriangles: tris, terrainHash: this.meta?.terrainHash ?? null, layers: [...this.layerNames], lastBuildMs: this.lastBuildMs, error: this.error, skyActive: this.skyActive, landscapeTriangles: this.landscapeTriangles, vegetation: this.vegetation ? { ...this.vegetation.info } : null, rocks: this.rocks ? { ...this.rocks.info } : null, rocksStatus: this.rocksStatus, water: this.water ? this.water.info() : null, structures: this.structures ? this.structures.info() : null };
  }
}
