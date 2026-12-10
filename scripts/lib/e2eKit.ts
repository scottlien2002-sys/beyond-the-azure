/**
 * Shared harness for the Stage 1.3+ browser suites (production build under /beyond-the-azure/,
 * headless Chromium + SwiftShader). Evidence class: 瀏覽器模擬測試 / 實際渲染證據 — never iPhone.
 */
import { chromium, type Browser, type Page } from "playwright";
import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";

export const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const MB = (b: number) => b / 1048576;
export type Rect = [number, number, number, number];

export type Kind = "browser-sim" | "render-evidence" | "logic";
export interface Check {
  id: string;
  name: string;
  kind: Kind;
  pass: boolean;
  detail: string;
}

export class Suite {
  readonly checks: Check[] = [];
  check(id: string, name: string, pass: boolean, detail = "", kind: Kind = "browser-sim"): void {
    this.checks.push({ id, name, kind, pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"}  ${id} [${kind}] ${name}${detail ? "  — " + detail : ""}`);
  }
  async guard(id: string, name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.check(id, name, false, `exception: ${String(e).slice(0, 500)}`);
    }
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ev = <T = any>(page: Page, fn: string): Promise<T> => page.evaluate(fn) as Promise<T>;
export const snap = (page: Page) => ev(page, "window.__BTA__.snapshot()");
export const lab = (page: Page, call: string) => ev(page, `window.__BTA__.lab.${call}`);

export function startServer(): { proc: ChildProcess; log: () => string } {
  const proc = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_PAGES: "true" } });
  let log = "";
  proc.stdout?.on("data", (d) => (log += String(d)));
  proc.stderr?.on("data", (d) => (log += String(d)));
  return { proc, log: () => log.slice(-2000) };
}

export async function openLab(url = BASE, opts: { dpr?: number; viewport?: { width: number; height: number } } = {}): Promise<{ browser: Browser; page: Page; consoleErrors: string[]; pageErrors: string[] }> {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const context = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 720 }, deviceScaleFactor: opts.dpr ?? 1 });
  await context.addInitScript({ content: "window.__name = (f) => f; try { if (sessionStorage.getItem('bta.e2e.keepStorage') !== '1') localStorage.clear(); } catch (e) {}" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.ready === true || (window as any).__BTA__?.bootError, null, { timeout: 60000 });
  for (let i = 0; i < 900; i++) {
    if ((await lab(page, "ready()")) || (await lab(page, "error()"))) break;
    await sleep(100);
  }
  const err = await lab(page, "error()");
  if (err) throw new Error(`lab error: ${err}`);
  await settle(page);
  for (let i = 0; i < 600; i++) {
    const recs = await lab(page, "ktxRecords()");
    if (recs.length >= 9 && recs.every((r: any) => r.loaded)) break;
    await sleep(100);
  }
  return { browser, page, consoleErrors, pageErrors };
}

export async function frames(page: Page, n: number): Promise<void> {
  const f0 = (await snap(page)).perf.totalFrames;
  // generous: heavy configurations in SwiftShader can take seconds per frame
  for (let i = 0; i < 3000; i++) {
    if ((await snap(page)).perf.totalFrames >= f0 + n) return;
    await sleep(40);
  }
  throw new Error(`timeout waiting ${n} frames`);
}

export async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 500; i++) {
    const ok = await ev(page, "(() => { const h = window.__BTA__.test.health(); const s = window.__BTA__.lab.shadowInfo ? window.__BTA__.lab.shadowInfo().ready : true; const q = window.__BTA__.lab.busy ? !window.__BTA__.lab.busy() : true; return h.sceneReady && h.materialsReady && s && q; })()");
    if (ok) break;
    await sleep(80);
  }
  await frames(page, 4);
}

export async function hideUi(page: Page, hide: boolean): Promise<void> {
  await page.evaluate((h) => {
    for (const id of ["debugOverlay", "labPanel", "hudToast", "selfTestPanel"]) {
      const el = document.getElementById(id);
      if (el) el.style.visibility = h ? "hidden" : "";
    }
  }, hide);
}

export async function shot(page: Page, file?: string): Promise<Buffer> {
  await hideUi(page, true);
  await frames(page, 3);
  // SwiftShader can take many seconds per frame for heavy configurations (HDR pipeline + MSAA RT)
  const buf = await page.screenshot({ type: "png", timeout: 180_000 });
  await hideUi(page, false);
  if (file) writeFileSync(file, buf);
  return buf;
}

