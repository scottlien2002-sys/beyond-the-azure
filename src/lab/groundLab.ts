/**
 * Stage 1.4 — formal ground materials test area (NOT the Stage 2 forest map).
 * Five Poly Haven CC0 materials (KTX2, real-world UV scale) and low-cost blending:
 * layered meshes whose opacity comes from procedural masks (DynamicTexture on uv2) or vertex
 * alpha (boulders). No custom shaders. The area is built on first entry and fully released on
 * exit (materials, cached GPU textures, masks, meshes) — the residency pattern Stage 1.5 uses.
 */
import type { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { LabManifest, LabAsset } from "../assets/labAssets.ts";
import type { MaterialFactory } from "./materialFactory.ts";
import { GROUND_ZONES, GROUND_SLOT_IDS, GROUND_SLOT_TINT, groundMask, makeNoise, smoothstep, uvRepeats, type GroundSlot } from "./groundLayout.ts";

export interface GroundInfo {
  built: boolean;
  builds: number;
  releases: number;
  materials: string[];
  meshes: number;
  masks: number;
  variationEnabled: boolean;
  slots: { slot: GroundSlot; id: string; polyhavenId: string; realSizeM: [number, number]; ktx2: boolean }[];
  lastBuildMs: number | null;
}

const Y = 0.012;

export class GroundLab {
  manifest: LabManifest | null = null;
  readonly meshes: Mesh[] = [];
  readonly casters: Mesh[] = [];
  private readonly masks: DynamicTexture[] = [];
  private readonly matNames: string[] = [];
  private readonly extraMats: PBRMaterial[] = [];
  private variationMeshes: Mesh[] = [];
  variationEnabled = true;
  builds = 0;
  releases = 0;
  lastBuildMs: number | null = null;
  built = false;

  constructor(
    private readonly scene: Scene,
    private readonly factory: MaterialFactory,
    private readonly baseUrl: string,
    /** registers a mesh with the lab (enable group, receive/cast shadows) */
    private readonly register: (m: Mesh, cast: boolean) => void,
    /** removes it again */
    private readonly unregister: (m: Mesh) => void,
  ) {}

  async loadManifest(): Promise<LabManifest | null> {
    if (this.manifest) return this.manifest;
    const r = await fetch(`${this.baseUrl}assets/ground/ground-assets.json`);
    if (!r.ok) return null;
    this.manifest = (await r.json()) as LabManifest;
    return this.manifest;
  }

  private asset(slot: GroundSlot): LabAsset & { realSizeM?: [number, number] } {
    const a = this.manifest?.assets.find((x) => x.labId === GROUND_SLOT_IDS[slot]);
    if (!a) throw new Error(`ground asset ${slot} missing`);
    return a as LabAsset & { realSizeM?: [number, number] };
  }

  realSize(slot: GroundSlot): [number, number] {
    return this.asset(slot).realSizeM ?? [2, 2];
  }

  /** Material spec for a ground slot: KTX2 with the original JPG as fallback. */
  private spec(slot: GroundSlot, name: string) {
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

  private mat(slot: GroundSlot, name = `ground:${slot}`): PBRMaterial {
    const m = this.factory.get(this.spec(slot, name));
    if (!this.matNames.includes(name)) this.matNames.push(name);
    return m;
  }

  /** Overlay variant of a slot material (same cached textures) whose opacity comes from `mask`. */
  private overlay(slot: GroundSlot, name: string, mask: DynamicTexture | null, vertexAlpha = false): PBRMaterial {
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
  private mask(kind: Parameters<typeof groundMask>[0], seed: number, size = 512): DynamicTexture {
    const t = new DynamicTexture(`groundmask:${kind}:${seed}`, { width: size, height: size }, this.scene, true);
    const ctx = t.getContext() as unknown as CanvasRenderingContext2D;
    const img = ctx.createImageData(size, size);
    const m = groundMask(kind, size, seed);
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
  private patch(name: string, cx: number, cz: number, w: number, h: number, real: [number, number], opts: { rot?: number; scale?: number; sub?: number; y?: number } = {}): Mesh {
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
  private boulder(name: string, x: number, z: number, r: number, seed: number, real: [number, number]): Mesh {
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

  async build(): Promise<void> {
    if (this.built) return;
    const t0 = performance.now();
    if (!(await this.loadManifest())) throw new Error("ground-assets.json 無法載入");
    const add = (m: Mesh, cast = false) => {
      this.meshes.push(m);
      this.register(m, cast);
      return m;
    };
    const R = (s: GroundSlot) => this.realSize(s);

    // G1 samples: five 4×4 m tiles, one per formal material
    const g1 = GROUND_ZONES[0]!;
    (["grass", "dirt", "rock", "moss", "path"] as GroundSlot[]).forEach((slot, i) => {
      const t = add(this.patch(`ground:sample:${slot}`, g1.x - 9.6 + i * 4.8, g1.z, 4, 4, R(slot)));
      t.material = this.mat(slot);
    });

    // G2 grass ↔ dirt: dirt base + grass overlay with a soft noisy boundary
    const g2 = GROUND_ZONES[1]!;
    add(this.patch("ground:blend:dirt", g2.x, g2.z, 14, 14, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:blend:grass", g2.x, g2.z, 14, 14, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:blend", this.mask("blend", 11));

    // G3 rock ↔ moss: boulders on grass/dirt; moss overlay with vertex alpha (top-facing + noise)
    const g3 = GROUND_ZONES[2]!;
    add(this.patch("ground:rock:dirt", g3.x, g3.z, 14, 12, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:rock:grass", g3.x, g3.z, 14, 12, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:rockfield", this.mask("patches", 13));
    const mossMat = this.overlay("moss", "ground:moss:overlay", null, true);
    [
      [-2.2, -0.5, 1.1, 3],
      [1.4, 0.8, 0.8, 7],
      [3.2, -1.6, 0.55, 9],
      [-0.4, 2.2, 0.45, 15],
    ].forEach(([dx, dz, r, seed], i) => {
      const rock = add(this.boulder(`ground:boulder${i}`, g3.x + dx!, g3.z + dz!, r!, seed!, R("rock")), true);
      rock.material = this.mat("rock");
      const moss = rock.clone(`ground:boulder${i}:moss`, null, true)!;
      moss.makeGeometryUnique();
      const pos = moss.getVerticesData(VertexBuffer.PositionKind)!;
      const nor = moss.getVerticesData(VertexBuffer.NormalKind)!;
      const col = new Float32Array((pos.length / 3) * 4);
      const nz = makeNoise(seed! + 100);
      for (let v = 0, c = 0; v < pos.length; v += 3, c += 4) {
        const up = smoothstep(0.15, 0.75, nor[v + 1]!);
        const n = smoothstep(0.3, 0.7, nz(pos[v]! * 2.3, pos[v + 2]! * 2.3 + pos[v + 1]!));
        col[c] = col[c + 1] = col[c + 2] = 1;
        col[c + 3] = Math.min(1, up * (0.35 + 0.75 * n));
      }
      moss.setVerticesData(VertexBuffer.ColorKind, col);
      moss.hasVertexAlpha = true;
      moss.material = mossMat;
      add(moss);
    });

    // G4 old stone path through grass, worn verges and dirt worn into its centre
    const g4 = GROUND_ZONES[3]!;
    add(this.patch("ground:path:dirt", g4.x, g4.z, 12, 24, R("dirt"))).material = this.mat("dirt");
    add(this.patch("ground:path:grass", g4.x, g4.z, 12, 24, R("grass"), { y: Y + 0.002 })).material = this.overlay("grass", "ground:grass:verge", this.mask("grassAroundPath", 17));
    add(this.patch("ground:path:stones", g4.x, g4.z, 12, 24, R("path"), { y: Y + 0.004 })).material = this.overlay("path", "ground:path:stones", this.mask("pathEdge", 17));
    add(this.patch("ground:path:wear", g4.x, g4.z, 12, 24, R("dirt"), { y: Y + 0.006, rot: 0.4 })).material = this.overlay("dirt", "ground:dirt:wear", this.mask("pathWear", 17));

    // G5 large field: base grass + rotated/rescaled grass variation layer + sparse dirt patches
    const g5 = GROUND_ZONES[4]!;
    add(this.patch("ground:field:grass", g5.x, g5.z, 36, 36, R("grass"))).material = this.mat("grass");
    const varLayer = add(this.patch("ground:field:variation", g5.x, g5.z, 36, 36, R("grass"), { y: Y + 0.002, rot: 0.61, scale: 1.73 }));
    varLayer.material = this.overlay("grass", "ground:grass:variation", this.mask("variation", 19));
    const patches = add(this.patch("ground:field:patches", g5.x, g5.z, 36, 36, R("dirt"), { y: Y + 0.004, rot: 1.1 }));
    patches.material = this.overlay("dirt", "ground:dirt:patches", this.mask("patches", 23));
    this.variationMeshes = [varLayer, patches];
    this.setVariation(this.variationEnabled);

    this.built = true;
    this.builds++;
    this.lastBuildMs = performance.now() - t0;
  }

  setVariation(on: boolean): void {
    this.variationEnabled = on;
    for (const m of this.variationMeshes) m.setEnabled(on);
  }

  texturesReady(): boolean {
    return this.matNames.every((n) => this.factory.texturesReady(n));
  }

  /** Release everything this area created (GPU textures go back to the cache's refcount 0 → disposed). */
  release(): void {
    if (!this.built) return;
    for (const m of this.meshes) {
      this.unregister(m);
      m.dispose(false, false);
    }
    this.meshes.length = 0;
    this.variationMeshes = [];
    for (const n of this.matNames) this.factory.release(n);
    this.matNames.length = 0;
    for (const m of this.extraMats) m.dispose();
    this.extraMats.length = 0;
    for (const t of this.masks) t.dispose();
    this.masks.length = 0;
    this.built = false;
    this.releases++;
  }

  info(): GroundInfo {
    const slots = (["grass", "dirt", "rock", "moss", "path"] as GroundSlot[]).flatMap((slot) => {
      const a = this.manifest?.assets.find((x) => x.labId === GROUND_SLOT_IDS[slot]) as (LabAsset & { realSizeM?: [number, number] }) | undefined;
      return a ? [{ slot, id: a.labId, polyhavenId: a.polyhavenId, realSizeM: a.realSizeM ?? [0, 0], ktx2: a.files.every((f) => !!f.ktx2) }] : [];
    });
    return { built: this.built, builds: this.builds, releases: this.releases, materials: [...this.matNames], meshes: this.meshes.length, masks: this.masks.length, variationEnabled: this.variationEnabled, slots, lastBuildMs: this.lastBuildMs };
  }
}
