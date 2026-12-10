/**
 * Rendering Lab external assets (Stage 1.1). These are TEST-LAB assets, separate from the 31
 * formal asset requirements in public/assets/manifest.json (they may later be promoted to a
 * formal asset via `candidateFor`). Source of truth: public/assets/lab/lab-assets.json,
 * generated in CI by scripts/build-lab-manifest.ts.
 */

export interface Ktx2Entry {
  /** served path, e.g. assets/textures/lab-ktx2/<id>/<id>_<role>_1k.ktx2 */
  path: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
  levels: number;
  /** KHR_DF_MODEL (166 = UASTC) */
  colorModel: number;
  /** KHR_DF_TRANSFER (1 = linear, 2 = sRGB) */
  transfer: number;
  /** 0 none, 2 zstd */
  supercompression: number;
  encoder: string;
  args: string;
  rationale: string;
}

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
  /** Stage 1.1-R1: KTX2 / Basis UASTC version of this map (original file is kept) */
  ktx2?: Ktx2Entry;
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
  /** physical size (m) of one texture repeat, from Poly Haven info.dimensions (Stage 1.4 ground assets) */
  realSizeM?: [number, number];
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

export interface VendorFile {
  key: string;
  path: string;
  sourceUrl: string;
  bytes: number;
  sha256: string;
}

export interface LabManifest {
  schemaVersion: 1;
  generatedAt: string;
  apiCredit: string;
  assets: LabAsset[];
  /** KTX2 encoder used in CI (Stage 1.1-R1) */
  ktx2Encoder?: { tool: string; version: string; releaseAsset: string; sha256: string; encodedAt: string };
  /** self-hosted Babylon KTX2 decoder resources (Stage 1.1-R1) */
  ktx2Decoder?: { babylonVersion: string; licence: string; licenceUrl: string; urlConfigKeys?: string[]; files: VendorFile[]; vendoredAt: string };
}

const REQUIRED_TEXTURE_ROLES = ["albedo", "normal", "orm"];

/** Returns problems; empty = complete license/provenance record. With requireKtx2, every texture map must have a valid KTX2 entry and the encoder/decoder records must be complete. */
export function validateLabManifest(m: LabManifest, opts: { requireKtx2?: boolean } = {}): string[] {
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
          if (opts.requireKtx2 || f.ktx2) {
            const k = f.ktx2;
            if (!k) p.push(`${t}/${r}: missing ktx2`);
            else {
              if (!/\.ktx2$/.test(k.path)) p.push(`${t}/${r}: ktx2 path`);
              if (!/^[0-9a-f]{64}$/.test(k.sha256)) p.push(`${t}/${r}: ktx2 sha256`);
              if (!(k.bytes > 0)) p.push(`${t}/${r}: ktx2 bytes`);
              if (k.width !== f.width || k.height !== f.height) p.push(`${t}/${r}: ktx2 size ${k.width}x${k.height} must equal original ${f.width}x${f.height}`);
              const full = Math.floor(Math.log2(Math.max(k.width, k.height))) + 1;
              if (k.levels !== full) p.push(`${t}/${r}: ktx2 mip levels ${k.levels} != ${full}`);
              if (k.colorModel !== 166) p.push(`${t}/${r}: ktx2 must be UASTC (166)`);
              if (k.transfer !== (r === "albedo" ? 2 : 1)) p.push(`${t}/${r}: ktx2 transfer must be ${r === "albedo" ? "sRGB(2)" : "linear(1)"}`);
              if (!k.encoder || !k.args || !k.rationale) p.push(`${t}/${r}: ktx2 encoder/args/rationale missing`);
            }
          }
        }
      }
    } else {
      if (!a.derived?.some((d) => d.role === "ibl" && d.prefiltered)) p.push(`${t}: missing prefiltered IBL .env`);
      if (!a.derived?.some((d) => d.role === "bg")) p.push(`${t}: missing background .env`);
      for (const d of a.derived ?? []) if (!(d.bytes > 0) || !(d.gpuBytesEstimateRgba8 > 0)) p.push(`${t}/${d.role}: bytes/gpu estimate missing`);
    }
  }
  if (opts.requireKtx2) {
    const e = m.ktx2Encoder;
    if (!e || !e.tool || !e.version || !/^[0-9a-f]{64}$/.test(e.sha256 ?? "")) p.push("ktx2Encoder record incomplete");
    const d = m.ktx2Decoder;
    if (!d || !d.babylonVersion || !d.licence || !d.files?.length) p.push("ktx2Decoder record incomplete");
    for (const f of d?.files ?? []) {
      if (!/^[0-9a-f]{64}$/.test(f.sha256) || !(f.bytes > 0) || !f.sourceUrl.startsWith("https://")) p.push(`ktx2Decoder file ${f.key} incomplete`);
      if (!f.path.startsWith("vendor/")) p.push(`ktx2Decoder file ${f.key} must be self-hosted under vendor/`);
    }
  }
  return p;
}
