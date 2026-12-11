// Stage 2.4 — formal sky: Poly Haven "kloofendal_48d_partly_cloudy_puresky" (CC0) — the same
// location and sun as the Stage 1 test HDRI, but sky only (no ground, no suburban houses).
// Downloads the 2k HDR with MD5 check into .lab-cache/sky.hdr and writes provenance to
// .lab-cache/sky-fetch.json (merged into public/assets/sky/sky-assets.json after conversion).
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
const ID = process.env.SKY_ID ?? "kloofendal_48d_partly_cloudy_puresky";
const UA = { "User-Agent": "beyond-the-azure-asset-pipeline/1.0 (+https://github.com/scottlien2002-sys/beyond-the-azure)" };
const j = async (u) => (await fetch(u, { headers: UA })).json();
const info = await j(`https://api.polyhaven.com/info/${ID}`);
const files = await j(`https://api.polyhaven.com/files/${ID}`);
const f = files.hdri["2k"].hdr;
const buf = Buffer.from(await (await fetch(f.url, { headers: UA })).arrayBuffer());
const md5 = createHash("md5").update(buf).digest("hex");
if (md5 !== f.md5) throw new Error(`md5 mismatch ${md5} != ${f.md5}`);
mkdirSync(".lab-cache", { recursive: true });
writeFileSync(".lab-cache/sky.hdr", buf);
writeFileSync(".lab-cache/sky-fetch.json", JSON.stringify({ id: ID, name: info.name, authors: info.authors, sourceUrl: `https://polyhaven.com/a/${ID}`, downloadUrl: f.url, md5, bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex"), license: "CC0 1.0", licenseUrl: "https://polyhaven.com/license", commercialUse: true, modification: true, attributionRequired: false, fetchedAt: new Date().toISOString(), categories: info.categories, tags: info.tags }, null, 2));
console.log(`sky ${ID}: ${buf.length} bytes, md5 ok`);
