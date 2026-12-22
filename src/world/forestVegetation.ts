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

export const LOD_DIST = { lod0: 24, lod1: 70 } as const; // Stage 2-R1 budget (was 30 / 85)
/** Stage 2 art pass: the scanned leaves read lime / cartoon-bright on cards without crown AO →
 * darker, less saturated albedo multipliers (semi-realistic target, ART_DIRECTION) */
import { sightScale, type Sight } from "./sightClear.ts";
export const LEAF_TINT: Record<string, [number, number, number]> = { broadleaf: [0.7, 0.74, 0.6], oak: [0.66, 0.7, 0.56], conifer: [0.82, 0.86, 0.8], grass: [0.74, 0.76, 0.58], fern: [0.62, 0.74, 0.52] };
export const GROUND_RADIUS = { grassTuft: 38, shrub: 34, fern: 24, flowers: 28 } as const;
/** ground-cover spatial grid cell (m): the per-update loop only visits cells inside the radius */
export const GROUND_CELL = 10;
type GroundKey = "grassTuft" | "shrub" | "shrubFar" | "fern" | "flowers0" | "flowers1" | "flowers2";
/** shrubs switch to a sparser card set beyond this distance (m) */
export const SHRUB_NEAR = 14;
/** bushes within this distance of the camera can shrink out of the view */
export const SIGHT_RANGE = 30;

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
  /** LOD1 instances that stand outside the shadow reach: same geometry, not a shadow caster (Stage 4.10) */
  far?: boolean;
  /** Stage 4-R1.3: the single trees that hide the character from the follow camera — same geometry and the same
   * shared materials, drawn through a twin mesh whose leaves are see-through. No other tree changes. */
  faded?: boolean;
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
  /** ground plants examined in the last update (spatial grid) */
  groundVisited?: number;
  groundByKind?: Record<string, number>;
  updates: number;
  lastUpdateMs: number;
}

/** opacity of the leaves of a tree that stands between the follow camera and the character */
export const FADE_ALPHA = 0.08;

export class ForestVegetation {
  readonly meshes: Mesh[] = [];
  private readonly buckets: Bucket[] = [];
  private readonly ground: { mesh: Mesh; kind: GroundKey; far: boolean; tris: number; matrices: Float32Array; count: number }[] = [];
  private readonly groundByKey = new Map<GroundKey, (typeof this.ground)[number]>();
  /** spatial grid of ground plants (Stage 2-R1) */
  private groundGrid = new Map<number, Plant[]>();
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
  /** metres around the shadow focus in which trees must cast (the active shadow distance; set by the lab) */
  shadowReach = 60;
  /** horizontal direction shadows fall in (unit, XZ) and shadow length per metre of height; set by the lab */
  shadowFall = { x: 0, z: 0, perM: 1.5 };
  /** LOD1 trees currently drawn without casting a shadow */
  farNoCast = 0;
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

