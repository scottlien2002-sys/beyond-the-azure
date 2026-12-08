// Self-hosts Babylon.js KTX2 decoder resources (UMD decoder + WASM transcoders) for the pinned
// engine version, so the game never depends on an external CDN at runtime.
//  1. jsDecoderModule: default URL from the installed @babylonjs/core URLConfig, fetched from the
//     version-pinned CDN path (https://cdn.babylonjs.com/v<version>/...) when available.
//  2. Transcoder / zstd URLs: any non-null URLConfig defaults + the default URLs embedded in the
//     decoder module itself, mapped to URLConfig keys by file name.
// Writes public/vendor/babylon-ktx2/<version>/... and records SHA-256 + source in lab-assets.json.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

const ver = JSON.parse(readFileSync("node_modules/@babylonjs/core/package.json", "utf8")).version;
const coreSrc = readFileSync("node_modules/@babylonjs/core/Misc/khronosTextureContainer2.js", "utf8");
// the static declaration `URLConfig = { ... }` (not the later uses inside methods)
const decl = /URLConfig\s*=\s*\{/.exec(coreSrc);
if (!decl) {
  console.error("URLConfig declaration not found");
  process.exit(1);
}
const block = coreSrc.slice(decl.index, coreSrc.indexOf("}", decl.index) + 1);
console.log(block);
const CDN = "https://cdn.babylonjs.com/";
const coreDefaults = Object.fromEntries(
  [...block.matchAll(/(\w+)\s*:\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g)].map((m) => {
    const v = m[2] ?? m[3] ?? m[4];
    return [m[1], /^https?:/.test(v) ? v : new URL(v.replace(/^\.?\//, ""), CDN).href];
  }),
);
const keysInConfig = [...block.matchAll(/(\w+)\s*:/g)].map((m) => m[1]);
console.log(`Babylon ${ver} URLConfig keys: ${keysInConfig.join(", ")}`);
console.log("non-null defaults:", coreDefaults);
if (!coreDefaults.jsDecoderModule) {
  console.error("could not read jsDecoderModule default:\n" + block.slice(0, 1500));
  process.exit(1);
}

const KEY_BY_FILE = [
  [/uastc_astc\.wasm$/, "wasmUASTCToASTC"],
  [/uastc_bc7\.wasm$/, "wasmUASTCToBC7"],
  [/uastc_rgba8_unorm(_v2)?\.wasm$/, "wasmUASTCToRGBA_UNORM"],
  [/uastc_rgba8_srgb(_v2)?\.wasm$/, "wasmUASTCToRGBA_SRGB"],
  [/uastc_r8_unorm\.wasm$/, "wasmUASTCToR8_UNORM"],
  [/uastc_rg8_unorm\.wasm$/, "wasmUASTCToRG8_UNORM"],
  [/msc_basis_transcoder\.js$/, "jsMSCTranscoder"],
  [/msc_basis_transcoder\.wasm$/, "wasmMSCTranscoder"],
  [/zstddec\.wasm$/, "wasmZSTDDecoder"],
];

async function get(urls) {
  for (const u of urls) {
    const r = await fetch(u);
    if (r.ok) return { u, buf: Buffer.from(await r.arrayBuffer()) };
    console.warn(`  ${u} -> HTTP ${r.status}`);
  }
  return null;
}

const outBase = `public/vendor/babylon-ktx2/${ver}`;
const files = [];
function save(key, defaultUrl, got) {
  const rel = new URL(defaultUrl).pathname.replace(/^\//, "");
  const path = `${outBase}/${rel}`;
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, got.buf);
  files.push({ key, path: path.replace(/^public\//, ""), sourceUrl: got.u, bytes: got.buf.length, sha256: createHash("sha256").update(got.buf).digest("hex") });
  console.log(`OK ${key} <- ${got.u} (${got.buf.length} B)`);
}

const decUrl = coreDefaults.jsDecoderModule;
const dec = await get([decUrl.replace("https://cdn.babylonjs.com/", `https://cdn.babylonjs.com/v${ver}/`), decUrl]);
if (!dec) process.exit(1);
save("jsDecoderModule", decUrl, dec);

const embedded = [...new Set([...dec.buf.toString("utf8").matchAll(/https:\/\/cdn\.babylonjs\.com\/[A-Za-z0-9_./-]+\.(?:wasm|js)/g)].map((m) => m[0]))];
const wanted = new Map();
for (const [k, u] of Object.entries(coreDefaults)) if (k !== "jsDecoderModule") wanted.set(k, u);
for (const u of embedded) {
  const hit = KEY_BY_FILE.find(([re]) => re.test(u));
  if (hit && !wanted.has(hit[1])) wanted.set(hit[1], u);
}
console.log("transcoder URLs:", Object.fromEntries(wanted));
for (const [k, u] of wanted) {
  const got = await get([u]);
  if (!got) {
    console.error(`FAILED ${k}`);
    process.exit(1);
  }
  save(k, u, got);
}
const missing = ["wasmUASTCToASTC", "wasmUASTCToBC7", "wasmZSTDDecoder"].filter((k) => !files.some((f) => f.key === k));
if (missing.length) {
  console.error(`required transcoders not found: ${missing.join(", ")}`);
  process.exit(1);
}

const LAB = "public/assets/lab/lab-assets.json";
const lab = JSON.parse(readFileSync(LAB, "utf8"));
lab.ktx2Decoder = {
  babylonVersion: ver,
  licence: "Apache-2.0 (Babylon.js, incl. KTX2 decoder and Basis Universal transcoders); zstddec: BSD-3-Clause (Zstandard)",
  licenceUrl: "https://github.com/BabylonJS/Babylon.js/blob/master/license.md",
  urlConfigKeys: keysInConfig,
  files,
  vendoredAt: new Date().toISOString(),
};
writeFileSync(LAB, JSON.stringify(lab, null, 2));
