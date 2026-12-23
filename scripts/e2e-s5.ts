/**
 * Stage 5 — enemies in the forest, in the browser (production build, headless Chromium + SwiftShader, mobile
 * emulation): wolves are there and drawn, notice the player, warn and pounce, can be killed with the sword for
 * experience / gold, the player can be defeated and comes back, progress is saved, peace mode, budgets, stability.
 * Evidence class: 瀏覽器模擬 / 實際渲染 — NOT iPhone Safari (software rendering, ~0.1 s of game time per frame).
 *   npx tsx scripts/e2e-s5.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { Suite, startServer, ev, settle, frames, shot, snap, sleep, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage5-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage5";
const S = new Suite();
const TOTAL = 13;
const server = startServer();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const VIEW = { width: 640, height: 296 };
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader；行動裝置模擬：觸控輸入、iPhone User-Agent、640×296）。不是 iPhone Safari；軟體渲染每格約 0.1 s 遊戲時間（慢動作時較短）。",
  total: TOTAL,
};
let exit = 1;
const ONLY = process.env.S5_ONLY ? process.env.S5_ONLY.split(",").map((x) => x.trim()).filter(Boolean) : null;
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
  const g = await open(browser, `${BASE}?play=1`);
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


  const B = async (): Promise<any> => play(page, "battle()");
  const nearestTo = (b: any, x: number, z: number, kind?: string) => [...b.enemies].filter((e: any) => e.phase !== "Dead" && (!kind || e.kind === kind)).sort((p: any, q: any) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z))[0];
  /** put the player `dist` metres from an enemy, on the side of the forest spawn, facing it */
  const approach = async (e: any, dist: number) => {
    const dx = -13 - e.x, dz = -34 - e.z, d = Math.hypot(dx, dz) || 1;
    const x = e.x + (dx / d) * dist, z = e.z + (dz / d) * dist;
    const yaw = (Math.atan2(e.x - x, e.z - z) * 180) / Math.PI;
    await play(page, `teleport(${x}, ${z}, ${yaw})`);
    await frames(page, 2);
  };
  await play(page, "battleReset()");

  await G("D01", "森林裡有敵人：7 隻荊棘魔狼＋2 棵翡翠樹靈已生成（位置乾燥、在地面上）、離出生點夠遠、戰鬥 HUD 存在", async () => {
    const b = await B();
    const es = b.enemies as any[];
    const farEnough = es.every((e) => Math.hypot(e.x + 13, e.z + 34) > 19);
    const hud = await ev(page, "!!document.getElementById('btaStats') && getComputedStyle(document.getElementById('btaBattle')).display !== 'none' && document.getElementById('btaHpText').textContent");
    result.packs = b.packs;
    result.spawn = { count: es.length, positions: es.map((e) => [e.x, e.y, e.z]), player: b.player, hud };
    S.check("D01", "森林裡有敵人：7 隻荊棘魔狼＋2 棵翡翠樹靈已生成（位置乾燥、在地面上）、離出生點夠遠、戰鬥 HUD 存在", b.ready && es.filter((e) => e.kind === "thornWolf").length === 7 && es.filter((e) => e.kind === "treant").length === 2 && es.every((e) => e.hp === e.maxHp && Number.isFinite(e.y)) && farEnough && typeof hud === "string" && /100\/100/.test(hud),
      `敵人 ${es.length} 隻｜離出生點最近 ${Math.min(...es.map((e) => Math.hypot(e.x + 13, e.z + 34))).toFixed(1)} m｜HUD 生命 ${hud}｜Lv ${b.player.level}｜狼群落點遮蔽度 ${(b.packs as any[]).map((p) => p.cover.toFixed(2)).join("、")}`);
  });

  await G("D02", "遭遇：靠近後魔狼發現玩家、追擊、出現攻擊預警再撲擊；站著不動會受傷（扣血、畫面回饋）", async () => {
    await play(page, "battleSet({ hp: 100 })");
    const e0 = nearestTo(await B(), -13, -34, "thornWolf");
    await approach(e0, 8);
    const seen = new Set<string>();
    let hp = 100, hurtAt = -1, drawn = 0, teleShot = false;
    for (let i = 0; i < 160; i++) {
      const b = await B();
      for (const e of b.enemies) seen.add(e.phase);
      if (!teleShot && b.enemies.some((e: any) => e.phase === "Telegraph" && e.t > 0.25)) { teleShot = true; await shot(page, `${shotDir}/d02_warning.png`); }
      drawn = Math.max(drawn, b.stats.shownEnemies);
      hp = b.player.hp;
      if (hp < 100) { hurtAt = i; break; }
      await frames(page, 1);
    }
    await shot(page, `${shotDir}/d02_encounter.png`);
    const b = await B();
    result.encounter = { phases: [...seen], hp, framesToFirstHit: hurtAt, drawn, hudNumbers: b.hud?.numbersShown };
    S.check("D02", "遭遇：靠近後魔狼發現玩家、追擊、出現攻擊預警再撲擊；站著不動會受傷（扣血、畫面回饋）", seen.has("Chase") && seen.has("Telegraph") && hurtAt > 0 && hp <= 86 && drawn >= 1 && (b.hud?.numbersShown ?? 0) >= 1,
      `觀察到的狀態 ${[...seen].join("、")}｜第 ${hurtAt} 格首次受傷，生命 ${Math.round(hp)}/100｜畫面中敵人 ${drawn} 隻｜浮動數字 ${b.hud?.numbersShown}`);
  });

  await G("D03", "擊敗：用三段攻擊砍倒一隻魔狼，取得經驗與金幣；命中有停頓（Hit Stop）與數字；存檔已寫入", async () => {
    await play(page, "battleSet({ hp: 100000 })");
    await armed();
    const b0 = await B();
    const kills0 = b0.player.kills, gold0 = b0.player.gold, xp0 = b0.player.xp + b0.player.level * 1000;
    let maxStop = 0, minScale = 1, swings = 0;
    for (let i = 0; i < 900; i++) {
      const b = await B();
      if (b.player.kills > kills0) break;
      maxStop = Math.max(maxStop, b.hitStop); minScale = Math.min(minScale, b.timeScale);
      const c = (await play(page, "info()")).combat;
      const pos = (await play(page, "info()")).pos as number[];
      const t = nearestTo(b, pos[0]!, pos[2]!);
      if (t && t.dist > 6) await approach(t, 2.2);
      else if (t && t.dist < 3.2 && (!c.busy || (!c.queued && c.attack !== "A3"))) { await play(page, "attack()"); swings++; }
      await frames(page, 1);
    }
    await shot(page, `${shotDir}/d03_fight.png`);
    await frames(page, 3);
    const b1 = await B();
    const save = b1.save ? JSON.parse(b1.save) : null;
    result.kill = { kills: b1.player.kills - kills0, gold: b1.player.gold - gold0, level: b1.player.level, xp: b1.player.xp, presses: swings, maxHitStop: maxStop, minTimeScale: minScale, hitStops: b1.stats.hitStops, save };
    S.check("D03", "擊敗：用三段攻擊砍倒一隻魔狼，取得經驗與金幣；命中有停頓（Hit Stop）與數字；存檔已寫入",
      b1.player.kills > kills0 && b1.player.gold > gold0 && b1.player.xp + b1.player.level * 1000 > xp0 && b1.stats.hitStops >= 3 && minScale < 1 && !!save && save.kills === b1.player.kills,
      `擊殺 +${b1.player.kills - kills0}｜金幣 +${b1.player.gold - gold0}｜Lv ${b1.player.level}、EXP ${b1.player.xp}｜命中 ${b1.stats.hitStops} 次，最長停頓 ${maxStop.toFixed(3)} s，最低時間倍率 ${minScale}｜存檔 kills=${save?.kills}`);
  });

  await G("D04", "戰敗與復活：生命歸零 → 無法操作、顯示戰敗 → 約 2.6 s 後回到出生點且生命全滿", async () => {
    await play(page, "battleSet({ hp: 5 })");
    let died = false, frozen = false, overlay = "0";
    for (let i = 0; i < 400; i++) {
      const b = await B();
      if (b.player.dead) { died = true; frozen = b.frozen; overlay = await ev(page, "getComputedStyle(document.getElementById('btaDead')).opacity"); break; }
      const pos = (await play(page, "info()")).pos as number[];
      const t = nearestTo(b, pos[0]!, pos[2]!);
      if (t && t.dist > 7) await approach(t, 6);
      await frames(page, 1);
    }
    await shot(page, `${shotDir}/d04_defeat.png`);
    let back = false;
    for (let i = 0; i < 120; i++) { const b = await B(); if (died && !b.player.dead) { back = true; break; } await frames(page, 1); }
    await frames(page, 2);
    const b = await B(), pos = (await play(page, "info()")).pos as number[];
    const atSpawn = Math.hypot(pos[0]! + 13, pos[2]! + 34) < 1.5;
    result.defeat = { died, frozen, overlay, back, hp: b.player.hp, maxHp: b.player.maxHp, pos, deaths: b.player.deaths };
    S.check("D04", "戰敗與復活：生命歸零 → 無法操作、顯示戰敗 → 約 2.6 s 後回到出生點且生命全滿", died && frozen && back && !b.frozen && b.player.hp === b.player.maxHp && atSpawn && b.player.deaths >= 1,
      `戰敗 ${died}｜操作鎖定 ${frozen}｜復活 ${back}，生命 ${Math.round(b.player.hp)}/${b.player.maxHp}｜位置 (${pos[0]!.toFixed(1)}, ${pos[2]!.toFixed(1)})｜累計戰敗 ${b.player.deaths}`);
  });

  await G("D05", "和平模式（測試與觀光用）：開啟後敵人不會發現玩家", async () => {
    await play(page, "battlePassive(true)");
    await frames(page, 30);
    const e0 = nearestTo(await B(), -13, -34, "thornWolf");
    await approach(e0, 4);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) { const b = await B(); for (const e of b.enemies) seen.add(e.phase); await frames(page, 1); }
    await shot(page, `${shotDir}/d05_wolf_close.png`);
    const hp = (await B()).player.hp;
    await play(page, "battlePassive(false)");
    const calm = [...seen].every((p) => p === "Idle" || p === "Wander" || p === "Return" || p === "Dead");
    result.peace = { phases: [...seen], hp };
    S.check("D05", "和平模式（測試與觀光用）：開啟後敵人不會發現玩家", calm, `狀態 ${[...seen].join("、")}`);
  });

  await G("D06", "預算：敵人在畫面中時 Draw Calls ≤ 250、三角形 ≤ 300,000；戰鬥系統每格耗時記錄", async () => {
    await play(page, "battlePassive(true)");
    let dc = 0, tri = 0, ms = 0, shown = 0;
    const b0 = await B();
    for (const e of (b0.enemies as any[]).filter((e) => e.phase !== "Dead").slice(0, 4)) {
      await approach(e, 6);
      await frames(page, 3);
      await settle(page);
      const c: any = (await snap(page)).status.counters, b = await B();
      dc = Math.max(dc, c.drawCalls); tri = Math.max(tri, Math.round(c.activeIndices / 3)); ms = Math.max(ms, b.stats.ms); shown = Math.max(shown, b.stats.shownEnemies);
    }
    await play(page, "battlePassive(false)");
    result.budget = { drawCallsMax: dc, trianglesMax: tri, battleMsMax: ms, enemiesShown: shown };
    S.check("D06", "預算：敵人在畫面中時 Draw Calls ≤ 250、三角形 ≤ 300,000；戰鬥系統每格耗時記錄", dc <= 250 && tri <= 300000 && shown >= 2, `Draw Calls 最大 ${dc}｜三角形最大 ${tri}｜同時顯示敵人 ${shown} 隻｜戰鬥系統 ${ms.toFixed(2)} ms／格（CI 軟體渲染機器，非 iPhone）`);
  });

  await G("D09", "閃避鍵（Stage 5.1）：按鈕存在且可觸控；按下後朝搖桿方向位移約 2.6 m、耗體力 30；體力不足時拒絕；HUD 體力條存在", async () => {
    await play(page, "battlePassive(true)");
    await home();
    const btn = await ev<any>(page, "(() => { const b = document.getElementById('playDodge'); if (!b) return null; const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2, hit: hit && hit.id, right: innerWidth - r.right, bottom: innerHeight - r.bottom }; })()");
    const p0 = (await play(page, "info()")).pos as number[];
    await play(page, "input(0, 1, false)");
    await frames(page, 2);
    const p1 = (await play(page, "info()")).pos as number[];
    if (btn) await page.touchscreen.tap(btn.x, btn.y);
    let active = false;
    for (let i = 0; i < 3; i++) { await frames(page, 1); active = active || (await B()).dodge.active; }
    await play(page, "input(0, 0, false)");
    await frames(page, 8);
    const p2 = (await play(page, "info()")).pos as number[], b1 = await B();
    const moved = Math.hypot(p2[0]! - p1[0]!, p2[2]! - p1[2]!);
    // empty the stamina: three more presses start (or fewer, as it regenerates slowly), then a refusal
    for (let k = 0; k < 4; k++) { await play(page, "dodge()"); await frames(page, 6); }
    const b2 = await B();
    const bar = await ev(page, "!!document.getElementById('btaStFill')");
    await play(page, "battlePassive(false)");
    result.dodge = { button: btn, moved, walkedBefore: Math.hypot(p1[0]! - p0[0]!, p1[2]! - p0[2]!), active, afterFirst: b1.dodge, afterSpam: b2.dodge, bar };
    S.check("D09", "閃避鍵（Stage 5.1）：按鈕存在且可觸控；按下後朝搖桿方向位移約 2.6 m、耗體力 30；體力不足時拒絕；HUD 體力條存在",
      !!btn && btn.hit === "playDodge" && btn.w >= 48 && b1.dodge.count === 1 && moved > 2.2 && moved < 4.5 && b2.dodge.count >= 3 && b2.dodge.refused >= 1 && bar === true,
      `按鈕 ${btn ? `${btn.w}×${btn.h}，手指位置命中 ${btn.hit}` : "不存在"}｜閃避 ${b1.dodge.count} 次，位移 ${moved.toFixed(2)} m（含閃避前後的走動）｜連按後共 ${b2.dodge.count} 次、拒絕 ${b2.dodge.refused} 次、體力 ${b2.dodge.stamina.toFixed(0)}｜體力條 ${bar}`);
  });

  await G("D10", "翡翠樹靈（Stage 5.4）：遠距離發現玩家、蓄力後投出種子彈（飛行物）；站著不動會被打中；靠近時腳下出現樹根預警", async () => {
    await play(page, "battleSet({ hp: 100000 })");
    const t0 = nearestTo(await B(), -13, -34, "treant");
    await approach(t0, 11);
    const seen = new Set<string>();
    let maxBolts = 0, hp0 = (await B()).player.hp, hp = hp0, castShot = false;
    for (let i = 0; i < 140; i++) {
      const b = await B();
      const t = b.enemies.find((e: any) => e.id === t0.id);
      seen.add(t.phase);
      maxBolts = Math.max(maxBolts, b.bolts);
      hp = b.player.hp;
      if (!castShot && t.phase === "Cast" && t.t > 0.5) { castShot = true; await shot(page, `${shotDir}/d10_treant_cast.png`); }
      if (hp < hp0 && maxBolts > 0) break;
      await frames(page, 1);
    }
    // walk in close: the root snare
    await approach((await B()).enemies.find((e: any) => e.id === t0.id), 2.6);
    let snare = false;
    for (let i = 0; i < 80 && !snare; i++) { const t = (await B()).enemies.find((e: any) => e.id === t0.id); seen.add(t.phase); if (t.phase === "Snare") { snare = true; await shot(page, `${shotDir}/d10_treant_snare.png`); } await frames(page, 1); }
    const b1 = await B();
    result.treant = { phases: [...seen], maxBolts, hpLost: hp0 - hp, snare, slow: b1.slow };
    S.check("D10", "翡翠樹靈（Stage 5.4）：遠距離發現玩家、蓄力後投出種子彈（飛行物）；站著不動會被打中；靠近時腳下出現樹根預警", seen.has("Cast") && maxBolts >= 1 && hp < hp0 && snare,
      `狀態 ${[...seen].join("、")}｜同時飛行的種子彈最多 ${maxBolts}｜被種子彈扣血 ${Math.round(hp0 - hp)}｜樹根預警 ${snare}`);
  });

  await G("D11", "視線清理（Stage 5.5，B-008）：站進灌木最密的地方時，鏡頭與角色之間的灌木縮小；關閉後恢復原大小", async () => {
    await play(page, "battlePassive(true)");
    // the brushiest dry, collider-free spot around the first forest area
    let best: [number, number] = [-13, -34], top = -1;
    for (let x = -40; x <= 30; x += 4) for (let z = -50; z <= 10; z += 4) {
      if (!(await play(page, `laneClear(${x}, ${z}, 0, 0.5, 1.2)`))) continue;
      const v = (await play(page, `brushAt(${x}, ${z}, 4)`)) as number;
      if (v > top) { top = v; best = [x, z]; }
    }
    await play(page, "sightClear(false)");
    await home(best[0], best[1], 0);
    await frames(page, 4);
    const off = (await play(page, "sight()")) as any;
    await shot(page, `${shotDir}/d11_brush_off.png`);
    await play(page, "sightClear(true)");
    await frames(page, 4);
    const on = (await play(page, "sight()")) as any;
    await shot(page, `${shotDir}/d11_brush_on.png`);
    await play(page, "sightClear(false)");
    await frames(page, 3);
    const back = (await play(page, "sight()")) as any;
    await play(page, "sightClear(true)");
    const ok = !!on && on.slots > 0 && on.shrunk > 0 && on.min < 0.2 && off.shrunk === 0 && back.shrunk === 0;
    S.check("D11", "視線清理（Stage 5.5，B-008）：站進灌木最密的地方時，鏡頭與角色之間的灌木縮小；關閉後恢復原大小", ok,
      `位置 ${best[0]}, ${best[1]}（灌木密度 ${top.toFixed(2)}）｜關閉：縮小 ${off?.shrunk}｜開啟：範圍內灌木 ${on?.slots}、縮小 ${on?.shrunk}、最小倍率 ${on?.min?.toFixed(2)}｜再關閉：縮小 ${back?.shrunk}`);
  });

  // for D07: progress and save as earned so far — D12 and D13 reset the progress to get fresh wolves (BUG B-014)
  const keep = { player: (await B()).player, save: await ev<string>(page, "localStorage.getItem('bta.save.v1')") };
  /** a picture takes many frames under software rendering: hold the game clock while it is taken */
  const still = async (file: string) => { await play(page, "timeScale(0.0005)"); await shot(page, file); await play(page, "timeScale(1)"); };
  const FULL = { moon: 90, dash: 62, nova: 200, judge: 300 } as const;
  await G("D12", "技能（Stage 6）：四個技能鍵可觸控且不與其他按鍵重疊；四招都會發動、耗星力、進冷卻、打中敵人並畫出特效；施放時不超出繪製預算", async () => {
    await play(page, "battleReset()");
    await play(page, "battlePassive(true)");
    await play(page, "battleSet({ hp: 100000 })");
    const ids = ["moon", "dash", "nova", "judge"] as const;
    const rects = await ev<any[]>(page, `[${ids.map((i) => `"skill-${i}"`).join(",")}, "playAttack", "playJump", "playRun", "playSword", "playDodge", "playStickZone", "forestMinimap"].map((id) => { const e = document.getElementById(id), r = e.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { id, x: r.left, y: r.top, w: r.width, h: r.height, hit: h ? h.id : "" }; })`);
    const overlap = rects.slice(0, 4).flatMap((a, i) => rects.filter((b, j) => j !== i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${a.id}×${b.id}`));
    const inside = rects.slice(0, 4).every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= VIEW.width && r.y + r.h <= VIEW.height && r.hit === r.id && r.w >= 44);
    await armed();
    const rows: any[] = [];
    let dc = 0, tri = 0;
    for (const [k, id] of ids.entries()) {
      const wolf = nearestTo(await B(), -13, -34, "thornWolf");
      await approach(wolf, id === "nova" ? 2.4 : 4.5);
      await play(page, "skillReset()"); await play(page, "energy(100)");
      const b0 = await B(), r = rects[k]!;
      await page.touchscreen.tap(r.x + r.w / 2, r.y + r.h / 2);
      let quads = 0, best = 0, cd = 0, energy = 100;
      for (let i = 0; i < 60; i++) {
        await frames(page, 1);
        const b = await B(), c: any = (await snap(page)).status.counters;
        cd = Math.max(cd, b.skills.cd[id]); energy = Math.min(energy, b.skills.energy);
        dc = Math.max(dc, c.drawCalls); tri = Math.max(tri, Math.round(c.activeIndices / 3));
        quads = Math.max(quads, b.stats.fxQuads);
        // keep the picture of the fullest moment
        if (b.stats.fxQuads > best * 1.12 && b.stats.fxQuads > FULL[id]) { best = b.stats.fxQuads; await still(`${shotDir}/d12_${id}.png`); }
        if (i > 6 && !b.skills.active && b.waves === 0 && !b.judge && b.stats.fxQuads === 0) break;
      }
      const b1 = await B();
      rows.push({ id, count: b1.skills.count[id] - b0.skills.count[id], hits: b1.stats.skillHits - b0.stats.skillHits, cd, energy, quads });
      if (b1.enemies.filter((e: any) => e.kind === "thornWolf" && e.phase !== "Dead").length < 3) { await play(page, "battleReset()"); await play(page, "battleSet({ hp: 100000 })"); }
    }
    await play(page, "battlePassive(false)");
    result.skills = { rects, overlap, inside, rows, drawCallsMax: dc, trianglesMax: tri };
    S.check("D12", "技能（Stage 6）：四個技能鍵可觸控且不與其他按鍵重疊；四招都會發動、耗星力、進冷卻、打中敵人並畫出特效；施放時不超出繪製預算",
      inside && overlap.length === 0 && rows.every((r) => r.count === 1 && r.hits >= 1 && r.cd > 1 && r.energy < 85 && r.quads > FULL[r.id as keyof typeof FULL]) && dc <= 250 && tri <= 300000,
      `按鍵可點 ${inside}、重疊 ${overlap.join("、") || "無"}｜${rows.map((r) => `${r.id}：發動 ${r.count}、命中 ${r.hits}、特效 ${r.quads}`).join("｜")}｜Draw Calls 最大 ${dc}、三角形最大 ${tri}`);
  });

  await G("D13", "荊棘狼王（Stage 6）：存在且離出生點夠遠；專屬血條出現；會撲擊與長嚎召喚兩隻狼；防禦歸零時破防倒地", async () => {
    await play(page, "battleReset()");
    await play(page, "battleSet({ hp: 100000 })");
    const k0 = (await B()).enemies.find((e: any) => e.kind === "thornKing");
    const far = Math.hypot(k0.x + 13, k0.z + 34);
    await approach(k0, 9);
    const seen = new Set<string>();
    let bar = false, shots = new Set<string>(), called = 0;
    const king = async () => (await B()).enemies.find((e: any) => e.id === k0.id);
    for (let i = 0; i < 110; i++) {
      const k = await king(); seen.add(k.phase);
      bar = bar || (await ev(page, "getComputedStyle(document.getElementById('btaBoss')).display === 'block'"));
      if (["Telegraph", "Slam"].includes(k.phase) && k.t > 0.3 && !shots.has(k.phase)) { shots.add(k.phase); await still(`${shotDir}/d13_king_${k.phase.toLowerCase()}.png`); }
      if (seen.has("Pounce") && seen.has("Slam")) break;
      await frames(page, 1);
    }
    await play(page, "battleSet({ enemyHp: 420 })");
    for (let i = 0; i < 90 && called < 2; i++) { const b = await B(), k = b.enemies.find((e: any) => e.id === k0.id); seen.add(k.phase); if (k.phase === "Howl" && k.t > 0.4 && !shots.has("Howl")) { shots.add("Howl"); await still(`${shotDir}/d13_king_howl.png`); } called = b.enemies.filter((e: any) => e.called && e.phase !== "Dead").length; await frames(page, 1); }
    // wear the guard down with the heavy skill
    let broke = false;
    for (let n = 0; n < 8 && !broke; n++) {
      const k = await king(); if (k.phase === "Dead") break;
      await approach(k, 2.6); await play(page, "skillReset()"); await play(page, "energy(100)"); await play(page, 'skill("nova")');
      for (let i = 0; i < 12; i++) { await frames(page, 1); const q = await king(); if (q.phase === "Down") { broke = true; await still(`${shotDir}/d13_king_break.png`); break; } }
    }
    result.king = { far, phases: [...seen], bar, called, broke, at: [k0.x, k0.z] };
    await play(page, "battleReset()");
    S.check("D13", "荊棘狼王（Stage 6）：存在且離出生點夠遠；專屬血條出現；會撲擊與長嚎召喚兩隻狼；防禦歸零時破防倒地", far > 25 && bar && seen.has("Pounce") && seen.has("Howl") && called === 2 && broke,
      `位置 (${k0.x.toFixed(1)}, ${k0.z.toFixed(1)})，離出生點 ${far.toFixed(1)} m｜血條 ${bar}｜狀態 ${[...seen].join("、")}｜召喚 ${called} 隻｜破防 ${broke}`);
  });

  await G("D08", "穩定性：JS Error 0、頁面錯誤 0、NaN 0、Engine／Scene／Loop 各 1", async () => {
    const s: any = await snap(page);
    const i = await play(page, "info()");
    const t = s.totals;
    result.stability = { lifecycle: s.lifecycle, loops: s.status.activeRenderLoops, totals: t, pageErrors: g.pageErrors, nonFinite: i.nonFinite };
    const ok = t.jsErrors === 0 && t.nonFinite === 0 && g.pageErrors.length === 0 && i.nonFinite === 0 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1;
    S.check("D08", "穩定性：JS Error 0、頁面錯誤 0、NaN 0、Engine／Scene／Loop 各 1", ok, `JS Error ${t.jsErrors}｜頁面錯誤 ${g.pageErrors.length}｜NaN ${t.nonFinite}／${i.nonFinite}｜Engine/Scene/Loop ${s.lifecycle.engineInits}/${s.lifecycle.sceneInits}/${s.status.activeRenderLoops}`);
  });

  await play(page, "battleSave()");
  await g.context.close();

  await G("D07", "存檔：重新載入頁面後等級、經驗、金幣、擊殺數保留", async () => {
    // (the first page was closed before this check: two software-rendered pages at once starve each other)
    const a = keep.player, save = keep.save;
    const ctx2 = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
    await ctx2.addInitScript({ content: `window.__name = (f) => f; try { localStorage.setItem('bta.save.v1', ${JSON.stringify(save)}); } catch (e) {}` });
    const p2 = await ctx2.newPage();
    await p2.goto(`${BASE}?play=1&peace=1`, { waitUntil: "load", timeout: 180000 });
    await p2.waitForFunction(() => (window as any).__BTA__?.play !== undefined, null, { timeout: 120000 });
    await waitEntry(p2);
    await settle(p2);
    const b2: any = await ev(p2, "window.__BTA__.play.battle()");
    const hud = await ev(p2, "document.getElementById('btaLv').textContent + ' ' + document.getElementById('btaGold').textContent");
    await ctx2.close();
    const q = b2.player;
    result.persist = { before: { level: a.level, xp: a.xp, gold: a.gold, kills: a.kills }, after: { level: q.level, xp: q.xp, gold: q.gold, kills: q.kills }, hud };
    S.check("D07", "存檔：重新載入頁面後等級、經驗、金幣、擊殺數保留", q.level === a.level && q.xp === a.xp && q.gold === a.gold && q.kills === a.kills && a.kills >= 1, `重新載入後 Lv ${q.level}、EXP ${q.xp}、${q.gold} G、擊殺 ${q.kills}（HUD：${hud}）`);
  });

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
