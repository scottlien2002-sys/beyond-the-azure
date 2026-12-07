/**
 * WebGL2 compatibility check. Engine-independent: runs before Babylon.js is loaded,
 * so an unsupported device gets a clear message instead of a black screen.
 */

export type CheckLevel = "required" | "recommended" | "optional";

export interface FeatureResult {
  id: string;
  level: CheckLevel;
  supported: boolean;
  detail?: string;
}

export interface WebGL2Report {
  webgl2: boolean;
  renderer: string;
  vendor: string;
  version: string;
  shadingLanguage: string;
  limits: Record<string, number>;
  features: FeatureResult[];
  /** true when every "required" feature is supported */
  pass: boolean;
  missingRequired: string[];
  missingRecommended: string[];
  userAgent: string;
  devicePixelRatio: number;
  screen: { width: number; height: number };
}

/** Extensions relevant to the rendering plan in docs/RENDERING_SPEC.md. */
export const EXTENSIONS: ReadonlyArray<{ id: string; level: CheckLevel; why: string }> = [
  { id: "EXT_color_buffer_half_float", level: "recommended", why: "HDR render targets for post-processing" },
  { id: "EXT_color_buffer_float", level: "optional", why: "Full float render targets (often absent on iOS)" },
  { id: "OES_texture_float_linear", level: "optional", why: "Linear filtering of float textures" },
  { id: "EXT_texture_filter_anisotropic", level: "recommended", why: "Terrain / ground texture sharpness at grazing angles" },
  { id: "WEBGL_compressed_texture_astc", level: "recommended", why: "KTX2/Basis transcode target on iPhone" },
  { id: "WEBGL_compressed_texture_etc", level: "optional", why: "KTX2/Basis fallback target" },
  { id: "WEBGL_compressed_texture_s3tc", level: "optional", why: "Desktop KTX2/Basis target" },
  { id: "WEBGL_compressed_texture_pvrtc", level: "optional", why: "Legacy iOS compressed textures" },
  { id: "WEBGL_debug_renderer_info", level: "optional", why: "GPU identification in QA reports" },
  { id: "WEBGL_lose_context", level: "optional", why: "Context-loss recovery testing" },
  { id: "EXT_disjoint_timer_query_webgl2", level: "optional", why: "GPU frame time measurement" },
];

/** Minimum limits we need. Values are conservative WebGL2 spec minimums or project needs. */
export const REQUIRED_LIMITS: ReadonlyArray<{ id: string; pname: number; min: number }> = [
  { id: "MAX_TEXTURE_SIZE", pname: 0x0d33, min: 4096 },
  { id: "MAX_COMBINED_TEXTURE_IMAGE_UNITS", pname: 0x8b4d, min: 32 },
  { id: "MAX_TEXTURE_IMAGE_UNITS", pname: 0x8872, min: 16 },
  { id: "MAX_VERTEX_TEXTURE_IMAGE_UNITS", pname: 0x8b4c, min: 16 },
  { id: "MAX_VERTEX_ATTRIBS", pname: 0x8869, min: 16 },
  { id: "MAX_SAMPLES", pname: 0x8d57, min: 4 },
  { id: "MAX_DRAW_BUFFERS", pname: 0x8824, min: 4 },
  { id: "MAX_UNIFORM_BUFFER_BINDINGS", pname: 0x8a2f, min: 24 },
  { id: "MAX_VARYING_VECTORS", pname: 0x8dfc, min: 15 },
];

/** Minimal surface of WebGL2RenderingContext used here — lets tests pass a mock. */
export interface GLLike {
  getParameter(pname: number): unknown;
  getSupportedExtensions(): string[] | null;
  getExtension(name: string): unknown;
}

const GL_VERSION = 0x1f02;
const GL_SHADING_LANGUAGE_VERSION = 0x8b8c;
const GL_VENDOR = 0x1f00;
const GL_RENDERER = 0x1f01;
const UNMASKED_VENDOR_WEBGL = 0x9245;
const UNMASKED_RENDERER_WEBGL = 0x9246;

export interface EnvInfo {
  userAgent: string;
  devicePixelRatio: number;
  screen: { width: number; height: number };
}

export function analyzeContext(gl: GLLike | null, env: EnvInfo): WebGL2Report {
  const base: WebGL2Report = {
    webgl2: gl !== null,
    renderer: "",
    vendor: "",
    version: "",
    shadingLanguage: "",
    limits: {},
    features: [],
    pass: false,
    missingRequired: [],
    missingRecommended: [],
    ...env,
  };
  if (!gl) {
    base.features.push({ id: "WebGL2", level: "required", supported: false, detail: "getContext('webgl2') returned null" });
    base.missingRequired.push("WebGL2");
    return base;
  }

  base.features.push({ id: "WebGL2", level: "required", supported: true });
  base.version = String(gl.getParameter(GL_VERSION) ?? "");
  base.shadingLanguage = String(gl.getParameter(GL_SHADING_LANGUAGE_VERSION) ?? "");
  base.vendor = String(gl.getParameter(GL_VENDOR) ?? "");
  base.renderer = String(gl.getParameter(GL_RENDERER) ?? "");
  if (gl.getExtension("WEBGL_debug_renderer_info")) {
    base.vendor = String(gl.getParameter(UNMASKED_VENDOR_WEBGL) ?? base.vendor);
    base.renderer = String(gl.getParameter(UNMASKED_RENDERER_WEBGL) ?? base.renderer);
  }

  for (const lim of REQUIRED_LIMITS) {
    const raw = gl.getParameter(lim.pname);
    const value = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
    base.limits[lim.id] = value;
    const ok = value >= lim.min;
    base.features.push({ id: lim.id, level: "required", supported: ok, detail: `${value} (min ${lim.min})` });
    if (!ok) base.missingRequired.push(lim.id);
  }

  const supported = new Set(gl.getSupportedExtensions() ?? []);
  for (const ext of EXTENSIONS) {
    const ok = supported.has(ext.id);
    base.features.push({ id: ext.id, level: ext.level, supported: ok, detail: ext.why });
    if (!ok && ext.level === "required") base.missingRequired.push(ext.id);
    if (!ok && ext.level === "recommended") base.missingRecommended.push(ext.id);
  }

  base.pass = base.missingRequired.length === 0;
  return base;
}

/** Browser entry point: creates a throwaway canvas, inspects it, releases the context. */
export function checkWebGL2(): WebGL2Report {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: false, powerPreference: "high-performance" });
  const report = analyzeContext(gl, {
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    screen: { width: window.screen.width, height: window.screen.height },
  });
  const lose = gl?.getExtension("WEBGL_lose_context");
  lose?.loseContext();
  return report;
}
