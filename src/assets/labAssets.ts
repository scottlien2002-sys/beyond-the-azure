/**
 * Rendering Lab external assets (Stage 1.1). These are TEST-LAB assets, separate from the 31
 * formal asset requirements in public/assets/manifest.json (they may later be promoted to a
 * formal asset via `candidateFor`). Source of truth: public/assets/lab/lab-assets.json,
 * generated in CI by scripts/build-lab-manifest.ts.
 */

export interface LabFile {
  role: string;
  url: string;
  md5: string;
  bytes: number;
  format: string;
  resolution: string;
  colorSpace: string;
  committedPath: string | null;
  width?: number;
  height?: number;
  gpuBytesEstimate?: number;
}

export interface LabDerived {
  role: string;
  path: string;
  bytes: number;
  size: number;
  prefiltered: boolean;
  conversion: string;
  gpuBytesEstimateRgba8: number;
  gpuBytesEstimateRgba16f: number;
}

export interface LabAsset {
  labId: string;
  kind: "hdri" | "texture";
  name: string;
  polyhavenId: string;
  sourceUrl: string;
  apiInfoUrl: string;
  authors: { name: string; role: string }[];
  license: string;
  licenseUrl: string;
  commercialUse: "allowed";
  modification: "allowed";
  attributionRequired: boolean;
  originalResolution: string;
  gameResolution: string;
  conversion: string;
  use: string;
  candidateFor: string;
  files: LabFile[];
  derived: LabDerived[];
  fetchedAt: string;
}

export interface LabManifest {
  schemaVersion: 1;
  generatedAt: string;
  apiCredit: string;
  assets: LabAsset[];
}

const REQUIRED_TEXTURE_ROLES = ["albedo", "normal", "orm"];

/** Returns problems; empty = complete license/provenance record. */
export function validateLabManifest(m: LabManifest): string[] {
  const p: string[] = [];
  if (m.schemaVersion !== 1) p.push("schemaVersion must be 1");
  if (!m.assets?.length) p.push("no assets");
  for (const a of m.assets ?? []) {
    const t = a.labId || "(no id)";
    for (const k of ["name", "polyhavenId", "sourceUrl", "license", "licenseUrl", "originalResolution", "gameResolution", "conversion", "fetchedAt"] as const) {
      if (!a[k] || !String(a[k]).trim()) p.push(`${t}: missing ${k}`);
    }
    if (!/^https:\/\/polyhaven\.com\/a\/[a-z0-9_]+$/.test(a.sourceUrl ?? "")) p.push(`${t}: sourceUrl must be a polyhaven.com asset page`);
    if (!a.authors?.length || a.authors.some((x) => !x.name)) p.push(`${t}: authors missing`);
    if (a.license !== "CC0 1.0") p.push(`${t}: license must be CC0 1.0 (got ${a.license})`);
    if (a.commercialUse !== "allowed" || a.modification !== "allowed") p.push(`${t}: commercial/modification must be allowed`);
    for (const f of a.files ?? []) {
      if (!/^[0-9a-f]{32}$/.test(f.md5)) p.push(`${t}/${f.role}: md5 missing`);
      if (!(f.bytes > 0)) p.push(`${t}/${f.role}: bytes missing`);
      if (!f.url.startsWith("https://dl.polyhaven.org/")) p.push(`${t}/${f.role}: url must be dl.polyhaven.org`);
    }
    if (a.kind === "texture") {
      for (const r of REQUIRED_TEXTURE_ROLES) {
        const f = a.files.find((x) => x.role === r);
        if (!f) p.push(`${t}: missing ${r} map`);
        else {
          if (!f.committedPath) p.push(`${t}/${r}: not committed`);
          if (!(f.gpuBytesEstimate! > 0)) p.push(`${t}/${r}: gpu estimate missing`);
          const expect = r === "albedo" ? "sRGB" : "linear";
          if (f.colorSpace !== expect) p.push(`${t}/${r}: colorSpace must be ${expect}`);
        }
      }
    } else {
      if (!a.derived?.some((d) => d.role === "ibl" && d.prefiltered)) p.push(`${t}: missing prefiltered IBL .env`);
      if (!a.derived?.some((d) => d.role === "bg")) p.push(`${t}: missing background .env`);
      for (const d of a.derived ?? []) if (!(d.bytes > 0) || !(d.gpuBytesEstimateRgba8 > 0)) p.push(`${t}/${d.role}: bytes/gpu estimate missing`);
    }
  }
  return p;
}
