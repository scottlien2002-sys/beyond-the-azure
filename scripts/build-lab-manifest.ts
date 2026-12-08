/** Merges .lab-cache/fetch-result.json + convert-result.json into public/assets/lab/lab-assets.json. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { imageSize } from "../src/assets/imageSize.ts";
import { estimateTextureBytes } from "../src/rendering/gpuMemory.ts";
import { validateLabManifest, type LabAsset, type LabManifest } from "../src/assets/labAssets.ts";

const fr = JSON.parse(readFileSync(".lab-cache/fetch-result.json", "utf8"));
const cr = JSON.parse(readFileSync(".lab-cache/convert-result.json", "utf8"));

const assets: LabAsset[] = fr.assets.map((a: any): LabAsset => {
  const authors = Object.entries(a.authors as Record<string, string>).map(([name, role]) => ({ name, role }));
  const base = {
    labId: a.labId, kind: a.kind, name: a.name, polyhavenId: a.polyhavenId, sourceUrl: a.sourceUrl, apiInfoUrl: a.apiInfoUrl,
    authors, license: "CC0 1.0", licenseUrl: "https://polyhaven.com/license", commercialUse: "allowed" as const, modification: "allowed" as const,
    attributionRequired: false, use: a.use, candidateFor: a.candidateFor, fetchedAt: fr.fetchedAt,
  };
  if (a.kind === "hdri") {
    const max = a.maxResolution ? `${a.maxResolution[0]}×${a.maxResolution[1]}` : "unknown";
    return {
      ...base,
      originalResolution: `最高 ${max}（Poly Haven 原始）；下載 2k .hdr（2048×1024 equirect，Radiance RGBE）`,
      gameResolution: "IBL：cube 256/面（預過濾 mip 鏈 + 球諧）；背景：cube 512/面",
      conversion: cr.tool + "；" + cr.browser,
      files: a.files.map((f: any) => ({ ...f })),
      derived: cr.outputs.map((o: any) => ({
        role: o.role, path: o.path, bytes: o.bytes, size: o.size, prefiltered: o.prefiltered,
        conversion: `${o.prefiltered ? "HDRCubeTexture prefilterOnLoad" : "HDRCubeTexture (no prefilter, box mips)"} → .env PNG RGBD, ${o.convertMs} ms`,
        gpuBytesEstimateRgba8: estimateTextureBytes({ width: o.size, height: o.size, cube: true, format: "rgba8" }),
        gpuBytesEstimateRgba16f: estimateTextureBytes({ width: o.size, height: o.size, cube: true, format: "rgba16f" }),
      })),
    };
  }
  const files = a.files.map((f: any) => {
    const sz = imageSize(new Uint8Array(readFileSync(`public/${f.committedPath}`)));
    return { ...f, width: sz?.width, height: sz?.height, gpuBytesEstimate: sz ? estimateTextureBytes({ width: sz.width, height: sz.height }) : 0 };
  });
  const dims = files.map((f: any) => `${f.role} ${f.width}×${f.height}`).join("、");
  return {
    ...base,
    originalResolution: `最高 ${a.maxResolution ? `${a.maxResolution[0]}×${a.maxResolution[1]}` : "8k"}（Poly Haven 原始）`,
    gameResolution: `1k：${dims}`,
    conversion: "未轉檔（直接使用 Poly Haven 1k JPG/PNG；KTX2/ASTC 留待後續階段）",
    files,
    derived: [],
  };
});

const manifest: LabManifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  apiCredit: "Asset data via the Poly Haven public API (api.polyhaven.com) — Powered by Poly Haven. Assets are CC0.",
  assets,
};
const problems = validateLabManifest(manifest);
mkdirSync("public/assets/lab", { recursive: true });
writeFileSync("public/assets/lab/lab-assets.json", JSON.stringify(manifest, null, 2));
console.log(`lab assets: ${assets.length}, problems: ${problems.length}`);
for (const p of problems) console.error("  ✗ " + p);
process.exit(problems.length ? 1 : 0);
