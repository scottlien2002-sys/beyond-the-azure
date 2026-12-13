/**
 * Stage 4.10-HF1 — reproduction of the entry failure on the Stage 4.10 build (03aa653), using only hooks that
 * build already had. headless Chromium + SwiftShader, touch emulation, iPhone user agent. Not iPhone Safari.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { startServer, sleep, BASE } from "./lib/e2eKit.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const server = startServer();
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const out: any = { build: "03aa653 (Stage 4.10)", evidence: "headless Chromium + SwiftShader, touch emulation; not iPhone Safari", cases: [] };
const state = (page: Page) =>
  page.evaluate(() => {
    const B = (window as any).__BTA__;
    const f = B.lab.forestInfo();
    const s = B.snapshot();
    return { labReady: B.lab.ready(), playing: B.play.playing(), forest: f.state, forestActive: f.active, charLoaded: B.play.info().loaded, zone: s.lab?.state?.zone, drawCalls: s.status.counters.drawCalls };
  });
async function watch(page: Page, label: string, maxS: number, timeline: any[]): Promise<any> {
  let last = "", s: any = null, sawLoading = false;
  const t0 = Date.now();
  while (Date.now() - t0 < maxS * 1000) {
    s = await state(page);
    const key = `${s.labReady}|${s.playing}|${s.forest}|${s.forestActive}|${s.zone}`;
    if (key !== last) { timeline.push({ label, atS: Math.round((Date.now() - t0) / 1000), ...s }); last = key; console.log(label, JSON.stringify(timeline[timeline.length - 1])); }
    if (s.playing) break;
    if (s.forest === "loading") sawLoading = true;
    // the request is over and nothing is pending any more: it will never start
    if (s.labReady && sawLoading && s.forest === "unloaded") { await sleep(20000); s = await state(page); break; }
    if (s.labReady && !sawLoading && Date.now() - t0 > 90000) break; // lab is up, nothing was ever requested
    await sleep(500);
  }
  return s;
}
try {
  mkdirSync("reports/hf1", { recursive: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* */ } await sleep(500); }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const open = async (url: string, slowLab = false) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 296 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: UA });
    await context.addInitScript({ content: "window.__name = (f) => f; try { localStorage.clear(); } catch (e) {}" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
    page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
    // a phone on a mobile network: the lab's asset list arrives late, so the lab is still booting when the button shows
    if (slowLab) await page.route("**/lab-assets.json*", async (r) => { await sleep(6000); await r.continue(); });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).__BTA__?.play !== undefined, null, { timeout: 120000 });
    return { context, page, errors };
  };
  const tapEnter = async (page: Page) => { const b = (await page.locator("#playEnter").boundingBox())!; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };

  { // R1: ?play=1
    const o = await open(`${BASE}?play=1`);
    const tl: any[] = [];
    const end = await watch(o.page, "R1 ?play=1", 900, tl);
    await o.page.screenshot({ path: "reports/hf1/repro_play1.png", timeout: 120000 }).catch(() => undefined);
    // the home button afterwards: still usable?
    let end2 = end;
    if (!end.playing) { await tapEnter(o.page); const tl2: any[] = []; end2 = await watch(o.page, "R1 then tap the button", 180, tl2); tl.push(...tl2); }
    out.cases.push({ id: "R1", what: "直接開啟 ?play=1，沒進入遊戲後再點首頁按鈕", enteredGame: end.playing, enteredAfterButtonTap: end2.playing, end: end2, timeline: tl, errors: o.errors });
    await o.context.close();
  }
  { // R2: home, tap as soon as the button exists
    const o = await open(BASE, true);
    await o.page.waitForSelector("#playEnter", { state: "visible", timeout: 120000 });
    const at = await state(o.page);
    await tapEnter(o.page);
    const tl: any[] = [];
    const end = await watch(o.page, "R2 early tap", 900, tl);
    // second tap: is the button still alive?
    let end2 = end;
    if (!end.playing) { await tapEnter(o.page); const tl2: any[] = []; end2 = await watch(o.page, "R2 second tap", 120, tl2); tl.push(...tl2); }
    await o.page.screenshot({ path: "reports/hf1/repro_early_tap.png", timeout: 120000 }).catch(() => undefined);
    out.cases.push({ id: "R2", what: "首頁按鈕一出現就觸控點擊（Lab 尚未就緒），之後再點一次", labReadyAtTap: at.labReady, enteredGame: end.playing, enteredAfterSecondTap: end2.playing, end: end2, timeline: tl, errors: o.errors });
    await o.context.close();
  }
  { // R3: home, tap after the lab is ready (control)
    const o = await open(BASE);
    for (let i = 0; i < 3000; i++) { if ((await state(o.page)).labReady) break; await sleep(200); }
    await sleep(3000);
    await tapEnter(o.page);
    const tl: any[] = [];
    const end = await watch(o.page, "R3 late tap", 900, tl);
    await o.page.screenshot({ path: "reports/hf1/repro_late_tap.png", timeout: 120000 }).catch(() => undefined);
    out.cases.push({ id: "R3", what: "首頁 Lab 就緒後才觸控點擊（對照組）", enteredGame: end.playing, end, timeline: tl, errors: o.errors });
    await o.context.close();
  }
  await browser.close();
} catch (e) {
  out.fatal = String(e);
  console.error(e);
} finally {
  writeFileSync("reports/hf1/repro-stage4-10.json", JSON.stringify(out, null, 1));
  server.proc.kill();
  process.exit(0);
}
