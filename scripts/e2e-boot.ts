/**
 * Production-artifact boot test. Serves dist/ under the GitHub Pages sub-path
 * (/beyond-the-azure/) with `vite preview`, opens it in headless Chromium and checks:
 *  - no HTTP >= 400 responses (JS 404 / asset path errors)
 *  - no console errors, page errors or unhandled rejections
 *  - WebGL2 engine initialised and frames rendering
 *  - static asset loaded through BASE_URL
 *  - background pause/resume, rotation (viewport swap), context loss + restore
 * Headless Chromium uses a software GPU: results prove correctness, NOT iPhone performance.
 * Usage: tsx scripts/e2e-boot.ts [outFile]   (requires `GITHUB_PAGES=true vite build` first)
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const out = process.argv[2] ?? "reports/stage0-r1-e2e.json";
const BASE = "http://127.0.0.1:4173/beyond-the-azure/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Check = { name: string; pass: boolean; detail: string };
const checks: Check[] = [];
const check = (name: string, pass: boolean, detail = "") => {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

const server = spawn("npx", ["vite", "preview", "--base", "/beyond-the-azure/", "--port", "4173", "--strictPort", "--host", "127.0.0.1"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, GITHUB_PAGES: "true" },
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += String(d)));
server.stderr.on("data", (d) => (serverLog += String(d)));

let exitCode = 1;
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), environment: "headless Chromium, SwiftShader software GPU — NOT iPhone", base: BASE };
try {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }

  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  result.browserVersion = browser.version();
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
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
  check("engine boot", bootError === null, bootError ?? "");

  await sleep(4000);
  const snap1 = (await page.evaluate(() => (window as any).__BTA__.snapshot())) as any;
  result.snapshotInitial = snap1;
  check("WebGL2 engine (webGLVersion === 2)", snap1.status.caps.webGLVersion === 2, `Babylon ${snap1.status.caps.babylonVersion}, ${snap1.status.caps.glRenderer}`);
  check("frames rendering", snap1.totalFrames > 10, `${snap1.totalFrames} frames`);
  check("draw calls counted", (snap1.perf.counters?.drawCalls ?? 0) > 0, `drawCalls=${snap1.perf.counters?.drawCalls}`);
  check("perf values finite", [snap1.perf.avgFps, snap1.perf.onePercentLowFps, snap1.perf.avgFrameMs].every(Number.isFinite));
  const assets = await page.evaluate(() => (window as any).__BTA__.assetsLoaded ?? null);
  check("static asset via BASE_URL (assets/manifest.json)", assets !== null && assets > 0, `assets=${assets}`);
  const jsUnderBase = requests.filter((r) => /\.js(\?|$)/.test(r));
  check("JS served under /beyond-the-azure/", jsUnderBase.length > 0 && jsUnderBase.every((r) => r.includes("/beyond-the-azure/") && r.startsWith("200")), `${jsUnderBase.length} JS files`);

  await page.evaluate(() => document.getElementById("hudToggle")?.click());
  const hudText = await page.evaluate(() => document.getElementById("debugOverlay")?.textContent ?? "");
  result.hudExpandedText = hudText;
  const needed = ["蒼穹之境", "Stage 0-R1", "Babylon", "WebGL2", "FPS 目前", "FPS 平均", "Frame", "Draw Calls", "三角形", "渲染解析度", "DPR", "GPU", "ASTC", "ETC2", "KTX2", "Float RT", "HalfFloat RT", "Context Lost", "JS Error"];
  const missing = needed.filter((n) => !hudText.includes(n));
  check("HUD expanded shows all required fields", missing.length === 0, missing.length ? `missing: ${missing.join(",")}` : "");
  await page.evaluate(() => document.getElementById("hudToggle")?.click());

  // background pause / resume
  await page.evaluate(() => (window as any).__BTA__.test.background(true));
  const fBg = (await page.evaluate(() => (window as any).__BTA__.snapshot().totalFrames)) as number;
  await sleep(1000);
  const fBg2 = (await page.evaluate(() => (window as any).__BTA__.snapshot().totalFrames)) as number;
  await page.evaluate(() => (window as any).__BTA__.test.background(false));
  await sleep(1000);
  const fResume = (await page.evaluate(() => (window as any).__BTA__.snapshot().totalFrames)) as number;
  check("background pauses rendering", fBg2 - fBg <= 1, `${fBg2 - fBg} frames while hidden`);
  check("resume restarts rendering", fResume > fBg2, `+${fResume - fBg2} frames after resume`);

  // rotation (portrait then landscape)
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(800);
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(800);
  const snapRot = (await page.evaluate(() => (window as any).__BTA__.snapshot())) as any;
  check("rotation handled (resize events)", snapRot.status.lifecycle.resizes >= 2, `resizes=${snapRot.status.lifecycle.resizes}, render ${snapRot.status.renderWidth}x${snapRot.status.renderHeight}`);

  // context loss + restore
  const lost = await page.evaluate(() => (window as any).__BTA__.test.loseContext());
  check("WEBGL_lose_context available", lost === true);
  await sleep(3500);
  const f1 = (await page.evaluate(() => (window as any).__BTA__.snapshot().totalFrames)) as number;
  await sleep(1500);
  const snapCtx = (await page.evaluate(() => (window as any).__BTA__.snapshot())) as any;
  result.snapshotAfterContextRestore = snapCtx;
  check("context restored", snapCtx.status.lifecycle.contextRestored >= 1, `lost=${snapCtx.status.lifecycle.contextLost} restored=${snapCtx.status.lifecycle.contextRestored}`);
  check("rendering continues after restore", snapCtx.totalFrames > f1, `+${snapCtx.totalFrames - f1} frames`);

  // the simulated loss is expected; anything else is an error
  const unexpected = (snapCtx.errors as Array<{ kind: string; message: string }>).filter((e) => e.kind !== "contextlost" && e.kind !== "contextrestored");
  check("no recorded errors / NaN / rejections", unexpected.length === 0, unexpected.map((e) => `${e.kind}: ${e.message}`).join(" | "));
  const consoleErrorsFiltered = consoleErrors.filter((t) => !/CONTEXT_LOST_WEBGL|context lost/i.test(t));
  check("no console errors", consoleErrorsFiltered.length === 0, consoleErrorsFiltered.slice(0, 5).join(" | "));
  check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "));
  check("no HTTP errors / 404", badResponses.length === 0, badResponses.slice(0, 5).join(" | "));

  await page.screenshot({ path: "reports/stage0-r1-e2e-screenshot.png" });
  result.consoleErrors = consoleErrors;
  result.pageErrors = pageErrors;
  result.badResponses = badResponses;
  result.requests = requests;
  await browser.close();
  exitCode = checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  check("e2e harness", false, String(e));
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
