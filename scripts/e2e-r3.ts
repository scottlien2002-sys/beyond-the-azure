/**
 * Stage 4-R3 — reworked three-step attack in the browser (production build, headless Chromium + SwiftShader, mobile
 * emulation: touch input, iPhone user agent, 640×296): the combo in the game recorded frame by frame in slow motion
 * (trunk turn really made, arm not locked, wrist inside its range, blade on its path, feet held), the combo at the
 * software-rendering frame rate, an attack out of a run (the body plants), the Character Lab dummy over three
 * combos, pictures of each cut from three directions, and stability.
 * Evidence class: 瀏覽器模擬 / 實際渲染 — NOT iPhone Safari. Software rendering runs at < 1 FPS, so the game clock
 * advances by its 0.1 s frame-time clamp per frame unless slowed down with the test time scale.
 *   npx tsx scripts/e2e-r3.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { Suite, startServer, ev, settle, frames, shot, snap, sleep, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage4-r3-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage4/r3";
const S = new Suite();
const TOTAL = 6;
const server = startServer();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const VIEW = { width: 640, height: 296 };
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader；行動裝置模擬：觸控輸入、iPhone User-Agent、640×296）。不是 iPhone Safari；軟體渲染每格約 0.1 s 遊戲時間（慢動作時較短）。",
  total: TOTAL,
};
let exit = 1;
const ONLY = process.env.R3_ONLY ? process.env.R3_ONLY.split(",").map((x) => x.trim()).filter(Boolean) : null;
const G = (id: string, name: string, fn: () => Promise<void>): Promise<void> => (ONLY && !ONLY.includes(id) ? Promise.resolve() : S.guard(id, name, fn));
/* eslint-disable @typescript-eslint/no-explicit-any */
const play = (page: Page, call: string) => ev(page, `window.__BTA__.play.${call}`);
const I = "window.__BTA__.play.info()";

interface Opened { context: BrowserContext; page: Page; consoleErrors: string[]; pageErrors: string[] }
async function open(browser: Browser, url: string): Promise<Opened> {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
  await context.addInitScript({ content: "window.__name = (f) => f; try { localStorage.clear(); } catch (e) {}" });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__BTA__?.play !== undefined || (window as any).__BTA__?.bootError, null, { timeout: 120000 });
  return { context, page, consoleErrors, pageErrors };
}
async function waitEntry(page: Page, timeoutMs = 900000): Promise<void> {
  const t0 = Date.now();
  for (;;) {
    const e = await play(page, "entry()");
    if (e.failure) throw new Error(`進入失敗：${JSON.stringify(e.failure).slice(0, 300)}`);
    if (!e.active && e.last) return;
    if (Date.now() - t0 > timeoutMs) throw new Error("進入遊戲逾時");
    await sleep(100);
  }
}
/** per-frame recorder in the page (one row per rendered frame) */
const REC = `(() => {
  const w = window; if (w.__rec) return; w.__rec = { on: false, rows: [] };
  const f = () => {
    if (w.__rec.on) {
      const i = w.__BTA__.play.info(), c = i.combat;
      w.__rec.rows.push({ atk: c.attack, u: c.u, ph: c.phase, w: c.weight, b: c.body, speed: i.speed, pos: i.pos, nan: i.nonFinite, hits: c.hits });
    }
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
})()`;
const recStart = (page: Page) => ev(page, "(window.__rec.rows = [], window.__rec.on = true)");
const recStop = async (page: Page): Promise<any[]> => ev(page, "(window.__rec.on = false, window.__rec.rows)");
const until = async (page: Page, cond: string, maxFrames: number): Promise<number> => {
  for (let i = 0; i < maxFrames; i++) {
    if (await ev(page, cond)) return i;
    await frames(page, 1);
  }
  return -1;
};
const uniq = (a: any[]) => a.filter((v, i) => i === 0 || v !== a[i - 1]);
const DEG = 180 / Math.PI;

