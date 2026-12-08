/**
 * Build-time tool (run in headless Chromium by scripts/convert-env.ts, never deployed):
 * converts an equirectangular Radiance .hdr into Babylon .env files.
 *  - IBL: HDRCubeTexture(size, prefilterOnLoad=true) → specular-prefiltered mip chain + SH
 *  - background: HDRCubeTexture(size, prefilterOnLoad=false) → sharp LOD0 for the sky dome
 * EnvironmentTextureTools.CreateEnvTextureAsync stores faces as RGBD PNG.
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { EnvironmentTextureTools } from "@babylonjs/core/Misc/environmentTextureTools";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const engine = new Engine(canvas, false, { preserveDrawingBuffer: false });
const scene = new Scene(engine);

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function convert(url: string, size: number, prefilter: boolean): Promise<{ base64: string; bytes: number; ms: number; sh: number[] | null }> {
  const t0 = performance.now();
  const tex = new HDRCubeTexture(url, scene, size, false, true, false, prefilter);
  await new Promise<void>((resolve, reject) => {
    tex.onLoadObservable.addOnce(() => resolve());
    setTimeout(() => reject(new Error("HDRCubeTexture load timeout")), 120_000);
  });
  // prefiltering is asynchronous after load in some versions: wait until ready
  for (let i = 0; i < 600 && !tex.isReady(); i++) await new Promise((r) => setTimeout(r, 100));
  const buf = await EnvironmentTextureTools.CreateEnvTextureAsync(tex, { imageType: "image/png" });
  const sp = tex.sphericalPolynomial;
  const sh = sp ? [sp.x.x, sp.x.y, sp.x.z, sp.y.x, sp.y.y, sp.y.z, sp.z.x, sp.z.y, sp.z.z] : null;
  tex.dispose();
  return { base64: toBase64(buf), bytes: buf.byteLength, ms: performance.now() - t0, sh };
}

(window as unknown as { __convert: typeof convert; __ready: boolean; __babylon: string }).__convert = convert;
(window as unknown as { __ready: boolean }).__ready = true;
(window as unknown as { __babylon: string }).__babylon = Engine.Version;
