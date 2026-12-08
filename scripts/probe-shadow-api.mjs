/**
 * Stage 1.2 — verifies, from the INSTALLED @babylonjs/core type definitions (9.38.1), every
 * shadow/light API the Shadow Lab uses, and dumps the relevant class members as evidence.
 * Exit 1 if any used API is missing. (The full TypeScript check is the second, stricter gate.)
 * Usage: node scripts/probe-shadow-api.mjs [out.md]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const out = process.argv[2] ?? "reports/stage1-2/babylon-shadow-api.md";
const root = "node_modules/@babylonjs/core";
const version = JSON.parse(readFileSync(`${root}/package.json`, "utf8")).version;

const files = {
  ShadowGenerator: "Lights/Shadows/shadowGenerator.d.ts",
  CascadedShadowGenerator: "Lights/Shadows/cascadedShadowGenerator.d.ts",
  DirectionalLight: "Lights/directionalLight.d.ts",
  ShadowLight: "Lights/shadowLight.d.ts",
  RenderTargetTexture: "Materials/Textures/renderTargetTexture.d.ts",
  InternalTexture: "Materials/Textures/internalTexture.d.ts",
  PBRMaterial: "Materials/PBR/pbrMaterial.d.ts",
  Constants: "Engines/constants.d.ts",
  ImageProcessingConfiguration: "Materials/imageProcessingConfiguration.d.ts",
  ColorCurves: "Materials/colorCurves.d.ts",
  DefaultRenderingPipeline: "PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.d.ts",
};
/** read dynamically at runtime with a fallback: reported, never a failure */
const optional = new Set(["ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL"]);

/**
 * Member names of a class, following Babylon 9's split files (`export * from "./x.pure"`) and
 * the `extends` chain (base classes resolved through the file's own imports).
 */