try {
  mkdirSync(shotDir, { recursive: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const g = await open(browser, `${BASE}?play=1&peace=1`);
  const { page } = g;
  await waitEntry(page);
  await settle(page);
  await ev(page, REC);
  await play(page, "setRenderScale(1)");
  const idle = async () => { for (let i = 0; i < 300; i++) { if (await ev(page, `${I}.jump.phase === "Grounded" && !${I}.combat.busy`)) return; await frames(page, 1); } };
  const home = async (x = -13, z = -34, yaw = 0) => { await play(page, "input(0, 0, false)"); await play(page, `teleport(${x}, ${z}, ${yaw})`); await frames(page, 3); await idle(); };
  const armed = async () => { if ((await play(page, "info()")).weapon !== "Drawn") { await play(page, "weapon()"); await until(page, `${I}.weapon === "Drawn"`, 200); } };
  /** a full combo: the next press goes in once the running cut can queue it */
  const combo = async (maxFrames: number) => {
    const n0 = (await play(page, "info()")).combat.count.combos;
    await play(page, "attack()");
    let pressed = 1;
    for (let i = 0; i < maxFrames; i++) {
      const c = (await play(page, "info()")).combat;
      if (c.count.combos > n0 && !c.busy) break;
      if (pressed < 3 && c.attack === (["A1", "A2"] as const)[pressed - 1] && !c.queued) { await play(page, "attack()"); pressed++; }
      await frames(page, 1);
    }
  };
  await home();
  await armed();

  await G("C01", "遊戲中三段攻擊（0.25× 慢動作逐格記錄）：上身實際轉到關鍵格要求、手肘不鎖死、手腕在可動範圍內、劍身沿著設定軌跡、著地的腳不滑", async () => {
    await home();
    await armed();
    await play(page, "timeScale(0.25)");
    await recStart(page);
    try { await combo(600); } finally { await play(page, "timeScale(1)"); }
    const rows = await recStop(page);
    const full = rows.filter((r) => r.atk && r.w > 0.99);
    const seq = uniq(rows.filter((r) => r.atk).map((r) => r.atk));
    const turn = full.filter((r) => Math.abs(r.b.twist) > 0.2);
    const turnErr = Math.max(0, ...turn.map((r) => Math.abs(r.b.chestTurn - r.b.twist) / Math.abs(r.b.twist)));
    const elbowMin = Math.min(...full.map((r) => r.b.elbow)) * DEG;
    const swingMax = Math.max(...full.map((r) => r.b.wristSwing)) * DEG;
    const bladeErr = Math.max(...full.map((r) => r.b.bladeErr)) * DEG;
    const lag = Math.max(...full.map((r) => Math.max(...r.b.footLag)));
    const nan = Math.max(...rows.map((r) => r.nan));
    result.comboSlow = { sequence: seq, frames: rows.length, fullFrames: full.length, trunkTurnErrMax: turnErr, elbowMinDeg: elbowMin, wristSwingMaxDeg: swingMax, bladeErrMaxDeg: bladeErr, footLagMaxM: lag, nonFinite: nan };
    S.check("C01", "遊戲中三段攻擊（0.25× 慢動作逐格記錄）：上身實際轉到關鍵格要求、手肘不鎖死、手腕在可動範圍內、劍身沿著設定軌跡、著地的腳不滑",
      seq.join(",") === "A1,A2,A3" && full.length > 40 && turnErr <= 0.1 && elbowMin >= 22 && swingMax <= 75 && bladeErr <= 12 && lag <= 0.15 && nan === 0,
      `順序 ${seq.join("→")}，記錄 ${rows.length} 格（全權重 ${full.length}）｜上身轉動誤差最大 ${(turnErr * 100).toFixed(1)}%｜手肘最小彎曲 ${elbowMin.toFixed(0)}°｜手腕彎曲最大 ${swingMax.toFixed(0)}°｜劍身偏離最大 ${bladeErr.toFixed(1)}°｜腳與設定落點最大差 ${(lag * 100).toFixed(1)} cm｜NaN ${nan}`);
  });

  await G("C02", "遊戲中三段攻擊（軟體渲染實際幀率，每格約 0.1 s）：連段完成、每段各一次、無 NaN", async () => {
    await home();
    await armed();
    const c0 = (await play(page, "info()")).combat.count;
    await recStart(page);
    await combo(200);
    const rows = await recStop(page);
    const c1 = (await play(page, "info()")).combat.count;
    const seq = uniq(rows.filter((r) => r.atk).map((r) => r.atk));
    const nan = Math.max(0, ...rows.map((r) => r.nan));
    result.comboRealtime = { sequence: seq, frames: rows.length, counts: { A1: c1.A1 - c0.A1, A2: c1.A2 - c0.A2, A3: c1.A3 - c0.A3 } };
    S.check("C02", "遊戲中三段攻擊（軟體渲染實際幀率，每格約 0.1 s）：連段完成、每段各一次、無 NaN", seq.join(",") === "A1,A2,A3" && c1.A1 - c0.A1 === 1 && c1.A2 - c0.A2 === 1 && c1.A3 - c0.A3 === 1 && nan === 0,
      `順序 ${seq.join("→")}，${rows.length} 格｜A1 +${c1.A1 - c0.A1}、A2 +${c1.A2 - c0.A2}、A3 +${c1.A3 - c0.A3}｜NaN ${nan}`);
  });

  await G("C03", "奔跑中出刀：身體在 0.35 s 內停穩（R1 仍滑行約 0.5 s），A1 完成後可再跑", async () => {
    await home();
    await armed();
    await play(page, "input(0, 1, true)");
    await frames(page, 16);
    const sp0 = (await play(page, "info()")).speed;
    await play(page, "timeScale(0.25)");
    await recStart(page);
    await play(page, "attack()");
    try { await until(page, `${I}.combat.attack === "A1" && ${I}.combat.u > 0.7`, 200); } finally { await play(page, "timeScale(1)"); }
    const rows = await recStop(page);
    // game time per recorded frame is unknown here: use the attack's own clock (u × 0.6 s)
    const a1 = rows.filter((r) => r.atk === "A1");
    const stopAt = a1.find((r) => r.speed < 0.4);
    const tStop = stopAt ? stopAt.u * 0.6 : Infinity;
    await idle();
    await frames(page, 12);
    const sp1 = (await play(page, "info()")).speed;
    await play(page, "input(0, 0, false)");
    result.runAttack = { speedBefore: sp0, stopAfterS: tStop, speedAfterCombo: sp1 };
    S.check("C03", "奔跑中出刀：身體在 0.35 s 內停穩（R1 仍滑行約 0.5 s），A1 完成後可再跑", sp0 > 3 && tStop <= 0.35 && sp1 > 2,
      `出刀前 ${sp0.toFixed(2)} m/s｜A1 開始後 ${Number.isFinite(tStop) ? tStop.toFixed(2) + " s" : "—"} 速度低於 0.4 m/s｜之後再跑 ${sp1.toFixed(2)} m/s`);
  });

  await g.context.close();
  const c = await open(browser, `${BASE}?charlab=1`);
  const P = c.page;
  await waitEntry(P);
  await settle(P);

  await G("C04", "Character Lab 木樁（實際幀率）：連續 3 次三段攻擊，每一刀各命中一次（9/9）", async () => {
    if ((await play(P, "info()")).weapon !== "Drawn") { await play(P, "weapon()"); for (let i = 0; i < 200 && (await play(P, "info()")).weapon !== "Drawn"; i++) await frames(P, 1); }
    await play(P, "dummy(true)");
    await frames(P, 3);
    const h0 = (await play(P, "info()")).combat.hits;
    for (let k = 0; k < 3; k++) {
      const n = (await play(P, "info()")).combat.count.combos;
      for (let i = 0; i < 400; i++) {
        const cb = (await play(P, "info()")).combat;
        if (cb.count.combos > n && !cb.busy) break;
        // one press per swing (see R23 in e2e-r1.ts, BUG B-010): a press left in the buffer when the third swing
        // ends starts a fourth swing whenever this loop steps over the single "Ready" frame
        if (cb.count.combos === n && !cb.queued && cb.attack !== "A3") await ev(P, "document.getElementById('labAttack').click()");
        await frames(P, 1);
      }
    }
    const h1 = (await play(P, "info()")).combat.hits;
    const d = { A1: h1.A1 - h0.A1, A2: h1.A2 - h0.A2, A3: h1.A3 - h0.A3 };
    result.labHits = d;
    S.check("C04", "Character Lab 木樁（實際幀率）：連續 3 次三段攻擊，每一刀各命中一次（9/9）", d.A1 === 3 && d.A2 === 3 && d.A3 === 3, `A1 ${d.A1}/3、A2 ${d.A2}/3、A3 ${d.A3}/3`);
  });

  await G("C05", "截圖：Character Lab 三段攻擊各 3 個時間點 × 3 個方向（慢動作定格，僅供目視）", async () => {
    await play(P, "dummy(false)");
    const got: string[] = [];
    const SLOW = 0.1;
    const views: [string, number][] = [["0", 0], ["90", Math.PI / 2], ["180", Math.PI]];
    const snapAt = async (cond: string, name: string): Promise<void> => {
      if ((await until(P, cond, 200)) < 0) return;
      await play(P, "pause(true)");
      for (const [vn, rel] of views) {
        await play(P, `orbitFrom(${rel}, 1.35, 3.4)`);
        await frames(P, 2);
        await shot(P, `${shotDir}/${name}_view${vn}.png`);
        got.push(`${name}_view${vn}`);
      }
      await play(P, "orbitFrom(0, 1.35, 3.4)");
      await play(P, "pause(false)");
    };
    await play(P, `timeScale(${SLOW})`);
    try {
      const at: Record<string, [number, number, number]> = { A1: [0.3, 0.47, 0.62], A2: [0.32, 0.5, 0.62], A3: [0.42, 0.56, 0.7] };
      await ev(P, "document.getElementById('labAttack').click()");
      for (const id of ["A1", "A2", "A3"] as const) {
        const [a, b, cc] = at[id]!;
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.u >= ${a}`, `${id}_1_load`);
        if (id !== "A3") await ev(P, "document.getElementById('labAttack').click()");
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.u >= ${b}`, `${id}_2_hit`);
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.u >= ${cc}`, `${id}_3_follow`);
      }
    } finally {
      await play(P, "pause(false)");
      await play(P, "timeScale(1)");
    }
    result.pictures = got;
    S.check("C05", "截圖：Character Lab 三段攻擊各 3 個時間點 × 3 個方向（慢動作定格，僅供目視）", got.length === 27, `取得 ${got.length}/27 張`, "render-evidence");
  });

  await G("C06", "穩定性：JS Error 0、頁面錯誤 0、NaN 0、Engine／Scene／Loop 各 1", async () => {
    const s: any = await snap(P);
    const i = await play(P, "info()");
    const t = s.totals;
    result.stability = { lifecycle: s.lifecycle, loops: s.status.activeRenderLoops, totals: t, pageErrors: c.pageErrors, gamePageErrors: g.pageErrors, nonFinite: i.nonFinite };
    const ok = t.jsErrors === 0 && t.nonFinite === 0 && c.pageErrors.length === 0 && g.pageErrors.length === 0 && i.nonFinite === 0 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1;
    S.check("C06", "穩定性：JS Error 0、頁面錯誤 0、NaN 0、Engine／Scene／Loop 各 1", ok,
      `JS Error ${t.jsErrors}｜頁面錯誤 ${c.pageErrors.length + g.pageErrors.length}｜NaN ${t.nonFinite}／${i.nonFinite}｜Engine/Scene/Loop ${s.lifecycle.engineInits}/${s.lifecycle.sceneInits}/${s.status.activeRenderLoops}`);
  });

  await c.context.close();
  await browser.close();
  const passed = S.checks.filter((x) => x.pass).length;
  result.checks = S.checks;
  result.passed = passed;
  result.total = S.checks.length;
  exit = passed === S.checks.length && S.checks.length === TOTAL ? 0 : 1;
  if (ONLY) result.partialRun = ONLY;
  console.log(`\n${passed}/${S.checks.length} passed`);
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
  result.checks = S.checks;
} finally {
  writeFileSync(out, JSON.stringify(result, null, 1));
  server.proc.kill();
  process.exit(exit);
}
