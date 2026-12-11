/**
 * Shared texture cache with reference counting, KTX2 support and compatibility fallback.
 * - One Texture per (url, kind, tiling): repeated requests share the same GPU texture.
 * - kind "color"  : base colour / emissive → sRGB (hardware sRGB decode / sRGB compressed
 *                   variant when available, same as Babylon's glTF loader), gammaSpace = true
 * - kind "data"   : ORM / AO / roughness / metallic → linear, gammaSpace = false
 * - kind "normal" : tangent-space normal (OpenGL +Y, glTF convention) → linear
 * - KTX2 (.ktx2) is transcoded by Babylon's KTX2 decoder to the best GPU format; if loading or
 *   transcoding fails and a fallbackUrl is given, the original image is loaded instead, the
 *   reason is recorded, and listeners are told to swap the texture. The failed texture is
 *   disposed, so two complete GPU copies are never kept.
 * - release() disposes the texture when the last user releases it.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { identifyFormat, estimateBytes, mipLevelsFull, type GpuFormatInfo } from "../rendering/textureFormats.ts";

export type TexKind = "color" | "data" | "normal";

export interface TexRequest {
  url: string;
  kind: TexKind;
  uScale?: number;
  vScale?: number;
  /** original image to load if a KTX2 texture fails */
  fallbackUrl?: string;
  /** mip levels stored in the file (KTX2); images get a generated full chain */
  levels?: number;
  /** encoded file size from the asset manifest (used when Resource Timing is unavailable) */
  fileBytes?: number;
  /** the user samples with its own UVs (shader plugin): share any resident copy of the same file
   * whatever its uScale / vScale (avoids a second GPU copy of the same texture) */
  anyScale?: boolean;
}

interface Entry {
  key: string;
  req: TexRequest;
  tex: Texture;
  refs: number;
  requestedAt: number;
  loadedAt: number | null;
  error: string | null;
  usedFallback: boolean;
  /** alias: same file at another uScale / vScale — shares the parent's GPU texture (refcounted) */
  parent?: Entry;
  aliases?: Set<Entry>;
}

type InternalHolder = { _texture: { incrementReferences(): void; dispose(): void } | null };

export interface TextureRecord {
  /** this entry's Texture shares a GPU texture already listed by another entry (gpuBytes = 0) */
  sharedGpu: boolean;
  /** URL actually loaded (the fallback image when usedFallback) */
  url: string;
  /** URL originally requested */
  requestUrl: string;
  kind: TexKind;
  container: "KTX2" | "JPG" | "PNG" | "other";
  loaded: boolean;
  usedFallback: boolean;
  error: string | null;
  width: number;
  height: number;
  levels: number;
  gpuFormat: string;
  gpuFamily: GpuFormatInfo["family"];
  compressed: boolean;
  /** raw values reported by Babylon's InternalTexture, for transparency */
  rawFormat: number | null;
  rawType: number | null;
  gpuBytes: number;
  downloadBytes: number | null;
  downloadSource: "resource-timing" | "manifest" | "unavailable";
  networkMs: number | null;
  loadMs: number | null;
  /** load − network: KTX2 = worker decode + transcode + upload; image = decode + upload (Estimated) */
  decodeEstimateMs: number | null;
}

export interface TextureCacheStats {
  entries: number;
  refs: number;
  created: number;
  disposed: number;
  hits: number;
  failures: number;
  fallbacks: number;
  failureLog: { url: string; reason: string; at: string }[];
  loads: { url: string; kind: TexKind; ms: number | null }[];
}

export function cacheKey(r: TexRequest): string {
  return `${r.url}|${r.kind}|${r.uScale ?? 1}|${r.vScale ?? 1}`;
}

const containerOf = (url: string): TextureRecord["container"] => (/\.ktx2(\?|$)/i.test(url) ? "KTX2" : /\.jpe?g(\?|$)/i.test(url) ? "JPG" : /\.png(\?|$)/i.test(url) ? "PNG" : "other");

export class TextureCache {
  private readonly map = new Map<string, Entry>();
  private readonly byTex = new Map<Texture, Entry>();
  private readonly replaceListeners = new Set<(oldTex: Texture, newTex: Texture) => void>();
  created = 0;
  disposed = 0;
  hits = 0;
  failures = 0;
  fallbacks = 0;
  readonly failureLog: { url: string; reason: string; at: string }[] = [];
  /** anisotropic filtering for material maps (Stage 1.5 quality tier); 4 = the accepted Stage 1.1 value */
  anisotropy = 4;

  constructor(private readonly scene: Scene) {}

  /** Distinct filtering levels currently set on cached textures (tests: tier really applied). */
  anisotropyLevels(): number[] {
    return [...new Set([...this.map.values()].map((e) => e.tex.anisotropicFilteringLevel))].sort((a, b) => a - b);
  }

  /** Apply a filtering level to every cached texture and to textures created later. */
  setAnisotropy(level: number): void {
    this.anisotropy = level;
    for (const e of this.map.values()) e.tex.anisotropicFilteringLevel = level;
  }

