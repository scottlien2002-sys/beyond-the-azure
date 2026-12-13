/**
 * Stage 4.10-HF1 — game entry suite (production build, headless Chromium + SwiftShader, mobile emulation with
 * touch input and an iPhone user agent).
 * Evidence class: 瀏覽器模擬 / 實際渲染 — NOT iPhone Safari, never iPhone performance.
 * A check here never passes on "the button exists" or "the URL changed": every entry is confirmed by the forest
 * being the active area, the character (skeleton + equipment) being loaded and the controller running.
 *   npx tsx scripts/e2e-entry.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { Suite, startServer, lab, ev, settle, frames, shot, snap, sleep, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage4-entry-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage4/entry";
const S = new Suite();
const TOTAL = 14;
const server = startServer();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const VIEW = { width: 640, height: 296 };
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader；行動裝置模擬：觸控輸入、iPhone User-Agent、640×296）。不是 iPhone Safari，不是 iPhone 效能。",
  total: TOTAL,
};
let exit = 1;
/* eslint-disable @typescript-eslint/no-explicit-any */
const play = (page: Page, call: string) => ev(page, `window.__BTA__.play.${call}`);

interface Opened { context: BrowserContext; page: Page; consoleErrors: string[]; pageErrors: string[] }
async function open(browser: Browser, url: string, prepare?: (page: Page) => Promise<void>): Promise<Opened> {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
  await context.addInitScript({ content: "window.__name = (f) => f; try { localStorage.clear(); } catch (e) {}" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  if (prepare) await prepare(page);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.play !== undefined || (window as any).__BTA__?.bootError, null, { timeout: 120000 });
  return { context, page, consoleErrors, pageErrors };
}
/** wait until the entry state machine has ended (in the game / lab, or in the error panel) */
async function waitEntry(page: Page, timeoutMs = 900000): Promise<any> {
  const t0 = Date.now();
  let seen: string[] = [];
  for (;;) {
    const e = await play(page, "entry()");
    if (e.stage && seen[seen.length - 1] !== e.stage) seen.push(e.stage);
    if (e.failure) return { ...e, seen, waitedMs: Date.now() - t0 };
    if (!e.active && e.last) return { ...e, seen, waitedMs: Date.now() - t0 };
    if (Date.now() - t0 > timeoutMs) return { ...e, seen, waitedMs: Date.now() - t0, timeout: true };
    await sleep(100);
  }
}
/** what "really in the game" means */
async function world(page: Page): Promise<any> {
  const f = await lab(page, "forestInfo()");
  const i = await play(page, "info()");
  const h = await play(page, "hud()");
  return {
    playing: await play(page, "playing()"),
    forestActive: f.active, forestBuilt: f.built, forestState: f.state, forestTextures: f.texturesReady,
    charLoaded: i.loaded, bones: i.bones, tri: i.triangles, texturesReady: i.texturesReady, status: i.status,
    camera: i.camera, pos: i.pos, weapon: i.weapon, capePhysics: i.cape.physics, capeSteps: i.cape.steps,
    hud: h,
  };
}
const inGame = (w: any) => w.playing && w.forestActive && w.forestBuilt && w.forestState === "resident" && w.charLoaded && w.bones === 78 && w.tri.character > 0 && w.tri.cape > 0 && w.tri.sword > 0 && w.tri.scabbard > 0 && w.hud.play;
const describe = (w: any) => `playing=${w.playing} 森林 active=${w.forestActive}/built=${w.forestBuilt}/${w.forestState} 人物 loaded=${w.charLoaded} 骨骼 ${w.bones} 三角形 人物 ${w.tri.character}／披風 ${w.tri.cape}／劍 ${w.tri.sword}／鞘 ${w.tri.scabbard} HUD play=${w.hud.play}`;
const center = async (page: Page, sel: string) => {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`${sel} 沒有可點擊的區域`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** the element a finger at the centre of `sel` would actually hit (an overlay on top = the tap never arrives) */
const hitTest = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const e = document.querySelector(s) as HTMLElement | null;
    if (!e) return { exists: false, hit: "", visible: false, z: "", pe: "" };
    const r = e.getBoundingClientRect();
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
    const cs = getComputedStyle(e);
    return { exists: true, hit: t ? t.id || t.tagName : "", visible: cs.display !== "none" && r.width > 0 && r.height > 0, z: cs.zIndex, pe: cs.pointerEvents };
  }, sel);
