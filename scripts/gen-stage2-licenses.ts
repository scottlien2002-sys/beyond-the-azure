/**
 * Stage 2 — writes the asset licence / provenance tables for the Emerald Forest into
 * docs/ASSET_LICENSES.md (between STAGE2_ASSETS markers) from the generated manifests:
 * public/assets/forest/forest-assets.json, public/assets/forest/rocks.json (if present),
 * public/assets/sky/sky-assets.json and public/assets/world/emerald-world.json.
 * Also validates them (licence CC0, commercial use, modification, hashes present) and exits 1 on a gap.
 * Usage: tsx scripts/gen-stage2-licenses.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const KB = (b: number) => `${Math.round(b / 1024)} KB`;
const problems: string[] = [];
const L: string[] = [];

const fa = J("public/assets/forest/forest-assets.json");
L.push("### 葉片卡、草卡與樹皮（ambientCG，CC0 1.0）", "");
L.push("| 來源 ID | 用途 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始檔 | 原始 SHA-256 |", "|---|---|---|---|---|---|---|---|---|");
for (const [id, s] of Object.entries<any>(fa.sources)) {
  if (s.license !== "CC0 1.0" || !s.commercialUse || !s.modification || !s.zipSha256) problems.push(`forest source ${id}`);
  const use = id.startsWith("Bark") ? "樹皮" : id.startsWith("Foliage") ? "草卡" : "葉片卡";
  L.push(`| [${id}](${s.source}) | ${use} | ${s.author} | ${s.license}（[條款](${s.licenseUrl})） | 允許 | 允許 | 不需要 | ${s.download.split("=").pop()} ${KB(s.zipBytes)} | ${s.zipSha256.slice(0, 16)}… |`);
}
L.push("", "| 衍生資產 | 解析度 | KTX2 | 備註 |", "|---|---|---|---|");
for (const c of fa.cards) L.push(`| 卡片 ${c.name} | ${c.size.join("×")} | albedo ${KB(c.files.albedo.ktx2Bytes)}（${c.files.albedo.levels} mips）、normal ${KB(c.files.normal.ktx2Bytes)} | alpha cutoff ${c.cutoff}、覆蓋率 ${(c.alphaCoverage * 100).toFixed(0)}%；由單片葉掃描合成（腳本 fetch-foliage.py，固定 seed） |`);
for (const b of fa.bark) L.push(`| 樹皮 ${b.id} | 1024×1024 | ${Object.entries<any>(b.files).map(([k, f]) => `${k} ${KB(f.ktx2Bytes)}`).join("、")} | 平鋪 |`);

if (existsSync("public/assets/forest/rocks.json")) {
  const R = J("public/assets/forest/rocks.json");
  L.push("", "### 岩石與樹樁（Poly Haven 掃描，CC0 1.0）", "");
  L.push("| 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始三角形 | 拆件 | LOD0／1／2 三角形（每件） | 貼圖 | 原始 glTF |", "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const a of R.assets) {
    if (a.licence !== "CC0 1.0" || !a.commercialUse || !a.modification || !Object.keys(a.originalFilesSha256 ?? {}).length) problems.push(`rock ${a.id}`);
    const lods = a.pieces.map((p: any) => p.lods.map((l: any) => l.triangles).join("/")).join("；");
    L.push(`| [${a.name}](${a.source}) | ${a.authors.join("、")} | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | ${a.originalTriangles.toLocaleString()} | ${a.pieces.length} | ${lods} | ${a.textureResolution}：${Object.entries<any>(a.textures).map(([k, t]) => `${k} ${KB(t.bytes)}`).join("、")} | ${Object.entries<any>(a.originalFilesSha256).map(([f, h]) => `${f} ${String(h).slice(0, 12)}`).join("<br>")} |`);
  }
} else {
  L.push("", "### 岩石與樹樁", "", "PENDING：`public/assets/forest/rocks.json` 尚未產生（CI fetch-rocks.py）。");
}

if (existsSync("public/assets/structures/structures.json")) {
  const St = J("public/assets/structures/structures.json");
  L.push("", "### Stage 3 建築材質（Poly Haven 貼圖，CC0 1.0）", "");
  L.push("| 用途 | 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 實際尺寸 | KTX2 | 原始檔 SHA-256 |", "|---|---|---|---|---|---|---|---|---|---|");
  const ROLE: Record<string, string> = { stone: "石橋砌石", rubble: "水車屋石基／水渠牆", wood: "木構件／欄杆／水車／圍籬", plaster: "水車屋灰泥牆", roof: "石板瓦屋頂" };
  for (const [role, a] of Object.entries<any>(St.materials)) {
    if (a.licence !== "CC0 1.0" || !a.commercialUse || !a.modification || !Object.keys(a.files ?? {}).length) problems.push(`structure ${role}`);
    L.push(`| ${ROLE[role] ?? role} | [${a.name}](${a.source}) | ${a.authors.join("、")} | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | ${a.sizeM} m | ${["albedo", "normal", "orm"].filter((k) => a[k]).map((k) => `${k} ${KB(a[k].bytes)}`).join("、")} | ${Object.entries<any>(a.files).map(([k, f]) => `${k} ${String(f.sha256).slice(0, 12)}`).join("<br>")} |`);
  }
} else {
  L.push("", "### Stage 3 建築材質", "", "PENDING：`public/assets/structures/structures.json` 尚未產生（CI fetch-structures.py）；建築以頂點色呈現。");
}
L.push("", "### Stage 3 原創幾何與程序資產", "");
L.push("石橋（bridgeGeom）、水車屋與水車（millGeom）、遠景城堡／岩壁／大瀑布（castleGeom）、繩欄／旗幟／光束／岸石（propsGeom）、溪流水面與水材質（emeraldWater／waterMaterial）、旗幟紋章（八角星，原創 DynamicTexture）、羊齒與野花卡（fetch-foliage.py 以 ambientCG CC0 葉片合成／手繪程序花瓣）全部為本專案程式原創，無外部授權限制；未購買素材、未使用 Tripo。");

const sky = J("public/assets/sky/sky-assets.json");
const s = sky.sky;
if (s.license !== "CC0 1.0" || !s.sha256) problems.push("sky");
L.push("", "### 正式天空（Poly Haven，CC0 1.0）", "");
L.push("| 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始檔 | 衍生 |", "|---|---|---|---|---|---|---|---|");
L.push(`| [${s.name}](${s.sourceUrl}) | ${Object.entries<any>(s.authors).map(([n, r]) => `${n}（${r}）`).join("、")} | CC0 1.0（[條款](${s.licenseUrl})） | 允許 | 允許 | 不需要 | 2k HDR ${KB(s.bytes)} md5 ${s.md5.slice(0, 8)}、sha256 ${s.sha256.slice(0, 12)} | ${sky.derived.map((d: any) => `${d.role} ${d.size} ${KB(d.bytes)}`).join("、")} |`);

const w = J("public/assets/world/emerald-world.json");
L.push("", "### 世界資料（原創，程序生成）", "");
L.push(`地形高度、材質權重、植被分佈與遠景地形全部由本專案程式以固定 Seed ${w.seed} 生成（terrain hash ${w.terrainHash}），無外部授權限制。樹木枝幹為程序幾何，非外部模型。`);

const md = readFileSync("docs/ASSET_LICENSES.md", "utf8");
const block = `<!-- STAGE2_ASSETS:BEGIN -->\n${L.join("\n")}\n<!-- STAGE2_ASSETS:END -->`;
const next = md.includes("<!-- STAGE2_ASSETS:BEGIN -->")
  ? md.replace(/<!-- STAGE2_ASSETS:BEGIN -->[\s\S]*<!-- STAGE2_ASSETS:END -->/, block)
  : `${md.trimEnd()}\n\n## 7. Stage 2 翡翠森林資產（自動產生）\n\n全部 CC0：可商用、可修改、不需署名；未購買任何素材、未使用 Tripo。\n\n${block}\n`;
writeFileSync("docs/ASSET_LICENSES.md", next);
console.log(problems.length ? `licence gaps: ${problems.join(", ")}` : "stage 2 licences complete");
process.exit(problems.length ? 1 : 0);
