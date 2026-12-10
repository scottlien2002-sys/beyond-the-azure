// Stage 1.4 — downloads the five formal ground materials from Poly Haven (CC0) and writes
// public/assets/ground/ground-assets.json (same schema as the lab manifest, so the existing
// validator, KTX2 encoder and texture cache apply unchanged). CI only (no network locally).
//
// Selection is deterministic and audited: each slot tries its preferred ids in order; a slot
// without a usable preferred id falls back to a tag search over the Poly Haven texture catalogue
// (highest download count first). Every candidate considered is written to
// reports/stage1-4/asset-selection.json. Preferred ids were re-chosen (Stage 1.4 R1) from measured
// thumbnail statistics and contact sheets (scripts/probe-polyhaven.py → reports/stage1-4/probe_*.png)
// against the concept art: green grass, dark forest soil, grey irregular flagstones, grey rock with
// green moss — the first selection (grass_path_2 / dirt_floor / rock_pitted_mossy /
// cobblestone_floor_001) rendered dry, orange, moss-less and (missing AO) black. Also written to
// reports/stage1-4/asset-selection.json. Run with: npx tsx scripts/fetch-ground.mjs
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { imageSize } from "../src/assets/imageSize.ts";
import { estimateTextureBytes } from "../src/rendering/gpuMemory.ts";
import { validateLabManifest } from "../src/assets/labAssets.ts";

const UA = "beyond-the-azure-asset-fetch/1.1 (+https://github.com/scottlien2002-sys/beyond-the-azure)";
const API = "https://api.polyhaven.com";

/** formal ground slots (ASSET_MANIFEST ids in candidateFor) */
const SLOTS = [
  { labId: "GRD-GRASS", use: "自然草地", candidateFor: "TEX-TER-001", prefer: ["leafy_grass", "forrest_ground_01", "grass_ground"], search: { all: ["grass"], none: ["dry", "dead", "path", "road", "brick", "tiles", "aerial", "rock"] } },
  { labId: "GRD-DIRT", use: "森林泥土", candidateFor: "TEX-TER-002", prefer: ["forest_ground_04", "brown_mud_leaves_01", "forest_ground_06"], search: { all: ["dirt"], none: ["dry", "road", "brick", "tiles"] } },
  { labId: "GRD-ROCK", use: "自然岩石", candidateFor: "TEX-TER-003", prefer: ["rock_face_03", "rock_wall_08"], search: { all: ["rock"], none: ["moss", "brick", "tiles"] } },
  { labId: "GRD-MOSS", use: "青苔石材", candidateFor: "TEX-MOS-001", prefer: ["mossy_rock", "concrete_moss", "lichen_rock"], search: { all: ["moss"], none: ["brick", "tiles", "wood"] } },
  { labId: "GRD-PATH", use: "古老石板道路", candidateFor: "TEX-PTH-001", prefer: ["grey_stone_path", "grassy_cobblestone", "mossy_cobblestone"], search: { all: ["cobblestone"], none: ["wall", "brick"] } },
];

const TEX_MAPS = {
  albedo: { keys: ["Diffuse", "diff", "diffuse"], formats: ["jpg", "png"], colorSpace: "sRGB" },
  normal: { keys: ["nor_gl", "Normal_GL", "normal_gl"], formats: ["jpg", "png"], colorSpace: "linear" },
  orm: { keys: ["arm", "ARM"], formats: ["jpg", "png"], colorSpace: "linear" },
};

