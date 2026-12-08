/**
 * HDR → Babylon .env conversion in headless Chromium (CI only).
 * Requires: .lab-cache/fetch-result.json, `vite build --config vite.tools.config.ts` (dist-tools/).
 * Writes public/assets/hdri/<id>_ibl_256.env, <id>_bg_512.env and .lab-cache/convert-result.json.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";

const fetchResult = JSON.parse(readFileSync(".lab-cache/fetch-result.json", "utf8"));
const hdri = fetchResult.assets.find((a: { kind: string }) => a.kind === "hdri");
if (!hdri) throw new Error("no hdri in fetch-result");
const src = hdri.files.find((f: { role: string }) => f.role === "hdr-source").cachePath as string;
copyFileSync(src, "dist-tools/input.hdr");

const server = spawn("npx", ["vite", "preview", "--config", "vite.tools.config.ts"], { stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => (log += String(d)));
server.stderr.on("data", (d) => (log += String(d)));
const BASE = "http://127.0.0.1:4180/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let code = 1;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(BASE);
  await page.waitForFunction(() => (window as any).__ready === true, null, { timeout: 60000 });
  const babylon = await page.evaluate(() => (window as any).__babylon);
  mkdirSync("public/assets/hdri", { recursive: true });
  const outputs: Record<string, unknown>[] = [];
  for (const job of [
    { name: "ibl", size: 256, prefilter: true },
    { name: "bg", size: 512, prefilter: false },
  ]) {
    const r = (await page.evaluate(([s, p]) => (window as any).__convert("input.hdr", s, p), [job.size, job.prefilter] as const)) as { base64: string; bytes: number; ms: number; sh: number[] | null };
    const path = `public/assets/hdri/${hdri.polyhavenId}_${job.name}_${job.size}.env`;
    writeFileSync(path, Buffer.from(r.base64, "base64"));
    outputs.push({ role: job.name, size: job.size, prefiltered: job.prefilter, path: path.replace(/^public\//, ""), bytes: r.bytes, convertMs: Math.round(r.ms), sphericalPolynomialXYZ: r.sh });
    console.log(`OK ${path} ${r.bytes} bytes in ${Math.round(r.ms)} ms`);
  }
  const result = { convertedAt: new Date().toISOString(), tool: `Babylon.js ${babylon} HDRCubeTexture → EnvironmentTextureTools.CreateEnvTextureAsync (PNG RGBD)`, browser: `Chromium ${browser.version()} (SwiftShader)`, source: src, outputs, errors };
  writeFileSync(".lab-cache/convert-result.json", JSON.stringify(result, null, 2));
  await browser.close();
  code = errors.length ? 1 : 0;
  if (errors.length) console.error(errors.join("\n"));
} catch (e) {
  console.error(String(e), log.slice(-1500));
} finally {
  server.kill();
  process.exit(code);
}
