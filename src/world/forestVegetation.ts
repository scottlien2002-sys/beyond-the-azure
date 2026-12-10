/**
 * Stage 2.2 / 2.5 — Emerald Forest vegetation runtime.
 *
 * Trees: per species × variant × LOD a bark mesh and a foliage-card mesh, drawn with THIN
 * INSTANCES. Every ~0.3 s (or after a camera move) each tree is bucketed by distance into
 * LOD0 / LOD1 / LOD2 and tested against the camera frustum (bounding sphere), so the GPU only
 * receives visible instances (real culling inside one draw call) and draw calls stay bounded by
 * species × variants × LODs, not by tree count. Shadows: only LOD0 / LOD1 meshes cast.
 * Ground cover: grass-tuft cards and leaf-card bushes, thin-instanced, only within a radius
 * around the camera (with a scale fade at the edge so nothing pops).
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
// Babylon 9 ships thin instances as a side-effect module: without it Mesh.thinInstance* are
// inert and every instance draws once at the mesh origin (Stage 2.2 "one tree" bug)
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { TextureCache, TexRequest } from "../lab/textureCache.ts";
import { generateTree, SPECIES, type Species } from "./treeGen.ts";
import { TREE_VARIANTS, type Plant } from "./emeraldScatter.ts";
import { WindPlugin, type WindProfile } from "./windMaterial.ts";
export { WindPlugin };

export const LOD_DIST = { lod0: 30, lod1: 85 } as const;
/** Stage 2 art pass: the scanned leaves read lime / cartoon-bright on cards without crown AO →
 * darker, less saturated albedo multipliers (semi-realistic target, ART_DIRECTION) */
export const LEAF_TINT: Record<string, [number, number, number]> = { broadleaf: [0.7, 0.74, 0.6], oak: [0.66, 0.7, 0.56], conifer: [0.82, 0.86, 0.8], grass: [0.74, 0.76, 0.58] };
export const GROUND_RADIUS = { grassTuft: 38, shrub: 34 } as const;
/** shrubs switch to a sparser card set beyond this distance (m) */
export const SHRUB_NEAR = 14;

interface ForestAssets {
  cards: { name: string; cutoff: number; files: Record<"albedo" | "normal", { ktx2: string; png: string; ktx2Bytes: number; levels: number }> }[];
  bark: { id: string; files: Record<string, { ktx2: string; jpg: string; ktx2Bytes: number }> }[];
}

interface Bucket {
  bark: Mesh;
  leaves: Mesh;
  lod: 0 | 1 | 2;
  species: Species;
  variant: number;
  triangles: number;
  height: number;
  crown: number;
  matrices: Float32Array;
  count: number;
}

export interface VegetationInfo {
  trees: number;
  ground: number;
  meshes: number;
  visibleTrees: number;
  lod: [number, number, number];
  culled: number;
  visibleGround: number;
  treeTriangles: number;
  groundTriangles: number;
  updates: number;
  lastUpdateMs: number;
}

export class ForestVegetation {
  readonly meshes: Mesh[] = [];
  private readonly buckets: Bucket[] = [];
  private readonly ground: { mesh: Mesh; kind: "grassTuft" | "shrub"; far: boolean; tris: number; matrices: Float32Array; count: number }[] = [];
  private readonly materials: PBRMaterial[] = [];
  private readonly acquired: Texture[] = [];
  private trees: Plant[] = [];
  private groundPlants: Plant[] = [];
  private obs: Observer<Scene> | null = null;
  private lastCam = new Vector3(1e9, 0, 0);
  private lastDir = new Vector3(0, 0, 0);
  private lastTime = 0;
  /** quality-tier detail (set by the lab from QUALITY_TIERS[tier].vegetation) */
  detail = { lodScale: 1, groundRadiusScale: 1 };
  info: VegetationInfo = { trees: 0, ground: 0, meshes: 0, visibleTrees: 0, lod: [0, 0, 0], culled: 0, visibleGround: 0, treeTriangles: 0, groundTriangles: 0, updates: 0, lastUpdateMs: 0 };

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {}

  private tex(f: { ktx2: string; png?: string; jpg?: string; ktx2Bytes: number; levels?: number }, kind: TexRequest["kind"]): Texture {
    const t = this.cache.acquire({ url: `${this.baseUrl}${f.ktx2}`, kind, fallbackUrl: `${this.baseUrl}${f.png ?? f.jpg}`, levels: f.levels ?? 1, fileBytes: f.ktx2Bytes });
    this.acquired.push(t);
    return t;
  }

