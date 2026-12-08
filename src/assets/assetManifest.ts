/** Asset manifest + license record types and validation. Source of truth: public/assets/manifest.json */

export type AssetSource = "tripo" | "licensed" | "procedural" | "claude-shader";
export type LicenseStatus = "not-required" | "pending" | "verified" | "rejected";
export type DeliveryStatus = "planned" | "requested" | "delivered" | "integrated";
export type ArtReview = "PENDING" | "PASS" | "PARTIAL" | "FAIL";

export interface LicenseRecord {
  sourceUrl: string;
  author: string;
  license: string;
  commercialUse: "allowed" | "restricted" | "forbidden" | "unknown";
  modification: "allowed" | "restricted" | "forbidden" | "unknown";
  attributionRequired: boolean;
  notes?: string;
}

export interface AssetEntry {
  id: string;
  name: string;
  purpose: string;
  /** "render" = a rendering feature (shader / technique) rather than a mesh asset */
  category: "character" | "weapon" | "building" | "environment" | "vegetation" | "terrain" | "texture" | "hdri" | "vfx" | "audio" | "animation" | "render";
  sizeMeters: string;
  forward: string;
  pivot: string;
  triangleBudget: number;
  textureResolution: string;
  materialCount: number;
  lod: string;
  collision: string;
  /** Measurable acceptance criteria (automated + iPhone visual). */
  acceptance: string;
  /** Extra per-asset performance budget notes (draw calls, particles, overdraw…). */
  perfBudget?: string;
  source: AssetSource;
  licenseStatus: LicenseStatus;
  delivery: DeliveryStatus;
  artReview: ArtReview;
  license?: LicenseRecord;
  file?: string;
  /** 1 = needed first */
  priority?: number;
  /** stage that first needs this asset, e.g. "Stage 1" */
  neededBy?: string;
  /** candidate source for licensed assets (not yet a verified license) */
  candidateSource?: string;
}

export interface Manifest {
  schemaVersion: 1;
  assets: AssetEntry[];
}

const ID_RE = /^[A-Z]{2,4}-[A-Z0-9]{2,4}-\d{3}$/;

/** Returns human-readable problems; empty array = valid. */
export function validateManifest(m: Manifest): string[] {
  const problems: string[] = [];
  if (m.schemaVersion !== 1) problems.push("schemaVersion must be 1");
  const seen = new Set<string>();
  for (const a of m.assets) {
    const tag = a.id || "(no id)";
    if (!ID_RE.test(a.id)) problems.push(`${tag}: id must match ${ID_RE}`);
    if (seen.has(a.id)) problems.push(`${tag}: duplicate id`);
    seen.add(a.id);
    const meshless = a.category === "texture" || a.category === "hdri" || a.category === "audio" || a.category === "render";
    if (meshless ? a.triangleBudget !== 0 : !(a.triangleBudget > 0)) problems.push(`${tag}: triangleBudget must be ${meshless ? "0 for non-mesh assets" : "> 0"}`);
    if (!(a.materialCount >= 1)) problems.push(`${tag}: materialCount must be >= 1`);
    if (a.priority !== undefined && !(Number.isInteger(a.priority) && a.priority > 0)) problems.push(`${tag}: priority must be a positive integer`);
    for (const k of ["name", "purpose", "sizeMeters", "forward", "pivot", "textureResolution", "lod", "collision", "acceptance", "neededBy"] as const) {
      if (!a[k] || !String(a[k]).trim()) problems.push(`${tag}: missing ${k}`);
    }
    if (a.source === "licensed") {
      if (a.licenseStatus === "not-required") problems.push(`${tag}: licensed asset cannot be license 'not-required'`);
      if (a.delivery === "integrated" && a.licenseStatus !== "verified") problems.push(`${tag}: cannot integrate an asset whose license is not verified`);
      if (a.licenseStatus === "verified") {
        const l = a.license;
        if (!l) problems.push(`${tag}: verified license needs a license record`);
        else {
          if (!l.sourceUrl || !l.author || !l.license) problems.push(`${tag}: license record needs sourceUrl, author, license`);
          if (l.commercialUse === "unknown" || l.modification === "unknown") problems.push(`${tag}: commercial/modification terms cannot be 'unknown' when verified`);
          if (l.commercialUse === "forbidden") problems.push(`${tag}: commercial use forbidden — not allowed in project`);
        }
      }
    }
    if (a.artReview === "PASS" && a.delivery !== "integrated") problems.push(`${tag}: art review PASS requires an integrated asset`);
  }
  return problems;
}
