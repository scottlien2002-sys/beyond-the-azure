/**
 * Stage 2 §10 — GPU memory audit. Re-categorises the engine-side texture breakdown into the
 * categories the user asked for and checks it for double counting. Everything here is an
 * ESTIMATE from WebGL-visible sizes: Apple GPU actual usage is not observable from a web page.
 *
 *  - compressedTextures   KTX2 → ASTC / ETC2 / BC (format names reported after upload)
 *  - uncompressedTextures RGBA8 / RGB8 etc. material or UI textures
 *  - environment          HDRI / IBL cube maps, BRDF LUT, sky background
 *  - shadowTargets        shadow-map render targets and their depth textures
 *  - postTargets          post-process / pipeline render targets
 *  - framebuffer          default framebuffer colour + depth (+ MSAA) — Estimated from the render size
 *  - geometry             vertex + index buffers (+ thin-instance matrices) — Estimated from counts
 *  - cpu                  transient CPU decode memory — Estimated, not GPU
 *  - other                anything left
 */

export interface BreakdownEntry {
  name: string;
  category: string;
  w: number;
  h: number;
  cube: boolean;
  format: string;
  levels: number;
  bytes: number;
}

export type AuditCategory = "compressedTextures" | "uncompressedTextures" | "environment" | "shadowTargets" | "postTargets" | "framebuffer" | "geometry" | "cpu" | "other";

export interface AuditLine {
  category: AuditCategory;
  bytes: number;
  entries: number;
  /** Estimated = derived from known sizes; Unavailable = cannot be derived in a browser */
  status: "Estimated" | "Unavailable";
  note: string;
}

export interface MemoryAudit {
  lines: AuditLine[];
  /** GPU-side estimate: every category except cpu */
  gpuTotalBytes: number;
  /** the number the HUD / earlier reports showed (textures + RTs only) */
  textureAndTargetBytes: number;
  duplicates: { name: string; count: number; bytes: number }[];
  /** true when no texture is listed twice (same name + size + format) */
  noDoubleCount: boolean;
  disclaimer: string;
}

const COMPRESSED = /ASTC|ETC|EAC|BC\d|BPTC|S3TC|DXT|PVRTC|RGTC/i;

export function classifyEntry(e: BreakdownEntry): AuditCategory {
  const n = e.name.toLowerCase();
  if (e.category === "renderTarget") return /shadow|depth|csm|cascade/.test(n) ? "shadowTargets" : "postTargets";
  if (e.category === "environment" || /^env:|\.env$|hdr|brdf|sky|ibl/.test(n)) return "environment";
  if (e.category === "material" || e.category === "label" || e.category === "other") return COMPRESSED.test(e.format) ? "compressedTextures" : e.category === "other" && e.w * e.h <= 16 ? "other" : "uncompressedTextures";
  return "other";
}

export interface AuditExtras {
  /** drawing-buffer size and MSAA samples of the default framebuffer */
  framebuffer?: { width: number; height: number; samples: number; depth: boolean };
  /** Σ (vertex attribute bytes + index bytes + instance buffers) of the scene meshes */
  geometryBytes?: number;
  cpuBytes?: number;
}

export function auditMemory(breakdown: readonly BreakdownEntry[], extras: AuditExtras = {}): MemoryAudit {
  const acc = new Map<AuditCategory, { bytes: number; entries: number }>();
  const add = (c: AuditCategory, b: number, n = 1) => {
    const a = acc.get(c) ?? { bytes: 0, entries: 0 };
    a.bytes += b;
    a.entries += n;
    acc.set(c, a);
  };
  const keyCount = new Map<string, { count: number; bytes: number; name: string }>();
  for (const e of breakdown) {
    add(classifyEntry(e), e.bytes);
    const k = `${e.name}|${e.w}x${e.h}|${e.format}|${e.cube}`;
    const d = keyCount.get(k) ?? { count: 0, bytes: 0, name: e.name };
    d.count++;
    d.bytes += e.bytes;
    keyCount.set(k, d);
  }
  // engine RT entries legitimately share a generic name ("engine:RenderTarget"); only flag
  // named textures that appear twice with identical size / format
  const duplicates = [...keyCount.values()].filter((d) => d.count > 1 && !d.name.startsWith("engine:")).map((d) => ({ name: d.name, count: d.count, bytes: d.bytes }));
  const textureAndTargetBytes = breakdown.reduce((t, e) => t + e.bytes, 0);

  const fb = extras.framebuffer;
  const fbBytes = fb ? fb.width * fb.height * (4 * Math.max(1, fb.samples) + (fb.depth ? 4 * Math.max(1, fb.samples) : 0)) + (fb.samples > 1 ? fb.width * fb.height * 4 : 0) : 0;
  const lines: AuditLine[] = (
    [
      ["compressedTextures", "KTX2 轉碼後的實際格式（上傳後回報）"],
      ["uncompressedTextures", "未壓縮 RGBA8／RGB8（以 4 B/texel 計）"],
      ["environment", "HDRI／IBL 立方體貼圖、天空背景、BRDF LUT"],
      ["shadowTargets", "陰影貼圖 RT 與深度貼圖"],
      ["postTargets", "後製與管線 RT"],
    ] as [AuditCategory, string][]
  ).map(([c, note]) => ({ category: c, bytes: acc.get(c)?.bytes ?? 0, entries: acc.get(c)?.entries ?? 0, status: "Estimated" as const, note }));
  lines.push({ category: "framebuffer", bytes: fbBytes, entries: fb ? 1 : 0, status: fb ? "Estimated" : "Unavailable", note: fb ? `預設 framebuffer ${fb.width}×${fb.height}，MSAA ${fb.samples}×（含 resolve）` : "無法取得" });
  lines.push({ category: "geometry", bytes: extras.geometryBytes ?? 0, entries: extras.geometryBytes !== undefined ? 1 : 0, status: extras.geometryBytes !== undefined ? "Estimated" : "Unavailable", note: "頂點＋索引＋實例矩陣緩衝" });
  lines.push({ category: "cpu", bytes: extras.cpuBytes ?? 0, entries: extras.cpuBytes !== undefined ? 1 : 0, status: extras.cpuBytes !== undefined ? "Estimated" : "Unavailable", note: "CPU 解碼暫存（非 GPU）" });
  lines.push({ category: "other", bytes: acc.get("other")?.bytes ?? 0, entries: acc.get("other")?.entries ?? 0, status: "Estimated", note: "其他（1×1 預設貼圖等）" });
  const gpuTotalBytes = lines.filter((l) => l.category !== "cpu").reduce((t, l) => t + l.bytes, 0);
  return {
    lines,
    gpuTotalBytes,
    textureAndTargetBytes,
    duplicates,
    noDoubleCount: duplicates.length === 0 && Math.abs(lines.filter((l) => !["framebuffer", "geometry", "cpu"].includes(l.category)).reduce((t, l) => t + l.bytes, 0) - textureAndTargetBytes) < 1,
    disclaimer: "全部為依 WebGL 可見尺寸推算的 Estimated 值；Apple GPU 實際記憶體用量無法由網頁取得（Unavailable）。",
  };
}