function collect(file, cls, seen = new Set()) {
  const names = new Set();
  const chain = [];
  const visit = (f, className) => {
    if (seen.has(f + "#" + className) || !existsSync(f)) return;
    seen.add(f + "#" + className);
    chain.push(f);
    const src = readFileSync(f, "utf8");
    const dir = dirname(f);
    // re-exports (pure split)
    for (const m of src.matchAll(/export \* from "(\.[^"]+)"/g)) visit(join(dir, `${m[1].replace(/\.js$/, "")}.d.ts`), className);
    // class body: from "class <Name>" to the next top-level "}"
    const start = src.search(new RegExp(`(?:declare |export )+(?:abstract )?class ${className}\\b`));
    if (start < 0) return;
    const body = src.slice(start, src.indexOf("\n}", start));
    for (const m of body.matchAll(/^\s+(?:static\s+)?(?:readonly\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*[(:<?=]/gm)) names.add(m[1]);
    const ext = /class \w+(?:<[^>]*>)?\s+extends\s+(\w+)/.exec(body);
    if (ext) {
      const base = ext[1];
      const imp = new RegExp(`import (?:type )?\\{[^}]*\\b${base}\\b[^}]*\\} from "(\\.[^"]+)"`).exec(src);
      if (imp) visit(join(dir, `${imp[1].replace(/\.js$/, "")}.d.ts`), base);
    }
  };
  visit(file, cls);
  return { names, chain };
}

/** APIs used by src/lab/shadowSystem.ts, sunLighting.ts and shadowLab.ts */
const used = {
  ShadowGenerator: ["bias", "normalBias", "filter", "filteringQuality", "usePercentageCloserFiltering", "useContactHardeningShadow", "contactHardeningLightSizeUVRatio", "getShadowMap", "addShadowCaster", "dispose", "QUALITY_LOW", "QUALITY_MEDIUM", "QUALITY_HIGH", "FILTER_NONE", "FILTER_PCF", "FILTER_PCSS", "mapSize", "transparencyShadow", "frustumEdgeFalloff"],
  CascadedShadowGenerator: ["numCascades", "lambda", "shadowMaxZ", "stabilizeCascades", "cascadeBlendPercentage", "depthClamp", "autoCalcDepthBounds", "splitFrustum", "IsSupported"],
  DirectionalLight: ["autoUpdateExtends", "autoCalcShadowZBounds", "shadowFrustumSize"],
  ShadowLight: ["direction", "shadowMinZ", "shadowMaxZ"],
  RenderTargetTexture: ["renderList", "onBeforeRenderObservable", "onAfterRenderObservable", "refreshRate"],
  InternalTexture: ["is2DArray", "depth", "format", "type", "source", "isReady"],
  PBRMaterial: ["PBRMATERIAL_ALPHATEST", "alphaCutOff", "useAlphaFromAlbedoTexture", "transparencyMode"],
  ImageProcessingConfiguration: ["toneMappingEnabled", "toneMappingType", "exposure", "contrast", "colorCurves", "colorCurvesEnabled", "vignetteEnabled", "vignetteWeight", "vignetteStretch", "vignetteCameraFov", "TONEMAPPING_STANDARD", "TONEMAPPING_ACES", "TONEMAPPING_KHR_PBR_NEUTRAL"],
  ColorCurves: ["globalHue", "globalDensity", "globalSaturation", "globalExposure", "highlightsHue", "highlightsDensity", "highlightsSaturation", "highlightsExposure", "midtonesHue", "midtonesDensity", "midtonesSaturation", "midtonesExposure", "shadowsHue", "shadowsDensity", "shadowsSaturation", "shadowsExposure"],
  DefaultRenderingPipeline: ["bloomEnabled", "bloomThreshold", "bloomWeight", "bloomKernel", "bloomScale", "fxaaEnabled", "imageProcessingEnabled", "dispose"],
  Constants: ["TEXTUREFORMAT_DEPTH16", "TEXTUREFORMAT_DEPTH24", "TEXTUREFORMAT_DEPTH32_FLOAT", "TEXTUREFORMAT_DEPTH24_STENCIL8", "TEXTUREFORMAT_RED", "TEXTUREFORMAT_RGBA", "TEXTURETYPE_FLOAT", "TEXTURETYPE_HALF_FLOAT", "TEXTURETYPE_UNSIGNED_BYTE"],
};

const lines = [`# Babylon.js ${version} — Shadow / Light API（自已安裝的型別定義讀取，非記憶）`, "", `來源：\`${root}/<file>.d.ts\`，產生於 ${new Date().toISOString()}（CI）。`, ""];
let missing = [];
const optMissing = [];
for (const [cls, rel] of Object.entries(files)) {
  const p = `${root}/${rel}`;
  if (!existsSync(p)) {
    missing.push(`${cls}: file ${rel} missing`);
    continue;
  }
  const src = readFileSync(p, "utf8");
  const { names, chain } = collect(p, cls);
  const need = used[cls] ?? [];
  // Members inherited through mixin bases (e.g. PBR material mixins) are not reachable by the
  // extends-chain walk: look for their declaration in the class's folder and the Material base.
  const where = {};
  for (const n of need.filter((x) => !names.has(x))) {
    const dirs = [dirname(p), `${root}/Materials`, `${root}/Lights`, root];
    const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".d.ts") ? [join(d, e.name)] : [])) : []);
    for (const d of dirs) {
      if (where[n]) break;
      for (const f of walk(d)) {
        const t = readFileSync(f, "utf8");
        // declaration-files contain no code, so "<name>:", "<name>?:", "<name>(" is a declaration
        if (new RegExp(`(?:^|[\\s{;,*/])["']?${n}["']?\\??\\s*[(:<]`, "m").test(t)) {
          where[n] = f.replace(root + "/", "");
          names.add(n);
          break;
        }
      }
    }
  }
  const miss = need.filter((n) => !names.has(n));
  missing.push(...miss.map((n) => `${cls}.${n}`).filter((x) => !optional.has(x)));
  optMissing.push(...miss.map((n) => `${cls}.${n}`).filter((x) => optional.has(x)));
  lines.push(`## ${cls}（${rel}${chain.length > 1 ? `；含 ${chain.slice(1).map((c) => c.replace(root + "/", "")).join("、")}` : ""}）`, "", `使用中 API：${need.map((n) => (names.has(n) ? `\`${n}\` ✓${where[n] ? `（宣告於 ${where[n]}）` : ""}` : `\`${n}\` ✗ 不存在`)).join("、")}`, "");
  if (cls === "Constants") {
    const vals = need.map((n) => {
      const m = new RegExp(`static readonly ${n} = (\\d+)`).exec(src) ?? new RegExp(`static readonly ${n}:\\s*(\\d+)`).exec(src);
      return `${n} = ${m ? m[1] : "?"}`;
    });
    lines.push("數值：" + vals.join("；"), "");
    continue;
  }
  // relevant doc comments for key members
  const interesting = [...names].filter((n) => /shadow|bias|filter|quality|cascade|lambda|stabil|contact|pcf|pcss|poisson|esm|blur|darkness|depth|frustum|split|transparen|soft|penumbra|extend|ortho|alpha/i.test(n));
  lines.push(`相關成員（${interesting.length}）：${interesting.sort().map((n) => `\`${n}\``).join(" ")}`, "");
}
// evidence for anything still missing: every raw occurrence in the package (first 3)
if (missing.length) {
  const all = [];
  const walkAll = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walkAll(join(d, e.name)) : e.name.endsWith(".d.ts") && all.push(join(d, e.name))));
  walkAll(root);
  for (const m of missing) {
    const n = m.split(".").pop();
    const hits = [];
    for (const f of all) {
      if (hits.length >= 3) break;
      const t = readFileSync(f, "utf8");
      const i = t.indexOf(n);
      if (i >= 0) hits.push(`${f.replace(root + "/", "")}: ${t.slice(Math.max(0, t.lastIndexOf("\n", i) + 1), t.indexOf("\n", i)).trim().slice(0, 160)}`);
    }
    lines.push(`- ${m} 原始出現位置：${hits.length ? hits.join(" ｜ ") : "無"}`);
  }
  lines.push("");
}
if (optMissing.length) lines.push(`選用 API（執行期偵測、有 fallback）不存在：${optMissing.join(", ")}`, "");
lines.push("## 結果", "", missing.length ? `**缺少：** ${missing.join(", ")}` : "所有使用中的 API 均存在於已安裝版本。", "");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, lines.join("\n"));
console.log(lines.slice(-3).join("\n"));
process.exit(missing.length ? 1 : 0);