const tap = async (page: Page, sel: string) => { await page.locator(sel).scrollIntoViewIfNeeded(); const c = await center(page, sel); await page.touchscreen.tap(c.x, c.y); };
const stagesText = (e: any) => (e.last?.log ?? []).map((x: any) => `${x.stage}@${(x.atMs / 1000).toFixed(1)}s`).join(" → ");

try {
  mkdirSync(shotDir, { recursive: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const lifecycle: any[] = [];
  const noteLife = async (label: string, o: Opened) => {
    const s: any = await snap(o.page);
    lifecycle.push({ label, engineInits: s.lifecycle.engineInits, sceneInits: s.lifecycle.sceneInits, renderLoops: s.status.activeRenderLoops, jsErrors: s.totals.jsErrors, rejections: s.totals.rejections, nonFinite: s.totals.nonFinite, pageErrors: o.pageErrors.length });
  };

  // ------------------------------------------------------------------ B: ?play=1
  let g: Opened | null = null;
  await S.guard("E01", "直接開啟 ?play=1：進入正式遊戲（森林、人物、骨架、裝備實際載入），不停留在 Rendering Lab", async () => {
    g = await open(browser, `${BASE}?play=1`);
    const early: any = await g.page.evaluate(() => { const e = document.getElementById("playLoad"); return { shown: !!e && getComputedStyle(e).display !== "none", text: e?.textContent ?? "", labReady: (window as any).__BTA__.lab.ready() }; });
    await shot(g.page, `${shotDir}/play1_loading.png`).catch(() => undefined);
    const e = await waitEntry(g.page);
    await frames(g.page, 3);
    await settle(g.page);
    const w = await world(g.page);
    await shot(g.page, `${shotDir}/play1_game.png`);
    result.play1 = { early, entry: e, world: w };
    const overlayGone = await g.page.evaluate(() => getComputedStyle(document.getElementById("playLoad")!).display === "none");
    const labHidden = await g.page.evaluate(() => getComputedStyle(document.getElementById("labToggle")!).display === "none" && getComputedStyle(document.getElementById("playEnter")!).display === "none");
    const ok = early.shown && /正在初始化遊戲/.test(early.text) && !e.failure && !e.timeout && e.last?.ok === true && e.last.target === "play" && inGame(w) && overlayGone && labHidden;
    S.check("E01", "直接開啟 ?play=1：進入正式遊戲（森林、人物、骨架、裝備實際載入），不停留在 Rendering Lab", ok, `開啟時 Lab 就緒=${early.labReady}、載入畫面已顯示=${early.shown}；${describe(w)}；Lab 面板與入口按鈕已隱藏=${labHidden}；耗時 ${(e.waitedMs / 1000).toFixed(0)} s（SwiftShader）`);
  });

  await S.guard("E02", "載入進度對應實際初始化階段（不是假進度）", async () => {
    const e = (result.play1 as any).entry;
    const log: { stage: string; atMs: number }[] = e.last?.log ?? [];
    const order = ["init", "forest", "model", "equipment", "animation", "prepare", "controller", "done"];
    const idx = log.map((x) => order.indexOf(x.stage));
    const monotonic = idx.every((v, k) => v >= 0 && (k === 0 || v > idx[k - 1]!));
    const has = (s: string) => log.some((x) => x.stage === s);
    // the stages are read from the lab / forest residency / the character loader, so the long ones must show up;
    // short ones can fall between two 150 ms polls
    const ok = monotonic && has("init") && has("forest") && (has("model") || has("equipment") || has("animation")) && has("controller") && has("done") && log[log.length - 1]!.stage === "done";
    S.check("E02", "載入進度對應實際初始化階段（不是假進度）", ok, `階段紀錄（由 Lab／森林常駐狀態／人物載入器回報，輪詢 150 ms）：${stagesText(e)}`);
  });

  await S.guard("E03", "第三人稱鏡頭正常", async () => {
    const w = await world(g!.page);
    const c = w.camera;
    const ok = c.dist >= 3.5 && c.dist <= 5.0 && c.fovDefinition === "horizontal" && c.fovXDeg >= 60 && c.fovXDeg <= 70.01;
    S.check("E03", "第三人稱鏡頭正常", ok, `距離 ${c.dist.toFixed(2)} m、水平 FOV ${c.fovXDeg.toFixed(1)}°、俯仰 ${c.pitchDeg.toFixed(1)}°`);
  });

  await S.guard("E04", "虛擬搖桿（觸控拖曳）可移動人物", async () => {
    const page = g!.page;
    const p0 = (await world(page)).pos;
    const cdp = await g!.context.newCDPSession(page);
    const x0 = 110, y0 = VIEW.height - 80;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0, id: 1 }] });
    for (let k = 1; k <= 4; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0, y: y0 - 14 * k, id: 1 }] });
    await frames(page, 14);
    const mid = await play(page, "info()");
    const hud = await play(page, "hud()");
    await shot(page, `${shotDir}/play_stick_touch.png`);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await frames(page, 8);
    const p1 = (await world(page)).pos;
    const moved = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    const after = await play(page, "info()");
    S.check("E04", "虛擬搖桿（觸控拖曳）可移動人物", moved > 0.5 && mid.speed > 0.5 && after.speed < 0.3, `觸控拖曳 56 px：移動 ${moved.toFixed(2)} m、拖曳中速度 ${mid.speed.toFixed(2)} m/s、放開後 ${after.speed.toFixed(2)} m/s；HUD 狀態「${hud.status}」`);
  });

  await S.guard("E05", "拔劍／收劍按鈕存在且可用觸控操作", async () => {
    const page = g!.page;
    const h0 = await hitTest(page, "#playSword");
    const label0 = await page.locator("#playSword").textContent();
    await tap(page, "#playSword");
    let drawn = false;
    for (let k = 0; k < 60 && !drawn; k++) { await frames(page, 1); drawn = (await play(page, "info()")).weapon === "Drawn"; }
    const label1 = await page.locator("#playSword").textContent();
    await shot(page, `${shotDir}/play_sword_drawn.png`);
    await tap(page, "#playSword");
    let sheathed = false;
    for (let k = 0; k < 60 && !sheathed; k++) { await frames(page, 1); sheathed = (await play(page, "info()")).weapon === "Sheathed"; }
    const run = await hitTest(page, "#playRun");
    S.check("E05", "拔劍／收劍按鈕存在且可用觸控操作", h0.exists && h0.visible && h0.hit === "playSword" && drawn && sheathed && run.hit === "playRun", `按鈕「${label0}」可見、手指位置命中 ${h0.hit}；點一下 → Drawn（按鈕變「${label1}」）；再點 → Sheathed；跑按鈕命中 ${run.hit}`);
  });

  await S.guard("E06", "正式遊戲效能量測可執行，報告標示 Scene Mode 等欄位，效能與工程穩定性分開", async () => {
    const page = g!.page;
    const menuItem = await page.evaluate(() => [...document.querySelectorAll("#playMenu button")].some((b) => /效能量測/.test(b.textContent ?? "")));
    await play(page, "input(0, 1, true)");
    const r: any = await page.evaluate(() => (window as any).__BTA__.play.perfTest(4));
    await play(page, "input(0, 0, false)");
    const panel = await page.evaluate(() => document.getElementById("playPerf")?.textContent ?? "");
    await shot(page, `${shotDir}/play_perf_report.png`);
    await page.evaluate(() => { (document.querySelector("#playPerf button:last-child") as HTMLElement | null)?.click(); });
    result.perfInGame = r;
    const fields = ["Scene Mode：Game", "Map ID：emerald-forest", "Character Loaded：是", "Character Controller Active：是", "Cape Simulation Active：是", "Build Version：Stage 4.10-HF1", "Quality Tier：", "效能達標：", "工程穩定性："];
    const missing = fields.filter((f) => !r.text.includes(f));
    // SwiftShader cannot reach 45 FPS: the report must say FAIL for performance and must not call the run passed
    const ok = menuItem && r.measured && r.sceneMode === "Game" && r.mapId === "emerald-forest" && r.characterLoaded && r.controllerActive && r.capeSimulationActive && missing.length === 0 && r.frames >= 2 && r.avgFps < 45 && r.performancePass === false && r.pass === false && /效能達標：FAIL/.test(r.text) && !/全部通過/.test(r.text) && panel.includes("Scene Mode：Game");
    S.check("E06", "正式遊戲效能量測可執行，報告標示 Scene Mode 等欄位，效能與工程穩定性分開", ok, `Scene Mode ${r.sceneMode}／Map ${r.mapId}／人物 ${r.characterLoaded}／控制器 ${r.controllerActive}／披風模擬 ${r.capeSimulationActive}／${r.build}／畫質 ${r.tier}；此處 ${r.avgFps} FPS（SwiftShader，非 iPhone）→ 效能達標 ${r.performancePass ? "PASS" : "FAIL"}、工程穩定性 ${r.stabilityPass ? "PASS" : "FAIL"}；缺少欄位 ${missing.length}`);
  });

  await S.guard("E07", "重複切換（遊戲 ↔ Rendering Lab ↔ Character Lab）不造成資源洩漏，Engine／Scene／Render Loop 維持 1", async () => {
    const page = g!.page;
    await play(page, "respawn()");
    await frames(page, 3);
    await settle(page);
    const c0 = await lab(page, "sceneCounts()");
    const m0 = (await lab(page, "metrics()")).cache.entries;
    const rounds: string[] = [];
    for (let k = 0; k < 3; k++) {
      await play(page, "exit()");
      await frames(page, 2);
      const out1 = await play(page, "playing()");
      await play(page, "charLab(true)");
      const e1 = await waitEntry(page, 300000);
      const inLab = (await play(page, "hud()")).charLab;
      await play(page, "charLab(false)");
      await play(page, "enter()");
      const e2 = await waitEntry(page, 300000);
      await frames(page, 2);
      rounds.push(`${k + 1}: 離開=${!out1} Lab=${inLab && e1.last?.ok} 遊戲=${e2.last?.ok && (await play(page, "playing()"))}`);
    }
    await play(page, "respawn()");
    await frames(page, 3);
    await settle(page);
    const c1 = await lab(page, "sceneCounts()");
    const m1 = (await lab(page, "metrics()")).cache.entries;
    const s: any = await snap(page);
    const w = await world(page);
    const ok = rounds.every((r) => !/false|undefined/.test(r)) && c1.meshes === c0.meshes && c1.materials === c0.materials && m1 === m0 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1 && inGame(w);
    S.check("E07", "重複切換（遊戲 ↔ Rendering Lab ↔ Character Lab）不造成資源洩漏，Engine／Scene／Render Loop 維持 1", ok, `3 輪 ${rounds.join("；")}；網格 ${c0.meshes}→${c1.meshes}、材質 ${c0.materials}→${c1.materials}、貼圖快取 ${m0}→${m1}；Engine ${s.lifecycle.engineInits}／Scene ${s.lifecycle.sceneInits}／Loop ${s.status.activeRenderLoops}`);
  });

  await S.guard("E08", "不在正式遊戲時，效能量測拒絕執行並明確提示；Rendering Lab 自測報告標示 Scene Mode", async () => {
    const page = g!.page;
    await play(page, "exit()");
    await frames(page, 2);
    const r: any = await page.evaluate(() => (window as any).__BTA__.play.perfTest(3));
    const panel = await page.evaluate(() => { const e = document.getElementById("playPerf"); return e && getComputedStyle(e).display !== "none" ? e.textContent ?? "" : ""; });
    await shot(page, `${shotDir}/perf_refused_in_lab.png`);
    await page.evaluate(() => { (document.querySelector("#playPerf button:last-child") as HTMLElement | null)?.click(); });
    result.perfInLab = r;
    const ok = r.measured === false && r.sceneMode === "Rendering Lab" && r.pass === false && r.performancePass === false && /目前不是正式遊戲模式/.test(panel) && /未執行/.test(panel);
    S.check("E08", "不在正式遊戲時，效能量測拒絕執行並明確提示；Rendering Lab 自測報告標示 Scene Mode", ok, `Scene Mode ${r.sceneMode}、measured=${r.measured}；提示：「${panel.replace(/\s+/g, " ").slice(0, 90)}」`);
    await noteLife("?play=1 頁面", g!);
    await g!.context.close();
    g = null;
  });

  // ------------------------------------------------------------------ A: home button, tapped as early as possible
  await S.guard("E09", "首頁：按鈕一出現就用觸控點擊（Lab 尚未就緒）也能進入遊戲 — HF1 之前會卡在 Rendering Lab", async () => {
    // a phone on a mobile network: the lab's asset list arrives late, so the lab is still booting when the button shows
    const o = await open(browser, BASE, async (page) => { await page.route("**/lab-assets.json*", async (r) => { await sleep(6000); await r.continue(); }); });
    await o.page.waitForSelector("#playEnter", { state: "visible", timeout: 120000 });
    const labReadyAtTap = await lab(o.page, "ready()");
    const h = await hitTest(o.page, "#playEnter");
    await tap(o.page, "#playEnter");
    await sleep(300);
    const shown = await o.page.evaluate(() => { const e = document.getElementById("playLoad"); return !!e && getComputedStyle(e).display !== "none"; });
    await shot(o.page, `${shotDir}/home_tap_loading.png`).catch(() => undefined);
    const e = await waitEntry(o.page);
    await frames(o.page, 3);
    await settle(o.page);
    const w = await world(o.page);
    await shot(o.page, `${shotDir}/home_tap_game.png`);
    result.homeEarlyTap = { labReadyAtTap, hit: h, entry: e, world: w };
    // the check only means something if the tap really came before the lab was ready
    const ok = labReadyAtTap === false && h.exists && h.visible && h.hit === "playEnter" && shown && !e.failure && !e.timeout && e.last?.ok === true && inGame(w);
    S.check("E09", "首頁：按鈕一出現就用觸控點擊（Lab 尚未就緒）也能進入遊戲 — HF1 之前會卡在 Rendering Lab", ok, `點擊當下 Lab 就緒=${labReadyAtTap}；手指位置命中 ${h.hit}（z-index ${h.z}、pointer-events ${h.pe}）；載入畫面立即顯示=${shown}；${describe(w)}；階段 ${stagesText(e)}`);
    await noteLife("首頁提早點擊", o);
    await o.context.close();
  });

  await S.guard("E10", "首頁：Lab 就緒後觸控點擊（連點兩下）進入遊戲", async () => {
    const o = await open(browser, BASE);
    for (let i = 0; i < 1800; i++) { if (await lab(o.page, "ready()")) break; await sleep(100); }
    await settle(o.page);
    const before: any = await snap(o.page);
    await shot(o.page, `${shotDir}/home_before_tap.png`);
    const h = await hitTest(o.page, "#playEnter");
    await tap(o.page, "#playEnter");
    await tap(o.page, "#playEnter").catch(() => undefined); // the button may already be covered by the loading screen
    const e = await waitEntry(o.page);
    await frames(o.page, 3);
    await settle(o.page);
    const w = await world(o.page);
    const ok = h.hit === "playEnter" && !e.failure && !e.timeout && e.last?.ok === true && inGame(w);
    S.check("E10", "首頁：Lab 就緒後觸控點擊（連點兩下）進入遊戲", ok, `點擊前在 Rendering Lab（Draw Calls ${before.status.counters.drawCalls}）；手指位置命中 ${h.hit}；${describe(w)}`);
    await noteLife("首頁就緒後點擊", o);
    await o.context.close();
  });

  // ------------------------------------------------------------------ C: ?charlab=1
  await S.guard("E11", "直接開啟 ?charlab=1：進入 Character Lab（人物實際載入並站上檢視台）", async () => {
    const o = await open(browser, `${BASE}?charlab=1`);
    const e = await waitEntry(o.page);
    await frames(o.page, 3);
    await settle(o.page);
    const w = await world(o.page);
    const panel = await o.page.evaluate(() => { const p = document.getElementById("charLab"); return !!p && getComputedStyle(p).display !== "none"; });
    await shot(o.page, `${shotDir}/charlab1.png`);
    result.charlab1 = { entry: e, world: w };
    const ok = !e.failure && !e.timeout && e.last?.ok === true && e.last.target === "charlab" && w.hud.charLab && panel && !w.playing && w.forestActive && w.charLoaded && w.bones === 78 && w.tri.sword > 0 && w.tri.cape > 0;
    S.check("E11", "直接開啟 ?charlab=1：進入 Character Lab（人物實際載入並站上檢視台）", ok, `Character Lab 面板顯示=${panel}、不在遊戲模式=${!w.playing}；森林 active=${w.forestActive}；人物 loaded=${w.charLoaded}、骨骼 ${w.bones}、裝備三角形 劍 ${w.tri.sword}／鞘 ${w.tri.scabbard}／披風 ${w.tri.cape}；階段 ${stagesText(e)}`);
    await noteLife("?charlab=1 頁面", o);
    await o.context.close();
  });

  // ------------------------------------------------------------------ failure: an asset that does not arrive
  let f: Opened | null = null;
  await S.guard("E12", "資產載入失敗時顯示錯誤：失敗階段、原因、資產路徑、可複製的診斷資料、重新嘗試按鈕", async () => {
    f = await open(browser, `${BASE}?play=1`, async (page) => { await page.route("**/CHR-001_Adventurer.glb*", (r) => r.abort()); });
    const e = await waitEntry(f.page);
    const ui: any = await f.page.evaluate(() => {
      const box = document.getElementById("playLoadBox");
      const ta = document.getElementById("playLoadDiag") as HTMLTextAreaElement | null;
      return { shown: getComputedStyle(document.getElementById("playLoad")!).display !== "none", text: box?.textContent ?? "", diag: ta?.value ?? "", retry: !!document.getElementById("playLoadRetry"), copy: !!document.getElementById("playLoadCopy"), back: !!document.getElementById("playLoadBack") };
    });
    await shot(f.page, `${shotDir}/load_failed.png`);
    let diag: any = null;
    try { diag = JSON.parse(ui.diag); } catch { /* reported below */ }
    // the retry button must be reachable without scrolling on a landscape phone
    const retryBox = await f.page.locator("#playLoadRetry").boundingBox();
    const retryOnScreen = !!retryBox && retryBox.y >= 0 && retryBox.y + retryBox.height <= VIEW.height && (await hitTest(f.page, "#playLoadRetry")).hit === "playLoadRetry";
    const playing = await play(f.page, "playing()");
    result.failure = { entry: e, ui: { ...ui, diag: undefined }, diagnostics: diag };
    const ok = !!e.failure && e.failure.stage === "model" && /CHR-001_Adventurer\.glb/.test(e.failure.asset) && e.failure.reason.length > 5 && ui.shown && /載入失敗/.test(ui.text) && /失敗階段：正在載入人物模型/.test(ui.text) && /錯誤原因：/.test(ui.text) && /失敗資產：assets\/characters\/CHR-001_Adventurer\.glb/.test(ui.text) && ui.retry && ui.copy && ui.back && !!diag && /Stage 4\.10-HF1/.test(diag.build) && /iPhone/.test(diag.userAgent) && diag.failedStage === "正在載入人物模型" && !playing && retryOnScreen;
    S.check("E12", "資產載入失敗時顯示錯誤：失敗階段、原因、資產路徑、可複製的診斷資料、重新嘗試按鈕", ok, `（測試攔截了人物 GLB）失敗階段「${e.failure?.label}」；原因「${String(e.failure?.reason).slice(0, 110)}」；資產 ${e.failure?.asset}；診斷 JSON 可解析=${!!diag}（build ${diag?.build}）；重新嘗試／複製／返回按鈕 ${ui.retry}/${ui.copy}/${ui.back}；重新嘗試按鈕在 640×296 畫面內不必捲動=${retryOnScreen}；未進入遊戲=${!playing}`);
  });

  await S.guard("E13", "資產恢復後按「重新嘗試」可進入遊戲（不必重新整理）", async () => {
    const page = f!.page;
    await page.unroute("**/CHR-001_Adventurer.glb*");
    await tap(page, "#playLoadRetry");
    // the tap becomes a click a moment later: wait until the old failure is gone before watching the new attempt
    let restarted = false;
    for (let k = 0; k < 100 && !restarted; k++) { restarted = !(await play(page, "entry()")).failure; if (!restarted) await sleep(100); }
    const e = await waitEntry(page);
    await frames(page, 3);
    await settle(page);
    const w = await world(page);
    await shot(page, `${shotDir}/load_retry_game.png`);
    const ok = !e.failure && !e.timeout && e.last?.ok === true && inGame(w);
    S.check("E13", "資產恢復後按「重新嘗試」可進入遊戲（不必重新整理）", ok && restarted, `按下後重新開始=${restarted}${e.failure ? `；再次失敗：${e.failure.label}／${e.failure.reason}` : ""}；${describe(w)}；階段 ${stagesText(e)}`);
    await noteLife("失敗後重試頁面", f!);
    await f!.context.close();
    f = null;
  });

  await S.guard("E14", "各頁面生命週期：Engine／Scene／Render Loop = 1，無 JS Error／Rejection／NaN", async () => {
    result.lifecycle = lifecycle;
    const bad = lifecycle.filter((l) => l.engineInits !== 1 || l.sceneInits !== 1 || l.renderLoops !== 1 || l.jsErrors !== 0 || l.rejections !== 0 || l.nonFinite !== 0 || l.pageErrors !== 0);
    S.check("E14", "各頁面生命週期：Engine／Scene／Render Loop = 1，無 JS Error／Rejection／NaN", lifecycle.length === 5 && bad.length === 0, lifecycle.map((l) => `${l.label}: ${l.engineInits}/${l.sceneInits}/${l.renderLoops}、JS ${l.jsErrors}、Rej ${l.rejections}、NaN ${l.nonFinite}`).join("；"));
  });

  await browser.close();
  exit = S.checks.length === TOTAL && S.checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  result.fatal = String(e);
  console.error(e);
} finally {
  result.checks = S.checks;
  result.passed = S.checks.filter((c) => c.pass).length;
  writeFileSync(out, JSON.stringify(result, null, 1));
  console.log(`\n${S.checks.filter((c) => c.pass).length}/${TOTAL} checks passed`);
  server.proc.kill();
  process.exit(exit);
}