    // Stage 4-R1.3: the few trees that hide the character use their own see-through copy of the leaf material
    // (cut-out + blending, same textures). The shared leaf material stays an opaque cut-out for every other tree.
    const fadeMats = new Map<string, PBRMaterial>();
    const fadeLeafMat = (n: string): PBRMaterial => {
      const had = fadeMats.get(n);
      if (had) return had;
      const base = leafMat(n);
      const m = this.material(`forest:leaves:${n}:fade`, base.albedoTexture as Texture, base.bumpTexture as Texture, { cutoff: card(n).cutoff, roughness: 0.78, wind: WIND_TREE, ...(LEAF_TINT[n] ? { tint: LEAF_TINT[n] } : {}) });
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
      // depth is still written: of the many leaf layers of one crown only the front ones are blended, which keeps
      // the cost of a faded tree close to that of a solid one
      m.forceDepthWrite = true;
      fadeMats.set(n, m);
      return m;
    };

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
          if (lod < 2) {
            const bx = this.mesh(`forest:tree:${sp}:${v}:lod${lod}fade:bark`, g.positions, g.normals, g.uvs, g.wind, barkIdx, barkMat(P.bark), true);
            const lx = this.mesh(`forest:tree:${sp}:${v}:lod${lod}fade:leaves`, g.positions, g.normals, g.uvs, g.wind, leafIdx, fadeLeafMat(P.card), false);
            lx.visibility = FADE_ALPHA;
            this.fadeLeaves.push(lx);
            this.buckets.push({ bark: bx, leaves: lx, lod, species: sp, variant: v, triangles: g.triangles, height: g.height, crown: g.crownRadius, matrices: new Float32Array(16 * 8), count: 0, faded: true });
          }
          if (lod === 1) {
            // Stage 4.10: the shadow pass drew every camera-visible LOD1 tree, also the ones far outside the shadow
            // distance. Those go to a twin mesh that is not a caster — the picture is unchanged, the pass is smaller.
            const bf = this.mesh(`forest:tree:${sp}:${v}:lod1far:bark`, g.positions, g.normals, g.uvs, g.wind, barkIdx, barkMat(P.bark), false);
            const lf = this.mesh(`forest:tree:${sp}:${v}:lod1far:leaves`, g.positions, g.normals, g.uvs, g.wind, leafIdx, leafMat(P.card), false);
            this.buckets.push({ bark: bf, leaves: lf, lod, species: sp, variant: v, triangles: g.triangles, height: g.height, crown: g.crownRadius, matrices: new Float32Array(16 * 64), count: 0, far: true });
          }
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
    // Stage 2-R1 ferns: 6 arching fronds (3 segments each) on the composed fern-frond card
    if (A.cards.some((c) => c.name === "fern")) {
      const fernMat = this.material("forest:fern", this.tex(card("fern").files.albedo, "color"), this.tex(card("fern").files.normal, "normal"), { cutoff: card("fern").cutoff, roughness: 0.8, wind: WIND_GRASS, tint: LEAF_TINT.fern! });
      const pos: number[] = [], nor: number[] = [], uv: number[] = [], wind: number[] = [], idx: number[] = [];
      const FR = 6, SEG = 3, L = 0.95, W = 0.3;
      for (let f = 0; f < FR; f++) {
        const a = (f / FR) * Math.PI * 2 + (f % 2) * 0.3;
        const ca = Math.cos(a), sa = Math.sin(a);
        const tilt = 0.75 + (f % 3) * 0.12; // rise angle of the frond base (rad)
        const b0 = pos.length / 3;
        for (let k = 0; k <= SEG; k++) {
          const t = k / SEG;
          // arch: rises then droops at the tip
          const ang = tilt - t * 1.25;
          const reach = L * t;
          const px = ca * reach * 0.92, pz = sa * reach * 0.92;
          const py = Math.sin(tilt) * L * t - t * t * 0.42 + 0.02;
          const wx = -sa * W * 0.5, wz = ca * W * 0.5;
          pos.push(px - wx, Math.max(0.02, py), pz - wz, px + wx, Math.max(0.02, py), pz + wz);
          const ny = Math.cos(ang) * 0.6 + 0.4;
          nor.push(ca * 0.3, ny, sa * 0.3, ca * 0.3, ny, sa * 0.3);
          uv.push(0, t, 1, t);
          wind.push(t, f * 0.17, t * 0.7, 0, t, f * 0.17, t * 0.7, 0);
        }
        for (let k = 0; k < SEG; k++) {
          const i0 = b0 + k * 2;
          idx.push(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2);
        }
      }
      const m = this.mesh("forest:fern", pos, nor, uv, wind, idx, fernMat, false);
      this.ground.push({ mesh: m, kind: "fern", far: false, tris: idx.length / 3, matrices: new Float32Array(16 * 512), count: 0 });
    }
    // Stage 2-R1 wildflowers: two crossed cards per clump, one material per colour
    for (const [v, name] of [[0, "flowersWhite"], [1, "flowersYellow"], [2, "flowersViolet"]] as const) {
      if (!A.cards.some((c) => c.name === name)) continue;
      const mat = this.material(`forest:${name}`, this.tex(card(name).files.albedo, "color"), this.tex(card(name).files.normal, "normal"), { cutoff: card(name).cutoff, roughness: 0.75, wind: WIND_GRASS });
      const pos: number[] = [], nor: number[] = [], uv: number[] = [], wind: number[] = [], idx: number[] = [];
      for (let k = 0; k < 2; k++) {
        const a = (k / 2) * Math.PI + 0.4, c = Math.cos(a) * 0.32, s = Math.sin(a) * 0.32, h = 0.5;
        const b = pos.length / 3;
        pos.push(-c, 0, -s, c, 0, s, c, h, s, -c, h, -s);
        for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        wind.push(0, k * 0.4, 0, 0, 0, k * 0.4, 0, 0, 1, k * 0.4, 1, 0, 1, k * 0.4, 1, 0);
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const m = this.mesh(`forest:${name}`, pos, nor, uv, wind, idx, mat, false);
      this.ground.push({ mesh: m, kind: `flowers${v}`, far: false, tris: idx.length / 3, matrices: new Float32Array(16 * 256), count: 0 });
    }
    for (const g of this.ground) this.groundByKey.set(g.far ? "shrubFar" : g.kind, g);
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
    this.groundPlants = ground.filter((p) => p.kind === "grassTuft" || p.kind === "shrub" || (p.kind === "fern" && this.groundByKey.has("fern")) || (p.kind === "flowers" && this.groundByKey.has(`flowers${p.variant % 3}` as GroundKey)));
    this.groundGrid.clear();
    for (const gp of this.groundPlants) {
      const k = this.cellKey(Math.floor(gp.x / GROUND_CELL), Math.floor(gp.z / GROUND_CELL));
      const list = this.groundGrid.get(k);
      if (list) list.push(gp);
      else this.groundGrid.set(k, [gp]);
    }
    this.info.trees = trees.length;
    this.info.ground = this.groundPlants.length;
    this.info.meshes = this.meshes.length;
    this.obs = this.scene.onBeforeRenderObservable.add(() => {
      WindPlugin.time = WindPlugin.frozen ?? performance.now() / 1000;
      this.maybeUpdate();
    });
  }

