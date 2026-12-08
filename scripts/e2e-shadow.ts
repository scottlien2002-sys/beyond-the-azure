/**
 * Stage 1.2 — Sun & Shadow Lab tests (25) + real-time render evidence.
 * Production build under /beyond-the-azure/ in headless Chromium (SwiftShader software GPU).
 *
 * Evidence classes used in the result: [瀏覽器模擬測試] for checks, [實際渲染證據] for the
 * screenshots. NOT iPhone results, NOT art acceptance. Frame times here are SwiftShader (CPU)
 * numbers, only useful for relative comparison, never as iPhone performance.
 *
 * Usage: tsx scripts/e2e-shadow.ts [outJson] [outDir]   (requires GITHUB_PAGES=true vite build)
 */
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { lightDirFromAzEl } from "../src/lighting/sunMath.ts";
import { SHADOW_CAMERAS } from "../src/lab/shadowLabLayout.ts";
import { DEFAULT_SHADOW } from "../src/lighting/shadowConfig.ts";

const out = process.argv[2] ?? "reports/stage1-2-shadow-e2e.json";
const outDir = process.argv[3] ?? "reports/stage1-2";
const shotDir = `${outDir}/screens`;
const seqDir = `${outDir}/screens/sequence`;
const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = (b: number) => b / 1048576;