  onReplaced(fn: (oldTex: Texture, newTex: Texture) => void): void {
    this.replaceListeners.add(fn);
  }

  private create(url: string, r: TexRequest, entry: Entry, onError: (msg: string) => void): Texture {
    const isColor = r.kind === "color";
    // eslint-disable-next-line prefer-const
    let tex: Texture | null = null;
    tex = new Texture(url, this.scene, {
      noMipmap: false,
      invertY: true,
      samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
      useSRGBBuffer: isColor,
      onLoad: () => {
        entry.loadedAt = performance.now();
      },
      onError: (message?: string, exception?: unknown) => {
        // a texture that was already replaced (fallback) or released must not count again
        if (tex !== null && entry.tex !== tex) return;
        onError(`${message ?? "load error"}${exception ? `: ${String(exception)}` : ""}`);
      },
    });
    tex.gammaSpace = isColor;
    tex.uScale = r.uScale ?? 1;
    tex.vScale = r.vScale ?? 1;
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = this.anisotropy;
    tex.name = `${r.kind}:${url.split("/").pop()}`;
    return tex;
  }

  /** url → content hash (SHA-256 from the asset manifests): byte-identical files at two paths share one GPU texture */
  private readonly content = new Map<string, string>();

  /** register every {path, sha256} pair found in an asset manifest (paths relative to baseUrl) */
  registerManifest(json: unknown, baseUrl: string): number {
    let n = 0;
    const walk = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      const o = v as Record<string, unknown>;
      if (typeof o.path === "string" && typeof o.sha256 === "string" && /\.ktx2$/.test(o.path)) {
        this.content.set(`${baseUrl}${o.path}`, o.sha256);
        n++;
      }
      for (const x of Object.values(o)) walk(x);
    };
    walk(json);
    return n;
  }

  private sameContent(a: string, b: string): boolean {
    if (a === b) return true;
    const h = this.content.get(a);
    return !!h && h === this.content.get(b);
  }

  acquire(r: TexRequest): Texture {
    const key = cacheKey(r);
    const hit = this.map.get(key);
    if (hit) {
      hit.refs++;
      this.hits++;
      return hit.tex;
    }
    // Stage 2-R1: the same file at another tiling → alias Texture sharing the parent's GPU texture
    // (the Stage 2 audit found rock_face_03 uploaded twice: lab-ktx2 and ground-ktx2 hold the same bytes,
    // and the same file was requested at different tilings) — matched by URL or by manifest SHA-256
    for (const e of this.map.values())
      if (!e.parent && e.req.kind === r.kind && this.sameContent(e.req.url, r.url)) return this.alias(e, r, key);
    const entry: Entry = { key, req: r, tex: null as unknown as Texture, refs: 1, requestedAt: performance.now(), loadedAt: null, error: null, usedFallback: false };
    entry.tex = this.create(r.url, r, entry, (msg) => this.fail(entry, msg));
    this.map.set(key, entry);
    this.byTex.set(entry.tex, entry);
    this.created++;
    return entry.tex;
  }

  private alias(parent: Entry, r: TexRequest, key: string): Texture {
    parent.refs++; // the alias keeps its parent alive
    const tex = new Texture(null, this.scene);
    tex.gammaSpace = parent.tex.gammaSpace;
    tex.uScale = r.uScale ?? 1;
    tex.vScale = r.vScale ?? 1;
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = this.anisotropy;
    tex.name = `${parent.tex.name}@${tex.uScale}x${tex.vScale}`;
    this.link(tex, parent.tex);
    const entry: Entry = { key, req: r, tex, refs: 1, requestedAt: performance.now(), loadedAt: parent.loadedAt, error: null, usedFallback: parent.usedFallback, parent };
    (parent.aliases ??= new Set()).add(entry);
    this.map.set(key, entry);
    this.byTex.set(tex, entry);
    this.hits++;
    this.aliasesCreated++;
    return tex;
  }

  /** point an alias at its parent's InternalTexture (+1 GPU reference) */
  private link(alias: Texture, parent: Texture): void {
    const a = alias as unknown as InternalHolder;
    const it = (parent as unknown as InternalHolder)._texture;
    a._texture?.dispose();
    a._texture = it;
    it?.incrementReferences();
  }

  aliasesCreated = 0;

  private fail(entry: Entry, reason: string): void {
    if (entry.usedFallback) {
      entry.error = `fallback failed too: ${reason}`;
      this.failures++;
      this.failureLog.push({ url: entry.req.fallbackUrl ?? entry.req.url, reason, at: new Date().toISOString() });
      return;
    }
    entry.error = reason;
    this.failures++;
    this.failureLog.push({ url: entry.req.url, reason, at: new Date().toISOString() });
    if (this.failureLog.length > 50) this.failureLog.shift();
    const fb = entry.req.fallbackUrl;
    if (!fb || !this.map.has(entry.key)) return;
    const old = entry.tex;
    entry.usedFallback = true;
    entry.requestedAt = performance.now();
    entry.loadedAt = null;
    const neu = this.create(fb, entry.req, entry, (msg) => this.fail(entry, msg));
    entry.tex = neu;
    this.byTex.delete(old);
    this.byTex.set(neu, entry);
    this.fallbacks++;
    for (const l of this.replaceListeners) l(old, neu);
    // aliases keep their Texture object; only their GPU texture follows the parent's fallback
    for (const a of entry.aliases ?? []) {
      this.link(a.tex, neu);
      a.usedFallback = true;
    }
    old.dispose();
    this.disposed++;
    this.created++;
  }

  release(tex: Texture | null | undefined): void {
    if (!tex) return;
    const e = this.byTex.get(tex);
    if (!e) return;
    e.refs--;
    if (e.refs <= 0) {
      this.map.delete(e.key);
      this.byTex.delete(tex);
      tex.dispose(); // an alias only drops its +1 on the shared GPU texture
      this.disposed++;
      if (e.parent) {
        e.parent.aliases?.delete(e);
        this.release(e.parent.tex);
      }
    }
  }

  /** Release by request (the entry's texture may have been replaced by a fallback). */
  releaseRequest(r: TexRequest): void {
    const e = this.map.get(cacheKey(r));
    if (e) this.release(e.tex);
  }

  kindOf(tex: Texture): TexKind | null {
    return this.byTex.get(tex)?.req.kind ?? null;
  }

  has(tex: Texture): boolean {
    return this.byTex.has(tex);
  }

  isReady(tex: Texture): boolean {
    let e = this.byTex.get(tex);
    if (e?.parent) e = e.parent;
    if (e) tex = e.tex;
    return !!e && (e.loadedAt !== null || tex.isReady()) && !(e.error && !e.usedFallback);
  }

  allLoaded(): boolean {
    for (const e of this.map.values()) if (!e.tex.isReady()) return false;
    return true;
  }

  /** Per-texture record with the GPU format actually reported after upload. */
  records(): TextureRecord[] {
    const out: TextureRecord[] = [];
    // Babylon's engine cache hands the same InternalTexture to Texture objects with the same URL
    // and options (e.g. one file used at two uScale values): count that GPU memory once
    const seenIt = new Set<unknown>();
    for (const e of this.map.values()) {
      if (e.parent) e.loadedAt = e.parent.loadedAt;
      const url = e.usedFallback ? e.req.fallbackUrl! : e.req.url;
      const container = containerOf(url);
      const it = e.tex.getInternalTexture();
      const w = it?.width ?? 0;
      const h = it?.height ?? 0;
      const f = identifyFormat(it?.format, it?.type);
      const levels = container === "KTX2" ? (e.req.levels ?? 1) : mipLevelsFull(w, h);
      let downloadBytes: number | null = null;
      let downloadSource: TextureRecord["downloadSource"] = "unavailable";
      let networkMs: number | null = null;
      const rt = performance.getEntriesByName(new URL(url, location.href).href).at(-1) as PerformanceResourceTiming | undefined;
      if (rt) {
        networkMs = rt.responseEnd - rt.startTime;
        if (rt.encodedBodySize > 0) {
          downloadBytes = rt.encodedBodySize;
          downloadSource = "resource-timing";
        }
      }
      if (downloadBytes === null && !e.usedFallback && e.req.fileBytes) {
        downloadBytes = e.req.fileBytes;
        downloadSource = "manifest";
      }
      const loadMs = e.loadedAt !== null ? e.loadedAt - e.requestedAt : null;
      const sharedGpu = !!it && seenIt.has(it);
      if (it) seenIt.add(it);
      out.push({
        sharedGpu,
        url,
        requestUrl: e.req.url,
        kind: e.req.kind,
        container,
        loaded: e.loadedAt !== null || e.tex.isReady(),
        usedFallback: e.usedFallback,
        error: e.error,
        width: w,
        height: h,
        levels,
        gpuFormat: f.name,
        gpuFamily: f.family,
        compressed: f.compressed,
        rawFormat: it?.format ?? null,
        rawType: it?.type ?? null,
        gpuBytes: w && h && !sharedGpu ? estimateBytes(w, h, f, levels) : 0,
        downloadBytes,
        downloadSource,
        networkMs,
        loadMs,
        decodeEstimateMs: loadMs !== null && networkMs !== null ? Math.max(0, loadMs - networkMs) : null,
      });
    }
    return out;
  }

  /** Internal textures owned by the cache (to separate them from other scene textures). */
  internalTextures(): Set<unknown> {
    const s = new Set<unknown>();
    for (const e of this.map.values()) {
      const it = e.tex.getInternalTexture();
      if (it) s.add(it);
    }
    return s;
  }

  stats(): TextureCacheStats {
    let refs = 0;
    const loads: TextureCacheStats["loads"] = [];
    for (const e of this.map.values()) {
      refs += e.refs;
      loads.push({ url: e.usedFallback ? e.req.fallbackUrl! : e.req.url, kind: e.req.kind, ms: e.loadedAt !== null ? e.loadedAt - e.requestedAt : null });
    }
    return { entries: this.map.size, refs, created: this.created, disposed: this.disposed, hits: this.hits, failures: this.failures, fallbacks: this.fallbacks, failureLog: [...this.failureLog], loads };
  }
}
