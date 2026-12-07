/** Validates public/assets/manifest.json and regenerates docs/ASSET_MANIFEST.md tables. */
import { readFileSync, writeFileSync } from "node:fs";
import { validateManifest, type Manifest } from "../src/assets/assetManifest.ts";

const manifest = JSON.parse(readFileSync("public/assets/manifest.json", "utf8")) as Manifest;
const problems = validateManifest(manifest);

const rows = [...manifest.assets].sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
const esc = (v: unknown) => String(v ?? "—").replaceAll("|", "\\|");
const header =
  "| 優先 | Asset ID | 名稱 | 用途 | 尺寸 | 朝向 | Pivot | 面數預算 | 貼圖 | 材質數 | LOD | 碰撞 | 製作方式 | 授權狀態 | 交付 | 美術驗收 | 首次需要 |\n" +
  "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|";
const body = rows
  .map((a) =>
    [a.priority, a.id, a.name, a.purpose, a.sizeMeters, a.forward, a.pivot, a.triangleBudget || "N/A", a.textureResolution,
      a.materialCount, a.lod, a.collision, a.source, a.licenseStatus, a.delivery, a.artReview, a.neededBy]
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

console.log(`assets: ${manifest.assets.length}, problems: ${problems.length}`);
for (const p of problems) console.error("  ✗ " + p);
process.exit(problems.length ? 1 : 0);
