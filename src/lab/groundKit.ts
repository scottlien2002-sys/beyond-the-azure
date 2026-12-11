/**
 * Shared ground-building kit (Stage 1.4 ground test area and the Stage 1.6 showcase).
 * Materials are created under the kit's own name prefix; the textures underneath are shared
 * through the reference-counted TextureCache, so two areas using the same Poly Haven map hold one
 * GPU texture. release() frees everything this kit created.
 */
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { LabManifest, LabAsset } from "../assets/labAssets.ts";
import type { MaterialFactory } from "./materialFactory.ts";
import { GROUND_SLOT_IDS, GROUND_SLOT_TINT, groundMask, makeNoise, smoothstep, uvRepeats, type GroundSlot } from "./groundLayout.ts";

export const GROUND_Y = 0.012;
const Y = GROUND_Y;

let manifestPromise: Promise<LabManifest | null> | null = null;

export class GroundKit {
  manifest: LabManifest | null = null;
  readonly meshes: Mesh[] = [];
  protected readonly masks: DynamicTexture[] = [];
  protected readonly matNames: string[] = [];
  protected readonly extraMats: PBRMaterial[] = [];
  protected readonly extraTextures: Texture[] = [];

  constructor(
    protected readonly scene: Scene,
    protected readonly factory: MaterialFactory,
    protected readonly baseUrl: string,
    /** registers a mesh with the lab (enable group, receive/cast shadows) */
    protected readonly register: (m: Mesh, cast: boolean) => void,
    /** removes it again */
    protected readonly unregister: (m: Mesh) => void,
    /** material / mask name prefix, e.g. "ground:" or "show:" */
    protected readonly prefix = "ground:",
  ) {}

  protected add(m: Mesh, cast = false): Mesh {
    this.meshes.push(m);
    this.register(m, cast);
    return m;
  }

  /** Vertex-alpha moss cover for a rock (top-facing + noise), as a clone sharing the rock's shape. */
  protected mossCover(rock: Mesh, seed: number, mossMat: PBRMaterial): Mesh {
    const moss = rock.clone(`${rock.name}:moss`, null, true)!;
    moss.makeGeometryUnique();
    const pos = moss.getVerticesData(VertexBuffer.PositionKind)!;
    const nor = moss.getVerticesData(VertexBuffer.NormalKind)!;
    const col = new Float32Array((pos.length / 3) * 4);
    const nz = makeNoise(seed + 100);
    for (let v = 0, c = 0; v < pos.length; v += 3, c += 4) {
      const up = smoothstep(0.15, 0.75, nor[v + 1]!);
      const n = smoothstep(0.3, 0.7, nz(pos[v]! * 2.3, pos[v + 2]! * 2.3 + pos[v + 1]!));
      col[c] = col[c + 1] = col[c + 2] = 1;
      col[c + 3] = Math.min(1, up * (0.35 + 0.75 * n));
    }
    moss.setVerticesData(VertexBuffer.ColorKind, col);
    moss.hasVertexAlpha = true;
    moss.material = mossMat;
    return moss;
  }

  async loadManifest(): Promise<LabManifest | null> {
    if (this.manifest) return this.manifest;
    // one fetch shared by every kit (duplicate-load protection for the manifest too)
    manifestPromise ??= fetch(`${this.baseUrl}assets/ground/ground-assets.json`)
      .then(async (r) => (r.ok ? ((await r.json()) as LabManifest) : null))
      .catch(() => null)
      .then((m) => {
        if (!m) manifestPromise = null;
        return m;
      });
    this.manifest = await manifestPromise;
    if (this.manifest) this.factory.cache.registerManifest(this.manifest, this.baseUrl);
    return this.manifest;
  }

  protected asset(slot: GroundSlot): LabAsset & { realSizeM?: [number, number] } {
    const a = this.manifest?.assets.find((x) => x.labId === GROUND_SLOT_IDS[slot]);
    if (!a) throw new Error(`ground asset ${slot} missing`);
    return a as LabAsset & { realSizeM?: [number, number] };
  }

  realSize(slot: GroundSlot): [number, number] {
    return this.asset(slot).realSizeM ?? [2, 2];
  }

  /** Material spec for a ground slot: KTX2 with the original JPG as fallback. */
  protected spec(slot: GroundSlot, name: string) {
    const a = this.asset(slot);
    const f = (role: string) => a.files.find((x) => x.role === role)!;
    const url = (role: string) => `${this.baseUrl}${f(role).ktx2?.path ?? f(role).committedPath}`;
    const orig = (role: string) => `${this.baseUrl}${f(role).committedPath}`;
    return {
      name,
      baseColorTex: url("albedo"),
      normalTex: url("normal"),
      ormTex: url("orm"),
      normalStrength: 1,
      baseColor: GROUND_SLOT_TINT[slot],
      // some Poly Haven ARM maps carry no AO (cobblestone_floor_001: AO ≈ 0 → black)
      ormAo: !(a as { aoMissing?: boolean }).aoMissing,
      fallback: { baseColor: orig("albedo"), normal: orig("normal"), orm: orig("orm") },
      levels: f("albedo").ktx2?.levels ?? 1,
      fileBytes: { baseColor: f("albedo").ktx2?.bytes ?? f("albedo").bytes, normal: f("normal").ktx2?.bytes ?? f("normal").bytes, orm: f("orm").ktx2?.bytes ?? f("orm").bytes },
    };
  }

  protected mat(slot: GroundSlot, name = `${this.prefix}${slot}`): PBRMaterial {
    const m = this.factory.get(this.spec(slot, name));
    if (!this.matNames.includes(name)) this.matNames.push(name);
    return m;
  }

