/**
 * Stage 1.1 Rendering Lab — browser simulation tests + visual evidence.
 * Runs the production build under /beyond-the-azure/ in headless Chromium (SwiftShader).
 * [瀏覽器模擬測試] — NOT an iPhone result and NOT an art acceptance.
 * Screenshots are real-time renders from this software GPU; all comparison shots use the same
 * viewport (1280×720, DPR 1), camera and non-compared settings.
 *
 * Usage: tsx scripts/e2e-lab.ts [outJson] [screenDir]   (requires GITHUB_PAGES=true vite build)
 */
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { validateLabManifest, type LabManifest } from "../src/assets/labAssets.ts";
import { hexToLinear, SWATCHES } from "../src/lab/labPresets.ts";

const out = process.argv[2] ?? "reports/stage1-1-lab-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage1-1/screens";
const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Check = { id: string; name: string; kind: "browser-sim" | "logic"; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (id: string, name: string, pass: boolean, detail = "") => {
  checks.push({ id, name, kind: "browser-sim", pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id} ${name}${detail ? "  — " + detail : ""}`);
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
  for (let i = 0; i < 200; i++) {
    const ok = await ev(page, "window.__BTA__.test.health().sceneReady && window.__BTA__.test.health().materialsReady");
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

async function shot(page: Page, name?: string): Promise<Buffer> {
  await hideUi(page, true);
  await frames(page, 3);
  const buf = await page.screenshot({ type: "png" });
  await hideUi(page, false);
  if (name) writeFileSync(`${shotDir}/${name}.png`, buf);
  return buf;
}

type Rect = [number, number, number, number]; // x0,y0,x1,y1 fractions
type RegionStat = { lum: number; std: number; r: number; g: number; b: number };
async function regions(page: Page, png: Buffer, rects: Rect[]): Promise<RegionStat[]> {
  return page.evaluate(async ([b64, rs]) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    return (rs as number[][]).map(([x0, y0, x1, y1]) => {
      const X0 = Math.floor(x0! * c.width), Y0 = Math.floor(y0! * c.height);
      const W = Math.max(1, Math.floor((x1! - x0!) * c.width)), H = Math.max(1, Math.floor((y1! - y0!) * c.height));
      const d = g.getImageData(X0, Y0, W, H).data;
      let s = 0, s2 = 0, r = 0, gg = 0, bb = 0;
      const n = d.length / 4;
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
        s += l; s2 += l * l; r += d[i]!; gg += d[i + 1]!; bb += d[i + 2]!;
      }
      const m = s / n;
      return { lum: m, std: Math.sqrt(Math.max(0, s2 / n - m * m)), r: r / n, g: gg / n, b: bb / n };
    });
  }, [png.toString("base64"), rects] as const);
}

/** Luminance-weighted horizontal centroid of the bright part of a region, −1 (left) … +1 (right). */
async function brightCentroidX(page: Page, png: Buffer, rect: Rect): Promise<number> {
  return page.evaluate(async ([b64, r]) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const [x0, y0, x1, y1] = r as number[];
    const X0 = Math.floor(x0! * c.width), Y0 = Math.floor(y0! * c.height), W = Math.floor((x1! - x0!) * c.width), H = Math.floor((y1! - y0!) * c.height);
    const d = g.getImageData(X0, Y0, W, H).data;
    let mean = 0;
    for (let i = 0; i < d.length; i += 4) mean += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    mean /= d.length / 4;
    let wsum = 0, xsum = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const l = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]! - mean;
      if (l <= 0) continue;
      wsum += l;
      xsum += l * ((x + 0.5) / W * 2 - 1);
    }
    return wsum > 0 ? xsum / wsum : 0;
  }, [png.toString("base64"), rect] as const);
}

/** Mean absolute RGB difference of two screenshots inside a region (0..255). */
/** High-frequency detail energy: mean |Δx|+|Δy| of luminance inside a region. */
async function hfEnergy(page: Page, png: Buffer, rect: Rect): Promise<number> {
  return page.evaluate(async ([b64, r]) => {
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
    const d = g.getImageData(Math.floor(x0! * c.width), Math.floor(y0! * c.height), W, H).data;
    const L = (x: number, y: number) => { const i = (y * W + x) * 4; return 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!; };
    let e = 0, n = 0;
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { e += Math.abs(L(x + 1, y) - L(x, y)) + Math.abs(L(x, y + 1) - L(x, y)); n++; }
    return n ? e / n : 0;
  }, [png.toString("base64"), rect] as const);
}

async function pngDiff(page: Page, a: Buffer, b: Buffer, rect: Rect): Promise<number> {
  return page.evaluate(async ([x, y, r]) => {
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
      return g.getImageData(Math.floor(x0! * c.width), Math.floor(y0! * c.height), Math.floor((x1! - x0!) * c.width), Math.floor((y1! - y0!) * c.height)).data;
    };
    const da = await load(x as string);
    const db = await load(y as string);
    let d = 0;
    for (let i = 0; i < da.length; i += 4) d += (Math.abs(da[i]! - db[i]!) + Math.abs(da[i + 1]! - db[i + 1]!) + Math.abs(da[i + 2]! - db[i + 2]!)) / 3;
    return d / (da.length / 4);
  }, [a.toString("base64"), b.toString("base64"), rect] as const);
}

async function meshRect(page: Page, name: string, shrink = 0.6): Promise<Rect> {
  const p = await lab(page, `project(${JSON.stringify(name)})`);
  if (!p) throw new Error(`mesh not found: ${name}`);
  const r = p.r * shrink;
  const ry = r * (1280 / 720);
  return [Math.max(0, p.x - r), Math.max(0, p.y - ry), Math.min(1, p.x + r), Math.min(1, p.y + ry)];
}

const server = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_PAGES: "true" } });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += String(d)));
server.stderr.on("data", (d) => (serverLog += String(d)));

let exitCode = 1;
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), environment: "headless Chromium, SwiftShader software GPU — browser simulation, NOT iPhone, NOT art acceptance", base: BASE, viewport: "1280x720 @1x" };
const shots: string[] = [];
try {
  mkdirSync(shotDir, { recursive: true });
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
  await context.addInitScript({ content: "window.__name = (f) => f;" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const responses: { status: number; url: string }[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("response", (r) => responses.push({ status: r.status(), url: r.url() }));
  page.on("requestfailed", (r) => responses.push({ status: 0, url: r.url() }));

  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.ready === true || (window as any).__BTA__?.bootError, null, { timeout: 60000 });
  for (let i = 0; i < 600; i++) {
    if ((await lab(page, "ready()")) || (await lab(page, "error()"))) break;
    await sleep(100);
  }
  const labErr = await lab(page, "error()");
  if (labErr) throw new Error(`lab error: ${labErr}`);
  await settle(page);

  // ---------- 1 HDRI loaded ----------
  const env = await lab(page, "envInfo()");
  const envReq = responses.filter((r) => r.url.endsWith(".env"));
  check("S01", "HDRI 正常載入（IBL 與背景 .env）", env.iblLoaded && env.bgLoaded && env.iblSize === 256 && env.bgSize === 512 && envReq.length >= 2 && envReq.every((r) => r.status === 200),
    `ibl ${env.iblSize}² ${env.iblTexelFormat} ${Math.round(env.iblLoadMs)} ms, bg ${env.bgSize}² ${env.bgTexelFormat} ${Math.round(env.bgLoadMs)} ms, requests ${envReq.map((r) => r.status).join("/")}`);

  // ---------- 2 environment initialised ----------
  let es = await lab(page, "envState()");
  const dom = env.dominantDir as number[] | null;
  const sunAligned = !!dom && !!es.sunDir && Math.abs(es.sunDir[0] + dom[0]) < 1e-3 && Math.abs(es.sunDir[1] + dom[1]) < 1e-3 && Math.abs(es.sunDir[2] + dom[2]) < 1e-3;
  check("S02", "環境貼圖初始化（scene.environmentTexture、球諧主方向、太陽方向對齊）", es.envTexture === "env:ibl" && Math.abs(es.envIntensity - 1) < 1e-6 && !!dom && sunAligned,
    `env=${es.envTexture} intensity=${es.envIntensity} dominant=${dom?.map((v) => v.toFixed(3))} sun=${es.sunDir?.map((v: number) => v.toFixed(3))}`);

  // ---------- 2b IBL light direction vs computed sun direction (rotation sign) ----------
  await lab(page, "zone('matrix')");
  await lab(page, "sun(false)");
  const dirChecks: string[] = [];
  let dirOk = true;
  for (const [delta, label] of [[-90, 90], [180, 270]] as const) {
    await lab(page, `rotate(${delta})`);
    await settle(page);
    await sleep(300);
    const st = await lab(page, "envState()");
    const towardLightX = -st.sunDir[0]; // sunDir = light travel direction
    const png = await shot(page);
    const rect = await meshRect(page, "matrix:m0:r1", 0.9);
    const mid = (rect[0] + rect[2]) / 2;
    const [left, right] = await regions(page, png, [[rect[0], rect[1], mid, rect[3]], [mid, rect[1], rect[2], rect[3]]]);
    const lr = right!.lum - left!.lum; // > 0: right side brighter
    void brightCentroidX;
    const agree = Math.sign(lr) === Math.sign(towardLightX) && Math.abs(lr) > 1.0;
    dirOk &&= agree;
    dirChecks.push(`${label}°: 右−左亮度 ${lr.toFixed(1)}，計算光源 x=${towardLightX.toFixed(2)} ${agree ? "一致" : "不一致"}`);
  }
  await lab(page, "rotate(-90)");
  await lab(page, "sun(true)");
  await settle(page);
  check("S02b", "IBL 實際光照方向與計算的太陽方向一致（僅 IBL 照明的粗糙白球，旋轉 90°/270°）", dirOk, dirChecks.join("；"));

  // ---------- 3 intensity presets + screenshots (natural zone, same camera) ----------
  await lab(page, "zone('natural')");
  const lumByPreset: Record<string, number> = {};
  const intensity: Record<string, number> = {};
  for (const id of ["off", "low", "mid", "high"]) {
    await lab(page, `preset('${id}')`);
    await settle(page);
    await sleep(300);
    const png = await shot(page, `01_hdri_${id}`);
    shots.push(`01_hdri_${id}.png`);
    const [objects] = await regions(page, png, [[0.2, 0.35, 0.8, 0.95]]);
    lumByPreset[id] = objects!.lum;
    intensity[id] = (await lab(page, "envState()")).envIntensity;
  }
  check("S03", "環境光強度切換（A<B<C<D 亮度遞增，數值對應預設）",
    lumByPreset.off! < lumByPreset.low! && lumByPreset.low! < lumByPreset.mid! && lumByPreset.mid! < lumByPreset.high! && intensity.off === 0 && intensity.low === 0.5 && intensity.mid === 1 && intensity.high === 1.6,
    `物件區平均亮度 off ${lumByPreset.off!.toFixed(1)} / low ${lumByPreset.low!.toFixed(1)} / mid ${lumByPreset.mid!.toFixed(1)} / high ${lumByPreset.high!.toFixed(1)}；intensity ${JSON.stringify(intensity)}`);
  result.hdriLuminance = lumByPreset;
  await lab(page, "preset('mid')");
  await settle(page);

  // sky-test camera: objects lower half, sky upper part
  const skyCam = "lookAt(-6, 1.2, 0, 7.5, -Math.PI/2, 1.5)";
  const SKY: Rect = [0.05, 0.02, 0.95, 0.16];
  const OBJ: Rect = [0.25, 0.55, 0.75, 0.92];

  // ---------- 4 rotation ----------
  await lab(page, skyCam);
  await settle(page);
  const r0 = await shot(page);
  await lab(page, "rotate(45)");
  await settle(page);
  es = await lab(page, "envState()");
  const r45 = await shot(page);
  await lab(page, "rotate(-45)");
  await settle(page);
  const es0 = await lab(page, "envState()");
  const rBack = await shot(page);
  const [sky0] = await regions(page, r0, [SKY]);
  const [sky45] = await regions(page, r45, [SKY]);
  const [skyBack] = await regions(page, rBack, [SKY]);
  check("S04", "環境貼圖旋轉（IBL 與背景同步，轉回後一致）",
    Math.abs(es.iblRotationY - es0.iblRotationY - Math.PI / 4) < 1e-6 && Math.abs(es.bgRotationY - es.iblRotationY) < 1e-9 && Math.abs(sky45!.lum - sky0!.lum) + Math.abs(sky45!.b - sky0!.b) > 0.5 && Math.abs(skyBack!.lum - sky0!.lum) < 0.5 && Math.abs(es0.iblRotationY - Math.PI) < 1e-6,
    `rotY ${es.iblRotationY.toFixed(4)}/${es.bgRotationY.toFixed(4)}；天空亮度 ${sky0!.lum.toFixed(2)} → ${sky45!.lum.toFixed(2)} → ${skyBack!.lum.toFixed(2)}`);

  // ---------- 5 background vs IBL independent ----------
  const base5 = await shot(page);
  await lab(page, "ibl(false)");
  await settle(page);
  const iblOff = await shot(page, "05_ibl_off_bg_on");
  await lab(page, "ibl(true)");
  await lab(page, "background(false)");
  await settle(page);
  const bgOff = await shot(page, "05_ibl_on_bg_off");
  await lab(page, "background(true)");
  await settle(page);
  shots.push("05_ibl_off_bg_on.png", "05_ibl_on_bg_off.png");
  const [bS, bO] = await regions(page, base5, [SKY, OBJ]);
  const [iS, iO] = await regions(page, iblOff, [SKY, OBJ]);
  const [gS, gO] = await regions(page, bgOff, [SKY, OBJ]);
  check("S05", "背景天空與 IBL 獨立控制",
    Math.abs(iS!.lum - bS!.lum) < 1.0 && iO!.lum < bO!.lum - 3 && Math.abs(gS!.lum - bS!.lum) > 3 && Math.abs(gO!.lum - bO!.lum) < 1.5,
    `IBL 關：天空 ${bS!.lum.toFixed(1)}→${iS!.lum.toFixed(1)}、物件 ${bO!.lum.toFixed(1)}→${iO!.lum.toFixed(1)}；背景關：天空 →${gS!.lum.toFixed(1)}、物件 →${gO!.lum.toFixed(1)}`);

  // ---------- 6/7 PBR parameters & matrix ----------
  const names: string[] = await lab(page, "materialNames()");
  const matrixNames = names.filter((n) => n.startsWith("matrix:"));
  const bad: string[] = [];
  for (const n of matrixNames) {
    const d = await lab(page, `describe(${JSON.stringify(n)})`);
    const [, m, r] = /matrix:m([\d.]+):r([\d.]+)/.exec(n)!;
    if (Math.abs(d.metallic - Number(m)) > 1e-6 || Math.abs(d.roughness - Number(r)) > 1e-6 || d.metallicTexture !== null) bad.push(n);
  }
  const rock = await lab(page, "describe('lab:rock')");
  check("S06", "PBR 材質參數（自然材質：ORM 係數 1/1、Base Color 白、具三張貼圖）",
    rock.metallic === 1 && rock.roughness === 1 && rock.albedoTexture && rock.bumpTexture && rock.metallicTexture && rock.albedoColor.every((v: number) => v === 1),
    JSON.stringify({ metallic: rock.metallic, roughness: rock.roughness, tex: [rock.albedoTexture, rock.bumpTexture, rock.metallicTexture] }));
  await lab(page, "zone('matrix')");
  await settle(page);
  await shot(page, "02_metal_roughness_matrix");
  shots.push("02_metal_roughness_matrix.png");
  const m00 = await meshRect(page, "matrix:m0:r0", 0.5);
  const m10 = await meshRect(page, "matrix:m1:r0", 0.5);
  const m14 = await meshRect(page, "matrix:m1:r1", 0.5);
  const mx = await regions(page, await shot(page), [m00, m10, m14]);
  check("S07", "Metallic / Roughness 矩陣（25 顆數值正確；粗糙度 0 的金屬高光對比 > 粗糙度 1）",
    matrixNames.length === 25 && bad.length === 0 && mx[1]!.std > mx[2]!.std,
    `materials=${matrixNames.length}, wrong=${bad.join(",") || 0}; 亮度標準差 m0r0 ${mx[0]!.std.toFixed(1)} · m1r0 ${mx[1]!.std.toFixed(1)} · m1r1 ${mx[2]!.std.toFixed(1)}`);

  // ---------- 8 normal map ----------
  await lab(page, "zone('normal')");
  await settle(page);
  await shot(page, "09_normal_strength_0_05_1_2");
  shots.push("09_normal_strength_0_05_1_2.png");
  const nRects = await Promise.all([0, 0.5, 1, 2].map((l) => meshRect(page, `normal:${l}`, 0.45)));
  const nPng = await shot(page);
  const nStats = await Promise.all(nRects.map(async (r) => ({ hf: await hfEnergy(page, nPng, r) })));
  const levels = await Promise.all([0, 0.5, 1, 2].map((l) => lab(page, `describe('lab:rock:normal${l}')`)));
  await lab(page, "zone('natural')");
  await lab(page, "normal(0)");
  await settle(page);
  const nOff = await shot(page, "09b_natural_normal_off");
  await lab(page, "normal(1)");
  await settle(page);
  const nOn = await shot(page, "09b_natural_normal_on");
  shots.push("09b_natural_normal_off.png", "09b_natural_normal_on.png");
  const natRect: Rect = [0.2, 0.35, 0.8, 0.95];
  const natDiff = await pngDiff(page, nOff, nOn, natRect);
  const natHf0 = await hfEnergy(page, nOff, natRect);
  const natHf1 = await hfEnergy(page, nOn, natRect);
  const mono = nStats[0]!.hf < nStats[1]!.hf && nStats[1]!.hf < nStats[2]!.hf && nStats[2]!.hf < nStats[3]!.hf;
  check("S08", "Normal Map 正常運作（強度 0/0.5/1/2 對應；純法線球體高頻細節隨強度單調增加；自然區全域切換生效）",
    levels.map((d) => d.bumpLevel).join() === "0,0.5,1,2" && mono && natHf1 > natHf0 && natDiff > 0.3 && (await lab(page, "describe('lab:rock')")).bumpLevel === 1,
    `純法線球體高頻細節 ${nStats.map((s) => s.hf.toFixed(2)).join(" / ")}；自然區 normal 0→1 高頻 ${natHf0.toFixed(2)}→${natHf1.toFixed(2)}，畫面平均差 ${natDiff.toFixed(2)}`);

  // ---------- 9 ORM + glTF compatibility ----------
  const compat = await lab(page, "gltfCompat()");
  check("S09", "ORM 通道（R=AO, G=粗糙度, B=金屬，線性）且與 Babylon glTF 載入器慣例一致",
    rock.aoFromRed && rock.roughnessFromGreen && rock.metallicFromBlue && rock.metallicGammaSpace === false && compat.ok,
    compat.ok ? `flags OK；glTF 比對一致（invertNormalMap ${rock.invertNormalMapX}/${rock.invertNormalMapY}）` : `diffs: ${compat.diffs.join(" | ")}`);
  result.gltfCompat = compat;

  // ---------- 10 colour space ----------
  const effColor = rock.albedoSRGB; // effective gammaSpace false when hardware sRGB decode is used
  const oneConversion = effColor && ((effColor.srgbBuffer && !effColor.gammaSpace) || (!effColor.srgbBuffer && effColor.gammaSpace));
  const swOk = [] as string[];
  for (const sw of SWATCHES) {
    const d = await lab(page, `describe('color:${sw.id}')`);
    const lin = hexToLinear(sw.srgb);
    if (d.albedoColor.some((v: number, i: number) => Math.abs(v - lin[i]!) > 1e-4)) swOk.push(sw.id);
  }
  const ip = await ev<any>(page, "(() => { const c = window.__BTA__.lab; return null })()");
  void ip;
  await lab(page, "zone('color')");
  await settle(page);
  const cPng = await shot(page, "10_color_space_swatches");
  shots.push("10_color_space_swatches.png");
  const swRects = await Promise.all(SWATCHES.map((s) => meshRect(page, `color:${s.id}`, 0.35)));
  const sw = await regions(page, cPng, swRects);
  const white = sw[1]!, black = sw[2]!, grey = sw[0]!;
  check("S10", "色彩空間（Base Color 只轉換一次、Normal/ORM 線性、色票 albedo 正確、白不剪裁、黑保留細節）",
    !!oneConversion && rock.bumpGammaSpace === false && rock.metallicGammaSpace === false && swOk.length === 0 && Math.max(white.r, white.g, white.b) < 252 && black.lum > 6 && white.lum > grey.lum && grey.lum > black.lum,
    `albedo ${JSON.stringify(effColor)}；色票 RGB 灰 ${[grey.r, grey.g, grey.b].map((v) => v.toFixed(0)).join(",")} 白 ${[white.r, white.g, white.b].map((v) => v.toFixed(0)).join(",")} 黑 ${[black.r, black.g, black.b].map((v) => v.toFixed(0)).join(",")} 綠 ${[sw[3]!.r, sw[3]!.g, sw[3]!.b].map((v) => v.toFixed(0)).join(",")} 木 ${[sw[4]!.r, sw[4]!.g, sw[4]!.b].map((v) => v.toFixed(0)).join(",")} 岩 ${[sw[5]!.r, sw[5]!.g, sw[5]!.b].map((v) => v.toFixed(0)).join(",")}`);
  result.swatchRgb = Object.fromEntries(SWATCHES.map((s, i) => [s.id, sw[i]]));

  // ---------- 11 sharing ----------
  const m0 = await lab(page, "metrics()");
  check("S11", "材質及貼圖共用（3 組素材 × 3 張貼圖 = 9 張 GPU 貼圖；自然區 9 個物件共用 3 個材質；Normal 區 4 個材質共用岩石法線）",
    m0.cache.entries === 9 && m0.cache.refs === 13 && m0.cache.hits === 4 && names.filter((n) => /^lab:(rock|wood|moss)$/.test(n)).length === 3 && m0.textureGpuBreakdown.filter((t: { name: string }) => /_1k\.(jpg|png|ktx2)/.test(t.name)).length === 9,
    `cache entries=${m0.cache.entries} refs=${m0.cache.refs} hits=${m0.cache.hits}; materials=${m0.materials}; textures=${m0.textures}`);

  // ---------- 12 repeated switching ----------
  const c0 = await lab(page, "sceneCounts()");
  for (let i = 0; i < 5; i++) {
    for (const id of ["off", "low", "mid", "high"]) await lab(page, `preset('${id}')`);
    for (const l of [0, 0.5, 1, 2]) await lab(page, `normal(${l})`);
    await lab(page, "ibl(false)");
    await lab(page, "ibl(true)");
    await lab(page, "background(false)");
    await lab(page, "background(true)");
    await lab(page, "rotate(45)");
    await frames(page, 2);
  }
  await lab(page, "preset('mid')");
  await lab(page, "normal(1)");
  for (let i = 0; i < 3; i++) await lab(page, "rotate(-45)");
  await lab(page, "rotate(-45)");
  await lab(page, "rotate(-45)");
  await settle(page);
  const c1 = await lab(page, "sceneCounts()");
  const m1 = await lab(page, "metrics()");
  check("S12", "重複切換（各設定 ×5 輪，共 80 次）不造成資源持續增加",
    c1.materials === c0.materials && c1.textures === c0.textures && c1.engineTextures === c0.engineTextures && m1.cache.entries === m0.cache.entries && (await lab(page, "state()")).rotationDeg === 180,
    `materials ${c0.materials}→${c1.materials}, textures ${c0.textures}→${c1.textures}, engine textures ${c0.engineTextures}→${c1.engineTextures}, cache ${m0.cache.entries}→${m1.cache.entries}; 最長切換 ${Math.round(m1.maxSwitch?.ms ?? 0)} ms (${m1.maxSwitch?.label})`);

  // ---------- 13 camera ----------
  await lab(page, "zone('natural')");
  await settle(page);
  const cam0 = await lab(page, "camera()");
  await page.mouse.move(700, 420);
  await page.mouse.down();
  await page.mouse.move(820, 420, { steps: 8 });
  await page.mouse.up();
  await frames(page, 3);
  const cam1 = await lab(page, "camera()");
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, -400);
  await frames(page, 6);
  const cam2 = await lab(page, "camera()");
  await page.evaluate(() => document.getElementById("labResetCam")?.click());
  await frames(page, 2);
  const cam3 = await lab(page, "camera()");
  check("S13", "鏡頭旋轉及縮放（滑鼠拖曳／滾輪模擬單指旋轉、雙指縮放）及一鍵回到預設",
    Math.abs(cam1.alpha - cam0.alpha) > 0.01 && cam2.radius < cam1.radius && Math.abs(cam3.alpha - cam0.alpha) < 1e-6 && Math.abs(cam3.radius - cam0.radius) < 1e-6,
    `alpha ${cam0.alpha.toFixed(3)}→${cam1.alpha.toFixed(3)}; radius ${cam1.radius.toFixed(2)}→${cam2.radius.toFixed(2)}; reset → ${cam3.alpha.toFixed(3)}/${cam3.radius.toFixed(2)}`);

  // ---------- 14 background / foreground ----------
  const before14 = await shot(page);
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
  const after14 = await shot(page);
  const [b14] = await regions(page, before14, [[0, 0, 1, 1]]);
  const [a14] = await regions(page, after14, [[0, 0, 1, 1]]);
  const e14 = await lab(page, "envState()");
  check("S14", "背景切換後渲染正常（HDRI 與材質保持）", Math.abs(a14!.lum - b14!.lum) < 1 && e14.envTexture === "env:ibl",
    `全畫面亮度 ${b14!.lum.toFixed(2)} → ${a14!.lum.toFixed(2)}`);

  // ---------- 15 context loss ----------
  const before15 = await shot(page);
  const t15 = (await snap(page)).totals.testRecovered;
  if (!(await ev(page, "window.__BTA__.test.loseContext(600)"))) throw new Error("loseContext refused");
  for (let i = 0; i < 400; i++) {
    if ((await snap(page)).totals.testRecovered > t15) break;
    await sleep(100);
  }
  await settle(page);
  await sleep(500);
  const after15 = await shot(page, "15_after_context_restore");
  shots.push("15_after_context_restore.png");
  const [b15] = await regions(page, before15, [[0, 0, 1, 1]]);
  const [a15] = await regions(page, after15, [[0, 0, 1, 1]]);
  const env15 = await lab(page, "envInfo()");
  const h15 = await ev<any>(page, "window.__BTA__.test.health()");
  check("S15", "Context Lost 恢復後 HDRI 及材質正常", env15.iblLoaded && env15.bgLoaded && h15.materialsReady && h15.shadowMapReady && Math.abs(a15!.lum - b15!.lum) < 1.5,
    `全畫面亮度 ${b15!.lum.toFixed(2)} → ${a15!.lum.toFixed(2)}；env ${env15.iblLoaded}/${env15.bgLoaded}；materials ${h15.materialsReady}`);

  // ---------- extra visual evidence ----------
  const close = async (meshName: string, file: string) => {
    const p = await lab(page, `project(${JSON.stringify(meshName)})`);
    void p;
    await page.evaluate((n) => {
      const L = (window as any).__BTA__.lab;
      const xs: Record<string, number> = { "natural:rock:sphere": -8.4, "natural:wood:sphere": -6, "natural:moss:sphere": -3.6 };
      L.lookAt(xs[n], 0.6, -1.3, 2.3, -Math.PI / 2 + 0.25, 1.32);
    }, meshName);
    await settle(page);
    await shot(page, file);
    shots.push(`${file}.png`);
  };
  await close("natural:rock:sphere", "06_rock_closeup");
  await close("natural:wood:sphere", "07_wood_closeup");
  await close("natural:moss:sphere", "08_moss_stone_closeup");
  await lab(page, "zone('overview')");
  await settle(page);
  await shot(page, "11_lab_overview");
  shots.push("11_lab_overview.png");

  // ---------- 16 HUD ----------
  await page.evaluate(() => {
    const t = document.getElementById("hudToggle")!;
    if (t.textContent?.includes("展開")) t.click();
    else {
      t.click();
      t.click();
    }
  });
  const hud = await page.evaluate(() => {
    const o: Record<string, string> = {};
    document.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => (o[el.dataset.k!] = (el.textContent ?? "").replace(" ⚠", "")));
    return o;
  });
  const m16 = await lab(page, "metrics()");
  const st16 = await lab(page, "state()");
  const hudExpect: Record<string, string> = { "lab.materials": String(m16.materials), "lab.textures": String(m16.textures), "lab.rot": `${st16.rotationDeg}°`, "lab.normal": String(st16.normalLevel), "lab.ibl": st16.iblEnabled ? "開" : "關", "lab.bg": st16.backgroundEnabled ? "開" : "關" };
  const hudMis = Object.entries(hudExpect).filter(([k, v]) => hud[k] !== v).map(([k, v]) => `${k}: "${hud[k]}" ≠ "${v}"`);
  const hudKeys = ["lab.hdri", "lab.hdriRes", "lab.hdriFile", "lab.envGpu", "lab.materials", "lab.textures", "lab.texGpu", "lab.shader", "lab.load", "lab.switch", "lab.cache", "lab.preset", "lab.zone"];
  const missing = hudKeys.filter((k) => hud[k] === undefined);
  check("S16", "HUD 數據正確（Lab 欄位與監測資料一致、欄位齊全）", hudMis.length === 0 && missing.length === 0 && (hud["lab.hdri"] ?? "").includes(env ? "CC0" : ""),
    [...hudMis, ...(missing.length ? [`missing ${missing.join(",")}`] : [])].join(" | ") || `${Object.keys(hudExpect).length} 項一致；texGpu ${hud["lab.texGpu"]}`);
  result.hud = hud;

  // ---------- 17 report ----------
  const rep: string = await ev(page, "window.__BTA__.report()");
  let repOk = false;
  try {
    const j = JSON.parse(rep.split("---JSON---\n")[1]!);
    repOk = j.lab?.ready === true && j.lab.metrics.materials === m16.materials && j.lab.env.iblSize === 256 && typeof j.perf.perLabSetting === "object" && Array.isArray(j.lab.metrics.textureGpuBreakdown);
  } catch {
    repOk = false;
  }
  check("S17", "診斷報告可完整輸出（含 Lab 狀態、環境、材質、貼圖 GPU 明細、各設定效能）", repOk, `${rep.length} chars`);

  // ---------- 18 pages paths ----------
  // R1: KTX2 maps (assets/) and the self-hosted KTX2 decoder (vendor/) are part of the sub-path check
  const assetReq = responses.filter((r) => /\.(env|jpg|png|json|ktx2|wasm|js)(\?|$)/.test(r.url) && /\/(assets\/(hdri|lab|textures)|vendor)\//.test(r.url));
  const badReq = responses.filter((r) => r.status === 0 || r.status >= 400);
  check("S18", "GitHub Pages 子路徑資產路徑正常", assetReq.length >= 12 && assetReq.every((r) => r.status === 200 && /\/beyond-the-azure\/(assets|vendor)\//.test(r.url)) && badReq.length === 0,
    `${assetReq.length} asset requests, bad=${badReq.map((r) => `${r.status} ${r.url}`).join(" | ") || 0}`);

  // ---------- 19 licences ----------
  const labManifest = JSON.parse(readFileSync("public/assets/lab/lab-assets.json", "utf8")) as LabManifest;
  const lp = validateLabManifest(labManifest, { requireKtx2: labManifest.assets.some((a) => a.files.some((f) => f.ktx2)) });
  const listed = new Set([...labManifest.assets.flatMap((a) => [...a.files.map((f) => f.committedPath), ...a.files.map((f) => f.ktx2?.path), ...a.derived.map((d) => d.path)]), ...(labManifest.ktx2Decoder?.files.map((f) => f.path) ?? [])].filter(Boolean) as string[]);
  const unlisted = assetReq.filter((r) => /\.(env|jpg|png|ktx2|wasm)(\?|$)/.test(r.url) || r.url.includes("/vendor/")).map((r) => r.url.split("/beyond-the-azure/")[1]!).filter((p) => !listed.has(p));
  check("S19", "外部資產授權紀錄完整（每個載入的外部檔案都在授權清單中）", lp.length === 0 && unlisted.length === 0, `problems=${lp.join(" | ") || 0}; unlisted=${unlisted.join(",") || 0}`);

  // ---------- 20 errors ----------
  const fin = await snap(page);
  const ce = consoleErrors.filter((t) => !/CONTEXT_LOST_WEBGL|context lost/i.test(t));
  check("S20", "無 JS Error、Rejection、NaN/Infinity、Console/Page Error", fin.totals.jsErrors === 0 && fin.totals.rejections === 0 && fin.totals.nonFinite === 0 && ce.length === 0 && pageErrors.length === 0,
    `${fin.totals.jsErrors}/${fin.totals.rejections}/${fin.totals.nonFinite}; console=${ce.slice(0, 3).join(" | ") || 0}; page=${pageErrors.slice(0, 3).join(" | ") || 0}`);

  result.metrics = m16;
  result.env = env15;
  result.perPreset = await lab(page, "perPreset()");
  result.drawCalls = fin.status.counters.drawCalls;
  result.overviewDrawCalls = null;
  await lab(page, "zone('overview')");
  await frames(page, 5);
  result.overviewDrawCalls = (await snap(page)).status.counters.drawCalls;
  result.finalTotals = fin.totals;
  result.consoleErrors = consoleErrors;
  result.pageErrors = pageErrors;
  await browser.close();
  exitCode = checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  check("S99", "e2e harness", false, String(e));
} finally {
  server.kill();
  result.checks = checks;
  result.screenshots = shots;
  result.summary = `${checks.filter((c) => c.pass).length}/${checks.length} PASS`;
  result.serverLog = serverLog.slice(-1500);
  mkdirSync("reports", { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(result.summary);
  process.exit(exitCode);
}
