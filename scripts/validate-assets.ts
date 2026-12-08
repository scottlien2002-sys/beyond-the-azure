/** Validates public/assets/manifest.json and regenerates docs/ASSET_MANIFEST.md tables. */
import { readFileSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { validateManifest, type Manifest } from "../src/assets/assetManifest.ts";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";

const manifest = JSON.parse(readFileSync("public/assets/manifest.json", "utf8")) as Manifest;
const problems = validateManifest(manifest);

const rows = [...manifest.assets].sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
const esc = (v: unknown) => String(v ?? "—").replaceAll("|", "\\|");
const header =
  "| 優先 | Asset ID | 名稱 | 用途 | 尺寸 | 朝向 | Pivot | 面數預算 | 貼圖 | 材質數 | LOD | 碰撞 | 效能預算 | 製作方式 | 授權狀態 | 交付 | 美術驗收 | 預定階段 | 驗收條件 |\n" +
  "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|";
const body = rows
  .map((a) =>
    [a.priority, a.id, a.name, a.purpose, a.sizeMeters, a.forward, a.pivot, a.triangleBudget || "N/A", a.textureResolution,
      a.materialCount, a.lod, a.collision, a.perfBudget, a.source, a.licenseStatus, a.delivery, a.artReview, a.neededBy, a.acceptance]
      .map(esc).join(" | "),
  )
  .map((r) => `| ${r} |`)
  .join("\n");

const BEGIN = "<!-- ASSET_TABLE:BEGIN -->";
const END = "<!-- ASSET_TABLE:END -->";
const docPath = "docs/ASSET_MANIFEST.md";
const doc = readFileSync(docPath, "utf8");
const i = doc.indexOf(BEGIN);
const j = doc.indexOf(END);
if (i >= 0 && j > i) {
  writeFileSync(docPath, doc.slice(0, i + BEGIN.length) + "\n" + header + "\n" + body + "\n" + doc.slice(j));
}

// ---- Stage 1.1 Rendering Lab external assets (licence / provenance) ----
const LAB = "public/assets/lab/lab-assets.json";
if (existsSync(LAB)) {
  const lab = JSON.parse(readFileSync(LAB, "utf8")) as LabManifest;
  const lp = validateLabManifest(lab);
  for (const x of lp) problems.push(`lab ${x}`);
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  const rowsLab = lab.assets.map((a) => {
    const files = [...a.files.filter((f) => f.committedPath).map((f) => `${f.role}: ${f.format} ${f.width ?? "?"}×${f.height ?? "?"} ${kb(f.bytes)} md5 ${f.md5.slice(0, 8)}`), ...a.derived.map((d) => `${d.role}: .env ${d.size}² ${kb(d.bytes)}`)].join("<br>");
    const gpu = a.kind === "texture"
      ? `${(a.files.reduce((t, f) => t + (f.gpuBytesEstimate ?? 0), 0) / 1048576).toFixed(1)} MB（RGBA8+mips）`
      : a.derived.map((d) => `${d.role} ${(d.gpuBytesEstimateRgba8 / 1048576).toFixed(1)}–${(d.gpuBytesEstimateRgba16f / 1048576).toFixed(1)} MB`).join("；");
    return `| ${a.labId} | [${a.name}](${a.sourceUrl}) | ${a.authors.map((x) => `${x.name}（${x.role}）`).join("、")} | ${a.license}（[條款](${a.licenseUrl})） | 允許 | 允許 | 不需要 | ${a.originalResolution} | ${a.gameResolution} | ${a.conversion} | ${files} | ${gpu} | ${a.fetchedAt.slice(0, 10)} |`;
  });
  const tbl = "| Lab ID | 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始解析度 | 遊戲使用解析度 | 轉檔方式 | 檔案 | GPU 記憶體估算 | 下載日 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n" + rowsLab.join("\n");
  const LB = "<!-- LAB_ASSETS:BEGIN -->";
  const LE = "<!-- LAB_ASSETS:END -->";
  const lp2 = "docs/ASSET_LICENSES.md";
  const ld = readFileSync(lp2, "utf8");
  const li = ld.indexOf(LB);
  const lj = ld.indexOf(LE);
  if (li >= 0 && lj > li) writeFileSync(lp2, ld.slice(0, li + LB.length) + "\n" + tbl + "\n" + ld.slice(lj));
  console.log(`lab assets: ${lab.assets.length}, problems: ${lp.length}`);
} else {
  console.log("lab assets: (not fetched yet)");
}

console.log(`assets: ${manifest.assets.length}, problems: ${problems.length}`);
for (const p of problems) console.error("  ✗ " + p);
process.exit(problems.length ? 1 : 0);
