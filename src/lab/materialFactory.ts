/**
 * Unified PBR (metallic-roughness) material factory for all later content
 * (forest, rocks, buildings, weapons, characters).
 *
 * Conventions match Babylon's glTF 2.0 loader so hand-built and GLB materials look the same:
 *  - albedo/emissive: sRGB; normal/ORM: linear (see TextureCache)
 *  - normal maps: OpenGL +Y (glTF); invertNormalMapX = !rightHanded, invertNormalMapY = rightHanded
 *  - ORM (glTF / Poly Haven "arm"): R = AO, G = roughness, B = metallic; scalar metallic/roughness
 *    act as factors (multipliers), like glTF metallicFactor / roughnessFactor
 *  - materials are shared by name; textures are shared through the cache
 */
import type { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { TextureCache } from "./textureCache.ts";

export interface PbrSpec {
  name: string;
  /** linear RGB */
  baseColor?: readonly [number, number, number];
  baseColorTex?: string;
  normalTex?: string;
  /** original images used if a KTX2 map fails to load (compatibility fallback) */
  fallback?: { baseColor?: string; normal?: string; orm?: string };
  /** KTX2 mip levels per map (from the asset manifest) */
  levels?: number;
  /** encoded file sizes per map (manifest) */
  fileBytes?: { baseColor?: number; normal?: number; orm?: number };
  normalStrength?: number;
  ormTex?: string;
  /** read ambient occlusion from the ORM red channel (false when the source map has no AO) */
  ormAo?: boolean;
  /** factor (×ORM blue) or absolute when no ORM texture */
  metallic?: number;
  /** factor (×ORM green) or absolute when no ORM texture */
  roughness?: number;
  emissiveTex?: string;
  /** linear RGB */
  emissiveColor?: readonly [number, number, number];
  emissiveIntensity?: number;
  tiling?: readonly [number, number];
}

export interface MaterialDescription {
  name: string;
  albedoTexture: string | null;
  albedoSRGB: { gammaSpace: boolean; srgbBuffer: boolean } | null;
  bumpTexture: string | null;
  bumpLevel: number | null;
  bumpGammaSpace: boolean | null;
  bumpSRGBBuffer: boolean | null;
  invertNormalMapX: boolean;
  invertNormalMapY: boolean;
  forceIrradianceInFragment: boolean;
  metallicTexture: string | null;
  metallicGammaSpace: boolean | null;
  metallicSRGBBuffer: boolean | null;
  aoFromRed: boolean;
  roughnessFromGreen: boolean;
  metallicFromBlue: boolean;
  metallic: number | null;
  roughness: number | null;
  albedoColor: [number, number, number];
  emissiveTexture: string | null;
  tiling: [number, number] | null;
}

interface Owned {
  mat: PBRMaterial;
  textures: Texture[];
  spec: PbrSpec;
  normalClone: Texture | null;
  normalBase: Texture | null;
}

export class MaterialFactory {
  private readonly mats = new Map<string, Owned>();
  created = 0;
  disposed = 0;

  constructor(private readonly scene: Scene, readonly cache: TextureCache) {
    // a KTX2 map that failed and was replaced by its original image: swap it in every material
    cache.onReplaced((oldTex, newTex) => {
      for (const o of this.mats.values()) {
        o.textures = o.textures.map((t) => (t === oldTex ? newTex : t));
        if (o.mat.albedoTexture === oldTex) o.mat.albedoTexture = newTex;
        if (o.mat.metallicTexture === oldTex) o.mat.metallicTexture = newTex;
        if (o.mat.emissiveTexture === oldTex) o.mat.emissiveTexture = newTex;
        if (o.normalBase === oldTex) {
          const level = o.normalClone?.level ?? 1;
          o.normalClone?.dispose();
          const c = newTex.clone();
          c.name = `${newTex.name}#${o.spec.name}`;
          c.gammaSpace = false;
          c.level = level;
          o.mat.bumpTexture = c;
          o.normalClone = c;
          o.normalBase = newTex;
        }
      }
    });
  }

  get(spec: PbrSpec): PBRMaterial {
    const existing = this.mats.get(spec.name);
    if (existing) return existing.mat;
    const s = this.scene;
    const m = new PBRMaterial(spec.name, s);
    const textures: Texture[] = [];
    const tiling = { uScale: spec.tiling?.[0] ?? 1, vScale: spec.tiling?.[1] ?? 1 };
    const bc = spec.baseColor ?? [1, 1, 1];
    m.albedoColor = new Color3(bc[0], bc[1], bc[2]);
    if (spec.baseColorTex) {
      const t = this.cache.acquire({ url: spec.baseColorTex, kind: "color", ...tiling, ...(spec.fallback?.baseColor ? { fallbackUrl: spec.fallback.baseColor } : {}), ...(spec.levels ? { levels: spec.levels } : {}), ...(spec.fileBytes?.baseColor ? { fileBytes: spec.fileBytes.baseColor } : {}) });
      m.albedoTexture = t;
      textures.push(t);
    }
    let normalClone: Texture | null = null;
    let normalBase: Texture | null = null;
    if (spec.normalTex) {
      // Babylon stores bump strength on the texture (texture.level). The cached texture is
      // shared, so each material gets a lightweight clone that shares the same GPU texture
      // (Babylon reuses the internal texture for the same URL) but has its own level.
      const base = this.cache.acquire({ url: spec.normalTex, kind: "normal", ...tiling, ...(spec.fallback?.normal ? { fallbackUrl: spec.fallback.normal } : {}), ...(spec.levels ? { levels: spec.levels } : {}), ...(spec.fileBytes?.normal ? { fileBytes: spec.fileBytes.normal } : {}) });
      const t = base.clone();
      t.name = `${base.name}#${spec.name}`;
      t.gammaSpace = false;
      t.level = spec.normalStrength ?? 1;
      m.bumpTexture = t;
      textures.push(base);
      normalClone = t;
      normalBase = base;
      // glTF loader convention for OpenGL (+Y) normal maps
      m.invertNormalMapX = !s.useRightHandedSystem;
      m.invertNormalMapY = s.useRightHandedSystem;
      // glTF loader convention: compute IBL irradiance per fragment so the normal map also
      // affects diffuse environment lighting (per-vertex irradiance would ignore it).
      m.forceIrradianceInFragment = true;
    }
    if (spec.ormTex) {
      const t = this.cache.acquire({ url: spec.ormTex, kind: "data", ...tiling, ...(spec.fallback?.orm ? { fallbackUrl: spec.fallback.orm } : {}), ...(spec.levels ? { levels: spec.levels } : {}), ...(spec.fileBytes?.orm ? { fileBytes: spec.fileBytes.orm } : {}) });
      m.metallicTexture = t;
      m.useAmbientOcclusionFromMetallicTextureRed = spec.ormAo ?? true;
      m.useRoughnessFromMetallicTextureGreen = true;
      m.useMetallnessFromMetallicTextureBlue = true;
      m.metallic = spec.metallic ?? 1;
      m.roughness = spec.roughness ?? 1;
      textures.push(t);
    } else {
      m.metallic = spec.metallic ?? 0;
      m.roughness = spec.roughness ?? 0.8;
    }
    if (spec.emissiveTex) {
      const t = this.cache.acquire({ url: spec.emissiveTex, kind: "color", ...tiling });
      m.emissiveTexture = t;
      textures.push(t);
    }
    if (spec.emissiveColor) m.emissiveColor = new Color3(spec.emissiveColor[0], spec.emissiveColor[1], spec.emissiveColor[2]);
    m.emissiveIntensity = spec.emissiveIntensity ?? 1;
    this.mats.set(spec.name, { mat: m, textures, spec, normalClone, normalBase });
    this.created++;
    return m;
  }

  setNormalStrength(name: string, level: number): void {
    const o = this.mats.get(name);
    if (o?.mat.bumpTexture) o.mat.bumpTexture.level = level;
  }

  /** Rename a material key (used to swap a rebuilt material in under the stable name). */
  rekey(from: string, to: string): void {
    const o = this.mats.get(from);
    if (!o || this.mats.has(to)) return;
    this.mats.delete(from);
    o.mat.name = to;
    o.spec = { ...o.spec, name: to };
    this.mats.set(to, o);
  }

  /** True when every texture of the material is loaded (or replaced by its fallback). */
  texturesReady(name: string): boolean {
    const o = this.mats.get(name);
    if (!o) return false;
    return o.textures.every((t) => this.cache.isReady(t));
  }

  has(name: string): boolean {
    return this.mats.has(name);
  }

  names(): string[] {
    return [...this.mats.keys()];
  }

  release(name: string): void {
    const o = this.mats.get(name);
    if (!o) return;
    this.mats.delete(name);
    o.mat.dispose(false, false);
    o.normalClone?.dispose();
    for (const t of o.textures) this.cache.release(t);
    this.disposed++;
  }

  dispose(): void {
    for (const n of [...this.mats.keys()]) this.release(n);
  }

  describe(name: string): MaterialDescription | null {
    const o = this.mats.get(name);
    if (!o) return null;
    return describePbr(o.mat);
  }
}

/** Works for factory materials and for materials created by the glTF loader. */
export function describePbr(m: PBRMaterial): MaterialDescription {
  const tn = (t: unknown) => (t ? ((t as { name?: string }).name ?? "tex") : null);
  const srgb = (t: unknown) => (t ? { gammaSpace: !!(t as { gammaSpace: boolean }).gammaSpace, srgbBuffer: !!(t as { _texture?: { _useSRGBBuffer?: boolean } })._texture?._useSRGBBuffer } : null);
  const bump = m.bumpTexture as Texture | null;
  const met = m.metallicTexture as Texture | null;
  const alb = m.albedoTexture as Texture | null;
  return {
    name: m.name,
    albedoTexture: tn(alb),
    albedoSRGB: srgb(alb),
    bumpTexture: tn(bump),
    bumpLevel: bump ? bump.level : null,
    bumpGammaSpace: bump ? bump.gammaSpace : null,
    bumpSRGBBuffer: bump ? !!(bump as unknown as { _texture?: { _useSRGBBuffer?: boolean } })._texture?._useSRGBBuffer : null,
    invertNormalMapX: m.invertNormalMapX,
    invertNormalMapY: m.invertNormalMapY,
    forceIrradianceInFragment: m.forceIrradianceInFragment,
    metallicTexture: tn(met),
    metallicGammaSpace: met ? met.gammaSpace : null,
    metallicSRGBBuffer: met ? !!(met as unknown as { _texture?: { _useSRGBBuffer?: boolean } })._texture?._useSRGBBuffer : null,
    aoFromRed: m.useAmbientOcclusionFromMetallicTextureRed,
    roughnessFromGreen: m.useRoughnessFromMetallicTextureGreen,
    metallicFromBlue: m.useMetallnessFromMetallicTextureBlue,
    metallic: m.metallic ?? null,
    roughness: m.roughness ?? null,
    albedoColor: [m.albedoColor.r, m.albedoColor.g, m.albedoColor.b],
    emissiveTexture: tn(m.emissiveTexture),
    tiling: alb ? [alb.uScale, alb.vScale] : null,
  };
}