  private material(name: string, albedo: Texture, normal: Texture, opts: { cutoff?: number; roughness: number; wind: WindProfile; tint?: [number, number, number] }): PBRMaterial {
    const m = new PBRMaterial(name, this.scene);
    m.albedoTexture = albedo;
    m.bumpTexture = normal;
    m.metallic = 0;
    m.roughness = opts.roughness;
    if (opts.tint) m.albedoColor.set(...opts.tint);
    if (opts.cutoff !== undefined) {
      m.useAlphaFromAlbedoTexture = true;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
      m.alphaCutOff = opts.cutoff;
      m.backFaceCulling = false;
      // card normals are bent outward from the crown for both faces → no back-face flip
      m.twoSidedLighting = false;
    }
    new WindPlugin(m, opts.wind);
    this.materials.push(m);
    return m;
  }

  private mesh(name: string, positions: number[], normals: number[], uvs: number[], wind: number[], indices: number[], mat: PBRMaterial, cast: boolean): Mesh {
    const m = new Mesh(name, this.scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.indices = indices;
    vd.applyToMesh(m, false);
    m.setVerticesData("btaWind", wind, false, 4);
    m.material = mat;
    m.isPickable = false;
    m.thinInstanceSetBuffer("matrix", new Float32Array(16), 16, false);
    m.thinInstanceCount = 0;
    m.alwaysSelectAsActiveMesh = true; // per-instance culling is done here
    this.register(m, cast);
    this.meshes.push(m);
    return m;
  }

  async build(trees: Plant[], ground: Plant[]): Promise<void> {
    const r = await fetch(`${this.baseUrl}assets/forest/forest-assets.json`);
    if (!r.ok) throw new Error("forest-assets.json 無法載入");
    const A = (await r.json()) as ForestAssets;
    const card = (n: string) => A.cards.find((c) => c.name === n)!;
    const bark = (id: string) => A.bark.find((b) => b.id === id)!;
    const WIND_TREE: WindProfile = { sway: 0.22, flutter: 0.04, freq: 0.32 };
    const WIND_GRASS: WindProfile = { sway: 0.12, flutter: 0.03, freq: 0.55 };
    const barkMats = new Map<string, PBRMaterial>();
    const leafMats = new Map<string, PBRMaterial>();
    const barkMat = (id: string) => barkMats.get(id) ?? barkMats.set(id, this.material(`forest:bark:${id}`, this.tex(bark(id).files.albedo!, "color"), this.tex(bark(id).files.normal!, "normal"), { roughness: 0.92, wind: WIND_TREE })).get(id)!;
    const leafMat = (n: string) => leafMats.get(n) ?? leafMats.set(n, this.material(`forest:leaves:${n}`, this.tex(card(n).files.albedo, "color"), this.tex(card(n).files.normal, "normal"), { cutoff: card(n).cutoff, roughness: 0.78, wind: WIND_TREE, ...(LEAF_TINT[n] ? { tint: LEAF_TINT[n] } : {}) })).get(n)!;

    const species = Object.keys(SPECIES) as Species[];
    for (const sp of species)
      for (let v = 0; v < TREE_VARIANTS; v++)
        for (const lod of [0, 1, 2] as const) {
          const g = generateTree(sp, 1000 + v * 37, lod);
          const P = SPECIES[sp];
          const barkIdx = g.indices.slice(0, g.barkIndexCount), leafIdx = g.indices.slice(g.barkIndexCount);
          const b = this.mesh(`forest:tree:${sp}:${v}:lod${lod}:bark`, g.positions, g.normals, g.uvs, g.wind, barkIdx, barkMat(P.bark), lod < 2);
          const l = this.mesh(`forest:tree:${sp}:${v}:lod${lod}:leaves`, g.positions, g.normals, g.uvs, g.wind, leafIdx, leafMat(P.card), lod < 2);
          this.buckets.push({ bark: b, leaves: l, lod, species: sp, variant: v, triangles: g.triangles, height: g.height, crown: g.crownRadius, matrices: new Float32Array(16 * 64), count: 0 });
        }

    // ground cover: grass tuft (two crossed grass cards) and leaf-card bushes
    const grassMat = this.material("forest:grass", this.tex(card("grass").files.albedo, "color"), this.tex(card("grass").files.normal, "normal"), { cutoff: card("grass").cutoff, roughness: 0.85, wind: WIND_GRASS, tint: LEAF_TINT.grass! });
    {
      const pos: number[] = [], nor: number[] = [], uv: number[] = [], wind: number[] = [], idx: number[] = [];
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI, c = Math.cos(a) * 0.55, s = Math.sin(a) * 0.55, h = 0.55;
        const b = pos.length / 3;
        pos.push(-c, 0, -s, c, 0, s, c, h, s, -c, h, -s);
        for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        wind.push(0, k * 0.3, 0, 0, 0, k * 0.3, 0, 0, 1, k * 0.3, 1, 0, 1, k * 0.3, 1, 0);
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const m = this.mesh("forest:grassTuft", pos, nor, uv, wind, idx, grassMat, false);
      this.ground.push({ mesh: m, kind: "grassTuft", far: false, tris: idx.length / 3, matrices: new Float32Array(16 * 256), count: 0 });
    }
    {
      const g = generateTree("sapling", 77, 1);
      // a bush = the sapling's leaf cards without the stem, scaled down and centred on the ground
      const leafIdx = g.indices.slice(g.barkIndexCount);
      const pos = g.positions.map((v, i) => (i % 3 === 1 ? v * 0.45 - 0.6 : v * 0.8));
      const m = this.mesh("forest:shrub", pos, g.normals, g.uvs, g.wind, leafIdx, leafMat("oak"), true);
      this.ground.push({ mesh: m, kind: "shrub", far: false, tris: leafIdx.length / 3, matrices: new Float32Array(16 * 256), count: 0 });
      // far shrub: every 3rd leaf card (cards = 2 crossed quads = 12 indices), slightly larger to keep the mass
      const farIdx: number[] = [];
      for (let c = 0; c * 12 < leafIdx.length; c += 3) farIdx.push(...leafIdx.slice(c * 12, c * 12 + 12));
      const posFar = pos.map((v, i) => (i % 3 === 1 ? v : v * 1.08));
      const mf = this.mesh("forest:shrubFar", posFar, g.normals, g.uvs, g.wind, farIdx, leafMat("oak"), false);
      this.ground.push({ mesh: mf, kind: "shrub", far: true, tris: farIdx.length / 3, matrices: new Float32Array(16 * 256), count: 0 });
    }
    // TextureCache may swap a failed KTX2 for its PNG / JPG fallback
    this.cache.onReplaced((oldTex, newTex) => {
      for (const mat of this.materials) {
        if (mat.albedoTexture === oldTex) mat.albedoTexture = newTex;
        if (mat.bumpTexture === oldTex) mat.bumpTexture = newTex;
      }
      const k = this.acquired.indexOf(oldTex);
      if (k >= 0) this.acquired[k] = newTex;
    });
    this.trees = trees;
    this.groundPlants = ground.filter((p) => p.kind === "grassTuft" || p.kind === "shrub");
    this.info.trees = trees.length;
    this.info.ground = this.groundPlants.length;
    this.info.meshes = this.meshes.length;
    this.obs = this.scene.onBeforeRenderObservable.add(() => {
      WindPlugin.time = WindPlugin.frozen ?? performance.now() / 1000;
      this.maybeUpdate();
    });
  }

  /** force a re-bucket on the next frame (quality change) */
  invalidate(): void {
    this.lastTime = -1e9;
    this.lastCam.set(1e9, 0, 0);
  }

  texturesReady(): boolean {
    return this.acquired.every((t) => this.cache.isReady(t));
  }

  private maybeUpdate(): void {
    const cam = this.scene.activeCamera;
    if (!cam) return;
    const now = performance.now();
    const p = cam.globalPosition;
    const d = cam.getDirection(Vector3.Forward());
    if (now - this.lastTime < 300 && Vector3.Distance(p, this.lastCam) < 1.5 && Vector3.Dot(d, this.lastDir) > 0.995) return;
    this.update(cam);
    this.lastTime = now;
    this.lastCam.copyFrom(p);
    this.lastDir.copyFrom(d);
  }

  /** Re-bucket every instance (LOD by distance, frustum test). Public for tests. */
  update(cam: Camera): void {
    const t0 = performance.now();
    const planes = Frustum.GetPlanes(cam.getTransformationMatrix());
    const p = cam.globalPosition;
    for (const b of this.buckets) b.count = 0;
    const lodCount: [number, number, number] = [0, 0, 0];
    let culled = 0, tris = 0;
    const m = new Matrix(), q = new Quaternion(), s = new Vector3(), t = new Vector3(), c = new Vector3();
    const bucketOf = new Map<string, Bucket>();
    for (const b of this.buckets) bucketOf.set(`${b.species}:${b.variant}:${b.lod}`, b);
    for (const tr of this.trees) {
      const sp = tr.kind as Species;
      const proto = bucketOf.get(`${sp}:${tr.variant}:0`)!;
      const H = proto.height * tr.scale, R = Math.max(proto.crown, H * 0.3) * tr.scale;
      c.set(tr.x, tr.y + H * 0.5, tr.z);
      const radius = Math.hypot(R, H * 0.5);
      let inside = true;
      for (const pl of planes) if (pl.dotCoordinate(c) < -radius) {
        inside = false;
        break;
      }
      if (!inside) {
        culled++;
        continue;
      }
      const dist = Vector3.Distance(p, c) - radius * 0.3;
      const ls = this.detail.lodScale;
      const lod: 0 | 1 | 2 = dist < LOD_DIST.lod0 * ls ? 0 : dist < LOD_DIST.lod1 * ls ? 1 : 2;
      const b = bucketOf.get(`${sp}:${tr.variant}:${lod}`)!;
      if ((b.count + 1) * 16 > b.matrices.length) {
        const n = new Float32Array(b.matrices.length * 2);
        n.set(b.matrices);
        b.matrices = n;
      }
      Quaternion.RotationYawPitchRollToRef(tr.rot, 0, 0, q);
      s.set(tr.scale, tr.scale, tr.scale);
      t.set(tr.x, tr.y, tr.z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(b.matrices, b.count * 16);
      b.count++;
      lodCount[lod]++;
      tris += b.triangles;
    }
    for (const b of this.buckets) {
      for (const mesh of [b.bark, b.leaves]) {
        mesh.thinInstanceSetBuffer("matrix", b.matrices, 16, false);
        mesh.thinInstanceCount = b.count;
        mesh.isVisible = b.count > 0;
      }
    }
    // ground cover around the camera (radius per kind, scale fade over the last 6 m)
    let gVis = 0, gTris = 0;
    for (const g of this.ground) g.count = 0;
    for (const gp of this.groundPlants) {
      const rad = GROUND_RADIUS[gp.kind as "grassTuft" | "shrub"] * this.detail.groundRadiusScale;
      const dist = Math.hypot(gp.x - p.x, gp.z - p.z);
      const far = gp.kind === "shrub" && dist > SHRUB_NEAR * this.detail.lodScale;
      const g = this.ground.find((x) => x.kind === gp.kind && x.far === far)!;
      if (dist > rad) continue;
      c.set(gp.x, gp.y + 0.4, gp.z);
      let inside = true;
      for (const pl of planes) if (pl.dotCoordinate(c) < -1.5) {
        inside = false;
        break;
      }
      if (!inside) continue;
      const fade = Math.min(1, (rad - dist) / 6);
      if ((g.count + 1) * 16 > g.matrices.length) {
        const n = new Float32Array(g.matrices.length * 2);
        n.set(g.matrices);
        g.matrices = n;
      }
      Quaternion.RotationYawPitchRollToRef(gp.rot, 0, 0, q);
      const sc = gp.scale * fade;
      s.set(sc, sc, sc);
      t.set(gp.x, gp.y, gp.z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(g.matrices, g.count * 16);
      g.count++;
      gVis++;
      gTris += g.tris;
    }
    for (const g of this.ground) {
      g.mesh.thinInstanceSetBuffer("matrix", g.matrices, 16, false);
      g.mesh.thinInstanceCount = g.count;
      g.mesh.isVisible = g.count > 0;
    }
    this.info = { ...this.info, visibleTrees: lodCount[0] + lodCount[1] + lodCount[2], lod: lodCount, culled, visibleGround: gVis, treeTriangles: tris, groundTriangles: gTris, updates: this.info.updates + 1, lastUpdateMs: performance.now() - t0 };
  }

  release(): void {
    if (this.obs) this.scene.onBeforeRenderObservable.remove(this.obs);
    this.obs = null;
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    this.buckets.length = 0;
    this.ground.length = 0;
    for (const m of this.materials) m.dispose(false, false);
    this.materials.length = 0;
    for (const t of this.acquired) this.cache.release(t);
    this.acquired.length = 0;
    this.trees = [];
    this.groundPlants = [];
  }
}
