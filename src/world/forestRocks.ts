/**
 * Stage 2.3 — rocks and stumps (Poly Haven CC0 photogrammetry, decimated to 3 LODs offline by
 * scripts/fetch-rocks.py). Each scanned piece × LOD is one mesh drawn with thin instances;
 * placements come from scatterRocks (deterministic). Like the trees, instances are re-bucketed by
 * distance (LOD) and frustum every ~0.3 s or after a camera move. Only LOD0 / LOD1 cast shadows.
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
import type { TextureCache } from "../lab/textureCache.ts";
import type { RockClass, RockPlacement } from "./emeraldScatter.ts";

export const ROCK_LOD_DIST = { lod0: 12, lod1: 32 } as const;
/** ferns (scanned CC0 fern_02, alpha-tested) are ground cover: drawn within this radius (m) */
export const FERN_RADIUS = 26;

interface TexFile { ktx2: string; fallback: string; width: number; height: number; sha256: string; bytes: number }
export interface RockManifest {
  assets: {
    id: string;
    kind: "mossRock" | "boulder" | "stump" | "fern";
    alphaCutoff?: number;
    doubleSided?: boolean;
    textures: Record<"albedo" | "normal" | "orm", TexFile>;
    pieces: { file: string; size: [number, number, number]; lods: { vertices: number; indices: number; triangles: number; offset: number }[] }[];
  }[];
}

interface PieceLod {
  mesh: Mesh;
  tris: number;
  matrices: Float32Array;
  count: number;
}
interface Piece {
  asset: string;
  kind: string;
  /** largest horizontal extent (m) */
  span: number;
  height: number;
  lods: PieceLod[];
}

export interface RockInfo {
  placements: number;
  pieces: number;
  visible: number;
  lod: [number, number, number];
  culled: number;
  triangles: number;
  ferns?: number;
  visibleFerns?: number;
}

export class ForestRocks {
  readonly meshes: Mesh[] = [];
  private readonly pieces: Piece[] = [];
  private readonly acquired: Texture[] = [];
  private readonly materials: PBRMaterial[] = [];
  private placements: { p: RockPlacement; piece: Piece; scale: number; fern?: boolean }[] = [];
  private lastCam = new Vector3(1e9, 0, 0);
  private lastDir = new Vector3();
  private lastTime = 0;
  detail = { lodScale: 1, groundRadiusScale: 1 };
  info: RockInfo = { placements: 0, pieces: 0, visible: 0, lod: [0, 0, 0], culled: 0, triangles: 0 };

  constructor(
    private readonly scene: Scene,
    private readonly cache: TextureCache,
    private readonly baseUrl: string,
    private readonly register: (m: Mesh, cast: boolean) => void,
    private readonly unregister: (m: Mesh) => void,
  ) {}

  private tex(f: TexFile, kind: "color" | "normal" | "data"): Texture {
    const t = this.cache.acquire({ url: `${this.baseUrl}${f.ktx2}`, kind, fallbackUrl: `${this.baseUrl}${f.fallback}`, levels: Math.floor(Math.log2(Math.max(f.width, f.height))) + 1, fileBytes: f.bytes });
    this.acquired.push(t);
    return t;
  }

