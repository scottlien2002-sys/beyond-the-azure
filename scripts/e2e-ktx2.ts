/**
 * Stage 1.1-R1 — KTX2 / Basis UASTC texture tests + original-vs-KTX2 comparison renders.
 * Runs the production build under /beyond-the-azure/ in headless Chromium (SwiftShader software GPU).
 *
 * Evidence class: [瀏覽器模擬測試] — NOT an iPhone result and NOT an art acceptance.
 * SwiftShader's compressed-format support is a CI capability; the format it selects proves the
 * capability-selection logic and the decode/transcode/upload path, never the iPhone ASTC result.
 *
 * Usage: tsx scripts/e2e-ktx2.ts [outJson] [outDir]   (requires GITHUB_PAGES=true vite build)
 */
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";
import { estimateBytes, expectedUastcTarget, mipLevelsFull, identifyFormat } from "../src/rendering/textureFormats.ts";
import { parseKtx2, DF_TRANSFER } from "../src/assets/ktx2Header.ts";

const out = process.argv[2] ?? "reports/stage1-1-r1-ktx2-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-1-r1";
const rawDir = `${outDir}/raw`;
const cmpDir = `${outDir}/compare`;
const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = (b: number) => b / 1048576;

type Kind = "browser-sim" | "capability-logic" | "file-check";
type Check = { id: string; name: string; kind: Kind; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (id: string, name: string, pass: boolean, detail = "", kind: Kind = "browser-sim") => {
  checks.push({ id, name, kind, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id} [${kind}] ${name}${detail ? "  — " + detail : ""}`);
};
const guard = async (id: string, name: string, fn: () => Promise<void>, kind: Kind = "browser-sim") => {
  try {
    await fn();
  } catch (e) {
    check(id, name, false, `exception: ${String(e).slice(0, 400)}`, kind);
  }
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const ev = <T = any>(page: Page, fn: string): Promise<T> => page.evaluate(fn) as Promise<T>;
const snap = (page: Page) => ev(page, "window.__BTA__.snapshot()");
const lab = (page: Page, call: string) => ev(page, `window.__BTA__.lab.${call}`);

async function frames(page: Page, n: number): Promise<void> {
  const f0 = (await snap(page)).perf.totalFrames;
  for (let i = 0; i < 300; i++) {
    if ((await snap(page)).perf.totalFrames >= f0 + n) return;
    await sleep(50);
  }
  throw new Error(`timeout waiting ${n} frames`);
}

async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const ok = await ev(page, "window.__BTA__.test.health().sceneReady && window.__BTA__.test.health().materialsReady && !window.__BTA__.lab.switching?.()");
    if (ok) break;
    await sleep(100);
  }
  await frames(page, 4);
}

async function hideUi(page: Page, hide: boolean): Promise<void> {
  await page.evaluate((h) => {
    for (const id of ["debugOverlay", "labPanel", "hudToast"]) {
      const el = document.getElementById(id);
      if (el) el.style.visibility = h ? "hidden" : "";
    }
  }, hide);
}

async function shot(page: Page, file?: string): Promise<Buffer> {
  await hideUi(page, true);
  await frames(page, 3);
  const buf = await page.screenshot({ type: "png" });
  await hideUi(page, false);
  if (file) writeFileSync(file, buf);
  return buf;
}

type Rect = [number, number, number, number];
type Stats = { psnr: number; meanAbs: number; maxChannelMeanDiff: number; meanA: number[]; meanB: number[]; hpCorr: number; hfA: number; hfB: number };

/** Region statistics comparing two renders: PSNR, mean |Δ|, per-channel mean shift, high-pass correlation, detail energy. */
async function compare(page: Page, a: Buffer, b: Buffer, rect: Rect): Promise<Stats> {
  return page.evaluate(async ([xa, xb, r]) => {
    const load = async (b64: string) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const [x0, y0, x1, y1] = r as number[];
      const W = Math.floor((x1! - x0!) * c.width), H = Math.floor((y1! - y0!) * c.height);
      return { d: g.getImageData(Math.floor(x0! * c.width), Math.floor(y0! * c.height), W, H).data, W, H };
    };
    const A = await load(xa as string);
    const B = await load(xb as string);
    const { W, H } = A;
    const n = W * H;
    let se = 0, abs = 0;
    const mA: number[] = [0, 0, 0], mB: number[] = [0, 0, 0];
    const LA = new Float64Array(n), LB = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        const va = A.d[i * 4 + c]!, vb = B.d[i * 4 + c]!;
        se += (va - vb) ** 2;
        abs += Math.abs(va - vb);
        mA[c] = mA[c]! + va;
        mB[c] = mB[c]! + vb;
      }
      LA[i] = 0.2126 * A.d[i * 4]! + 0.7152 * A.d[i * 4 + 1]! + 0.0722 * A.d[i * 4 + 2]!;
      LB[i] = 0.2126 * B.d[i * 4]! + 0.7152 * B.d[i * 4 + 1]! + 0.0722 * B.d[i * 4 + 2]!;
    }
    const mse = se / (n * 3);
    for (let c = 0; c < 3; c++) {
      mA[c] = mA[c]! / n;
      mB[c] = mB[c]! / n;
    }
    // high-pass = luminance − 7×7 box mean (integral image)
    const hp = (L: Float64Array) => {
      const I = new Float64Array((W + 1) * (H + 1));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) I[(y + 1) * (W + 1) + x + 1] = L[y * W + x]! + I[y * (W + 1) + x + 1]! + I[(y + 1) * (W + 1) + x]! - I[y * (W + 1) + x]!;
      const o = new Float64Array(n);
      const R = 3;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1);
        const s = I[y1 * (W + 1) + x1]! - I[y0 * (W + 1) + x1]! - I[y1 * (W + 1) + x0]! + I[y0 * (W + 1) + x0]!;
        o[y * W + x] = L[y * W + x]! - s / ((x1 - x0) * (y1 - y0));
      }
      return o;
    };
    const ha = hp(LA), hb = hp(LB);
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < n; i++) {
      sab += ha[i]! * hb[i]!;
      saa += ha[i]! * ha[i]!;
      sbb += hb[i]! * hb[i]!;
    }
    const hf = (L: Float64Array) => {
      let e = 0, k = 0;
      for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        e += Math.abs(L[y * W + x + 1]! - L[y * W + x]!) + Math.abs(L[(y + 1) * W + x]! - L[y * W + x]!);
        k++;
      }
      return k ? e / k : 0;
    };
    return {
      psnr: mse > 0 ? 10 * Math.log10((255 * 255) / mse) : 99,
      meanAbs: abs / (n * 3),
      maxChannelMeanDiff: Math.max(...mA.map((v, c) => Math.abs(v - mB[c]!))),
      meanA: mA,
      meanB: mB,
      hpCorr: saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0,
      hfA: hf(LA),
      hfB: hf(LB),
    };
  }, [a.toString("base64"), b.toString("base64"), rect] as const);
}

/** Side-by-side sheet: A original | B KTX2 | |A−B|×4, cropped to rect, with captions. */
async function sheet(page: Page, a: Buffer, b: Buffer, rect: Rect, title: string, stats: Stats): Promise<Buffer> {
  const b64 = await page.evaluate(async ([xa, xb, r, t, s]) => {
    const load = async (x: string) => {
      const img = new Image();
      img.src = "data:image/png;base64," + x;
      await img.decode();
      return img;
    };
    const A = await load(xa as string);
    const B = await load(xb as string);
    const [x0, y0, x1, y1] = r as number[];
    const sx = Math.floor(x0! * A.width), sy = Math.floor(y0! * A.height);
    const sw = Math.floor((x1! - x0!) * A.width), sh = Math.floor((y1! - y0!) * A.height);
    const scale = Math.min(1, 620 / sw);
    const w = Math.round(sw * scale), h = Math.round(sh * scale);
    const top = 54;
    const c = document.createElement("canvas");
    c.width = w * 3 + 40;
    c.height = h + top + 10;
    const g = c.getContext("2d")!;
    g.fillStyle = "#101418";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(A, sx, sy, sw, sh, 10, top, w, h);
    g.drawImage(B, sx, sy, sw, sh, 20 + w, top, w, h);
    // diff ×4
    const t1 = document.createElement("canvas");
    t1.width = sw;
    t1.height = sh;
    const g1 = t1.getContext("2d")!;
    g1.drawImage(A, sx, sy, sw, sh, 0, 0, sw, sh);
    const da = g1.getImageData(0, 0, sw, sh);
    g1.drawImage(B, sx, sy, sw, sh, 0, 0, sw, sh);
    const db = g1.getImageData(0, 0, sw, sh);
    for (let i = 0; i < da.data.length; i += 4) {
      for (let k = 0; k < 3; k++) da.data[i + k] = Math.min(255, Math.abs(da.data[i + k]! - db.data[i + k]!) * 4);
      da.data[i + 3] = 255;
    }
    g1.putImageData(da, 0, 0);
    g.drawImage(t1, 0, 0, sw, sh, 30 + 2 * w, top, w, h);
    g.fillStyle = "#e8eef4";
    g.font = "bold 15px sans-serif";
    g.fillText(t as string, 10, 20);
    g.font = "13px sans-serif";
    const st = s as { psnr: number; meanAbs: number; hpCorr: number; hfA: number; hfB: number };
    g.fillText(`A 原始 JPG`, 10, 44);
    g.fillText(`B KTX2 (UASTC→實際格式見報告)`, 20 + w, 44);
    g.fillText(`|A−B| ×4   PSNR ${st.psnr.toFixed(1)} dB  mean|Δ| ${st.meanAbs.toFixed(2)}  細節相關 ${st.hpCorr.toFixed(3)}  細節能量 ${st.hfA.toFixed(2)}→${st.hfB.toFixed(2)}`, 30 + 2 * w, 44);
    return c.toDataURL("image/png").split(",")[1]!;
  }, [a.toString("base64"), b.toString("base64"), rect, title, stats] as const);
  return Buffer.from(b64, "base64");
}

async function setMode(page: Page, mode: "ktx2" | "original"): Promise<{ ms: number; peakBytes: number }> {
  const r = await ev<{ ms: number; peakBytes: number }>(page, `window.__BTA__.lab.setTextureMode(${JSON.stringify(mode)})`);
  await settle(page);
  return r;
}

const server = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_PAGES: "true" } });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += String(d)));
server.stderr.on("data", (d) => (serverLog += String(d)));

let exitCode = 1;
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 — headless Chromium + SwiftShader software GPU. NOT iPhone, NOT art acceptance. ASTC device result pending iPhone.",
  base: BASE,
  viewport: "1280x720 @1x",
};
const comparisons: Record<string, unknown>[] = [];
try {
  for (const d of [outDir, rawDir, cmpDir]) mkdirSync(d, { recursive: true });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up */
    }
    await sleep(500);
  }
  const manifest = JSON.parse(readFileSync("public/assets/lab/lab-assets.json", "utf8")) as LabManifest;
  const maps = manifest.assets.filter((a) => a.kind === "texture").flatMap((a) => a.files.map((f) => ({ asset: a.labId, ...f })));

  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  result.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await context.addInitScript({ content: "window.__name = (f) => f;" });
  // Self-hosting proof: any request to the Babylon CDN is aborted and recorded.
  const cdnRequests: string[] = [];
  await context.route(/cdn\.babylonjs\.com|unpkg\.com|jsdelivr\.net/, (route) => {
    cdnRequests.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const responses: { status: number; url: string; bytes: number | null }[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  context.on("response", (r) => responses.push({ status: r.status(), url: r.url(), bytes: Number(r.headers()["content-length"] ?? NaN) || null }));
  context.on("requestfailed", (r) => responses.push({ status: 0, url: r.url(), bytes: null }));

  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.ready === true || (window as any).__BTA__?.bootError, null, { timeout: 60000 });
  for (let i = 0; i < 900; i++) {
    if ((await lab(page, "ready()")) || (await lab(page, "error()"))) break;
    await sleep(100);
  }
  const labErr = await lab(page, "error()");
  if (labErr) throw new Error(`lab error: ${labErr}`);
  await lab(page, "zone('natural')");
  await settle(page);
  for (let i = 0; i < 600; i++) {
    const recs = await lab(page, "ktxRecords()");
    if (recs.length === 9 && recs.every((r: any) => r.loaded)) break;
    await sleep(100);
  }

  const caps = await lab(page, "caps()");
  result.caps = caps;
  const setup = await lab(page, "ktx2Setup()");
  result.ktx2Setup = setup;
  const recs0 = await lab(page, "ktxRecords()");
  result.recordsInitial = recs0;
  const state0 = await lab(page, "state()");
  result.initialState = state0;

  // ---------- K01 KTX2 load ----------
  await guard("K01", "KTX2 載入（9 張 PBR 貼圖皆由 .ktx2 載入，無後備、無失敗）", async () => {
    const ktxResp = responses.filter((r) => /\.ktx2(\?|$)/.test(r.url));
    const m = await lab(page, "metrics()");
    const ok = state0.textureMode === "ktx2" && recs0.length === 9 && recs0.every((r: any) => r.container === "KTX2" && r.loaded && !r.usedFallback && !r.error) && ktxResp.length >= 9 && ktxResp.every((r) => r.status === 200) && m.cache.failures === 0 && m.cache.fallbacks === 0;
    check("K01", "KTX2 載入（9 張 PBR 貼圖皆由 .ktx2 載入，無後備、無失敗）", ok,
      `mode=${state0.textureMode}; records ${recs0.length}: ${recs0.map((r: any) => `${r.url.split("/").pop()} ${r.container} ${r.gpuFormat}`).join(", ")}; .ktx2 responses ${ktxResp.map((r) => r.status).join("/")}; failures ${m.cache.failures} fallbacks ${m.cache.fallbacks}`);
  });

  // ---------- K02 decoder + wasm ----------
  await guard("K02", "KTX2 Decoder、WASM 與 Worker 正常（自架版本固定，不經 CDN）", async () => {
    const vendor = responses.filter((r) => r.url.includes("/vendor/"));
    const js = vendor.filter((r) => /ktx2Decoder.*\.js(\?|$)/i.test(r.url));
    const wasm = vendor.filter((r) => /\.wasm(\?|$)/.test(r.url));
    const ok = setup?.configured === true && setup.babylonVersion === "9.38.1" && js.length >= 1 && wasm.length >= 1 && vendor.every((r) => r.status === 200) && cdnRequests.length === 0 && recs0.every((r: any) => r.compressed || r.gpuFamily === "RGBA8");
    check("K02", "KTX2 Decoder、WASM 與 Worker 正常（自架版本固定，不經 CDN）", ok,
      `configured=${setup?.configured} babylon=${setup?.babylonVersion} keys=${setup?.keys?.join(",")}; decoder js ${js.map((r) => `${r.status} ${r.url.split("/").pop()}`).join(", ") || "none"}; wasm ${wasm.map((r) => `${r.status} ${r.url.split("/").pop()}`).join(", ") || "none"}; CDN requests ${cdnRequests.length}`);
    result.vendorRequests = vendor;
  });

  // ---------- K03 Pages sub-path ----------
  await guard("K03", "GitHub Pages 子路徑（/beyond-the-azure/）下 KTX2 與解碼器資源路徑正確", async () => {
    const rel = responses.filter((r) => /\.(ktx2|wasm)(\?|$)/.test(r.url) || r.url.includes("/vendor/"));
    const bad = rel.filter((r) => r.status !== 200 || !r.url.startsWith(BASE));
    const ok = rel.length >= 11 && bad.length === 0 && typeof setup?.base === "string" && setup.base.startsWith(`${BASE}vendor/`);
    check("K03", "GitHub Pages 子路徑（/beyond-the-azure/）下 KTX2 與解碼器資源路徑正確", ok, `${rel.length} requests; base=${setup?.base}; bad=${bad.map((r) => `${r.status} ${r.url}`).join(" | ") || 0}`);
  });

  // ---------- K04 ASTC capability selection ----------
  await guard("K04", "ASTC 能力選擇（依 GPU 能力選 ASTC > BC7 > ETC2 > RGBA；顯示實際上傳格式）", async () => {
    const expected = expectedUastcTarget(caps, { useRGBAIfASTCBC7NotAvailableWhenUASTC: false });
    const fams = [...new Set(recs0.map((r: any) => r.gpuFamily))];
    const ok = fams.length === 1 && fams[0] === expected;
    check("K04", "ASTC 能力選擇（依 GPU 能力選 ASTC > BC7 > ETC2 > RGBA；顯示實際上傳格式）", ok,
      `CI GPU caps ${JSON.stringify(caps)} → 預期 ${expected}；實際上傳 ${recs0.map((r: any) => `${r.gpuFormat}(0x${(r.rawFormat ?? 0).toString(16)})`).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).join(", ")}。此為能力選擇邏輯（SwiftShader），iPhone ASTC 實機結果待驗收`, "capability-logic");
  });

  // ---------- K05 fallbacks ----------
  await guard("K05", "ETC2 及其他後備格式（隱藏 ASTC/BC7 → ETC2；全隱藏 → RGBA；強制 RGBA；檔案失敗 → 原始圖）", async () => {
    const parts: string[] = [];
    let ok = true;
    const scen: [string, string[], boolean, string][] = [];
    if (caps.astc && caps.bptc) scen.push(["隱藏 ASTC", ["astc"], false, "BC7"]);
    if (caps.etc2) scen.push(["隱藏 ASTC+BC7", ["astc", "bptc"], false, "ETC2"]);
    scen.push(["隱藏全部壓縮格式", ["astc", "bptc", "etc2", "s3tc", "etc1"], false, "RGBA8"]);
    scen.push(["forceRGBA", [], true, "RGBA8"]);
    for (const [label, hide, force, want] of scen) {
      const recs = await ev<any[]>(page, `window.__BTA__.lab.reloadWithCaps(${JSON.stringify(hide)}, ${force})`);
      await settle(page);
      const fam = [...new Set(recs.map((r) => r.gpuFamily))];
      const good = recs.length === 9 && fam.length === 1 && fam[0] === want && recs.every((r) => r.container === "KTX2" && !r.usedFallback);
      ok &&= good;
      parts.push(`${label} → ${fam.join("/")}（${recs[0]?.gpuFormat}）${good ? "✓" : "✗ 期望 " + want}`);
    }
    const after = await lab(page, "ktxRecords()");
    const restored = [...new Set(after.map((r: any) => r.gpuFamily))];
    ok &&= restored.length === 1 && restored[0] === expectedUastcTarget(caps, {});
    parts.push(`還原 → ${restored.join("/")}`);
    const f = await lab(page, "ktx2FailureTest()");
    const fbOk = !!f.record && f.record.usedFallback && f.record.container === "JPG" && f.record.loaded && f.failuresDelta === 1 && f.fallbacksDelta === 1 && f.released;
    ok &&= fbOk;
    parts.push(`缺檔 .ktx2 → 後備 ${f.record?.container} loaded=${f.record?.loaded} 失敗+${f.failuresDelta} 後備+${f.fallbacksDelta} 已釋放=${f.released}${fbOk ? " ✓" : " ✗"}`);
    check("K05", "ETC2 及其他後備格式（隱藏 ASTC/BC7 → ETC2；全隱藏 → RGBA；強制 RGBA；檔案失敗 → 原始圖）", ok, parts.join("；") + "（能力選擇邏輯；非實機）", "capability-logic");
    result.fallbackScenarios = parts;
  });

  // ---------- comparison renders (A original then B KTX2, identical camera/settings) ----------
  const views: { id: string; title: string; cam: string; rect: Rect; zone: string }[] = [
    { id: "rock", title: "自然岩石 rock_face_03 近拍", zone: "natural", cam: "lookAt(-8.4, 0.75, -0.2, 2.6, -Math.PI/2 + 0.2, 1.3)", rect: [0.15, 0.08, 0.85, 0.92] },
    { id: "wood", title: "風化木材 wood_planks 近拍（木紋）", zone: "natural", cam: "lookAt(-6, 0.75, -0.2, 2.6, -Math.PI/2 + 0.2, 1.3)", rect: [0.15, 0.08, 0.85, 0.92] },
    { id: "moss", title: "青苔石材 rock_wall_05 近拍（青苔色）— 暫時測試材質", zone: "natural", cam: "lookAt(-3.6, 0.75, -0.2, 2.6, -Math.PI/2 + 0.2, 1.3)", rect: [0.15, 0.08, 0.85, 0.92] },
    { id: "normal", title: "Normal 細節近拍（均勻底色＋岩石法線，強度 1.0）", zone: "normal", cam: "lookAt(6.8, 0.75, 0, 1.9, -Math.PI/2, 1.35)", rect: [0.25, 0.1, 0.75, 0.9] },
    { id: "roughness", title: "粗糙度反射（掠射角，太陽高光）", zone: "natural", cam: "lookAt(-6, 0.6, 0, 3.2, -Math.PI/2 - 0.7, 1.5)", rect: [0.1, 0.1, 0.9, 0.9] },
    { id: "ao", title: "AO 暗部細節（立方體與平面陰影側）", zone: "natural", cam: "lookAt(-6, 0.7, 0.6, 3.6, -Math.PI/2 + 0.9, 1.25)", rect: [0.1, 0.1, 0.9, 0.9] },
    { id: "far", title: "遠距 Mipmap（鏡頭 40 m）", zone: "natural", cam: "lookAt(-6, 0.9, 0, 40, -Math.PI/2, 1.25)", rect: [0.38, 0.4, 0.62, 0.6] },
    { id: "lab", title: "完整 Rendering Lab", zone: "overview", cam: "", rect: [0, 0, 1, 1] },
  ];
  const A: Record<string, Buffer> = {};
  const Bs: Record<string, Buffer> = {};
  const capture = async (mode: "A" | "B", store: Record<string, Buffer>) => {
    for (const v of views) {
      await lab(page, `zone('${v.zone}')`);
      if (v.cam) await lab(page, v.cam);
      await settle(page);
      await sleep(250);
      store[v.id] = await shot(page, `${rawDir}/${v.id}_${mode === "A" ? "A_original" : "B_ktx2"}.png`);
    }
  };
  await lab(page, "preset('mid')");
  await lab(page, "normal(1)");
  await setMode(page, "original");
  const stateA = await lab(page, "state()");
  const envA = await lab(page, "envState()");
  await capture("A", A);
  await setMode(page, "ktx2");
  const stateB = await lab(page, "state()");
  const recsB = await lab(page, "ktxRecords()");
  // the B renders are only valid evidence if they were really drawn with KTX2 textures
  const bIsKtx2 = stateB.textureMode === "ktx2" && recsB.length === 9 && recsB.every((r: any) => r.container === "KTX2" && r.loaded && !r.usedFallback);
  result.bRendersUseKtx2 = bIsKtx2;
  const envB = await lab(page, "envState()");
  await capture("B", Bs);
  const sameSettings = JSON.stringify({ ...stateA, textureMode: 0, zone: 0 }) === JSON.stringify({ ...stateB, textureMode: 0, zone: 0 }) && JSON.stringify(envA) === JSON.stringify(envB);
  const stats: Record<string, Stats> = {};
  for (const v of views) {
    const s = await compare(page, A[v.id]!, Bs[v.id]!, v.rect);
    stats[v.id] = s;
    const img = await sheet(page, A[v.id]!, Bs[v.id]!, v.rect, v.title, s);
    writeFileSync(`${cmpDir}/${v.id}_compare.png`, img);
    comparisons.push({ id: v.id, title: v.title, rect: v.rect, ...s, raw: [`raw/${v.id}_A_original.png`, `raw/${v.id}_B_ktx2.png`], sheet: `compare/${v.id}_compare.png` });
  }
  result.comparisonSettings = { sameSettings, stateA, stateB, envA, envB, preset: "C（mid，IBL 1.0）", normalLevel: 1 };
  const fmt = (s: Stats) => `PSNR ${s.psnr.toFixed(1)} dB, 色偏 ${s.maxChannelMeanDiff.toFixed(2)}, 細節相關 ${s.hpCorr.toFixed(3)}, 細節能量 ${s.hfA.toFixed(2)}→${s.hfB.toFixed(2)}`;

  // ---------- K06 base colour space ----------
  await guard("K06", "Base Color 色彩空間（sRGB 檔頭、實際 sRGB 上傳、渲染色差）", async () => {
    const recs = await lab(page, "ktxRecords()");
    const alb = recs.filter((r: any) => r.kind === "color");
    const fileOk = maps.filter((m) => m.role === "albedo").every((m) => m.ktx2 && m.ktx2.transfer === DF_TRANSFER.SRGB) && maps.filter((m) => m.role !== "albedo").every((m) => m.ktx2 && m.ktx2.transfer === DF_TRANSFER.LINEAR);
    const uploadSrgb = alb.map((r: any) => identifyFormat(r.rawFormat ?? undefined, r.rawType ?? undefined).srgb);
    const shift = ["rock", "wood", "moss"].map((k) => stats[k]!.maxChannelMeanDiff);
    const ok = bIsKtx2 && fileOk && alb.length === 3 && shift.every((d) => d < 3);
    check("K06", "Base Color 色彩空間（sRGB 檔頭、實際 sRGB 上傳、渲染色差）", ok,
      `檔頭：albedo sRGB / normal、ORM linear = ${fileOk}；albedo 上傳格式 ${alb.map((r: any) => r.gpuFormat).join(", ")}（硬體 sRGB=${uploadSrgb.join("/")}；若為 false 則由 shader 轉換）；岩石/木材/青苔平均色差 ${shift.map((d) => d.toFixed(2)).join(" / ")}（門檻 < 3/255）`);
  });

  // ---------- K07 normal direction & strength ----------
  await guard("K07", "Normal 方向及強度（與原始圖細節相關、強度遞增）", async () => {
    const s = stats.normal!;
    await lab(page, "zone('normal')");
    await settle(page);
    const strip = await shot(page, `${rawDir}/normal_levels_B_ktx2.png`);
    const rects: Rect[] = [];
    for (const lvl of [0, 0.5, 1, 2]) {
      const p = await lab(page, `project(${JSON.stringify(`normal:${lvl}`)})`);
      const r = p.r * 0.55, ry = r * (1280 / 720);
      rects.push([p.x - r, p.y - ry, p.x + r, p.y + ry]);
    }
    const e: number[] = [];
    for (const r of rects) e.push((await compare(page, strip, strip, r)).hfA);
    const mono = e[0]! < e[1]! && e[1]! < e[2]! && e[2]! < e[3]!;
    const ratio = s.hfB / s.hfA;
    const ok = bIsKtx2 && s.hpCorr > 0.8 && ratio > 0.85 && ratio < 1.15 && mono;
    check("K07", "Normal 方向及強度（與原始圖細節相關、強度遞增）", ok, `近拍 ${fmt(s)}（相關 > 0.8 表示方向未反轉／未翻轉，能量比 ${ratio.toFixed(3)}）；KTX2 強度 0/0.5/1/2 細節能量 ${e.map((x) => x.toFixed(2)).join(" < ")}`);
  });

  // ---------- K08 ORM channels ----------
  await guard("K08", "ORM 通道（AO/Roughness/Metallic 未對調：渲染亮度、高光與暗部一致）", async () => {
    const r = stats.roughness!, a = stats.ao!;
    const nat = ["rock", "wood", "moss"].map((k) => stats[k]!);
    const ok = bIsKtx2 && [r, a, ...nat].every((s) => s.maxChannelMeanDiff < 3 && s.hpCorr > 0.75) && !maps.some((m) => m.role === "orm" && /swizzle/.test(String(m.ktx2?.args ?? "")));
    check("K08", "ORM 通道（AO/Roughness/Metallic 未對調：渲染亮度、高光與暗部一致）", ok, `粗糙度反射 ${fmt(r)}；AO 暗部 ${fmt(a)}；編碼無 swizzle`);
  });

  // ---------- K09 mipmaps ----------
  await guard("K09", "完整 Mipmap（1024² → 11 層，遠距渲染一致）", async () => {
    const recs = await lab(page, "ktxRecords()");
    if (!maps.every((m) => m.ktx2)) throw new Error("manifest has no KTX2 entries");
    const files = maps.map((m) => {
      const buf = readFileSync(`public/${m.ktx2!.path}`);
      const info = parseKtx2(new Uint8Array(buf));
      return { name: m.ktx2!.path.split("/").pop(), w: info.width, h: info.height, levels: info.levelCount };
    });
    const f = stats.far!;
    const ok = files.length === 9 && files.every((x) => x.w === 1024 && x.h === 1024 && x.levels === mipLevelsFull(1024, 1024)) && recs.every((r: any) => r.levels === 11) && f.maxChannelMeanDiff < 3 && f.psnr > 28;
    check("K09", "完整 Mipmap（1024² → 11 層，遠距渲染一致）", ok, `檔案 ${files.map((x) => `${x.name} ${x.w}×${x.h} ${x.levels}層`).join(", ")}；遠距 ${fmt(f)}`);
    result.ktx2Files = files;
  });

  // ---------- K10 switch ----------
  let sw10: { ms: number; peakBytes: number } | null = null;
  await guard("K10", "原始／壓縮貼圖切換（同材質參數、同鏡頭）", async () => {
    await lab(page, "zone('natural')");
    sw10 = await setMode(page, "original");
    const ro = await lab(page, "ktxRecords()");
    const mo = await lab(page, "memory()");
    const sw2 = await setMode(page, "ktx2");
    const rk = await lab(page, "ktxRecords()");
    const ok = sameSettings && ro.length === 9 && ro.every((r: any) => r.container === "JPG" && r.loaded) && rk.length === 9 && rk.every((r: any) => r.container === "KTX2" && r.loaded);
    check("K10", "原始／壓縮貼圖切換（同材質參數、同鏡頭）", ok, `→原始 ${sw10!.ms.toFixed(0)} ms（材質貼圖 ${MB(mo.materialTextureBytes).toFixed(1)} MB），→KTX2 ${sw2.ms.toFixed(0)} ms；比較時設定一致=${sameSettings}`);
    result.switchTimes = { toOriginal: sw10, toKtx2: sw2 };
  });

  // ---------- K11 20 switches ----------
  await guard("K11", "連續 20 次切換無資源增長（貼圖、材質、快取、GPU 估算、內部貼圖）", async () => {
    const take = async () => ({ counts: await lab(page, "sceneCounts()"), share: await lab(page, "sharingInfo()"), mem: (await lab(page, "memory()")).totalBytes, cache: (await lab(page, "metrics()")).cache.entries });
    const b0 = await take();
    const peaks: number[] = [];
    for (let i = 0; i < 20; i++) {
      const r = await setMode(page, i % 2 === 0 ? "original" : "ktx2");
      peaks.push(r.peakBytes);
    }
    const b1 = await take();
    const heap = await page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? null);
    const ok = (await lab(page, "state()")).textureMode === "ktx2" && JSON.stringify(b0) === JSON.stringify(b1);
    check("K11", "連續 20 次切換無資源增長（貼圖、材質、快取、GPU 估算、內部貼圖）", ok, `前 ${JSON.stringify(b0)}；後 ${JSON.stringify(b1)}；切換峰值最大 ${MB(Math.max(...peaks)).toFixed(1)} MB；JS heap ${heap ? MB(heap).toFixed(1) + " MB（參考）" : "Unavailable"}`);
    result.switchPeaks = peaks;
  });

  // ---------- K12 GPU estimate ----------
  await guard("K12", "GPU 記憶體估算正確（依實際格式、區塊、mip 層數、cube 面、RT 格式）", async () => {
    const mem = await lab(page, "memory()");
    const recs = await lab(page, "ktxRecords()");
    const f = identifyFormat(recs[0].rawFormat ?? undefined, recs[0].rawType ?? undefined);
    const expectMat = 9 * estimateBytes(1024, 1024, f, 11);
    const sumBreak = mem.breakdown.reduce((t: number, x: any) => t + x.bytes, 0);
    const ok = mem.materialTextureBytes === expectMat && sumBreak === mem.totalBytes && Math.abs(mem.modeEstimates.ktx2Bytes - mem.totalBytes) < 1 && MB(mem.totalBytes) <= 64;
    check("K12", "GPU 記憶體估算正確（依實際格式、區塊、mip 層數、cube 面、RT 格式）", ok,
      `材質 ${mem.materialTextureBytes} B（= 9 × ${f.name} 1024² 11 層 = ${expectMat}）；總計 ${MB(mem.totalBytes).toFixed(2)} MB（環境 ${MB(mem.environmentBytes).toFixed(2)}、標籤 ${MB(mem.labelBytes).toFixed(2)}、其他 ${MB(mem.otherTextureBytes).toFixed(2)}、RT ${MB(mem.renderTargetBytes).toFixed(2)}）；原始模式估算 ${MB(mem.modeEstimates.originalBytes).toFixed(2)} MB；切換暫態峰值估算 ${MB(mem.modeEstimates.switchPeakBytes).toFixed(2)} MB`);
    result.memoryKtx2 = mem;
  });

  // ---------- K13 cache & sharing ----------
  await guard("K13", "快取與共用（9 張 GPU 貼圖；材質共用；法線 clone 共用 GPU 貼圖）", async () => {
    const sh = await lab(page, "sharingInfo()");
    const m = await lab(page, "metrics()");
    const ok = sh.distinctInternalTextures === 9 && sh.cacheEntries === 9 && sh.materialTextureSlots >= 12 && m.cache.refs === 13 && sh.ktx2Urls === 9 && sh.jpgUrls === 0;
    check("K13", "快取與共用（9 張 GPU 貼圖；材質共用；法線 clone 共用 GPU 貼圖）", ok, `${JSON.stringify(sh)}；refs ${m.cache.refs} hits ${m.cache.hits}`);
  });

  // ---------- K14 release ----------
  await guard("K14", "釋放（切換後舊貼圖從場景與 GPU 移除，兩套不同時常駐）", async () => {
    await setMode(page, "original");
    const so = await lab(page, "sharingInfo()");
    await setMode(page, "ktx2");
    const sk = await lab(page, "sharingInfo()");
    const ok = so.ktx2Urls === 0 && so.jpgUrls === 9 && sk.jpgUrls === 0 && sk.ktx2Urls === 9 && so.internalTexturesAlive === sk.internalTexturesAlive && sk.distinctInternalTextures === 9;
    check("K14", "釋放（切換後舊貼圖從場景與 GPU 移除，兩套不同時常駐）", ok, `原始模式 ${JSON.stringify(so)}；KTX2 模式 ${JSON.stringify(sk)}`);
  });

  // ---------- K15 background ----------
  await guard("K15", "背景／前景切換後 KTX2 貼圖與渲染保持", async () => {
    await lab(page, "zone('natural')");
    await settle(page);
    const before = await shot(page);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await sleep(800);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      delete (document as any).visibilityState;
    });
    await settle(page);
    const after = await shot(page);
    const s = await compare(page, before, after, [0, 0, 1, 1]);
    const recs = await lab(page, "ktxRecords()");
    const ok = s.meanAbs < 1 && recs.every((r: any) => r.container === "KTX2" && r.gpuFamily === recs0[0].gpuFamily);
    check("K15", "背景／前景切換後 KTX2 貼圖與渲染保持", ok, `全畫面 mean|Δ| ${s.meanAbs.toFixed(3)}；格式 ${[...new Set(recs.map((r: any) => r.gpuFormat))].join(",")}`);
  });

  // ---------- K16/K17 context restore ----------
  const restoreOnce = async () => {
    const t = (await snap(page)).totals.testRecovered;
    if (!(await ev(page, "window.__BTA__.test.loseContext(600)"))) throw new Error("loseContext refused");
    for (let i = 0; i < 600; i++) {
      if ((await snap(page)).totals.testRecovered > t) break;
      await sleep(100);
    }
    for (let i = 0; i < 600; i++) {
      const recs = await lab(page, "ktxRecords()");
      if (recs.length === 9 && recs.every((r: any) => r.loaded)) break;
      await sleep(100);
    }
    await settle(page);
    await sleep(500);
  };
  let ctxBase: Buffer | null = null;
  await guard("K16", "Context Lost 恢復後壓縮貼圖重建（格式、記憶體、畫面一致）", async () => {
    await lab(page, "zone('natural')");
    await settle(page);
    ctxBase = await shot(page);
    const mem0 = await lab(page, "memory()");
    await restoreOnce();
    const after = await shot(page, `${rawDir}/context_restore_1_B_ktx2.png`);
    const s = await compare(page, ctxBase, after, [0, 0, 1, 1]);
    const recs = await lab(page, "ktxRecords()");
    const mem1 = await lab(page, "memory()");
    const m = await lab(page, "metrics()");
    const ok = recs.length === 9 && recs.every((r: any) => r.container === "KTX2" && r.loaded && r.gpuFamily === recs0[0].gpuFamily) && mem1.totalBytes === mem0.totalBytes && s.meanAbs < 1.5 && m.cache.failures === 1 && m.cache.fallbacks === 1;
    check("K16", "Context Lost 恢復後壓縮貼圖重建（格式、記憶體、畫面一致）", ok, `格式 ${[...new Set(recs.map((r: any) => r.gpuFormat))].join(",")}；GPU ${MB(mem0.totalBytes).toFixed(2)}→${MB(mem1.totalBytes).toFixed(2)} MB；mean|Δ| ${s.meanAbs.toFixed(3)}；累計失敗/後備 ${m.cache.failures}/${m.cache.fallbacks}（僅 K05 故意缺檔那 1 次）`);
  });
  await guard("K17", "連續 3 次 Context Restore（無資源增長、畫面一致）", async () => {
    const take = async () => ({ counts: await lab(page, "sceneCounts()"), share: await lab(page, "sharingInfo()"), mem: (await lab(page, "memory()")).totalBytes });
    const b0 = await take();
    const diffs: number[] = [];
    for (let i = 0; i < 3; i++) {
      await restoreOnce();
      const p = await shot(page);
      diffs.push((await compare(page, ctxBase!, p, [0, 0, 1, 1])).meanAbs);
    }
    const b1 = await take();
    const tot = (await snap(page)).totals;
    const ok = JSON.stringify(b0) === JSON.stringify(b1) && diffs.every((d) => d < 1.5) && tot.naturalLost === 0;
    check("K17", "連續 3 次 Context Restore（無資源增長、畫面一致）", ok, `前 ${JSON.stringify(b0)}；後 ${JSON.stringify(b1)}；mean|Δ| ${diffs.map((d) => d.toFixed(3)).join("/")}；自然 Context Lost ${tot.naturalLost}`);
  });

  // ---------- K18 HUD & report ----------
  await guard("K18", "HUD 與診斷報告一致（KTX2 欄位）", async () => {
    await page.evaluate(() => {
      const t = document.getElementById("hudToggle")!;
      if (t.textContent?.includes("展開")) t.click();
    });
    await sleep(1200);
    const hud = await page.evaluate(() => {
      const o: Record<string, string> = {};
      document.querySelectorAll<HTMLElement>("[data-k^='ktx.']").forEach((el) => (o[el.dataset.k!] = (el.textContent ?? "").replace(" ⚠", "")));
      return o;
    });
    const rep: string = await ev(page, "window.__BTA__.report()");
    const j = JSON.parse(rep.split("---JSON---\n")[1]!);
    const th = j.lab?.textureHud ?? {};
    const keys = ["ktx.mode", "ktx.decoder", "ktx.actual", "ktx.expected", "ktx.status", "ktx.count", "ktx.download", "ktx.gpu", "ktx.modes", "ktx.cpu", "ktx.decode", "ktx.upload", "ktx.load", "ktx.fail", "ktx.switch"];
    const stable = ["ktx.mode", "ktx.decoder", "ktx.actual", "ktx.expected", "ktx.status", "ktx.count", "ktx.gpu", "ktx.modes", "ktx.fail"];
    const missing = keys.filter((k) => hud[k] === undefined || th[k] === undefined);
    const mism = stable.filter((k) => hud[k] !== th[k]).map((k) => `${k}: HUD "${hud[k]}" ≠ 報告 "${th[k]}"`);
    const unavailableOk = (hud["ktx.upload"] ?? "").startsWith("Unavailable") && /Estimated|Unavailable/.test(hud["ktx.decode"] ?? "") && /Estimated/.test(hud["ktx.cpu"] ?? "");
    const ok = missing.length === 0 && mism.length === 0 && unavailableOk && !!j.lab?.metrics?.memory && Array.isArray(j.lab?.metrics?.textures2);
    check("K18", "HUD 與診斷報告一致（KTX2 欄位）", ok, [...mism, ...(missing.length ? [`missing ${missing.join(",")}`] : []), unavailableOk ? "" : "Unavailable/Estimated 標示錯誤"].filter(Boolean).join(" | ") || `${keys.length} 欄位；${stable.length} 項一致`);
    result.hud = hud;
    result.reportTextureHud = th;
  });

  // ---------- K19 errors ----------
  await guard("K19", "無 JS 錯誤／NaN／Infinity（故意缺檔的 404 除外）", async () => {
    const t = (await snap(page)).totals;
    // K05 deliberately requests one missing .ktx2: the browser logs the failed request and Babylon logs
    // one KTX parse error for it. Exactly those (at most 1 each) are excluded and reported; anything else fails.
    let ktxParse = 0, net = 0;
    const ce = consoleErrors.filter((e) => {
      if (/__missing__|Failed to load resource/.test(e) && net < 1) return (net++, false);
      if (/missing KTX identifier/.test(e) && ktxParse < 1) return (ktxParse++, false);
      return true;
    });
    const ok = pageErrors.length === 0 && ce.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0;
    check("K19", "無 JS 錯誤／NaN／Infinity（故意缺檔的 404 除外）", ok, `pageErrors ${pageErrors.length}; console errors ${ce.length}（排除故意 404 ${consoleErrors.length - ce.length}）; jsErrors ${t.jsErrors}; rejections ${t.rejections}; NaN/Inf ${t.nonFinite}${ce.length ? "：" + ce.slice(0, 3).join(" | ") : ""}`);
    result.consoleErrors = consoleErrors;
  });

  // ---------- K20 licence & provenance ----------
  await guard("K20", "授權及來源紀錄完整（KTX2 檔、編碼器、解碼器；SHA-256 與部署檔一致）", async () => {
    const lp = validateLabManifest(manifest, { requireKtx2: true });
    if (!maps.every((m) => m.ktx2)) throw new Error(`manifest has no KTX2 entries; problems: ${lp.join(" | ")}`);
    const mism: string[] = [];
    const items = [...maps.map((m) => ({ path: m.ktx2!.path, sha: m.ktx2!.sha256 })), ...(manifest.ktx2Decoder?.files ?? []).map((f) => ({ path: f.path, sha: f.sha256 }))];
    for (const it of items) {
      const buf = Buffer.from(await (await fetch(`${BASE}${it.path}`)).arrayBuffer());
      const h = createHash("sha256").update(buf).digest("hex");
      if (h !== it.sha) mism.push(it.path);
    }
    const listed = new Set(items.map((i) => i.path));
    const loaded = responses.filter((r) => /\.(ktx2|wasm)(\?|$)/.test(r.url) || r.url.includes("/vendor/")).map((r) => r.url.slice(BASE.length).split("?")[0]!);
    const unlisted = [...new Set(loaded)].filter((p) => !listed.has(p) && !p.includes("__missing__"));
    const ok = lp.length === 0 && mism.length === 0 && unlisted.length === 0 && !!manifest.ktx2Encoder && !!manifest.ktx2Decoder;
    check("K20", "授權及來源紀錄完整（KTX2 檔、編碼器、解碼器；SHA-256 與部署檔一致）", ok, `problems ${lp.join(" | ") || 0}; sha 不符 ${mism.join(",") || 0}; 未列管 ${unlisted.join(",") || 0}; 編碼器 ${manifest.ktx2Encoder?.version ?? "—"}; 解碼器 Babylon ${manifest.ktx2Decoder?.babylonVersion ?? "—"}（${manifest.ktx2Decoder?.licence ?? "—"}）`, "file-check");
  });

  // file sizes table
  result.fileSizes = maps.map((m) => ({ asset: m.asset, role: m.role, jpgBytes: m.bytes, ktx2Bytes: m.ktx2?.bytes ?? null, ratio: m.ktx2 ? m.ktx2.bytes / m.bytes : null, rgba8GpuBytes: estimateBytes(1024, 1024, identifyFormat(undefined, 0), 11), compressedGpuBytes: estimateBytes(1024, 1024, identifyFormat(0x93b0, 0), 11) }));
  result.cdnRequests = cdnRequests;
  await browser.close();
  exitCode = checks.length === 20 && checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
} finally {
  result.checks = checks;
  result.comparisons = comparisons;
  result.passed = checks.filter((c) => c.pass).length;
  result.total = 20;
  result.serverLogTail = serverLog.slice(-2000);
  writeFileSync(out, JSON.stringify(result, null, 2));
  server.kill();
  console.log(`\n${result.passed}/20 KTX2 checks passed → ${out}`);
  process.exit(exitCode);
}