  /** Overlay variant of a slot material (same cached textures) whose opacity comes from `mask`. */
  protected overlay(slot: GroundSlot, name: string, mask: DynamicTexture | null, vertexAlpha = false): PBRMaterial {
    const m = this.mat(slot, name);
    if (mask) {
      m.opacityTexture = mask;
      m.opacityTexture.getAlphaFromRGB = false;
    }
    m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    // coplanar layers: pull the overlay slightly towards the camera instead of lifting it
    m.zOffset = -2;
    // vertex alpha: PBRMaterial has no useVertexColors switch — the mesh's colour buffer is used when
    // mesh.hasVertexAlpha is set (done on the moss clones); the flag only documents intent here
    void vertexAlpha;
    return m;
  }

  /** Mask texture (alpha = coverage) on uv2 (mesh space 0..1). */
  protected mask(kind: Parameters<typeof groundMask>[0], seed: number, size = 512): DynamicTexture {
    return this.maskFrom(`${kind}:${seed}`, groundMask(kind, size, seed), size);
  }

  /** Mask texture from coverage data (row-major, row 0 = v 0). */
  protected maskFrom(id: string, m: Float32Array, size: number): DynamicTexture {
    const t = new DynamicTexture(`${this.prefix.replace(/:$/, "")}mask:${id}`, { width: size, height: size }, this.scene, true);
    const ctx = t.getContext() as unknown as CanvasRenderingContext2D;
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < m.length; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = Math.round(m[i]! * 255);
    }
    ctx.putImageData(img, 0, 0);
    t.update(false);
    t.hasAlpha = true;
    t.coordinatesIndex = 1;
    t.wrapU = Texture.CLAMP_ADDRESSMODE;
    t.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.masks.push(t);
    return t;
  }

  /** Flat ground patch; uv = real-world tiling (optionally rotated / scaled), uv2 = 0..1. */
  protected patch(name: string, cx: number, cz: number, w: number, h: number, real: [number, number], opts: { rot?: number; scale?: number; sub?: number; y?: number } = {}): Mesh {
    const g = MeshBuilder.CreateGround(name, { width: w, height: h, subdivisions: opts.sub ?? 1, updatable: false }, this.scene);
    g.position.set(cx, opts.y ?? Y, cz);
    const uv = g.getVerticesData(VertexBuffer.UVKind)!;
    const uv2 = Float32Array.from(uv);
    const [ru, rv] = uvRepeats([w, h], [real[0] * (opts.scale ?? 1), real[1] * (opts.scale ?? 1)]);
    const c = Math.cos(opts.rot ?? 0), s = Math.sin(opts.rot ?? 0);
    const out = new Float32Array(uv.length);
    for (let i = 0; i < uv.length; i += 2) {
      const u = uv[i]! * ru, v = uv[i + 1]! * rv;
      out[i] = u * c - v * s;
      out[i + 1] = u * s + v * c;
    }
    g.setVerticesData(VertexBuffer.UVKind, out);
    g.setVerticesData(VertexBuffer.UV2Kind, uv2);
    return g;
  }

  /** Irregular boulder: displaced icosphere, flattened base, planar (dominant-axis) UVs at real scale. */
  protected boulder(name: string, x: number, z: number, r: number, seed: number, real: [number, number]): Mesh {
    const b = MeshBuilder.CreateIcoSphere(name, { radius: r, subdivisions: 4, flat: false, updatable: true }, this.scene);
    const pos = b.getVerticesData(VertexBuffer.PositionKind)!;
    const nz = makeNoise(seed);
    for (let i = 0; i < pos.length; i += 3) {
      const px = pos[i]!, py = pos[i + 1]!, pz = pos[i + 2]!;
      const k = 0.78 + 0.42 * nz(px * 1.7 + 5, pz * 1.7 + py * 1.3);
      pos[i] = px * k * 1.25;
      pos[i + 1] = Math.max(-r * 0.15, py * k * 0.85);
      pos[i + 2] = pz * k;
    }
    b.updateVerticesData(VertexBuffer.PositionKind, pos);
    const idx = b.getIndices()!;
    const normals = new Float32Array(pos.length);
    // recompute normals for the displaced shape (Babylon's own winding convention)
    VertexData.ComputeNormals(pos, idx, normals);
    b.updateVerticesData(VertexBuffer.NormalKind, normals);
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
      const ax = Math.abs(normals[i]!), ay = Math.abs(normals[i + 1]!), az = Math.abs(normals[i + 2]!);
      const [a, c] = ay >= ax && ay >= az ? [pos[i]!, pos[i + 2]!] : ax >= az ? [pos[i + 2]!, pos[i + 1]!] : [pos[i]!, pos[i + 1]!];
      uv[j] = a / real[0];
      uv[j + 1] = c / real[1];
    }
    b.setVerticesData(VertexBuffer.UVKind, uv);
    b.position.set(x, r * 0.5, z);
    b.rotation.y = seed * 1.7;
    return b;
  }

  texturesReady(): boolean {
    return this.matNames.every((n) => this.factory.texturesReady(n));
  }

  /** Dispose every mesh, material and mask this kit created (GPU textures return to the cache). */
  protected releaseAll(): void {
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    for (const n of this.matNames) this.factory.release(n);
    this.matNames.length = 0;
    for (const m of this.extraMats) m.dispose();
    this.extraMats.length = 0;
    for (const t of this.extraTextures) t.dispose();
    this.extraTextures.length = 0;
    for (const t of this.masks) t.dispose();
    this.masks.length = 0;
  }
}