  /** force a re-bucket on the next frame (quality change) */
  /** Stage 5.4: how much brush (shrubs, about head-high) stands within `radius` of a point; nearer plants count more */
  brush(x: number, z: number, radius: number): number {
    let c = 0;
    for (const p of this.groundPlants) {
      if (p.kind !== "shrub") continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < radius) c += 1 - d / radius;
    }
    return c;
  }

  /** Stage 4-R1.3 camera: crowns near a point, as spheres (`tree:<index>`) */
  canopies(x: number, z: number, radius: number): { id: string; c: [number, number, number]; r: number }[] {
    const out: { id: string; c: [number, number, number]; r: number }[] = [];
    if (!this.crowns.length && this.trees.length) {
      const proto = new Map<string, Bucket>();
      for (const b of this.buckets) if (b.lod === 0 && !b.faded) proto.set(`${b.species}:${b.variant}`, b);
      this.crowns = this.trees.map((tr) => {
        const pb = proto.get(`${tr.kind}:${tr.variant}`);
        const H = (pb?.height ?? 8) * tr.scale, R = Math.max(pb?.crown ?? 2, H * 0.22) * tr.scale;
        // the leafy part: upper ~55 % of the tree
        // …and the lower branches, which on the conifers hang down to head height
        return { x: tr.x, y: tr.y + H * 0.64, z: tr.z, r: Math.max(R, H * 0.3), lowY: tr.y + H * 0.34, lowR: Math.max(R * 0.9, H * 0.2) };
      });
    }
    for (const [i, c] of this.crowns.entries()) {
      if (Math.abs(c.x - x) > radius + c.r || Math.abs(c.z - z) > radius + c.r) continue;
      out.push({ id: `tree:${i}`, c: [c.x, c.y, c.z], r: c.r });
      out.push({ id: `tree:${i}`, c: [c.x, c.lowY, c.z], r: c.lowR });
    }
    return out;
  }

  /** which trees are see-through right now (indices from `canopies`), and the eased opacity of their leaves */
  setFaded(ids: number[], dt: number): void {
    let same = ids.length === this.faded.size;
    if (same) for (const i of ids) if (!this.faded.has(i)) { same = false; break; }
    if (!same) {
      this.faded = new Set(ids);
      this.invalidate();
      // a tree that has just joined starts from solid so it eases out instead of popping
      if (ids.length && this.fadeVis < FADE_ALPHA + 0.02) this.fadeVis = Math.min(1, FADE_ALPHA + 0.35);
    }
    const k = 1 - Math.exp(-9 * dt);
    this.fadeVis += ((this.faded.size ? FADE_ALPHA : 1) - this.fadeVis) * k;
    for (const m of this.fadeLeaves) m.visibility = Math.min(0.99, this.fadeVis);
  }
  fadedCount(): number {
    return this.faded.size;
  }
  private faded = new Set<number>();
  private fadeVis = 1;
  private fadeLeaves: Mesh[] = [];
  private crowns: { x: number; y: number; z: number; r: number; lowY: number; lowR: number }[] = [];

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
    let culled = 0, tris = 0, farNoCast = 0;
    const m = new Matrix(), q = new Quaternion(), s = new Vector3(), t = new Vector3(), c = new Vector3();
    const bucketOf = new Map<string, Bucket>();
    for (const b of this.buckets) bucketOf.set(`${b.species}:${b.variant}:${b.lod}${b.faded ? "x" : b.far ? "f" : ""}`, b);
    // shadow focus: the orbit / follow camera target (single shadow map) and the camera itself (cascades)
    const tgt = (cam as unknown as { target?: Vector3 }).target ?? p;
    const reach = this.shadowReach, fall = this.shadowFall;
    for (const [ti, tr] of this.trees.entries()) {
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
      // a tree matters to the shadow map only if its shadow (a segment from the trunk along the fall direction,
      // widened by the crown) comes within the shadow distance of the focus — the follow / orbit target, or the camera
      let farLod1 = false;
      if (lod === 1) {
        const L = Math.min(60, H * fall.perM), ex = fall.x * L, ez = fall.z * L, e2 = ex * ex + ez * ez;
        const segDist = (fx: number, fz: number) => {
          const wx = fx - tr.x, wz = fz - tr.z;
          const u = e2 > 1e-9 ? Math.max(0, Math.min(1, (wx * ex + wz * ez) / e2)) : 0;
          return Math.hypot(wx - ex * u, wz - ez * u);
        };
        farLod1 = Math.min(segDist(tgt.x, tgt.z), segDist(p.x, p.z)) - R > reach + 2;
      }
      const fadedTree = lod < 2 && this.faded.has(ti);
      const b = bucketOf.get(`${sp}:${tr.variant}:${lod}${fadedTree ? "x" : farLod1 ? "f" : ""}`)!;
      if (farLod1) farNoCast++;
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
    this.farNoCast = farNoCast;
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
    this.shrubSlots.length = 0;
    const maxR = Math.max(...Object.values(GROUND_RADIUS)) * this.detail.groundRadiusScale;
    const cx0 = Math.floor((p.x - maxR) / GROUND_CELL), cx1 = Math.floor((p.x + maxR) / GROUND_CELL);
    const cz0 = Math.floor((p.z - maxR) / GROUND_CELL), cz1 = Math.floor((p.z + maxR) / GROUND_CELL);
    let gVisited = 0;
    for (let gx = cx0; gx <= cx1; gx++)
      for (let gz = cz0; gz <= cz1; gz++)
    for (const gp of this.groundGrid.get(this.cellKey(gx, gz)) ?? []) {
      gVisited++;
      const rad = GROUND_RADIUS[gp.kind as keyof typeof GROUND_RADIUS] * this.detail.groundRadiusScale;
      const dist = Math.hypot(gp.x - p.x, gp.z - p.z);
      if (dist > rad) continue;
      const far = gp.kind === "shrub" && dist > SHRUB_NEAR * this.detail.lodScale;
      const key: GroundKey = gp.kind === "shrub" ? (far ? "shrubFar" : "shrub") : gp.kind === "flowers" ? (`flowers${gp.variant % 3}` as GroundKey) : (gp.kind as GroundKey);
      const g = this.groundByKey.get(key);
      if (!g) continue;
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
      if (gp.kind === "shrub" && dist < SIGHT_RANGE) this.shrubSlots.push({ g, i: g.count, x: gp.x, z: gp.z, f: 1 });
      g.count++;
      gVis++;
      gTris += g.tris;
    }
    this.applySight(false);
    for (const g of this.ground) {
      g.mesh.thinInstanceSetBuffer("matrix", g.matrices, 16, false);
      g.mesh.thinInstanceCount = g.count;
      g.mesh.isVisible = g.count > 0;
    }
    this.info = { ...this.info, visibleTrees: lodCount[0] + lodCount[1] + lodCount[2], lod: lodCount, culled, visibleGround: gVis, treeTriangles: tris, groundTriangles: gTris, groundVisited: gVisited, groundByKind: Object.fromEntries(this.ground.map((g) => [g.far ? "shrubFar" : g.kind, g.count])), updates: this.info.updates + 1, lastUpdateMs: performance.now() - t0 };
  }

  // ---- Stage 5.5 (B-008): bushes in the way of the view shrink (see sightClear.ts)
  private readonly shrubSlots: { g: { mesh: Mesh; matrices: Float32Array; count: number }; i: number; x: number; z: number; f: number }[] = [];
  private sight: Sight | null = null;
  sightInfo = { slots: 0, shrunk: 0, min: 1 };
  /** called every frame in the game; `null` restores every bush */
  setSight(s: Sight | null): void {
    this.sight = s;
    this.applySight(true);
  }
  private applySight(upload: boolean): void {
    const s = this.sight, dirty = new Set<{ mesh: Mesh; matrices: Float32Array; count: number }>();
    let shrunk = 0, min = 1;
    for (const sl of this.shrubSlots) {
      const f = s ? sightScale(sl.x, sl.z, s) : 1;
      if (f < 0.999) shrunk++;
      if (f < min) min = f;
      if (Math.abs(f - sl.f) < 0.004) continue;
      const k = f / sl.f, a = sl.g.matrices, o = sl.i * 16;
      // uniform scale: the 3×3 part of the instance matrix
      for (const j of [0, 1, 2, 4, 5, 6, 8, 9, 10]) a[o + j] = a[o + j]! * k;
      sl.f = f;
      dirty.add(sl.g);
    }
    this.sightInfo = { slots: this.shrubSlots.length, shrunk, min };
    // thinInstanceSetBuffer takes the instance count from the buffer's capacity: put the real count back
    if (upload) for (const g of dirty) { g.mesh.thinInstanceSetBuffer("matrix", g.matrices, 16, false); g.mesh.thinInstanceCount = g.count; }
  }

  private cellKey(x: number, z: number): number {
    return (x + 1000) * 4096 + (z + 1000);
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
    this.crowns = [];
    this.faded = new Set();
    this.fadeLeaves = [];
    this.fadeVis = 1;
    this.groundPlants = [];
  }
}
