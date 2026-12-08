/**
 * Stage 1.2 — verifies, from the INSTALLED @babylonjs/core type definitions (9.38.1), every
 * shadow/light API the Shadow Lab uses, and dumps the relevant class members as evidence.
 * Exit 1 if any used API is missing. (The full TypeScript check is the second, stricter gate.)
 * Usage: node scripts/probe-shadow-api.mjs [out.md]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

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
};

/** APIs used by src/lab/shadowSystem.ts, sunLighting.ts and shadowLab.ts */
const used = {
  ShadowGenerator: ["bias", "normalBias", "filter", "filteringQuality", "usePercentageCloserFiltering", "useContactHardeningShadow", "contactHardeningLightSizeUVRatio", "getShadowMap", "addShadowCaster", "dispose", "QUALITY_LOW", "QUALITY_MEDIUM", "QUALITY_HIGH", "FILTER_NONE", "FILTER_PCF", "FILTER_PCSS", "mapSize", "transparencyShadow", "frustumEdgeFalloff"],
  CascadedShadowGenerator: ["numCascades", "lambda", "shadowMaxZ", "stabilizeCascades", "cascadeBlendPercentage", "depthClamp", "autoCalcDepthBounds", "splitFrustum", "IsSupported"],
  DirectionalLight: ["autoUpdateExtends", "autoCalcShadowZBounds", "shadowFrustumSize"],
  ShadowLight: ["direction", "shadowMinZ", "shadowMaxZ"],
  RenderTargetTexture: ["renderList", "onBeforeRenderObservable", "onAfterRenderObservable", "refreshRate"],
  InternalTexture: ["is2DArray", "depth", "format", "type", "source", "isReady"],
  PBRMaterial: ["PBRMATERIAL_ALPHATEST", "alphaCutOff", "useAlphaFromAlbedoTexture", "transparencyMode"],
  Constants: ["TEXTUREFORMAT_DEPTH16", "TEXTUREFORMAT_DEPTH24", "TEXTUREFORMAT_DEPTH32_FLOAT", "TEXTUREFORMAT_DEPTH24_STENCIL8", "TEXTUREFORMAT_RED", "TEXTUREFORMAT_RGBA", "TEXTURETYPE_FLOAT", "TEXTURETYPE_HALF_FLOAT", "TEXTURETYPE_UNSIGNED_BYTE"],
};

const lines = [`# Babylon.js ${version} — Shadow / Light API（自已安裝的型別定義讀取，非記憶）`, "", `來源：\`${root}/<file>.d.ts\`，產生於 ${new Date().toISOString()}（CI）。`, ""];
let missing = [];
for (const [cls, rel] of Object.entries(files)) {
  const p = `${root}/${rel}`;
  if (!existsSync(p)) {
    missing.push(`${cls}: file ${rel} missing`);
    continue;
  }
  const src = readFileSync(p, "utf8");
  // member names declared in the d.ts (properties, accessors, methods, statics)
  const names = new Set([...src.matchAll(/^\s+(?:static\s+)?(?:readonly\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*[(:<?=]/gm)].map((m) => m[1]));
  const need = used[cls] ?? [];
  const miss = need.filter((n) => !names.has(n));
  missing.push(...miss.map((n) => `${cls}.${n}`));
  lines.push(`## ${cls}（${rel}）`, "", `使用中 API：${need.map((n) => (names.has(n) ? `\`${n}\` ✓` : `\`${n}\` ✗ 不存在`)).join("、")}`, "");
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
lines.push("## 結果", "", missing.length ? `**缺少：** ${missing.join(", ")}` : "所有使用中的 API 均存在於已安裝版本。", "");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, lines.join("\n"));
console.log(lines.slice(-3).join("\n"));
process.exit(missing.length ? 1 : 0);
