/**
 * KTX2 runtime setup: points Babylon's KTX2 decoder at the self-hosted, version-pinned
 * resources under <BASE_URL>vendor/babylon-ktx2/<version>/ (no external CDN at runtime).
 * Worker scripts are loaded with importScripts, so absolute same-origin URLs are used.
 */
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import "@babylonjs/core/Materials/Textures/Loaders/ktxTextureLoader";
import type { LabManifest } from "../assets/labAssets.ts";

export interface Ktx2SetupInfo {
  configured: boolean;
  babylonVersion: string | null;
  keys: string[];
  base: string | null;
  error: string | null;
}

export function configureKtx2(manifest: LabManifest, baseUrl: string): Ktx2SetupInfo {
  const d = manifest.ktx2Decoder;
  if (!d || !d.files.length) return { configured: false, babylonVersion: null, keys: [], base: null, error: "lab-assets.json has no ktx2Decoder record" };
  const cfg = KhronosTextureContainer2.URLConfig as unknown as Record<string, string | null>;
  const keys: string[] = [];
  for (const f of d.files) {
    cfg[f.key] = new URL(`${baseUrl}${f.path}`, location.href).href;
    keys.push(f.key);
  }
  // UASTC without ASTC/BC7: prefer ETC2 (1 B/texel) over uncompressed RGBA (4 B/texel).
  KhronosTextureContainer2.DefaultDecoderOptions.useRGBAIfASTCBC7NotAvailableWhenUASTC = false;
  return { configured: true, babylonVersion: d.babylonVersion, keys, base: new URL(`${baseUrl}vendor/`, location.href).href, error: null };
}

/** Test hook: force uncompressed RGBA output (compatibility fallback path). */
export function setForceRGBA(on: boolean): void {
  KhronosTextureContainer2.DefaultDecoderOptions.forceRGBA = on;
}
