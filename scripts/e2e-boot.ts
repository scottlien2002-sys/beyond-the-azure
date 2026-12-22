/**
 * Production-artifact boot + lifecycle test (Stage 0-R2).
 * Serves dist/ under the GitHub Pages sub-path (/beyond-the-azure/) with `vite preview` and
 * drives it in headless Chromium (SwiftShader software GPU).
 *
 * Everything here is a SIMULATION: context loss uses WEBGL_lose_context, background uses
 * synthetic visibilitychange / pagehide / pageshow events, rotation uses viewport swaps.
 * It proves the code paths; it is NOT an iPhone result.
 *
 * Usage: tsx scripts/e2e-boot.ts [outFile]   (requires `GITHUB_PAGES=true vite build` first)
 */
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const out = process.argv[2] ?? "reports/stage0-r2-e2e.json";
const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Check = { id: string; name: string; simulated: boolean; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (id: string, name: string, pass: boolean, detail = "", simulated = true) => {
  checks.push({ id, name, simulated, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id} ${simulated ? "[模擬] " : ""}${name}${detail ? "  — " + detail : ""}`);
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const snap = (page: Page): Promise<any> => page.evaluate(() => (window as any).__BTA__.snapshot());
const health = (page: Page): Promise<any> => page.evaluate(() => (window as any).__BTA__.test.health());

async function waitFor(page: Page, pred: (s: any) => boolean, timeoutMs: number, what: string): Promise<any> {
  const t0 = Date.now();
  for (;;) {
    const s = await snap(page);
    if (pred(s)) return s;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${what} (totals ${JSON.stringify(s.totals)}, perf ${s.perf.state}, frames ${s.perf.totalFrames})`);
    await sleep(100);
  }
}

async function waitFrames(page: Page, n: number, timeoutMs = 90000): Promise<void> {
  const f0 = (await snap(page)).perf.totalFrames;
  await waitFor(page, (s) => s.perf.totalFrames >= f0 + n, timeoutMs, `${n} frames`);
}

async function hudValues(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const o: Record<string, string> = {};
    document.querySelectorAll<HTMLElement>("#debugOverlay [data-k]").forEach((el) => (o[el.dataset.k!] = (el.textContent ?? "").replace(" ⚠", "")));
    return o;
  });
}

/** Mean luminance and mean abs diff of two PNG screenshots, decoded in the page. */
async function imageStats(page: Page, a: Buffer, b: Buffer): Promise<{ lumA: number; lumB: number; diff: number }> {
  return page.evaluate(async ([x, y]) => {
    const load = async (b64: string) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const da = await load(x!);
    const db = await load(y!);
    let la = 0, lb = 0, d = 0;
    const n = Math.min(da.length, db.length) / 4;
    for (let i = 0; i < n * 4; i += 4) {
      la += 0.2126 * da[i]! + 0.7152 * da[i + 1]! + 0.0722 * da[i + 2]!;
      lb += 0.2126 * db[i]! + 0.7152 * db[i + 1]! + 0.0722 * db[i + 2]!;
      d += (Math.abs(da[i]! - db[i]!) + Math.abs(da[i + 1]! - db[i + 1]!) + Math.abs(da[i + 2]! - db[i + 2]!)) / 3;
    }
    return { lumA: la / n, lumB: lb / n, diff: d / n };
  }, [a.toString("base64"), b.toString("base64")]);
}

async function sceneShot(page: Page): Promise<Buffer> {
  await page.evaluate(() => {
    for (const id of ["debugOverlay", "hudToast"]) {
      const el = document.getElementById(id);
      if (el) el.style.visibility = "hidden";
    }
  });
  await sleep(150);
  const buf = await page.locator("#renderCanvas").screenshot();
  await page.evaluate(() => {
    for (const id of ["debugOverlay", "hudToast"]) {
      const el = document.getElementById(id);
      if (el) el.style.visibility = "";
    }
  });
  return buf;
}

async function setVisibility(page: Page, state: "hidden" | "visible"): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

const server = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, GITHUB_PAGES: "true" },
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += String(d)));
server.stderr.on("data", (d) => (serverLog += String(d)));