type Kind = "browser-sim" | "render-evidence";
type Check = { id: string; name: string; kind: Kind; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (id: string, name: string, pass: boolean, detail = "", kind: Kind = "browser-sim") => {
  checks.push({ id, name, kind, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id} [${kind}] ${name}${detail ? "  — " + detail : ""}`);
};
const guard = async (id: string, name: string, fn: () => Promise<void>) => {
  try {
    await fn();
  } catch (e) {
    check(id, name, false, `exception: ${String(e).slice(0, 500)}`);
  }
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const ev = <T = any>(page: Page, fn: string): Promise<T> => page.evaluate(fn) as Promise<T>;
const snap = (page: Page) => ev(page, "window.__BTA__.snapshot()");
const lab = (page: Page, call: string) => ev(page, `window.__BTA__.lab.${call}`);

async function frames(page: Page, n: number): Promise<void> {
  const f0 = (await snap(page)).perf.totalFrames;
  for (let i = 0; i < 400; i++) {
    if ((await snap(page)).perf.totalFrames >= f0 + n) return;
    await sleep(40);
  }
  throw new Error(`timeout waiting ${n} frames`);
}

async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const ok = await ev(page, "(() => { const h = window.__BTA__.test.health(); return h.sceneReady && h.materialsReady && window.__BTA__.lab.shadowInfo().ready; })()");
    if (ok) break;
    await sleep(80);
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
type Op = { t: "mean"; rect: Rect } | { t: "dark"; rect: Rect; thr: number } | { t: "profile"; a: [number, number]; b: [number, number]; n: number } | { t: "diff"; other: string; rect: Rect } | { t: "hf"; rect: Rect };

/** Pixel analysis of one screenshot (luminance 0..255, rects in normalised screen coords). */
async function analyze(page: Page, png: Buffer, ops: Op[]): Promise<any[]> {
  return page.evaluate(async ([b64, opsIn]) => {
    const load = async (x: string) => {
      const img = new Image();
      img.src = "data:image/png;base64," + x;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      return { d: g.getImageData(0, 0, c.width, c.height).data, W: c.width, H: c.height };
    };
    const A = await load(b64 as string);
    const lum = (I: { d: Uint8ClampedArray; W: number }, x: number, y: number) => {
      const i = (y * I.W + x) * 4;
      return 0.2126 * I.d[i]! + 0.7152 * I.d[i + 1]! + 0.0722 * I.d[i + 2]!;
    };
    const px = (r: number[]) => [Math.max(0, Math.floor(r[0]! * A.W)), Math.max(0, Math.floor(r[1]! * A.H)), Math.min(A.W, Math.ceil(r[2]! * A.W)), Math.min(A.H, Math.ceil(r[3]! * A.H))];
    const res: unknown[] = [];
    for (const op of opsIn as any[]) {
      if (op.t === "mean" || op.t === "dark" || op.t === "hf") {
        const [x0, y0, x1, y1] = px(op.rect);
        let s = 0, n = 0, dk = 0, e = 0, en = 0;
        for (let y = y0!; y < y1!; y++)
          for (let x = x0!; x < x1!; x++) {
            const l = lum(A, x, y);
            s += l;
            n++;
            if (op.t === "dark" && l < op.thr) dk++;
            if (op.t === "hf" && x + 1 < x1! && y + 1 < y1!) {
              e += Math.abs(lum(A, x + 1, y) - l) + Math.abs(lum(A, x, y + 1) - l);
              en++;
            }
          }
        res.push(op.t === "mean" ? s / Math.max(1, n) : op.t === "dark" ? dk / Math.max(1, n) : e / Math.max(1, en));
      } else if (op.t === "profile") {
        const vals: number[] = [];
        for (let i = 0; i < op.n; i++) {
          const t = i / (op.n - 1);
          const x = Math.round((op.a[0] + (op.b[0] - op.a[0]) * t) * A.W), y = Math.round((op.a[1] + (op.b[1] - op.a[1]) * t) * A.H);
          vals.push(lum(A, Math.min(A.W - 1, Math.max(0, x)), Math.min(A.H - 1, Math.max(0, y))));
        }
        res.push(vals);
      } else if (op.t === "diff") {
        const B = await load(op.other);
        const [x0, y0, x1, y1] = px(op.rect);
        let s = 0, n = 0;
        for (let y = y0!; y < y1!; y++)
          for (let x = x0!; x < x1!; x++) {
            const i = (y * A.W + x) * 4;
            for (let k = 0; k < 3; k++) s += Math.abs(A.d[i + k]! - B.d[i + k]!);
            n += 3;
          }
        res.push(s / Math.max(1, n));
      }
    }
    return res;
  }, [png.toString("base64"), ops.map((o) => (o.t === "diff" ? { ...o } : o))] as const);
}

/** 10 %→90 % transition length (pixels along the profile) between the dark and lit plateaus. */
function edgeWidth(profile: number[], pxPerSample: number): number {
  const lo = Math.min(...profile.slice(0, Math.max(3, profile.length >> 3)));
  const hi = Math.max(...profile.slice(-Math.max(3, profile.length >> 3)));
  const a = lo + 0.1 * (hi - lo), b = lo + 0.9 * (hi - lo);
  const i0 = profile.findIndex((v) => v >= a);
  let i1 = -1;
  for (let i = profile.length - 1; i >= 0; i--) if (profile[i]! <= b) { i1 = i; break; }
  return i0 < 0 || i1 < 0 ? Number.NaN : Math.max(0, i1 - i0) * pxPerSample;
}

/** Grid sheet of several screenshots with captions (crop rect applied to each). */
async function sheet(page: Page, items: { png: Buffer; caption: string }[], title: string, cols: number, rect: Rect = [0, 0, 1, 1]): Promise<Buffer> {
  const b64 = await page.evaluate(async ([list, t, c, r]) => {
    const imgs = await Promise.all((list as { b: string; c: string }[]).map(async (x) => {
      const im = new Image();
      im.src = "data:image/png;base64," + x.b;
      await im.decode();
      return { im, c: x.c };
    }));
    const [x0, y0, x1, y1] = r as number[];
    const W0 = imgs[0]!.im.width, H0 = imgs[0]!.im.height;
    const sw = (x1! - x0!) * W0, sh = (y1! - y0!) * H0;
    const cw = Math.min(620, sw), ch = (cw / sw) * sh;
    const rows = Math.ceil(imgs.length / (c as number));
    const cv = document.createElement("canvas");
    cv.width = (c as number) * (cw + 10) + 10;
    cv.height = 34 + rows * (ch + 30);
    const g = cv.getContext("2d")!;
    g.fillStyle = "#101418";
    g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = "#e8eef4";
    g.font = "bold 15px sans-serif";
    g.fillText(t as string, 10, 22);
    imgs.forEach((x, i) => {
      const cx = 10 + (i % (c as number)) * (cw + 10), cy = 34 + Math.floor(i / (c as number)) * (ch + 30);
      g.font = "13px sans-serif";
      g.fillText(x.c, cx, cy + 16);
      g.drawImage(x.im, x0! * W0, y0! * H0, sw, sh, cx, cy + 22, cw, ch);
    });
    return cv.toDataURL("image/png").split(",")[1]!;
  }, [items.map((x) => ({ b: x.png.toString("base64"), c: x.caption })), title, cols, rect] as const);
  return Buffer.from(b64, "base64");
}

const server = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_PAGES: "true" } });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += String(d)));
server.stderr.on("data", (d) => (serverLog += String(d)));

let exitCode = 1;
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader）。非 iPhone、非美術驗收；frame time 為 CPU 軟體渲染，只供相對比較。",
  base: BASE,
  viewport: "1280x720 @1x",
};
const screens: { file: string; caption: string }[] = [];
const modeTable: Record<string, unknown>[] = [];

try {
  for (const d of [outDir, shotDir, seqDir]) mkdirSync(d, { recursive: true });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up */
    }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  result.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await context.addInitScript({ content: "window.__name = (f) => f; try { localStorage.clear(); } catch (e) {}" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.ready === true || (window as any).__BTA__?.bootError, null, { timeout: 60000 });
  for (let i = 0; i < 900; i++) {
    if ((await lab(page, "ready()")) || (await lab(page, "error()"))) break;
    await sleep(100);
  }
  const labErr = await lab(page, "error()");
  if (labErr) throw new Error(`lab error: ${labErr}`);
  await settle(page);
  for (let i = 0; i < 600; i++) {
    const recs = await lab(page, "ktxRecords()");
    if (recs.length === 9 && recs.every((r: any) => r.loaded)) break;
    await sleep(100);
  }
  const baseKtx = await lab(page, "ktxRecords()");
  const baseEnv = await lab(page, "envInfo()");
  const baseMem = await lab(page, "memory()");
  const caps = await lab(page, "shadowCaps()");
  result.caps = caps;
  result.baselineMemory = { total: baseMem.totalBytes, material: baseMem.materialTextureBytes, rt: baseMem.renderTargetBytes, breakdown: baseMem.breakdown };

  const zone = async (z: string) => {
    await lab(page, `zone('${z}')`);
    await settle(page);
  };
  const setShadow = async (p: Record<string, unknown>) => {
    const r = await ev(page, `window.__BTA__.lab.setShadow(${JSON.stringify(p)})`);
    await settle(page);
    return r as { ms: number; rebuilt: boolean; compileMs: number };
  };
  const setSun = async (p: Record<string, unknown>) => {
    await ev(page, `window.__BTA__.lab.setSun(${JSON.stringify(p)})`);
    await settle(page);
  };
  const proj = async (x: number, y: number, z: number) => ev<{ x: number; y: number; visible: boolean }>(page, `window.__BTA__.lab.projectPoint(${x}, ${y}, ${z})`);
  const box = (p: { x: number; y: number }, r = 0.004): Rect => [p.x - r, p.y - r * 1.78, p.x + r, p.y + r * 1.78];
  const groundLit = async (png: Buffer, pts: [number, number, number][]) => {
    const vals: number[] = [];
    for (const q of pts) vals.push((await analyze(page, png, [{ t: "mean", rect: box(await proj(...q), 0.006) }]))[0]);
    return vals;
  };

  // ======================= K-S01 Directional light =======================
  await guard("S01", "Directional Light 初始化（單一主太陽、基準色與強度、預設陰影）", async () => {
    const lights = await lab(page, "lights()");
    const si = await lab(page, "sunInfo()");
    const sh = await lab(page, "shadowInfo()");
    const len = Math.hypot(...(si.direction as number[]));
    const ok = lights.length === 1 && lights[0].cls === "DirectionalLight" && lights[0].enabled && Math.abs(len - 1) < 1e-6 && si.state.mode === "hdri" && Math.abs(si.intensity - 2.2) < 1e-9 && si.colorLinear.every((v: number, i: number) => Math.abs(v - [1, 0.94, 0.86][i]!) < 1e-6) && sh.generator === "ShadowGenerator" && sh.config.technique === "pcf" && sh.mapSize === 1024 && sh.ready;
    check("S01", "Directional Light 初始化（單一主太陽、基準色與強度、預設陰影）", ok, `lights ${JSON.stringify(lights)}；方向 ${si.direction.map((v: number) => v.toFixed(3))}（方位 ${si.azimuthDeg.toFixed(1)}° 仰角 ${si.elevationDeg.toFixed(1)}°，跟隨 HDRI）；強度 ${si.intensity}；色彩 ${si.colorLinear}；陰影 ${sh.label} ${sh.mapSize}`);
    result.initialSun = si;
    result.initialShadow = sh;
  });

  await zone("sEdge");
  // ======================= K-S02 azimuth =======================
  await guard("S02", "太陽方位角調整正確（方向向量＋渲染受光面）", async () => {
    const sp = await lab(page, "project('shadow:edge:sphere')");
    const halves = async () => {
      const png = await shot(page);
      const [l, r] = await analyze(page, png, [{ t: "mean", rect: [sp.x - sp.r * 0.8, sp.y - sp.r * 0.5, sp.x - sp.r * 0.15, sp.y + sp.r * 0.5] }, { t: "mean", rect: [sp.x + sp.r * 0.15, sp.y - sp.r * 0.5, sp.x + sp.r * 0.8, sp.y + sp.r * 0.5] }]);
      return { l, r };
    };
    await setSun({ mode: "manual", azimuthDeg: 90, elevationDeg: 30 });
    const d90 = (await lab(page, "sunInfo()")).direction as number[];
    const h90 = await halves();
    await setSun({ mode: "manual", azimuthDeg: 270, elevationDeg: 30 });
    const d270 = (await lab(page, "sunInfo()")).direction as number[];
    const h270 = await halves();
    const e90 = lightDirFromAzEl(90, 30), e270 = lightDirFromAzEl(270, 30);
    const vecOk = d90.every((v, i) => Math.abs(v - e90[i]!) < 1e-6) && d270.every((v, i) => Math.abs(v - e270[i]!) < 1e-6);
    const ok = vecOk && h90.r > h90.l * 1.15 && h270.l > h270.r * 1.15;
    check("S02", "太陽方位角調整正確（方向向量＋渲染受光面）", ok, `方位 90°（太陽在 +X）：球右半 ${h90.r.toFixed(1)} / 左半 ${h90.l.toFixed(1)}；方位 270°：右 ${h270.r.toFixed(1)} / 左 ${h270.l.toFixed(1)}；向量誤差 < 1e-6 = ${vecOk}`);
  });

  // ======================= K-S03 elevation =======================
  await guard("S03", "太陽仰角調整正確（方向、受光強度、柱頂投影位置）", async () => {
    const probeRef: [number, number, number][] = [[36.2, 0, -1.5], [39.5, 0, -1.6]];
    await setSun({ mode: "manual", azimuthDeg: 160, elevationDeg: 15 });
    const lit15 = await groundLit(await shot(page), probeRef);
    await setSun({ mode: "manual", azimuthDeg: 160, elevationDeg: 60 });
    const lit60 = await groundLit(await shot(page), probeRef);
    await setSun({ mode: "manual", azimuthDeg: 160, elevationDeg: 45 });
    const si = await lab(page, "sunInfo()");
    const pr = await lab(page, "shadowProbes()");
    const tip = pr.poleTopShadow as [number, number, number];
    const d = si.direction as number[];
    const hz = Math.hypot(d[0]!, d[2]!);
    const beyond: [number, number, number] = [tip[0] + (d[0]! / hz) * 0.8, 0, tip[2] + (d[2]! / hz) * 0.8];
    const before: [number, number, number] = [tip[0] - (d[0]! / hz) * 0.6, 0, tip[2] - (d[2]! / hz) * 0.6];
    const png = await shot(page, `${shotDir}/s03_pole_shadow_el45.png`);
    const pBefore = await proj(...before), pBeyond = await proj(...beyond);
    const [inShadow, outShadow] = await analyze(page, png, [{ t: "mean", rect: box(pBefore, 0.0012) }, { t: "mean", rect: box(pBeyond, 0.0012) }]);
    const ok = Math.abs(si.elevationDeg - 45) < 1e-6 && Math.abs(d[1]! + Math.sin((45 * Math.PI) / 180)) < 1e-9 && lit60.every((v, i) => v > lit15[i]! * 1.1) && pBefore.visible && pBeyond.visible && inShadow < outShadow * 0.85;
    check("S03", "太陽仰角調整正確（方向、受光強度、柱頂投影位置）", ok, `空地亮度 仰角15° ${lit15.map((v) => v.toFixed(1))} → 60° ${lit60.map((v) => v.toFixed(1))}；仰角45° 柱影末端前 0.6 m ${inShadow.toFixed(1)}（應在影中）／末端後 0.8 m ${outShadow.toFixed(1)}（應受光）`);
  });

  // ======================= K-S04 HDRI sync =======================
  await guard("S04", "HDRI 太陽方向同步（跟隨 HDRI、旋轉後仍跟隨、手動模式 HDRI 方位對齊）", async () => {
    await ev(page, "window.__BTA__.lab.sunPreset('hdri')");
    await settle(page);
    const env1 = await lab(page, "envInfo()");
    const s1 = await lab(page, "sunInfo()");
    const follow1 = (s1.direction as number[]).every((v, i) => Math.abs(v + env1.dominantDir[i]) < 1e-4);
    await lab(page, "rotate(45)");
    await settle(page);
    const env2 = await lab(page, "envInfo()");
    const s2 = await lab(page, "sunInfo()");
    const follow2 = (s2.direction as number[]).every((v, i) => Math.abs(v + env2.dominantDir[i]) < 1e-4);
    await lab(page, "rotate(-45)");
    await setSun({ mode: "manual", azimuthDeg: 200, elevationDeg: 30, alignHdri: true });
    const s3 = await lab(page, "sunInfo()");
    const dAz = Math.abs(((s3.hdriDominantAzimuthDeg - 200 + 540) % 360) - 180);
    const ok = follow1 && follow2 && dAz < 0.5;
    check("S04", "HDRI 太陽方向同步（跟隨 HDRI、旋轉後仍跟隨、手動模式 HDRI 方位對齊）", ok, `跟隨 ${follow1}；HDRI 旋轉 +45° 後仍跟隨 ${follow2}（方位 ${s1.azimuthDeg.toFixed(1)}°→${s2.azimuthDeg.toFixed(1)}°）；手動 200° 對齊後 HDRI 主光方位 ${s3.hdriDominantAzimuthDeg?.toFixed(2)}°（旋轉 ${s3.hdriRotationDeg?.toFixed(1)}°）`);
  });

  // fixed comparison sun (afternoon preset) for everything that follows
  await ev(page, "window.__BTA__.lab.sunPreset('afternoon')");
  await zone("sEdge");
  const edgeShadowRect = async (): Promise<Rect> => {
    // ground area behind the grounded objects, where their shadows fall under the afternoon sun
    const a = await proj(35.5, 0, 1.6), b = await proj(41.5, 0, 4.6);
    return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  };
  const litRef = async (png: Buffer) => (await groundLit(png, [[36, 0, -2.2], [42, 0, -2.2]])).reduce((a, b) => a + b, 0) / 2;

  // ======================= K-S05 on/off =======================
  await guard("S05", "陰影開關（關閉時無 Shadow Generator／RT，開啟後恢復）", async () => {
    const rect = await edgeShadowRect();
    const onPng = await shot(page);
    const lit = await litRef(onPng);
    const [darkOn] = await analyze(page, onPng, [{ t: "dark", rect, thr: lit * 0.85 }]);
    const rtOn = (await lab(page, "memory()")).renderTargetBytes;
    await setShadow({ technique: "off" });
    const offInfo = await lab(page, "shadowInfo()");
    const offPng = await shot(page, `${shotDir}/01_none.png`);
    screens.push({ file: "01_none.png", caption: "無陰影基準（午後 B，S1 邊緣區）" });
    const [darkOff] = await analyze(page, offPng, [{ t: "dark", rect, thr: lit * 0.85 }]);
    const rtOff = (await lab(page, "memory()")).renderTargetBytes;
    await setShadow({ technique: "pcf" });
    const back = await lab(page, "shadowInfo()");
    const ok = offInfo.generator === "none" && offInfo.mapCount === 0 && rtOff < rtOn && darkOn > darkOff + 0.05 && back.generator === "ShadowGenerator" && back.ready;
    check("S05", "陰影開關（關閉時無 Shadow Generator／RT，開啟後恢復）", ok, `陰影區暗像素 開 ${(darkOn * 100).toFixed(1)}% / 關 ${(darkOff * 100).toFixed(1)}%；RT ${MB(rtOn).toFixed(2)} → ${MB(rtOff).toFixed(2)} MB；恢復 ${back.label}`);
  });

  // ======================= bias study (data, not a pass/fail check) =======================
  // Shadow acne = extra high-frequency energy on lit, flat-shaded surfaces compared with shadows
  // off; Peter Panning = light leaking at the cube's shadow-side base (contact ratio ↑).
  // Long (~10 min): runs when SHADOW_STUDY=1; its committed result is reports/stage1-2-bias-study.json.
  if (process.env.SHADOW_STUDY === "1") {
    await zone("sEdge");
    const acnePts: [number, number, number][] = [[36.5, 1.0, 0.95], [36.5, 0.55, 0.49], [34.82, 0.89, 0.75]];
    const acneBoxes = async () => Promise.all(acnePts.map(async (p) => box(await proj(...p), 0.008)));
    await setShadow({ technique: "off" });
    const offPng = await shot(page);
    const boxes = await acneBoxes();
    const base = (await analyze(page, offPng, boxes.map((rect) => ({ t: "hf" as const, rect })))) as number[];
    const study: Record<string, unknown>[] = [];
    for (const tech of ["hard", "pcf", "pcss", "csm"]) {
      const sup = await ev(page, `window.__BTA__.lab.shadowSupport({ technique: '${tech}' })`);
      if (!sup.ok) continue;
      for (const nb of [0, 0.01, 0.03]) {
        for (const b of [0.00005, 0.0002, 0.0005, 0.001, 0.002, 0.005]) {
          await setShadow({ technique: tech, csmFilter: "pcf", cascades: 3, distance: tech === "csm" ? 60 : DEFAULT_SHADOW.distance, mapSize: 1024, bias: b, normalBias: nb });
          await zone("sEdge");
          const png = await shot(page);
          const hf = (await analyze(page, png, boxes.map((rect) => ({ t: "hf" as const, rect })))) as number[];
          const pr = await lab(page, "shadowProbes()");
          const cp = await proj(...(pr.cubeShadowContact as [number, number, number]));
          const lit = await litRef(png);
          const [cv] = await analyze(page, png, [{ t: "mean", rect: box(cp, 0.0025) }]);
          const info = await lab(page, "shadowInfo()");
          study.push({ tech, bias: b, normalBias: nb, acne: hf.map((v, k) => v - base[k]!), acneMax: Math.max(...hf.map((v, k) => v - base[k]!)), contactRatio: cv / lit, depthRange: info.lightDepthRange, biasWorld: info.biasWorldEstimate });
        }
      }
    }
    result.biasStudy = { acneBaselineHf: base, rows: study };
    await setShadow({ ...DEFAULT_SHADOW });
  }

  // technique comparison: identical camera / sun / exposure
  const techShots: Record<string, Buffer> = {};
  const edgeProfiles: Record<string, { pole: number; plate: number }> = {};
  const measureEdges = async (png: Buffer) => {
    // profile across the shadow of the 4 m pole near its base, and across the floating plate's shadow edge
    const si = await lab(page, "sunInfo()");
    const d = si.direction as number[];
    const hz = Math.hypot(d[0]!, d[2]!);
    const perp = [-d[2]! / hz, d[0]! / hz];
    const poleBase = [43.2 + (d[0]! / hz) * 0.3, 1 + (d[2]! / hz) * 0.3]; // 0.3 m from the base: occluder ≈ 0.4 m above the ground
    const a1 = await proj(poleBase[0]! - perp[0]! * 0.5, 0, poleBase[1]! - perp[1]! * 0.5);
    const b1 = await proj(poleBase[0]! + perp[0]! * 0.5, 0, poleBase[1]! + perp[1]! * 0.5);
    // plate (1.6 m, at 1.5 m): its shadow centre on the ground, profile from centre outwards
    const pc = [38.5 + (d[0]! / -d[1]!) * 1.5, 3.4 + (d[2]! / -d[1]!) * 1.5];
    const a2 = await proj(pc[0]!, 0, pc[1]!);
    const b2 = await proj(pc[0]! + 1.6, 0, pc[1]!);
    const n = 120;
    const [p1, p2] = await analyze(page, png, [{ t: "profile", a: [a1.x, a1.y], b: [b1.x, b1.y], n }, { t: "profile", a: [a2.x, a2.y], b: [b2.x, b2.y], n }]);
    const px1 = (Math.hypot((b1.x - a1.x) * 1280, (b1.y - a1.y) * 720) / (n - 1));
    const px2 = (Math.hypot((b2.x - a2.x) * 1280, (b2.y - a2.y) * 720) / (n - 1));
    // pole profile: lit → dark → lit; measure the second half (dark → lit) as the edge
    const mid = p1.indexOf(Math.min(...p1));
    return { pole: edgeWidth(p1.slice(mid), px1), plate: edgeWidth(p2, px2), raw: { p1, p2 } };
  };
  const techniques: [string, Record<string, unknown>, string][] = [
    ["02_hard", { technique: "hard", distance: 30 }, "Hard Shadow（無濾波）1024，30 m"],
    ["03_pcf", { technique: "pcf", quality: "medium", distance: 30 }, "PCF 中品質 1024，30 m"],
    ["04_pcss", { technique: "pcss", quality: "medium", lightSizeUV: 0.02 }, "PCSS（Contact Hardening）1024，光源 0.02"],
    ["05_csm", { technique: "csm", csmFilter: "pcf", cascades: 3, distance: 60 }, "CSM 3 層 + PCF，1024，60 m"],
  ];
  const techInfo: Record<string, any> = {};
  for (const [file, cfg, caption] of techniques) {
    const sup = await ev(page, `window.__BTA__.lab.shadowSupport(${JSON.stringify(cfg)})`);
    if (!sup.ok) {
      techInfo[file] = { unsupported: sup.reason };
      continue;
    }
    const sw = await setShadow(cfg);
    await zone("sEdge");
    const png = await shot(page, `${shotDir}/${file}.png`);
    screens.push({ file: `${file}.png`, caption });
    techShots[file] = png;
    const e = await measureEdges(png);
    edgeProfiles[file] = { pole: e.pole, plate: e.plate };
    const st = (await snap(page)).status;
    techInfo[file] = { info: await lab(page, "shadowInfo()"), switch: sw, drawCalls: st.counters.drawCalls, edges: { pole: e.pole, plate: e.plate } };
  }
  result.techniques = techInfo;
  result.edgeWidths = edgeProfiles;

  // ======================= K-S06 / 07 / 08 / 09 =======================
  const rectE = await edgeShadowRect();
  const darkOf = async (png: Buffer) => {
    const lit = await litRef(png);
    return (await analyze(page, png, [{ t: "dark", rect: rectE, thr: lit * 0.85 }]))[0] as number;
  };
  await guard("S06", "Hard Shadow 正常", async () => {
    const t = techInfo["02_hard"];
    const dk = await darkOf(techShots["02_hard"]!);
    const ok = t?.info?.config.technique === "hard" && t.info.generator === "ShadowGenerator" && t.info.ready && dk > 0.05;
    check("S06", "Hard Shadow 正常", ok, `generator ${t?.info?.generator}；陰影像素 ${(dk * 100).toFixed(1)}%；邊緣寬 柱 ${edgeProfiles["02_hard"]?.pole.toFixed(1)} px／懸空板 ${edgeProfiles["02_hard"]?.plate.toFixed(1)} px；切換 ${t?.switch?.ms.toFixed(0)} ms`);
  });
  await guard("S07", "PCF 正常（邊緣比 Hard 柔和）", async () => {
    const t = techInfo["03_pcf"];
    const dk = await darkOf(techShots["03_pcf"]!);
    const h = edgeProfiles["02_hard"]!, p = edgeProfiles["03_pcf"]!;
    const ok = t?.info?.config.technique === "pcf" && t.info.ready && dk > 0.05 && p.plate >= h.plate;
    check("S07", "PCF 正常（邊緣比 Hard 柔和）", ok, `陰影像素 ${(dk * 100).toFixed(1)}%；邊緣寬 柱 ${p.pole.toFixed(1)} px／板 ${p.plate.toFixed(1)} px（Hard ${h.pole.toFixed(1)}／${h.plate.toFixed(1)}）`);
  });
  await guard("S08", "PCSS 正常或正確回報不支援（遠離遮擋物的半影較寬）", async () => {
    const t = techInfo["04_pcss"];
    if (t?.unsupported) {
      const btn = await page.evaluate(() => (document.querySelector('[id="shTech-pcss"]') as HTMLButtonElement | null)?.disabled ?? null);
      check("S08", "PCSS 正常或正確回報不支援（遠離遮擋物的半影較寬）", btn === true, `不支援：${t.unsupported}；按鈕已停用 ${btn}`);
      return;
    }
    const p = edgeProfiles["04_pcss"]!, f = edgeProfiles["03_pcf"]!;
    const ok = t.info.config.technique === "pcss" && t.info.ready && p.plate > f.plate && p.plate > p.pole;
    check("S08", "PCSS 正常或正確回報不支援（遠離遮擋物的半影較寬）", ok, `PCSS 柱底（接觸處）邊緣 ${p.pole.toFixed(1)} px／1.5 m 懸空板 ${p.plate.toFixed(1)} px（PCF ${f.pole.toFixed(1)}／${f.plate.toFixed(1)}）→ 接觸硬化 ${p.plate > p.pole}`);
  });
  await guard("S09", "CSM 正常或正確回報不支援（Cascade 層數、2D Array RT、走廊近遠皆有陰影）", async () => {
    const t = techInfo["05_csm"];
    if (t?.unsupported) {
      const btn = await page.evaluate(() => (document.querySelector('[id="shTech-csm"]') as HTMLButtonElement | null)?.disabled ?? null);
      check("S09", "CSM 正常或正確回報不支援（Cascade 層數、2D Array RT、走廊近遠皆有陰影）", btn === true, `不支援：${t.unsupported}`);
      return;
    }
    await setShadow({ technique: "csm", csmFilter: "pcf", cascades: 3, distance: 60 });
    const mem = await lab(page, "memory()");
    const arr = mem.breakdown.filter((x: any) => x.category === "renderTarget" && x.w === 1024);
    const layered = arr.some((x: any) => x.bytes >= 1024 * 1024 * 2 * 3);
    await zone("sRange");
    const info = await lab(page, "shadowInfo()");
    const png = await shot(page);
    const pr = await lab(page, "shadowProbes()");
    const si = await lab(page, "sunInfo()");
    const d = si.direction as number[];
    const results: string[] = [];
    let near = false, far40 = false;
    for (const [i, pos] of (pr.rangePosts as [number, number, number][]).entries()) {
      const dist = [2, 5, 10, 20, 40, 80, 150][i]!;
      if (dist > 40) continue;
      // profile across the post's shadow 0.8 m from its base (perpendicular to the light), min vs. lit reference
      const hz = Math.hypot(d[0]!, d[2]!);
      const cx = pos[0] + (d[0]! / hz) * 0.8, cz = pos[2] + (d[2]! / hz) * 0.8;
      const pa = await proj(cx - (d[2]! / hz) * 0.6, 0.05, cz + (d[0]! / hz) * 0.6), pb = await proj(cx + (d[2]! / hz) * 0.6, 0.05, cz - (d[0]! / hz) * 0.6);
      const ref = await proj(pos[0] - (d[0]! / hz) * 1.2, 0.05, pos[2] - (d[2]! / hz) * 1.2);
      const gp = await proj(cx, 0.05, cz);
      const [prof, b] = await analyze(page, png, [{ t: "profile", a: [pa.x, pa.y], b: [pb.x, pb.y], n: 60 }, { t: "mean", rect: box(ref, 0.0015) }]);
      const a = Math.min(...(prof as number[]));
      results.push(`${dist} m ${a.toFixed(0)}/${b.toFixed(0)}`);
      if (dist === 5 && gp.visible && ref.visible && a < b * 0.8) near = true;
      if (dist === 40 && a < b * 0.85) far40 = true;
    }
    const ok = info.generator === "CascadedShadowGenerator" && info.mapCount === 3 && layered && near && far40;
    check("S09", "CSM 正常或正確回報不支援（Cascade 層數、2D Array RT、走廊近遠皆有陰影）", ok, `${info.label}；RT ${arr.map((x: any) => `${x.format} ${x.w}² ${MB(x.bytes).toFixed(1)} MB`).join("、")}；柱影/旁邊地面亮度 ${results.join("，")}`);
  });

  // ======================= K-S10 splits =======================
  await guard("S10", "Cascade 分割正確（Babylon 實際值＝公式；最後一層＝有效距離）", async () => {
    const parts: string[] = [];
    let ok = true;
    for (const n of [2, 3]) {
      await setShadow({ technique: "csm", cascades: n, distance: 60 });
      const i = await lab(page, "shadowInfo()");
      const c = i.splitsComputed as number[];
      const b = i.splitsBabylon as number[] | null;
      const match = !!b && b.length === n && b.every((v, k) => Math.abs(v - c[k]!) < Math.max(1e-3, c[k]! * 1e-4));
      const last = Math.abs(c[n - 1]! - 60) < 1e-6;
      ok &&= (b ? match : true) && last && c.every((v, k) => k === 0 || v > c[k - 1]!);
      parts.push(`${n} 層：公式 ${c.map((v) => v.toFixed(2)).join(" / ")} m；Babylon ${b ? b.map((v) => v.toFixed(2)).join(" / ") : "Unavailable"}`);
    }
    check("S10", "Cascade 分割正確（Babylon 實際值＝公式；最後一層＝有效距離）", ok, parts.join("；"));
  });

  // ======================= K-S11 resolution =======================
  await zone("sEdge");
  const resShots: { png: Buffer; caption: string }[] = [];
  await guard("S11", "Shadow Map 解析度切換（512／1024／2048；RT 尺寸與記憶體）", async () => {
    const parts: string[] = [];
    let ok = true;
    let prev = 0;
    for (const size of [512, 1024, 2048]) {
      await setShadow({ technique: "pcf", mapSize: size });
      await zone("sEdge");
      const mem = await lab(page, "memory()");
      const rt = mem.breakdown.filter((x: any) => x.category === "renderTarget" && x.w === size);
      const bytes = rt.reduce((t: number, x: any) => t + x.bytes, 0);
      const png = await shot(page, `${shotDir}/06_pcf_${size}.png`);
      screens.push({ file: `06_pcf_${size}.png`, caption: `PCF ${size}` });
      resShots.push({ png, caption: `PCF ${size}（Shadow RT ${MB(bytes).toFixed(2)} MB）` });
      ok &&= rt.length >= 1 && (prev === 0 || Math.abs(bytes / prev - 4) < 1e-6);
      parts.push(`${size}: ${rt.map((x: any) => `${x.format}`).join("+")} ${MB(bytes).toFixed(2)} MB`);
      prev = bytes;
    }
    // single-channel colour target (useRedTextureType): memory and image difference vs RGBA at 1024
    await setShadow({ technique: "pcf", mapSize: 1024, redTarget: false });
    await zone("sEdge");
    const rgbaPng = await shot(page);
    const rgbaRt = (await lab(page, "memory()")).renderTargetBytes;
    await setShadow({ redTarget: true });
    await zone("sEdge");
    const redPng = await shot(page, `${shotDir}/06_pcf_1024_red.png`);
    const redMem = await lab(page, "memory()");
    const [rdiff] = await analyze(page, redPng, [{ t: "diff", other: rgbaPng.toString("base64"), rect: [0, 0, 1, 1] }]);
    result.redTarget = { rgbaRtBytes: rgbaRt, redRtBytes: redMem.renderTargetBytes, rt: redMem.breakdown.filter((x: any) => x.category === "renderTarget").map((x: any) => `${x.format} ${x.w}`), meanAbsDiff: rdiff };
    await setShadow({ redTarget: false });
    parts.push(`R 通道 RT 1024：${MB(redMem.renderTargetBytes).toFixed(2)} MB（RGBA ${MB(rgbaRt).toFixed(2)} MB），畫面 mean|Δ| ${rdiff.toFixed(3)}`);
    ok &&= redMem.renderTargetBytes < rgbaRt && rdiff < 1;
    check("S11", "Shadow Map 解析度切換（512／1024／2048；RT 尺寸與記憶體）", ok, parts.join("；"));
  });
  await setShadow({ technique: "pcf", mapSize: 1024 });

  // ======================= K-S12 / 13 bias =======================
  const contactLum = async () => {
    const pr = await lab(page, "shadowProbes()");
    const png = await shot(page);
    const p = await proj(...(pr.cubeShadowContact as [number, number, number]));
    const lit = await litRef(png);
    const [v] = await analyze(page, png, [{ t: "mean", rect: box(p, 0.0025) }]);
    return v / lit;
  };
  await zone("sEdge");
  await guard("S12", "Bias 調整正常（值套用；Bias 越大接觸處越亮＝Peter Panning 方向正確）", async () => {
    const vals: number[] = [];
    const steps = [0.00005, 0.005, 0.05];
    for (const b of steps) {
      await setShadow({ bias: b, normalBias: 0 });
      const i = await lab(page, "shadowInfo()");
      if (Math.abs(i.config.bias - b) > 1e-12) throw new Error(`bias not applied ${i.config.bias}`);
      vals.push(await contactLum());
    }
    await setShadow({ bias: DEFAULT_SHADOW.bias, normalBias: DEFAULT_SHADOW.normalBias });
    const ok = vals[0]! < 0.75 && vals[2]! > vals[0]! + 0.05 && vals[1]! >= vals[0]! - 0.03;
    check("S12", "Bias 調整正常（值套用；Bias 越大接觸處越亮＝Peter Panning 方向正確）", ok, `立方體背光側接觸點亮度／受光地面：bias ${steps.map((b, k) => `${b} → ${vals[k]!.toFixed(3)}`).join("；")}`);
    result.biasContact = steps.map((b, k) => ({ bias: b, ratio: vals[k] }));
  });
  await guard("S13", "Normal Bias 調整正常（值套用；渲染隨之改變）", async () => {
    const vals: number[] = [];
    const steps = [0, 0.05, 0.4];
    for (const nb of steps) {
      await setShadow({ normalBias: nb });
      const i = await lab(page, "shadowInfo()");
      if (Math.abs(i.config.normalBias - nb) > 1e-12) throw new Error(`normalBias not applied ${i.config.normalBias}`);
      vals.push(await contactLum());
    }
    await setShadow({ bias: DEFAULT_SHADOW.bias, normalBias: DEFAULT_SHADOW.normalBias });
    const ok = vals[2]! > vals[0]! + 0.03;
    check("S13", "Normal Bias 調整正常（值套用；渲染隨之改變）", ok, `接觸點亮度比：normalBias ${steps.map((b, k) => `${b} → ${vals[k]!.toFixed(3)}`).join("；")}`);
    result.normalBiasContact = steps.map((b, k) => ({ normalBias: b, ratio: vals[k] }));
  });

  // ======================= K-S14 alpha cutout =======================
  await guard("S14", "Alpha Cutout 陰影正常（50% 鏤空板投影約 50%，不是整片黑色矩形；葉片斑駁）", async () => {
    await zone("sFoliage");
    const pr = await lab(page, "shadowProbes()");
    const c = pr.holesShadowCenter as [number, number, number];
    const png = await shot(page, `${shotDir}/12_foliage_dappled.png`);
    screens.push({ file: "12_foliage_dappled.png", caption: "植被斑駁陰影（程序葉片 Alpha Cutout，PCF 1024）" });
    const a = await proj(c[0] - 0.55, 0, c[2] - 0.55), b = await proj(c[0] + 0.55, 0, c[2] + 0.55);
    const rect: Rect = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    const lit = (await groundLit(png, [[c[0] - 2.5, 0, c[2] - 2.5], [c[0] + 2.8, 0, c[2] - 2.5]])).reduce((x, y) => x + y, 0) / 2;
    // canopy shadow under the tree (ground below the crown along the light)
    const si = await lab(page, "sunInfo()");
    const d = si.direction as number[];
    const cc = [62 + (d[0]! / -d[1]!) * 3.9, 2 + (d[2]! / -d[1]!) * 3.9];
    const ca = await proj(cc[0]! - 2, 0, cc[1]! - 2), cb = await proj(cc[0]! + 2, 0, cc[1]! + 2);
    const crect: Rect = [Math.min(ca.x, cb.x), Math.min(ca.y, cb.y), Math.max(ca.x, cb.x), Math.max(ca.y, cb.y)];
    const [holes, canopy, canopyHf] = await analyze(page, png, [{ t: "dark", rect, thr: lit * 0.85 }, { t: "dark", rect: crect, thr: lit * 0.85 }, { t: "hf", rect: crect }]);
    const ok = a.visible && b.visible && holes > 0.3 && holes < 0.72 && canopy > 0.2 && canopy < 0.95 && canopyHf > 1;
    check("S14", "Alpha Cutout 陰影正常（50% 鏤空板投影約 50%，不是整片黑色矩形；葉片斑駁）", ok, `鏤空板投影暗像素 ${(holes * 100).toFixed(1)}%（期望約 50%，若忽略 Alpha 會接近 100%）；樹冠下暗像素 ${(canopy * 100).toFixed(1)}%、細節能量 ${canopyHf.toFixed(2)}`);
  });

  // ======================= K-S15 cast / receive =======================
  await guard("S15", "陰影投射與接收設定正確（只投射所選區域；標籤與走道不投射；全部接收）", async () => {
    const names: string[] = await lab(page, "casterNames()");
    const recv: { name: string; receive: boolean }[] = await lab(page, "receivers()");
    const info = await lab(page, "shadowInfo()");
    const enabledShadowMeshes = recv.filter((r) => r.name.startsWith("shadow:"));
    const ok = names.length > 0 && names.every((n) => n.startsWith("shadow:")) && !names.some((n) => n.startsWith("label:") || n.includes("walkway")) && enabledShadowMeshes.every((r) => r.receive) && recv.some((r) => r.name === "lab:ground" && r.receive) && !recv.some((r) => r.name.startsWith("matrix:"));
    check("S15", "陰影投射與接收設定正確（只投射所選區域；標籤與走道不投射；全部接收）", ok, `投射 ${names.length}（區域內 ${info.groupCasters}）；啟用中網格 ${recv.length}，Stage 1.1 測試區已停用 ${!recv.some((r) => r.name.startsWith("matrix:"))}；地面接收 ${recv.find((r) => r.name === "lab:ground")?.receive}`);
  });

  // ======================= remaining evidence shots =======================
  // contact / rock / wood / presets
  await zone("sContact");
  const contactPng = await shot(page, `${shotDir}/08_contact.png`);
  screens.push({ file: "08_contact.png", caption: "接地感近景（PCF 1024，午後 B）" });
  await lab(page, "lookAt(47, 0.4, 1, 3.2, -Math.PI/2 + 0.5, 1.2)");
  await settle(page);
  await shot(page, `${shotDir}/09_rock_shadow.png`);
  screens.push({ file: "09_rock_shadow.png", caption: "岩石陰影近景（KTX2 PBR）" });
  await lab(page, "lookAt(49.2, 0.3, 0.9, 2.8, -Math.PI/2 - 0.4, 1.2)");
  await settle(page);
  await shot(page, `${shotDir}/10_wood_shadow.png`);
  screens.push({ file: "10_wood_shadow.png", caption: "木材堆疊陰影近景（KTX2 PBR）" });
  const presetShots: { png: Buffer; caption: string }[] = [];
  for (const [id, cap] of [["morning", "A 上午柔和 5000 K 仰角 32°"], ["afternoon", "B 午後自然 5600 K 仰角 52°"], ["low", "C 低角度暖光 3400 K 仰角 11°"]] as const) {
    await ev(page, `window.__BTA__.lab.sunPreset('${id}')`);
    await zone("sContact");
    const png = await shot(page, `${shotDir}/14_sun_${id}.png`);
    screens.push({ file: `14_sun_${id}.png`, caption: `${cap}（曝光固定 1.0、IBL C）` });
    presetShots.push({ png, caption: cap });
  }
  await ev(page, "window.__BTA__.lab.sunPreset('afternoon')");
  // range: single PCF vs CSM 2 / 3
  const rangeShots: { png: Buffer; caption: string }[] = [];
  for (const [file, cfg, cap] of [["13_range_pcf1024", { technique: "pcf", mapSize: 1024, distance: 150 }, "單張 PCF 1024，150 m"], ["07_csm2", { technique: "csm", cascades: 2, csmFilter: "pcf", distance: 60 }, "CSM 2 層 + PCF，60 m"], ["07_csm3", { technique: "csm", cascades: 3, csmFilter: "pcf", distance: 60 }, "CSM 3 層 + PCF，60 m"]] as const) {
    const sup = await ev(page, `window.__BTA__.lab.shadowSupport(${JSON.stringify(cfg)})`);
    if (!sup.ok) continue;
    await setShadow(cfg);
    await zone("sRange");
    const png = await shot(page, `${shotDir}/${file}.png`);
    screens.push({ file: `${file}.png`, caption: `遠近走廊：${cap}` });
    rangeShots.push({ png, caption: cap });
  }

  // ======================= K-S16 camera motion =======================
  await guard("S16", "鏡頭移動時陰影正常（連續序列：陰影覆蓋變化平順、全程就緒）", async () => {
    await setShadow({ technique: "csm", cascades: 3, csmFilter: "pcf", distance: 60 });
    await zone("sRange");
    const seq: { png: Buffer; caption: string }[] = [];
    const dark: number[] = [];
    let readyAll = true;
    for (let i = 0; i < 16; i++) {
      // walk the camera 1 m along the corridor per frame (cascade transitions pass through the posts)
      const v = SHADOW_CAMERAS.sRange;
      await lab(page, `lookAt(${v.target[0]}, ${v.target[1]}, ${v.target[2] - i}, ${v.r}, ${v.alpha}, ${v.beta})`);
      await frames(page, 3);
      const png = await shot(page, `${seqDir}/csm3_walk_${String(i).padStart(2, "0")}.png`);
      seq.push({ png, caption: `#${i} 前進 ${i} m` });
      // fixed WORLD patch around the shadow of the 20 m post: the same world shadow must keep a
      // stable coverage while the camera approaches (cascade hand-over, filtering) — flicker/jumps show up here
      const post = (await lab(page, "shadowProbes()")).rangePosts[3] as [number, number, number];
      const sdir = (await lab(page, "sunInfo()")).direction as number[];
      const hz2 = Math.hypot(sdir[0]!, sdir[2]!);
      const corners: [number, number, number][] = [];
      for (const along of [-0.2, 1.8]) for (const across of [-0.6, 0.6]) corners.push([post[0] + (sdir[0]! / hz2) * along - (sdir[2]! / hz2) * across, 0.05, post[2] + (sdir[2]! / hz2) * along + (sdir[0]! / hz2) * across]);
      const ps = await Promise.all(corners.map((q) => proj(...q)));
      const lit = (await groundLit(png, [[post[0] - (sdir[0]! / hz2) * 1.5, 0.05, post[2] - (sdir[2]! / hz2) * 1.5]]))[0]!;
      dark.push((await analyze(page, png, [{ t: "dark", rect: [Math.min(...ps.map((q) => q.x)), Math.min(...ps.map((q) => q.y)), Math.max(...ps.map((q) => q.x)), Math.max(...ps.map((q) => q.y))], thr: lit * 0.85 }]))[0]);
      readyAll &&= (await lab(page, "shadowInfo()")).ready;
    }
    const jumps = dark.slice(1).map((v, k) => Math.abs(v - dark[k]!));
    writeFileSync(`${shotDir}/16_camera_sequence.png`, await sheet(page, seq, "鏡頭連續移動序列（CSM 3 層 + PCF，每格前進 1 m）— 檢查陰影閃爍與 Cascade 交界", 4));
    screens.push({ file: "16_camera_sequence.png", caption: "連續鏡頭移動序列（16 格）" });
    // orbit sequence on the edge area (rotation shimmer)
    await setShadow({ technique: "pcf", mapSize: 1024 });
    await zone("sEdge");
    const orbit: { png: Buffer; caption: string }[] = [];
    const v2 = SHADOW_CAMERAS.sEdge;
    for (let i = 0; i < 8; i++) {
      await lab(page, `lookAt(${v2.target.join(", ")}, ${v2.r}, ${v2.alpha + i * 0.01}, ${v2.beta})`);
      await frames(page, 3);
      orbit.push({ png: await shot(page, `${seqDir}/pcf_orbit_${i}.png`), caption: `#${i} 旋轉 ${(i * 0.57).toFixed(1)}°` });
    }
    const orbitDiffs: number[] = [];
    for (let i = 1; i < orbit.length; i++) orbitDiffs.push((await analyze(page, orbit[i]!.png, [{ t: "diff", other: orbit[i - 1]!.png.toString("base64"), rect: await edgeShadowRect() }]))[0]);
    writeFileSync(`${shotDir}/16_orbit_sequence.png`, await sheet(page, orbit, "小角度環繞序列（PCF 1024，每格 0.57°）", 4));
    const ok = readyAll && Math.max(...jumps) < 0.08 && Math.max(...orbitDiffs) < 8;
    check("S16", "鏡頭移動時陰影正常（連續序列：陰影覆蓋變化平順、全程就緒）", ok, `20 m 柱影固定區域 16 格暗像素比例 ${dark.map((v) => (v * 100).toFixed(1)).join("/")}%，最大跳動 ${(Math.max(...jumps) * 100).toFixed(1)}%；環繞相鄰幀 mean|Δ| ${orbitDiffs.map((v) => v.toFixed(2)).join("/")}`, "browser-sim");
    result.motion = { corridorDark: dark, corridorJumps: jumps, orbitDiffs };
  });

  // ======================= K-S17 reset camera =======================
  await guard("S17", "回到預設鏡頭正常", async () => {
    await zone("sContact");
    await lab(page, "lookAt(10, 5, 10, 30, 1, 0.5)");
    await ev(page, "window.__BTA__.lab.shadowCmd('camera:reset')");
    await frames(page, 2);
    const cs = await lab(page, "camState()");
    const v = SHADOW_CAMERAS.sContact;
    const ok = Math.abs(cs.alpha - v.alpha) < 1e-6 && Math.abs(cs.beta - v.beta) < 1e-6 && Math.abs(cs.radius - v.r) < 1e-6 && cs.target.every((x: number, i: number) => Math.abs(x - v.target[i]!) < 1e-6);
    check("S17", "回到預設鏡頭正常", ok, `鏡頭 ${JSON.stringify(cs)}`);
  });

  // ======================= K-S18/19/20 switching & release =======================
  await zone("sEdge");
  const take = async () => ({ counts: await lab(page, "sceneCounts()"), rt: (await lab(page, "memory()")).renderTargetBytes, rts: (await lab(page, "memory()")).breakdown.filter((x: any) => x.category === "renderTarget").length });
  await setShadow({ ...DEFAULT_SHADOW });
  const before = await take();
  const info0 = await lab(page, "shadowInfo()");
  const order = ["hard", "pcf", "pcss", "csm", "off"];
  const switchTimes: number[] = [];
  let switchErr = "";
  let fromOff = 0;
  let prevTech = "pcf";
  await guard("S18", "連續切換陰影模式 20 次", async () => {
    for (let i = 0; i < 20; i++) {
      const t = order[i % order.length]!;
      const sup = await ev(page, `window.__BTA__.lab.shadowSupport({ technique: '${t}' })`);
      if (!sup.ok) continue;
      try {
        if (prevTech === "off" && t !== "off") fromOff++;
        prevTech = t;
        const r = await setShadow({ technique: t });
        switchTimes.push(r.ms);
        const inf = await lab(page, "shadowInfo()");
        if (inf.config.technique !== t || !inf.ready) switchErr = `#${i} ${t} state ${inf.config.technique} ready ${inf.ready}`;
      } catch (e) {
        switchErr = String(e);
      }
    }
    if (prevTech === "off") fromOff++;
    await setShadow({ technique: "pcf" });
    check("S18", "連續切換陰影模式 20 次", !switchErr && switchTimes.length >= 16, `${switchTimes.length} 次；切換時間 最短 ${Math.min(...switchTimes).toFixed(0)} / 最長 ${Math.max(...switchTimes).toFixed(0)} ms ${switchErr}`);
  });
  const after = await take();
  const info1 = await lab(page, "shadowInfo()");
  await guard("S19", "舊 Shadow Generator 正確釋放（每次重建都先釋放上一個）", async () => {
    const rebuilt = info1.rebuilds - info0.rebuilds;
    const disposed = info1.disposedGenerators - info0.disposedGenerators;
    const ok = rebuilt >= 16 && disposed === rebuilt - fromOff && after.counts.engineTextures === before.counts.engineTextures;
    check("S19", "舊 Shadow Generator 正確釋放（每次重建都先釋放上一個）", ok, `重建 ${rebuilt}、釋放 ${disposed}（其中 ${fromOff} 次由「關閉」重建，無舊 Generator 可釋放）；引擎貼圖 ${before.counts.engineTextures} → ${after.counts.engineTextures}`);
  });
  await guard("S20", "Render Target 無持續增加", async () => {
    const ok = after.rt === before.rt && after.rts === before.rts && after.counts.textures === before.counts.textures;
    check("S20", "Render Target 無持續增加", ok, `RT ${MB(before.rt).toFixed(2)} → ${MB(after.rt).toFixed(2)} MB；RT 數 ${before.rts} → ${after.rts}；場景貼圖 ${before.counts.textures} → ${after.counts.textures}`);
  });

  // ======================= K-S21 background =======================
  await guard("S21", "背景切換後陰影正常", async () => {
    await zone("sEdge");
    const a = await shot(page);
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
    const b = await shot(page);
    const [d] = await analyze(page, b, [{ t: "diff", other: a.toString("base64"), rect: [0, 0, 1, 1] }]);
    const i = await lab(page, "shadowInfo()");
    check("S21", "背景切換後陰影正常", d < 1 && i.ready && i.generator === "ShadowGenerator", `mean|Δ| ${d.toFixed(3)}；${i.label} ready ${i.ready}`);
  });

  // ======================= K-S22 context lost ×3 =======================
  await guard("S22", "Context Lost 連續恢復 3 次（CSM 3 層，陰影與畫面一致、RT 不增加）", async () => {
    await setShadow({ technique: "csm", cascades: 3, csmFilter: "pcf", distance: 60 });
    await zone("sRange");
    const base = await shot(page);
    const rt0 = (await lab(page, "memory()")).renderTargetBytes;
    const diffs: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t = (await snap(page)).totals.testRecovered;
      if (!(await ev(page, "window.__BTA__.test.loseContext(600)"))) throw new Error("loseContext refused");
      for (let i = 0; i < 600; i++) {
        if ((await snap(page)).totals.testRecovered > t) break;
        await sleep(100);
      }
      await settle(page);
      await sleep(500);
      const p = await shot(page, k === 0 ? `${shotDir}/17_context_restore_csm3.png` : undefined);
      diffs.push((await analyze(page, p, [{ t: "diff", other: base.toString("base64"), rect: [0, 0, 1, 1] }]))[0]);
    }
    const rt1 = (await lab(page, "memory()")).renderTargetBytes;
    const tot = (await snap(page)).totals;
    const i = await lab(page, "shadowInfo()");
    const ok = diffs.every((d) => d < 1.5) && rt0 === rt1 && tot.naturalLost === 0 && i.ready && i.generator === "CascadedShadowGenerator";
    check("S22", "Context Lost 連續恢復 3 次（CSM 3 層，陰影與畫面一致、RT 不增加）", ok, `mean|Δ| ${diffs.map((d) => d.toFixed(3)).join("/")}；RT ${MB(rt0).toFixed(2)}→${MB(rt1).toFixed(2)} MB；自然遺失 ${tot.naturalLost}`);
    await setShadow({ technique: "pcf" });
  });

  // ======================= per-mode cost table (SwiftShader) =======================
  await zone("sEdge");
  const modes: [string, Record<string, unknown>][] = [
    ["off", { technique: "off" }],
    ["hard-1024", { technique: "hard", mapSize: 1024 }],
    ["pcf-512", { technique: "pcf", mapSize: 512 }],
    ["pcf-1024", { technique: "pcf", mapSize: 1024 }],
    ["pcf-1024-r", { technique: "pcf", mapSize: 1024, redTarget: true }],
    ["pcf-2048", { technique: "pcf", mapSize: 2048 }],
    ["pcss-1024", { technique: "pcss", mapSize: 1024 }],
    ["csm2-pcf-1024", { technique: "csm", cascades: 2, csmFilter: "pcf", mapSize: 1024 }],
    ["csm3-pcf-1024", { technique: "csm", cascades: 3, csmFilter: "pcf", mapSize: 1024 }],
    ["csm3-pcf-1024-r", { technique: "csm", cascades: 3, csmFilter: "pcf", mapSize: 1024, redTarget: true }],
    ["csm2-pcf-1024-r", { technique: "csm", cascades: 2, csmFilter: "pcf", mapSize: 1024, redTarget: true }],
    ["csm3-pcss-1024", { technique: "csm", cascades: 3, csmFilter: "pcss", mapSize: 1024 }],
    ["csm3-pcf-2048", { technique: "csm", cascades: 3, csmFilter: "pcf", mapSize: 2048 }],
  ];
  for (const [key, cfg] of modes) {
    const sup = await ev(page, `window.__BTA__.lab.shadowSupport(${JSON.stringify(cfg)})`);
    if (!sup.ok) {
      modeTable.push({ key, unsupported: sup.reason });
      continue;
    }
    const sw = await setShadow({ distance: cfg.technique === "csm" ? 60 : DEFAULT_SHADOW.distance, redTarget: false, ...cfg });
    for (const z of ["sEdge", "sRange"]) {
      await zone(z);
      const s0 = await snap(page);
      const t0 = Date.now();
      await sleep(2500);
      const s1 = await snap(page);
      const ms = (Date.now() - t0) / Math.max(1, s1.perf.totalFrames - s0.perf.totalFrames);
      const st = (await snap(page)).status;
      const info = await lab(page, "shadowInfo()");
      const mem = await lab(page, "memory()");
      modeTable.push({ key, zone: z, switchMs: sw.ms, compileMs: sw.compileMs, frameMsSwiftShader: ms, drawCalls: st.counters.drawCalls, shadowDrawCalls: info.shadowDrawCalls, casters: info.activeCasters, rtBytes: mem.renderTargetBytes, totalGpuBytes: mem.totalBytes, rt: mem.breakdown.filter((x: any) => x.category === "renderTarget").map((x: any) => `${x.name}:${x.format}:${x.w}`) });
    }
  }
  result.modeTable = modeTable;
  await setShadow({ ...DEFAULT_SHADOW });

  // full Shadow Lab overview and sheets
  await zone("sEdge");
  await lab(page, "lookAt(60, 0, -30, 58, 0.35, 0.9)");
  await settle(page);
  await shot(page, `${shotDir}/15_shadow_lab_full.png`);
  screens.push({ file: "15_shadow_lab_full.png", caption: "Shadow Lab 完整畫面（S1–S4，PCF 1024，午後 B）" });
  await zone("sEdge");
  const techSheet = [{ png: readFileSync(`${shotDir}/01_none.png`), caption: "無陰影" }, ...techniques.filter(([f]) => techShots[f]).map(([f, , c]) => ({ png: techShots[f]!, caption: c }))];
  writeFileSync(`${shotDir}/cmp_techniques.png`, await sheet(page, techSheet, "陰影技術比較（同鏡頭／太陽 B／曝光 1.0／IBL C）", 3, [0.08, 0.1, 0.92, 0.95]));
  writeFileSync(`${shotDir}/cmp_resolution.png`, await sheet(page, resShots, "Shadow Map 解析度比較（PCF，同鏡頭）", 3, [0.25, 0.3, 0.85, 0.9]));
  if (rangeShots.length) writeFileSync(`${shotDir}/cmp_range_cascades.png`, await sheet(page, rangeShots, "遠近走廊：單張 vs CSM 2／3 層（同鏡頭）", 3));
  writeFileSync(`${shotDir}/cmp_sun_presets.png`, await sheet(page, presetShots, "測試光照 A／B／C（接地感區；曝光、IBL、陰影設定固定）", 3));
  void contactPng;

  // ======================= K-S23 KTX2 + HDRI untouched =======================
  await guard("S23", "KTX2 材質及 HDRI 不受影響", async () => {
    const k = await lab(page, "ktxRecords()");
    const env = await lab(page, "envInfo()");
    const mem = await lab(page, "memory()");
    const ok = k.length === 9 && k.every((r: any, i: number) => r.container === "KTX2" && r.loaded && r.gpuFormat === baseKtx[i].gpuFormat) && env.iblLoaded && env.bgLoaded && env.iblSize === baseEnv.iblSize && mem.materialTextureBytes === baseMem.materialTextureBytes;
    check("S23", "KTX2 材質及 HDRI 不受影響", ok, `KTX2 ${k.length} 張 ${[...new Set(k.map((r: any) => r.gpuFormat))].join(",")}；材質貼圖 ${MB(mem.materialTextureBytes).toFixed(2)} MB（開始 ${MB(baseMem.materialTextureBytes).toFixed(2)}）；IBL ${env.iblSize}²`);
  });

  // ======================= K-S24 HUD / report =======================
  await guard("S24", "HUD 及診斷數據一致（陰影欄位）", async () => {
    await page.evaluate(() => {
      const t = document.getElementById("hudToggle")!;
      if (t.textContent?.includes("展開")) t.click();
    });
    await sleep(1200);
    const hud = await page.evaluate(() => {
      const o: Record<string, string> = {};
      document.querySelectorAll<HTMLElement>("[data-k^='sh.']").forEach((el) => (o[el.dataset.k!] = (el.textContent ?? "").replace(" ⚠", "")));
      return o;
    });
    const rep: string = await ev(page, "window.__BTA__.report()");
    const j = JSON.parse(rep.split("---JSON---\n")[1]!);
    const sh = j.lab?.shadowHud ?? {};
    const keys = ["sh.tech", "sh.size", "sh.cascades", "sh.splits", "sh.maps", "sh.distance", "sh.casters", "sh.draws", "sh.rtFormat", "sh.rtMem", "sh.sunDir", "sh.sunInt", "sh.bias", "sh.quality", "sh.compile", "sh.switch", "sh.passTime", "sh.perMode"];
    const stable = ["sh.tech", "sh.size", "sh.cascades", "sh.maps", "sh.distance", "sh.casters", "sh.rtFormat", "sh.rtMem", "sh.sunDir", "sh.sunInt", "sh.bias", "sh.quality", "sh.switch"];
    const missing = keys.filter((k) => hud[k] === undefined || sh[k] === undefined);
    const mism = stable.filter((k) => hud[k] !== sh[k]).map((k) => `${k}: HUD "${hud[k]}" ≠ 報告 "${sh[k]}"`);
    const marks = (hud["sh.rtMem"] ?? "").includes("Estimated") && (hud["sh.passTime"] ?? "").startsWith("Unavailable");
    const ok = missing.length === 0 && mism.length === 0 && marks && !!j.lab?.shadow && !!j.lab?.sun;
    check("S24", "HUD 及診斷數據一致（陰影欄位）", ok, [...mism, ...(missing.length ? [`missing ${missing.join(",")}`] : []), marks ? "" : "Estimated/Unavailable 標示錯誤"].filter(Boolean).join(" | ") || `${keys.length} 欄位；${stable.length} 項一致`);
    result.hud = hud;
  });

  // ======================= K-S25 errors =======================
  await guard("S25", "無 JS Error、NaN 及 Infinity", async () => {
    const t = (await snap(page)).totals;
    const ok = pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0;
    check("S25", "無 JS Error、NaN 及 Infinity", ok, `pageErrors ${pageErrors.length}; console errors ${consoleErrors.length}; jsErrors ${t.jsErrors}; rejections ${t.rejections}; NaN/Inf ${t.nonFinite}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}${pageErrors.length ? "：" + pageErrors.slice(0, 3).join(" | ") : ""}`);
    result.consoleErrors = consoleErrors;
    result.pageErrors = pageErrors;
  });

  result.finalMemory = await lab(page, "memory()");
  await browser.close();
  exitCode = checks.length === 25 && checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
} finally {
  result.checks = checks;
  result.screens = screens;
  result.passed = checks.filter((c) => c.pass).length;
  result.total = 25;
  result.serverLogTail = serverLog.slice(-2000);
  writeFileSync(out, JSON.stringify(result, null, 2));
  server.kill();
  console.log(`\n${result.passed}/25 shadow checks passed → ${out}`);
  process.exit(exitCode);
}
