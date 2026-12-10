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
  const requireKtx2 = process.env.REQUIRE_KTX2 === "1" || lab.assets.some((a) => a.files.some((f) => f.ktx2));
  const lp = validateLabManifest(lab, { requireKtx2 });
  for (const x of lp) problems.push(`lab ${x}`);
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  const rowsLab = lab.assets.map((a) => {
    const files = [...a.files.filter((f) => f.committedPath).map((f) => `${f.role}: ${f.format} ${f.width ?? "?"}×${f.height ?? "?"} ${kb(f.bytes)} md5 ${f.md5.slice(0, 8)}${f.ktx2 ? `；KTX2 ${f.ktx2.width}×${f.ktx2.height} ${f.ktx2.levels} mips ${kb(f.ktx2.bytes)} sha256 ${f.ktx2.sha256.slice(0, 8)}` : ""}`), ...a.derived.map((d) => `${d.role}: .env ${d.size}² ${kb(d.bytes)}`)].join("<br>");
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
  let ldOut = li >= 0 && lj > li ? ld.slice(0, li + LB.length) + "\n" + tbl + "\n" + ld.slice(lj) : ld;
  // KTX2 tool chain provenance (encoder used at build time, decoder self-hosted at runtime)
  const KB = "<!-- KTX2_TOOLCHAIN:BEGIN -->";
  const KE = "<!-- KTX2_TOOLCHAIN:END -->";
  const enc = lab.ktx2Encoder;
  const dec = lab.ktx2Decoder;
  const ktbl = [
    "| 元件 | 版本 | 授權 | 用途 | 來源 | 檔案（SHA-256 前 12 碼） |",
    "|---|---|---|---|---|---|",
    enc ? `| ${enc.tool}（KTX-Software 編碼器，僅建置時使用，不隨遊戲發佈） | ${enc.version} | Apache-2.0（[條款](https://github.com/KhronosGroup/KTX-Software/blob/main/LICENSE.md)） | 9 張 PBR 貼圖 → KTX2 Basis UASTC | GitHub release asset ${enc.releaseAsset} | ${enc.sha256.slice(0, 12)} |` : "| KTX-Software toktx | 尚未編碼 | — | — | — | — |",
    dec ? `| Babylon.js KTX2 decoder + transcoders（自架，隨遊戲發佈） | ${dec.babylonVersion} | ${dec.licence}（[條款](${dec.licenceUrl})） | 執行期 KTX2 解碼、UASTC→ASTC/BC7/ETC2/RGBA 轉碼 | ${dec.files.map((f) => f.sourceUrl).join("<br>")} | ${dec.files.map((f) => `${f.path.split("/").pop()} ${f.sha256.slice(0, 12)}`).join("<br>")} |` : "| Babylon.js KTX2 decoder | 尚未自架 | — | — | — | — |",
  ].join("\n");
  const block = `${KB}\n${ktbl}\n${KE}`;
  const ki = ldOut.indexOf(KB);
  const kj = ldOut.indexOf(KE);
  ldOut = ki >= 0 && kj > ki ? ldOut.slice(0, ki) + block + ldOut.slice(kj + KE.length) : `${ldOut.trimEnd()}\n\n## Stage 1.1-R1 KTX2 工具鏈\n\n${block}\n`;
  writeFileSync(lp2, ldOut);
  console.log(`lab assets: ${lab.assets.length}, requireKtx2: ${requireKtx2}, problems: ${lp.length}`);
} else {
  console.log("lab assets: (not fetched yet)");
}

// ---- Stage 1.4 formal ground materials (licence / provenance / real-world size) ----
const GROUND = "public/assets/ground/ground-assets.json";
if (existsSync(GROUND)) {
  const g = JSON.parse(readFileSync(GROUND, "utf8")) as LabManifest & { assets: (LabManifest["assets"][number] & { realSizeM?: [number, number]; slotUse?: string })[] };
  const gp = validateLabManifest(g, { requireKtx2: g.assets.some((a) => a.files.some((f) => f.ktx2)) });
  for (const x of gp) problems.push(`ground ${x}`);
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  const rowsG = g.assets.map((a) => {
    const files = a.files.map((f) => `${f.role}: ${f.format} ${f.width ?? "?"}×${f.height ?? "?"} ${kb(f.bytes)} md5 ${f.md5.slice(0, 8)}${f.ktx2 ? `；KTX2 ${f.ktx2.levels} mips ${kb(f.ktx2.bytes)} sha256 ${f.ktx2.sha256.slice(0, 8)}` : ""}`).join("<br>");
    return `| ${a.labId} | [${a.name}](${a.sourceUrl}) | ${a.authors.map((x) => `${x.name}（${x.role}）`).join("、")} | ${a.license}（[條款](${a.licenseUrl})） | 允許 | 允許 | 不需要 | ${a.realSizeM ? `${a.realSizeM[0].toFixed(2)}×${a.realSizeM[1].toFixed(2)} m` : "—"} | ${a.originalResolution} | ${a.gameResolution} | ${files} | ${a.fetchedAt.slice(0, 10)} |`;
  });
  const tbl = "| ID | 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 真實尺寸 | 原始解析度 | 遊戲使用解析度 | 檔案 | 下載日 |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n" + rowsG.join("\n");
  const GB = "<!-- GROUND_ASSETS:BEGIN -->";
  const GE = "<!-- GROUND_ASSETS:END -->";
  const lp3 = "docs/ASSET_LICENSES.md";
  const d = readFileSync(lp3, "utf8");
  const block = `${GB}\n${tbl}\n${GE}`;
  const gi = d.indexOf(GB);
  const gj = d.indexOf(GE);
  writeFileSync(
    lp3,
    gi >= 0 && gj > gi
      ? d.slice(0, gi) + block + d.slice(gj + GE.length)
      : `${d.trimEnd()}\n\n## 6. Stage 1.4 正式地表材質（自動產生）\n\n來源：\`public/assets/ground/ground-assets.json\`（CI 透過 Poly Haven 公開 API 下載、MD5 驗證、KTX2 UASTC 編碼；選擇過程存於 \`reports/stage1-4/asset-selection.json\`）。Stage 1.6 自然環境展示共用同一組貼圖。全部 CC0：可商用、可修改、不需署名。\n\n${block}\n`,
  );
  console.log(`ground assets: ${g.assets.length}, problems: ${gp.length}`);
}

console.log(`assets: ${manifest.assets.length}, problems: ${problems.length}`);
for (const p of problems) console.error("  ✗ " + p);
process.exit(problems.length ? 1 : 0);