let exitCode = 1;
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), environment: "headless Chromium, SwiftShader software GPU — SIMULATION, NOT iPhone", base: BASE };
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
  result.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://127.0.0.1:4173" });
  // tsx/esbuild (keepNames) wraps named functions in callbacks with __name(); define it in the page.
  await context.addInitScript({ content: "window.__name = (f) => f;" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  const requests: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("response", (r) => {
    requests.push(`${r.status()} ${r.url()}`);
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => badResponses.push(`FAILED ${r.url()} ${r.failure()?.errorText ?? ""}`));

  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.ready === true || (window as any).__BTA__?.bootError, null, { timeout: 30000 });
  const bootError = await page.evaluate(() => (window as any).__BTA__?.bootError ?? null);
  check("E00", "engine boot", bootError === null, bootError ?? "", false);

  // ---- T20 sub-path / assets ----
  await waitFor(page, (s) => s.perf.totalFrames > 20, 120000, "initial frames");
  const assets = await page.evaluate(() => (window as any).__BTA__.assetsLoaded ?? null);
  const jsReq = requests.filter((r) => /\.js(\?|$)/.test(r));
  check("T20", "正式部署子路徑：JS 與資產皆由 /beyond-the-azure/ 載入且無 404",
    assets === 23 + 8 + 1 && jsReq.length > 0 && jsReq.every((r) => r.startsWith("200") && r.includes("/beyond-the-azure/")) && badResponses.length === 0,
    `assets=${assets}, js=${jsReq.length}, bad=${badResponses.length}`, false);

  // ---- T13–T15 single engine / scene / loop ----
  let s = await snap(page);
  const again = await page.evaluate(() => (window as any).__BTA__.test.bootAgain());
  const s2 = await snap(page);
  const dupListeners = Object.entries(s2.listeners as Record<string, number>).filter(([, n]) => n !== 1);
  check("T13", "引擎不重複初始化（第二次 boot 回傳同一實例）", s.lifecycle.engineInits === 1 && again === true && s2.lifecycle.engineInits === 1 && s2.lifecycle.duplicateBootAttempts === 1,
    `engineInits=${s2.lifecycle.engineInits}, dupAttempts=${s2.lifecycle.duplicateBootAttempts}`);
  check("T14", "Scene 不重複初始化", s2.lifecycle.sceneInits === 1, `sceneInits=${s2.lifecycle.sceneInits}`);
  check("T15", "Render Loop 不重複啟動", s2.status.activeRenderLoops === 1 && s2.lifecycle.renderLoopStarts === 1, `active=${s2.status.activeRenderLoops}, starts=${s2.lifecycle.renderLoopStarts}`);
  check("E01", "DOM 事件監聽無重複註冊", dupListeners.length === 0, JSON.stringify(s2.listeners), false);

  // ---- wait for warm-up → stable sampling ----
  s = await waitFor(page, (x) => x.perf.state === "sampling", 240000, "stable sampling");
  await sleep(2000);
  s = await snap(page);
  const st = s.perf.stable;
  check("T17", "效能統計（瀏覽器內）：預熱後進入穩定取樣、數值有限且 P95 ≤ P99 ≤ 最大",
    st.frames > 0 && [st.avgFps, st.onePercentLowFps, st.p95FrameMs, st.p99FrameMs, st.maxFrameMs].every(Number.isFinite) && st.p95FrameMs <= st.p99FrameMs && st.p99FrameMs <= st.maxFrameMs + 0.1 && s.perf.session.frames >= st.frames,
    `stable frames=${st.frames} avg=${st.avgFps.toFixed(1)} 1%L=${st.onePercentLowFps.toFixed(1)} p95=${st.p95FrameMs} p99=${st.p99FrameMs} max=${st.maxFrameMs}`);

  // ---- T01/T02/T16 one manual loss through the real HUD button ----
  const shotBefore = await sceneShot(page);
  const hBefore = await health(page);
  await page.evaluate(() => document.getElementById("hudToggle")?.click());
  await page.evaluate(() => document.getElementById("btnLoseContext")?.click());
  s = await waitFor(page, (x) => x.totals.testRecovered === 1, 180000, "HUD-button loss recovery");
  await waitFrames(page, 10);
  s = await snap(page);
  const ev1 = s.events[s.events.length - 1];
  check("T01", "單次 Context Lost 只計數一次（HUD 按鈕）", s.totals.testLost === 1 && s.totals.naturalLost === 0 && s.log.filter((e: any) => e.kind === "contextlost").length === 1,
    `testLost=${s.totals.testLost}, naturalLost=${s.totals.naturalLost}`);
  check("T02", "DOM 與 Babylon 事件不重複計數", ev1.babylonLostSeen === true && s.totals.testRestored === 1 && s.totals.duplicateLostCallbacks === 0,
    `babylonLostSeen=${ev1.babylonLostSeen}, restored=${s.totals.testRestored}, rebuildMs=${ev1.babylonRebuildMs}`);
  // materials are recompiled after the context comes back; at under one frame per second ten frames can be too few
  // (BUG B-001). Wait for them, at most a minute: a scene that never becomes ready still fails below
  let hAfter = await health(page);
  const readyT0 = Date.now();
  while (!(hAfter.sceneReady && hAfter.materialsReady) && Date.now() - readyT0 < 60000) { await waitFrames(page, 2); hAfter = await health(page); }
  const readyWait = Date.now() - readyT0;
  await page.evaluate(() => document.getElementById("hudToggle")?.click()); // collapse for screenshots
  const shotAfter = await sceneShot(page);
  const img = await imageStats(page, shotBefore, shotAfter);
  const box = await page.locator("#renderCanvas").boundingBox();
  const a0 = hAfter.cameraAlpha;
  if (box) {
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.6, { steps: 8 });
    await page.mouse.up();
  }
  await waitFrames(page, 3);
  const hDrag = await health(page);
  check("T16", "恢復後材質、陰影、畫面與鏡頭操作正常",
    hAfter.sceneReady && hAfter.materialsReady && hAfter.shadowMapReady && hAfter.shadowCasters >= 1 && img.lumB > 30 && img.diff < 8 && Math.abs(hDrag.cameraAlpha - a0) > 0.01,
    `waited=${readyWait}ms ready=${hAfter.sceneReady}/${hAfter.materialsReady}/${hAfter.shadowMapReady} casters=${hAfter.shadowCasters} lum ${img.lumA.toFixed(1)}→${img.lumB.toFixed(1)} diff=${img.diff.toFixed(2)} cameraΔ=${(hDrag.cameraAlpha - a0).toFixed(3)} (before: ${JSON.stringify(hBefore)})`);
  result.imageCompare = img;

  // ---- T10 ten consecutive manual losses ----
  for (let i = 0; i < 10; i++) {
    const ok = await page.evaluate(() => (window as any).__BTA__.test.loseContext(400));
    if (!ok) throw new Error(`loseContext #${i + 1} refused`);
    await waitFor(page, (x) => x.totals.testRecovered === 2 + i, 180000, `recovery #${i + 1}`);
  }
  await waitFrames(page, 10);
  s = await snap(page);
  check("T10", "連續 10 次手動 Context Lost 及恢復", s.totals.testLost === 11 && s.totals.testRestored === 11 && s.totals.testRecovered === 11 && s.totals.unrecovered === 0 && s.totals.naturalLost === 0 && s.lifecycle.engineInits === 1 && s.status.activeRenderLoops === 1,
    `test lost/restored/recovered=${s.totals.testLost}/${s.totals.testRestored}/${s.totals.testRecovered}, unrecovered=${s.totals.unrecovered}, maxRecovery=${Math.round(s.totals.maxRecoveryMs)}ms`);
  check("T04", "Context Restored 與遺失事件正確配對", s.events.every((e: any) => e.restored && e.recovered && e.restoreMs > 0 && e.recoveryMs >= e.restoreMs), `${s.events.length} events`);

  // ---- T11 twenty background/foreground cycles (+ pagehide/pageshow) ----
  const before11 = await snap(page);
  for (let i = 0; i < 20; i++) {
    await setVisibility(page, "hidden");
    await sleep(1200); // longer than any normal frame: a recorded gap would show up as a ≥1.2 s frame
    await setVisibility(page, "visible");
    await waitFrames(page, 2);
  }
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await sleep(100);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await waitFrames(page, 2);
  }
  await page.evaluate(() => {
    delete (document as any).visibilityState;
    delete (document as any).hidden;
  });
  s = await snap(page);
  const bgPauses = s.lifecycle.backgroundPauses - before11.lifecycle.backgroundPauses;
  const bgResumes = s.lifecycle.foregroundResumes - before11.lifecycle.foregroundResumes;
  check("T11", "連續 20 次背景/前景切換（另含 3 次 pagehide/pageshow）",
    bgPauses === 23 && bgResumes === 23 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1 && s.lifecycle.renderLoopStarts === s.lifecycle.renderLoopStops + 1 && s.totals.naturalLost === 0 && s.perf.session.maxFrameMs <= Math.max(before11.perf.session.maxFrameMs, 1100),
    `pauses=${bgPauses}, resumes=${bgResumes}, loops start/stop=${s.lifecycle.renderLoopStarts}/${s.lifecycle.renderLoopStops}, active=${s.status.activeRenderLoops}, session max ${before11.perf.session.maxFrameMs}→${s.perf.session.maxFrameMs} ms (background gaps of 1.2 s not recorded as frames)`);

  // ---- T12 twenty orientation/size changes ----
  const before12 = await snap(page);
  for (let i = 0; i < 20; i++) {
    const r0 = (await snap(page)).lifecycle.rotations;
    await page.setViewportSize(i % 2 === 0 ? { width: 390, height: 844 } : { width: 844, height: 390 });
    // wait until this flip has been delivered/handled (slow SwiftShader frames can coalesce events)
    await waitFor(page, (x) => x.lifecycle.rotations > r0, 60000, `rotation #${i + 1}`);
  }
  await waitFrames(page, 5);
  s = await snap(page);
  const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
  const expectW = Math.round(vp.w * Math.min(vp.dpr, 2));
  check("T12", "連續 20 次畫面方向及尺寸切換",
    s.lifecycle.rotations - before12.lifecycle.rotations >= 20 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1 && Math.abs(s.status.renderWidth - expectW) <= 2,
    `rotations +${s.lifecycle.rotations - before12.lifecycle.rotations}, resizes +${s.lifecycle.resizes - before12.lifecycle.resizes}, render ${s.status.renderWidth}x${s.status.renderHeight} (expect width ${expectW})`);

  // ---- T03 natural classification: loss not initiated by the test trigger ----
  await page.evaluate(() => {
    const gl = (document.getElementById("renderCanvas") as HTMLCanvasElement).getContext("webgl2");
    const ext = gl!.getExtension("WEBGL_lose_context")!;
    ext.loseContext();
    setTimeout(() => ext.restoreContext(), 400);
  });
  s = await waitFor(page, (x) => x.totals.naturalRecovered === 1, 180000, "unarmed loss recovery");
  const nat = s.events[s.events.length - 1];
  check("T03", "手動與自然事件正確分類（未經測試觸發的遺失 → 自然，原因 Unknown）",
    nat.kind === "natural" && nat.trigger === null && nat.cause === "Unknown" && s.totals.naturalLost === 1 && s.totals.testLost === 11 && nat.diag.renderWidth > 0 && nat.diag.renderHeight > 0,
    `kind=${nat.kind}, cause=${nat.cause}, natural=${s.totals.naturalLost}, test=${s.totals.testLost}, diag=${JSON.stringify(nat.diag)}`);

  // ---- T18 perf reset keeps totals ----
  const pre18 = await snap(page);
  await page.evaluate(() => document.getElementById("hudToggle")?.click());
  await page.evaluate(() => document.getElementById("btnResetPerf")?.click());
  const post18 = await snap(page);
  check("T18", "重新開始效能取樣不影響錯誤及 Context Lost 累計",
    post18.perf.resets === 1 && post18.perf.session.frames < pre18.perf.session.frames && JSON.stringify(post18.totals) === JSON.stringify(pre18.totals),
    `session frames ${pre18.perf.session.frames}→${post18.perf.session.frames}`);

  // ---- T09 HUD shows exactly the telemetry values ----
  await page.evaluate(() => {
    const t = document.getElementById("hudToggle")!;
    t.click();
    t.click(); // force an immediate re-render while expanded
  });
  const hud = await hudValues(page);
  s = await snap(page);
  const T = s.totals, L = s.lifecycle;
  const expect: Record<string, string> = {
    ctxLost: `自然 ${T.naturalLost} / 測試 ${T.testLost}`,
    "ctx.naturalLost": String(T.naturalLost), "ctx.testLost": String(T.testLost),
    "ctx.naturalRestored": String(T.naturalRestored), "ctx.testRestored": String(T.testRestored),
    "ctx.unrecovered": String(T.unrecovered), "ctx.lastRecovery": `${Math.round(T.lastRecoveryMs)} ms`, "ctx.maxRecovery": `${Math.round(T.maxRecoveryMs)} ms`,
    jsError: String(T.jsErrors), "err.js": String(T.jsErrors), "err.rejection": String(T.rejections), "err.nan": String(T.nonFinite),
    "life.engineInits": String(L.engineInits), "life.sceneInits": String(L.sceneInits), "life.renderLoops": String(s.status.activeRenderLoops),
    "life.background": `${L.backgroundPauses} / ${L.foregroundResumes}`, "life.rotations": `${L.rotations} / ${L.resizes}`,
    "life.dupBoot": String(L.duplicateBootAttempts),
  };
  const mismatches = Object.entries(expect).filter(([k, v]) => hud[k] !== v).map(([k, v]) => `${k}: HUD="${hud[k]}" data="${v}"`);
  const requiredKeys = ["version", "babylon", "webgl2", "fpsNow", "fpsAvg", "frame", "drawCalls", "triangles", "dev.render", "dev.dpr", "dev.gpu", "cap.astc", "cap.etc2", "cap.ktx2", "cap.float", "cap.half",
    "stable.current", "stable.avgFps", "stable.low1", "stable.avgMs", "stable.p95", "stable.p99", "stable.max", "stable.sec", "stable.frames",
    "session.current", "session.avgFps", "session.low1", "session.avgMs", "session.p95", "session.p99", "session.max", "session.sec", "session.frames", "recent.0"];
  const missingKeys = requiredKeys.filter((k) => hud[k] === undefined);
  check("T09", "HUD 實際顯示數字與監測資料一致（含所有必要欄位）", mismatches.length === 0 && missingKeys.length === 0,
    [...mismatches, ...(missingKeys.length ? [`missing: ${missingKeys.join(",")}`] : [])].join(" | ") || `${Object.keys(expect).length} values match`);
  result.hud = hud;

  // ---- T19 copy diagnostic report via the HUD button ----
  await page.evaluate(() => document.getElementById("btnCopyReport")?.click());
  await sleep(500);
  let clip = "";
  let clipSource = "clipboard";
  try {
    clip = await page.evaluate(() => navigator.clipboard.readText());
  } catch (e) {
    clipSource = `clipboard read failed (${String(e).slice(0, 60)})`;
  }
  if (!clip.startsWith("BTA-DIAG v1")) {
    // UI fallback path: the page shows the report in a textarea for manual copying
    const ta = await page.evaluate(() => (document.querySelector("textarea") as HTMLTextAreaElement | null)?.value ?? "");
    if (ta.startsWith("BTA-DIAG v1")) {
      clip = ta;
      clipSource += " → textarea fallback";
    }
  }
  let reportOk = false;
  let reportDetail = clipSource;
  try {
    const json = JSON.parse(clip.split("---JSON---\n")[1] ?? "");
    const now = await snap(page);
    reportOk = clip.startsWith("BTA-DIAG v1") && json.totals.testLost === now.totals.testLost && json.totals.naturalLost === now.totals.naturalLost && json.lifecycle.engineInits === 1 && Array.isArray(json.contextLossEvents) && json.contextLossEvents.length === now.events.length;
    reportDetail += `, ${clip.length} chars, events=${json.contextLossEvents.length}`;
  } catch (e) {
    reportDetail += `, parse error ${String(e)}`;
  }
  check("T19", "複製完整診斷報告可正確輸出", reportOk, reportDetail);
  result.reportSample = clip.slice(0, 3000);

  // ---- global health ----
  s = await snap(page);
  check("E02", "工作階段內 JS Error / Rejection / NaN 皆為 0", s.totals.jsErrors === 0 && s.totals.rejections === 0 && s.totals.nonFinite === 0, `${s.totals.jsErrors}/${s.totals.rejections}/${s.totals.nonFinite}`, false);
  const consoleErrorsFiltered = consoleErrors.filter((t) => !/CONTEXT_LOST_WEBGL|context lost/i.test(t));
  check("E03", "無 Console Error（排除模擬遺失期間的 GL 訊息）", consoleErrorsFiltered.length === 0, consoleErrorsFiltered.slice(0, 5).join(" | "), false);
  check("E04", "無 Page Error / 未處理例外", pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "), false);
  check("E05", "無 HTTP 錯誤 / 404", badResponses.length === 0, badResponses.slice(0, 5).join(" | "), false);

  await page.screenshot({ path: "reports/stage0-r2-e2e-screenshot.png" });
  result.finalSnapshot = s;
  result.consoleErrors = consoleErrors;
  result.pageErrors = pageErrors;
  result.badResponses = badResponses;
  await browser.close();
  exitCode = checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  check("E99", "e2e harness", false, String(e), false);
} finally {
  server.kill();
  result.checks = checks;
  result.summary = `${checks.filter((c) => c.pass).length}/${checks.length} PASS`;
  result.serverLog = serverLog.slice(-2000);
  mkdirSync("reports", { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(result.summary);
  process.exit(exitCode);
}
