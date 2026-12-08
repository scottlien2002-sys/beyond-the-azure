/**
 * Shared texture cache with reference counting.
 * - One Texture per (url, kind, tiling): repeated requests share the same GPU texture.
 * - kind "color"  : base colour / emissive → sRGB (hardware sRGB decode when available, same as
 *                   Babylon's glTF loader `useSRGBBuffers`), gammaSpace = true
 * - kind "data"   : ORM / AO / roughness / metallic → linear, gammaSpace = false
 * - kind "normal" : tangent-space normal (OpenGL +Y, glTF convention) → linear, gammaSpace = false
 * - release() disposes the texture when the last user releases it.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";

export type TexKind = "color" | "data" | "normal";

export interface TexRequest {
  url: string;
  kind: TexKind;
  uScale?: number;
  vScale?: number;
}

interface Entry {
  key: string;
  tex: Texture;
  refs: number;
  requestedAt: number;
  loadMs: number | null;
  url: string;
  kind: TexKind;
}

export interface TextureCacheStats {
  entries: number;
  refs: number;
  created: number;
  disposed: number;
  hits: number;
  loads: { url: string; kind: TexKind; ms: number | null }[];
}

export function cacheKey(r: TexRequest): string {
  return `${r.url}|${r.kind}|${r.uScale ?? 1}|${r.vScale ?? 1}`;
}

export class TextureCache {
  private readonly map = new Map<string, Entry>();
  private readonly byTex = new Map<Texture, Entry>();
  created = 0;
  disposed = 0;
  hits = 0;

  constructor(private readonly scene: Scene) {}

  acquire(r: TexRequest): Texture {
    const key = cacheKey(r);
    const hit = this.map.get(key);
    if (hit) {
      hit.refs++;
      this.hits++;
      return hit.tex;
    }
    const isColor = r.kind === "color";
    const entry: Entry = { key, tex: null as unknown as Texture, refs: 1, requestedAt: performance.now(), loadMs: null, url: r.url, kind: r.kind };
    const tex = new Texture(r.url, this.scene, {
      noMipmap: false,
      invertY: true,
      samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
      useSRGBBuffer: isColor,
      onLoad: () => {
        entry.loadMs = performance.now() - entry.requestedAt;
      },
    });
    tex.gammaSpace = isColor;
    tex.uScale = r.uScale ?? 1;
    tex.vScale = r.vScale ?? 1;
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = 4;
    tex.name = `${r.kind}:${r.url.split("/").pop()}`;
    entry.tex = tex;
    this.map.set(key, entry);
    this.byTex.set(tex, entry);
    this.created++;
    return tex;
  }

  release(tex: Texture | null | undefined): void {
    if (!tex) return;
    const e = this.byTex.get(tex);
    if (!e) return;
    e.refs--;
    if (e.refs <= 0) {
      this.map.delete(e.key);
      this.byTex.delete(tex);
      tex.dispose();
      this.disposed++;
    }
  }

  kindOf(tex: Texture): TexKind | null {
    return this.byTex.get(tex)?.kind ?? null;
  }

  allLoaded(): boolean {
    for (const e of this.map.values()) if (!e.tex.isReady()) return false;
    return true;
  }

  stats(): TextureCacheStats {
    let refs = 0;
    const loads: TextureCacheStats["loads"] = [];
    for (const e of this.map.values()) {
      refs += e.refs;
      loads.push({ url: e.url, kind: e.kind, ms: e.loadMs });
    }
    return { entries: this.map.size, refs, created: this.created, disposed: this.disposed, hits: this.hits, loads };
  }
}