  async build(M: RockManifest, placements: RockPlacement[], ferns: { x: number; y: number; z: number; rot: number; scale: number }[] = []): Promise<void> {
    for (const a of M.assets) {
      const mat = new PBRMaterial(`forest:rock:${a.id}`, this.scene);
      mat.albedoTexture = this.tex(a.textures.albedo, "color");
      mat.bumpTexture = this.tex(a.textures.normal, "normal");
      mat.metallicTexture = this.tex(a.textures.orm, "data");
      mat.useAmbientOcclusionFromMetallicTextureRed = true;
      mat.useRoughnessFromMetallicTextureGreen = true;
      mat.useMetallnessFromMetallicTextureBlue = true;
      mat.metallic = 1; // scaled by the texture's blue channel (0 for rock)
      mat.roughness = 1;
      if (a.alphaCutoff !== undefined) {
        mat.useAlphaFromAlbedoTexture = true;
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
        mat.alphaCutOff = a.alphaCutoff;
      }
      if (a.kind === "fern" || a.doubleSided) {
        mat.backFaceCulling = false;
        mat.twoSidedLighting = true;
      }
      this.materials.push(mat);
      const bins = await Promise.all(
        a.pieces.map(async (p) => {
          const b = await fetch(`${this.baseUrl}${p.file}`);
          if (!b.ok) throw new Error(`${p.file} 無法載入`);
          return b.arrayBuffer();
        }),
      );
      a.pieces.forEach((p, pi) => {
        const buf = bins[pi]!;
        const lods: PieceLod[] = p.lods.map((l, li) => {
          const nv = l.vertices;
          const pos = new Float32Array(buf, l.offset, nv * 3);
          const nor = new Float32Array(buf, l.offset + nv * 12, nv * 3);
          const uv = new Float32Array(buf, l.offset + nv * 24, nv * 2);
          const idx = new Uint32Array(buf, l.offset + nv * 32, l.indices);
          for (const v of [pos, nor, uv]) for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i]!)) throw new Error(`${p.file} LOD${li} 含 NaN`);
          const m = new Mesh(`forest:rock:${a.id}:p${pi}:lod${li}`, this.scene);
          const vd = new VertexData();
          vd.positions = pos;
          vd.normals = nor;
          vd.uvs = uv;
          vd.indices = idx;
          vd.applyToMesh(m, false);
          m.material = mat;
          m.isPickable = false;
          m.thinInstanceSetBuffer("matrix", new Float32Array(16), 16, false);
          m.thinInstanceCount = 0;
          m.alwaysSelectAsActiveMesh = true;
          this.register(m, li < 2 && a.kind !== "fern");
          this.meshes.push(m);
          return { mesh: m, tris: l.triangles, matrices: new Float32Array(16 * 16), count: 0 };
        });
        this.pieces.push({ asset: a.id, kind: a.kind, span: Math.max(p.size[0], p.size[2]), height: p.size[1], lods });
      });
    }
    // class → candidate pieces (by kind and size)
    const moss = this.pieces.filter((p) => p.kind === "mossRock").sort((x, y) => y.span - x.span);
    const pools: Record<RockClass, Piece[]> = {
      rockL: [...this.pieces.filter((p) => p.kind === "boulder"), ...moss.slice(0, Math.max(1, Math.ceil(moss.length / 2)))],
      rockM: moss.length ? moss : this.pieces,
      rockS: moss.length ? moss.slice(Math.floor(moss.length / 3)) : this.pieces,
      stump: this.pieces.filter((p) => p.kind === "stump"),
    };
    const fernPieces = this.pieces.filter((p) => p.kind === "fern");
    this.placements = [];
    for (const pl of placements) {
      const pool = pools[pl.cls].length ? pools[pl.cls] : pools.rockM;
      const piece = pool[pl.variant % pool.length]!;
      this.placements.push({ p: pl, piece, scale: pl.size / Math.max(0.05, piece.span) });
    }
    if (fernPieces.length)
      for (const [i, f] of ferns.entries()) {
        const piece = fernPieces[i % fernPieces.length]!;
        // ~0.9–1.6 m wide fronds; pivot at the base, slightly sunk
        this.placements.push({ p: { cls: "rockS", x: f.x, y: f.y - 0.03, z: f.z, rot: f.rot, size: 1.1 * f.scale, variant: 0 }, piece, scale: (1.1 * f.scale) / Math.max(0.05, piece.span), fern: true });
      }
    this.info = { ...this.info, placements: this.placements.length, pieces: this.pieces.length, ferns: this.placements.filter((x) => x.fern).length };
  }

  /** force a re-bucket on the next frame (quality change) */
  invalidate(): void {
    this.lastTime = -1e9;
    this.lastCam.set(1e9, 0, 0);
  }

  texturesReady(): boolean {
    return this.acquired.every((t) => this.cache.isReady(t));
  }

  replaceTexture(oldTex: Texture, newTex: Texture): void {
    for (const m of this.materials) {
      if (m.albedoTexture === oldTex) m.albedoTexture = newTex;
      if (m.bumpTexture === oldTex) m.bumpTexture = newTex;
      if (m.metallicTexture === oldTex) m.metallicTexture = newTex;
    }
    const k = this.acquired.indexOf(oldTex);
    if (k >= 0) this.acquired[k] = newTex;
  }

  maybeUpdate(cam: Camera, now: number): void {
    const p = cam.globalPosition;
    const d = cam.getDirection(Vector3.Forward());
    if (now - this.lastTime < 300 && Vector3.Distance(p, this.lastCam) < 1.5 && Vector3.Dot(d, this.lastDir) > 0.995) return;
    this.update(cam);
    this.lastTime = now;
    this.lastCam.copyFrom(p);
    this.lastDir.copyFrom(d);
  }

  update(cam: Camera): void {
    const planes = Frustum.GetPlanes(cam.getTransformationMatrix());
    const cp = cam.globalPosition;
    for (const pc of this.pieces) for (const l of pc.lods) l.count = 0;
    const lod: [number, number, number] = [0, 0, 0];
    let culled = 0, tris = 0;
    const m = new Matrix(), q = new Quaternion(), s = new Vector3(), t = new Vector3(), c = new Vector3();
    const fernR = FERN_RADIUS * this.detail.groundRadiusScale;
    let fernVis = 0;
    for (const { p, piece, scale: s0, fern } of this.placements) {
      let scale = s0;
      if (fern) {
        const d = Math.hypot(p.x - cp.x, p.z - cp.z);
        if (d > fernR) continue;
        scale *= Math.min(1, (fernR - d) / 5); // fade in at the edge instead of popping
      }
      const h = piece.height * scale;
      c.set(p.x, p.y + h * 0.5, p.z);
      const rad = Math.hypot(p.size * 0.5, h * 0.5);
      let inside = true;
      for (const pl of planes) if (pl.dotCoordinate(c) < -rad) {
        inside = false;
        break;
      }
      if (!inside) {
        culled++;
        continue;
      }
      // larger rocks keep detail further away
      const dist = Vector3.Distance(cp, c) / Math.max(0.6, Math.min(1.6, p.size)); // Stage 2-R1: big rocks keep LOD0 to ~19 m (was 30)
      const ls = this.detail.lodScale;
      const li = dist < ROCK_LOD_DIST.lod0 * ls ? 0 : dist < ROCK_LOD_DIST.lod1 * ls ? 1 : 2;
      const L = piece.lods[Math.min(li, piece.lods.length - 1)]!;
      if ((L.count + 1) * 16 > L.matrices.length) {
        const n = new Float32Array(L.matrices.length * 2);
        n.set(L.matrices);
        L.matrices = n;
      }
      Quaternion.RotationYawPitchRollToRef(p.rot, 0, 0, q);
      s.set(scale, scale, scale);
      t.set(p.x, p.y, p.z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(L.matrices, L.count * 16);
      L.count++;
      lod[li]++;
      tris += L.tris;
    }
    for (const pc of this.pieces)
      for (const l of pc.lods) {
        l.mesh.thinInstanceSetBuffer("matrix", l.matrices, 16, false);
        l.mesh.thinInstanceCount = l.count;
        l.mesh.isVisible = l.count > 0;
      }
    this.info = { ...this.info, visible: lod[0] + lod[1] + lod[2], lod, culled, triangles: tris, visibleFerns: fernVis };
  }

  release(): void {
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    for (const m of this.materials) m.dispose(false, false);
    this.materials.length = 0;
    for (const t of this.acquired) this.cache.release(t);
    this.acquired.length = 0;
    this.pieces.length = 0;
    this.placements = [];
  }
}
