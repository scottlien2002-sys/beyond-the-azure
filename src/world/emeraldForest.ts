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
import { MAP, TerrainQuery, type Terrain } from "./emeraldTerrain.ts";
import { ForestVegetation, type VegetationInfo } from "./forestVegetation.ts";
import { unpackPlants } from "./emeraldScatter.ts";

export const TERRAIN_CHUNKS = 4;
export const TERRAIN_LOD_DISTANCE = 60;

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
  vegetation: VegetationInfo | null;
}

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

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {}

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
      return { albedo, normal, sizeM: size, tint: GROUND_SLOT_TINT[slot] };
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
    // vegetation (baked distribution, thin-instanced, LOD + culling)
    const pr = await fetch(`${this.baseUrl}${meta.files.plants.path}`);
    if (!pr.ok) throw new Error(`plants ${pr.status}`);
    const plants = unpackPlants(new Float32Array(await pr.arrayBuffer()));
    const trees = plants.filter((p) => p.kind !== "grassTuft" && p.kind !== "fern" && p.kind !== "shrub" && p.kind !== "flowers");
    this.vegetation = new ForestVegetation(this.scene, this.cache, this.baseUrl, this.register, this.unregister);
    await this.vegetation.build(trees, plants.filter((p) => !trees.includes(p)));
    this.built = true;
    this.builds++;
    this.lastBuildMs = performance.now() - t0;
  }

  texturesReady(): boolean {
    return (this.vegetation?.texturesReady() ?? false) && this.acquired.every((t) => this.cache.isReady(t));
  }

  /** every mesh including LOD levels (shader prewarm / release) */
  allMeshes(): Mesh[] {
    return [...this.meshes, ...this.lodMeshes, ...(this.vegetation?.meshes ?? [])];
  }

  release(): void {
    if (!this.built && this.meshes.length === 0) return;
    this.vegetation?.release();
    this.vegetation = null;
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

  info(): ForestInfo {
    const tris = this.meshes.reduce((t, m) => t + m.getTotalIndices() / 3, 0);
    return { built: this.built, builds: this.builds, releases: this.releases, chunks: this.meshes.length, lodMeshes: this.lodMeshes.length, terrainTriangles: tris, terrainHash: this.meta?.terrainHash ?? null, layers: [...this.layerNames], lastBuildMs: this.lastBuildMs, error: this.error, vegetation: this.vegetation ? { ...this.vegetation.info } : null };
  }
}