async function getJson(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

async function download(entry) {
  const r = await fetch(entry.url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${entry.url} -> HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const md5 = createHash("md5").update(buf).digest("hex");
  if (entry.md5 && md5 !== entry.md5) throw new Error(`MD5 mismatch ${entry.url}`);
  if (entry.size && buf.length !== entry.size) throw new Error(`size mismatch ${entry.url}`);
  return { buf, md5 };
}

function pick(files, keys, res, formats) {
  for (const k of keys) {
    const byRes = files[k]?.[res];
    if (!byRes) continue;
    for (const f of formats) if (byRes[f]?.url) return { key: k, format: f, entry: byRes[f] };
  }
  return null;
}

mkdirSync("reports/stage1-4", { recursive: true });
mkdirSync("reports/assets/polyhaven", { recursive: true });
const catalogue = await getJson(`${API}/assets?t=textures`);
const audit = { fetchedAt: new Date().toISOString(), catalogueSize: Object.keys(catalogue).length, slots: [] };
const assets = [];
let failed = false;

for (const slot of SLOTS) {
  const tags = (id) => [...(catalogue[id]?.tags ?? []), ...(catalogue[id]?.categories ?? []), id].map((t) => String(t).toLowerCase());
  const searched = Object.keys(catalogue)
    .filter((id) => slot.search.all.every((t) => tags(id).some((x) => x.includes(t))) && !slot.search.none.some((t) => tags(id).some((x) => x.includes(t))))
    .sort((a, b) => (catalogue[b].download_count ?? 0) - (catalogue[a].download_count ?? 0))
    .slice(0, 6);
  const order = [...slot.prefer.filter((id) => catalogue[id]), ...searched.filter((id) => !slot.prefer.includes(id))];
  const tried = [];
  let rec = null;
  for (const id of order) {
    try {
      const info = await getJson(`${API}/info/${id}`);
      const files = await getJson(`${API}/files/${id}`);
      writeFileSync(`reports/assets/polyhaven/${id}.info.json`, JSON.stringify({ info, fileKeys: Object.keys(files) }, null, 2));
      if (!info.dimensions) throw new Error("no physical dimensions (needed for real-world UV scale)");
      const out = [];
      for (const [role, m] of Object.entries(TEX_MAPS)) {
        const p = pick(files, m.keys, "1k", m.formats);
        if (!p) throw new Error(`no 1k ${role}`);
        const { buf, md5 } = await download(p.entry);
        const dir = `public/assets/textures/ground/${id}`;
        mkdirSync(dir, { recursive: true });
        const path = `${dir}/${id}_${role}_1k.${p.format}`;
        writeFileSync(path, buf);
        const sz = imageSize(new Uint8Array(buf));
        out.push({ role, apiKey: p.key, url: p.entry.url, md5, bytes: buf.length, resolution: "1k", format: p.format, colorSpace: m.colorSpace, committedPath: path.replace(/^public\//, ""), width: sz?.width, height: sz?.height, gpuBytesEstimate: sz ? estimateTextureBytes({ width: sz.width, height: sz.height }) : 0 });
      }
      const authors = Object.entries(info.authors ?? {}).map(([name, role]) => ({ name, role }));
      rec = {
        labId: slot.labId, kind: "texture", name: info.name, polyhavenId: id, sourceUrl: `https://polyhaven.com/a/${id}`, apiInfoUrl: `${API}/info/${id}`,
        authors, license: "CC0 1.0", licenseUrl: "https://polyhaven.com/license", commercialUse: "allowed", modification: "allowed", attributionRequired: false,
        use: slot.use, candidateFor: slot.candidateFor, fetchedAt: audit.fetchedAt,
        originalResolution: `最高 ${info.max_resolution ? info.max_resolution.join("×") : "?"}（Poly Haven 原始）`,
        gameResolution: `1k：${out.map((f) => `${f.role} ${f.width}×${f.height}`).join("、")}`,
        conversion: "KTX2 / Basis UASTC（scripts/encode-ktx2.mjs，與 Stage 1.1-R1 相同設定）",
        /** physical size in metres of one texture repeat: [width, height] from Poly Haven info.dimensions (mm) */
        realSizeM: [info.dimensions[0] / 1000, info.dimensions[1] / 1000],
        files: out,
        derived: [],
      };
      tried.push({ id, ok: true });
      break;
    } catch (e) {
      tried.push({ id, ok: false, error: String(e.message ?? e) });
    }
  }
  audit.slots.push({ slot: slot.labId, use: slot.use, preferred: slot.prefer, searched, tried, chosen: rec?.polyhavenId ?? null });
  if (rec) {
    assets.push(rec);
    console.log(`OK ${slot.labId} ${slot.use} <- ${rec.polyhavenId} (${rec.realSizeM.join("×")} m)`);
  } else {
    console.error(`FAILED ${slot.labId}: ${tried.map((t) => `${t.id}: ${t.error}`).join(" | ")}`);
    failed = true;
  }
}

writeFileSync("reports/stage1-4/asset-selection.json", JSON.stringify(audit, null, 2));
const manifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), apiCredit: "Asset data via the Poly Haven public API (api.polyhaven.com) — Powered by Poly Haven. Assets are CC0.", assets };
// KTX2 decoder record is shared with the lab manifest (same self-hosted files)
const lab = JSON.parse(readFileSync("public/assets/lab/lab-assets.json", "utf8"));
if (lab.ktx2Decoder) manifest.ktx2Decoder = lab.ktx2Decoder;
const problems = validateLabManifest(manifest);
mkdirSync("public/assets/ground", { recursive: true });
writeFileSync("public/assets/ground/ground-assets.json", JSON.stringify(manifest, null, 2));
console.log(`ground assets: ${assets.length}/5, problems: ${problems.length}`);
for (const p of problems) console.error("  ✗ " + p);
process.exit(failed || problems.length || assets.length !== 5 ? 1 : 0);