/** Raw RGBA pixels of a screenshot region (sub-sampled by `stride`). */
export async function pixels(page: Page, png: Buffer, rect: Rect = [0, 0, 1, 1], stride = 2): Promise<number[]> {
  return page.evaluate(async ([b64, r, st]) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const [x0, y0, x1, y1] = r as number[];
    const X0 = Math.floor(x0! * c.width), Y0 = Math.floor(y0! * c.height), X1 = Math.ceil(x1! * c.width), Y1 = Math.ceil(y1! * c.height);
    const d = g.getImageData(X0, Y0, X1 - X0, Y1 - Y0).data;
    const out: number[] = [];
    const W = X1 - X0;
    for (let y = 0; y < Y1 - Y0; y += st as number) for (let x = 0; x < W; x += st as number) {
      const i = (y * W + x) * 4;
      out.push(d[i]!, d[i + 1]!, d[i + 2]!, 255);
    }
    return out;
  }, [png.toString("base64"), rect, stride] as const);
}

/** mean luminance, high-frequency energy, mean |Δ| against another screenshot */
export async function regionStats(page: Page, png: Buffer, rect: Rect, other?: Buffer): Promise<{ mean: number; hf: number; diff: number | null; max: number; clippedFrac: number }> {
  return page.evaluate(async ([a, b, r]) => {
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
    const A = await load(a as string);
    const B = b ? await load(b as string) : null;
    const [x0, y0, x1, y1] = r as number[];
    const X0 = Math.max(0, Math.floor(x0! * A.W)), Y0 = Math.max(0, Math.floor(y0! * A.H)), X1 = Math.min(A.W, Math.ceil(x1! * A.W)), Y1 = Math.min(A.H, Math.ceil(y1! * A.H));
    const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    let s = 0, n = 0, e = 0, en = 0, df = 0, mx = 0, cl = 0;
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = (y * A.W + x) * 4;
      const l = lum(A.d, i);
      s += l;
      n++;
      mx = Math.max(mx, l);
      if (l >= 250) cl++;
      if (x + 1 < X1 && y + 1 < Y1) {
        e += Math.abs(lum(A.d, i + 4) - l) + Math.abs(lum(A.d, i + A.W * 4) - l);
        en++;
      }
      if (B) df += (Math.abs(A.d[i]! - B.d[i]!) + Math.abs(A.d[i + 1]! - B.d[i + 1]!) + Math.abs(A.d[i + 2]! - B.d[i + 2]!)) / 3;
    }
    return { mean: s / Math.max(1, n), hf: e / Math.max(1, en), diff: B ? df / Math.max(1, n) : null, max: mx, clippedFrac: cl / Math.max(1, n) };
  }, [png.toString("base64"), other ? other.toString("base64") : "", rect] as const);
}

/** Grid sheet of screenshots with captions. */
export async function sheet(page: Page, items: { png: Buffer; caption: string }[], title: string, cols: number, rect: Rect = [0, 0, 1, 1]): Promise<Buffer> {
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

export async function loseAndRestore(page: Page): Promise<void> {
  const t = (await snap(page)).totals.testRecovered;
  if (!(await ev(page, "window.__BTA__.test.loseContext(600)"))) throw new Error("loseContext refused");
  for (let i = 0; i < 600; i++) {
    if ((await snap(page)).totals.testRecovered > t) break;
    await sleep(100);
  }
  await settle(page);
  await sleep(400);
}

export async function toggleBackground(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await sleep(500);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    delete (document as any).visibilityState;
  });
  await settle(page);
}

export async function hudValues(page: Page, prefix: string): Promise<Record<string, string>> {
  await page.evaluate(() => {
    const t = document.getElementById("hudToggle");
    if (t && t.textContent?.includes("展開")) t.click();
  });
  await sleep(1200);
  return page.evaluate((p) => {
    const o: Record<string, string> = {};
    document.querySelectorAll<HTMLElement>(`[data-k^='${p}']`).forEach((el) => (o[el.dataset.k!] = (el.textContent ?? "").replace(" ⚠", "")));
    return o;
  }, prefix);
}

export async function reportJson(page: Page): Promise<any> {
  const rep: string = await ev(page, "window.__BTA__.report()");
  return JSON.parse(rep.split("---JSON---\n")[1]!);
}
