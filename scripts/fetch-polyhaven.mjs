// Downloads the Stage 1.1 Rendering Lab assets from Poly Haven's public API (CC0),
// verifies MD5, and records provenance. Runs in GitHub Actions (this repo's authoring
// environment has no outbound network). Never substitutes other files: if an asset or a
// required map is unavailable it tries the listed fallback ids, then fails loudly.
//
// Output:
//   public/assets/textures/lab/<phId>/<phId>_<map>_1k.<ext>   (committed)
//   .lab-cache/<hdriId>_2k.hdr                                (source for .env conversion, not committed)
//   reports/assets/polyhaven/<phId>.info.json                 (raw API info, committed)
//   .lab-cache/fetch-result.json                              (consumed by scripts/build-lab-manifest.ts)
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

const UA = "beyond-the-azure-asset-fetch/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)";
const API = "https://api.polyhaven.com";

const SPECS = [
  { labId: "LAB-HDR-001", kind: "hdri", ids: ["kloofendal_48d_partly_cloudy", "kloofendal_43d_clear"], use: "IBL + background sky", candidateFor: "HDR-SKY-001" },
  { labId: "LAB-TEX-ROCK", kind: "texture", ids: ["rock_face_03", "rock_wall_08"], use: "natural rock", candidateFor: "TEX-TER-003" },
  { labId: "LAB-TEX-WOOD", kind: "texture", ids: ["wood_planks", "raw_plank_wall"], use: "weathered wood", candidateFor: "BLD-BRG-001 / ENV-FNC-001 wood (reference)" },
  { labId: "LAB-TEX-MOSS", kind: "texture", ids: ["rock_wall_05", "mossy_brick"], use: "mossy stone", candidateFor: "TEX-MOS-001 / BLD-BRG-001 (reference)" },
];

// map role -> [API key candidates, preferred formats]
const TEX_MAPS = {
  albedo: { keys: ["Diffuse", "diff", "diffuse"], formats: ["jpg", "png"], colorSpace: "sRGB" },
  // JPG: Poly Haven 1k PNG normals are 16-bit (~5.8 MB each) but browsers decode images to
  // 8 bits per channel anyway, so PNG gives no GPU precision gain for the download cost.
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
  if (entry.md5 && md5 !== entry.md5) throw new Error(`MD5 mismatch for ${entry.url}: ${md5} != ${entry.md5}`);
  if (entry.size && buf.length !== entry.size) throw new Error(`size mismatch for ${entry.url}: ${buf.length} != ${entry.size}`);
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

mkdirSync(".lab-cache", { recursive: true });
mkdirSync("reports/assets/polyhaven", { recursive: true });
const result = { fetchedAt: new Date().toISOString(), userAgent: UA, assets: [] };

for (const spec of SPECS) {
  let done = false;
  const attempts = [];
  for (const id of spec.ids) {
    try {
      const info = await getJson(`${API}/info/${id}`);
      const files = await getJson(`${API}/files/${id}`);
      writeFileSync(`reports/assets/polyhaven/${id}.info.json`, JSON.stringify({ info, fileKeys: Object.keys(files) }, null, 2));
      const rec = {
        labId: spec.labId, kind: spec.kind, polyhavenId: id, use: spec.use, candidateFor: spec.candidateFor,
        name: info.name, authors: info.authors ?? {}, datePublished: info.date_published ?? null,
        sourceUrl: `https://polyhaven.com/a/${id}`, apiInfoUrl: `${API}/info/${id}`, maxResolution: info.max_resolution ?? null,
        dimensionsMm: info.dimensions ?? null, whitebalance: info.whitebalance ?? null, evs: info.evs_cap ?? null,
        files: [],
      };
      if (spec.kind === "hdri") {
        const e = files.hdri?.["2k"]?.hdr;
        if (!e) throw new Error(`no 2k .hdr for ${id} (keys: ${Object.keys(files.hdri ?? {}).join(",")})`);
        const { buf, md5 } = await download(e);
        writeFileSync(`.lab-cache/${id}_2k.hdr`, buf);
        rec.files.push({ role: "hdr-source", url: e.url, md5, bytes: buf.length, resolution: "2k", format: "hdr", colorSpace: "linear (Radiance RGBE)", committedPath: null, cachePath: `.lab-cache/${id}_2k.hdr` });
      } else {
        for (const [role, m] of Object.entries(TEX_MAPS)) {
          const p = pick(files, m.keys, "1k", m.formats);
          if (!p) throw new Error(`no 1k ${role} map for ${id} (keys: ${Object.keys(files).join(",")})`);
          const { buf, md5 } = await download(p.entry);
          const dir = `public/assets/textures/lab/${id}`;
          mkdirSync(dir, { recursive: true });
          const path = `${dir}/${id}_${role}_1k.${p.format}`;
          writeFileSync(path, buf);
          rec.files.push({ role, apiKey: p.key, url: p.entry.url, md5, bytes: buf.length, resolution: "1k", format: p.format, colorSpace: m.colorSpace, committedPath: path.replace(/^public\//, "") });
        }
      }
      result.assets.push(rec);
      console.log(`OK ${spec.labId} <- ${id}: ${rec.files.map((f) => `${f.role} ${f.bytes}B`).join(", ")}`);
      done = true;
      break;
    } catch (e) {
      attempts.push(`${id}: ${e.message}`);
      console.warn(`WARN ${spec.labId} ${id}: ${e.message}`);
    }
  }
  if (!done) {
    console.error(`FAILED ${spec.labId}: ${attempts.join(" | ")}`);
    process.exitCode = 1;
  }
}
writeFileSync(".lab-cache/fetch-result.json", JSON.stringify(result, null, 2));
if (!existsSync(".lab-cache/fetch-result.json")) process.exitCode = 1;
