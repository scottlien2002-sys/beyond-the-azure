/**
 * Stage 4-R1 — jump, three-step attack, camera occlusion, render scale, HUD and multi-touch
 * (production build, headless Chromium + SwiftShader, mobile emulation: touch input, iPhone user agent, 640×296).
 * Evidence class: 瀏覽器模擬 / 實際渲染 — NOT iPhone Safari. Frame rates printed here are software rendering and are
 * never an iPhone result.
 *   npx tsx scripts/e2e-r1.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright";
import { Suite, startServer, lab, ev, settle, frames, shot, snap, sleep, loseAndRestore, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage4-r1-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage4/r1";
const S = new Suite();
const TOTAL = 24;
const server = startServer();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const VIEW = { width: 640, height: 296 };
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader；行動裝置模擬：觸控輸入、iPhone User-Agent、640×296）。不是 iPhone Safari；此處的 FPS 是軟體渲染，不是 iPhone 效能。",
  total: TOTAL,
};
let exit = 1;
/** iteration aid: R1_ONLY=R13b,R14 runs just those checks (such a run never counts as a pass of the suite) */
const ONLY = process.env.R1_ONLY ? process.env.R1_ONLY.split(",").map((x) => x.trim()).filter(Boolean) : null;
const G = (id: string, name: string, fn: () => Promise<void>): Promise<void> => (ONLY && !ONLY.includes(id) ? Promise.resolve() : S.guard(id, name, fn));
/* eslint-disable @typescript-eslint/no-explicit-any */
const play = (page: Page, call: string) => ev(page, `window.__BTA__.play.${call}`);

interface Opened { context: BrowserContext; page: Page; cdp: CDPSession; consoleErrors: string[]; pageErrors: string[] }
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
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, consoleErrors, pageErrors };
}
async function waitEntry(page: Page, timeoutMs = 900000): Promise<any> {
  const t0 = Date.now();
  for (;;) {
    const e = await play(page, "entry()");
    if (e.failure) throw new Error(`進入失敗：${JSON.stringify(e.failure).slice(0, 300)}`);
    if (!e.active && e.last) return e;
    if (Date.now() - t0 > timeoutMs) throw new Error("進入遊戲逾時");
    await sleep(100);
  }
}
/** per-frame recorder inside the page: one row per rendered frame, so no state is missed between polls */
const REC = `(() => {
  const w = window; if (w.__rec) return; w.__rec = { on: false, rows: [] };
  const f = () => {
    if (w.__rec.on) {
      const i = w.__BTA__.play.info();
      w.__rec.rows.push({ t: performance.now(), jump: i.jump.phase, y: i.pos[1], x: i.pos[0], z: i.pos[2], yaw: i.yawDeg, air: i.jump.airWeight, crouch: Math.max(0, -i.jump.pelvisDy), grounded: i.jump.grounded,
        atk: i.combat.attack, phase: i.combat.phase, active: i.combat.active, aw: i.combat.weight, weapon: i.weapon, parent: i.swordParent, trail: i.combat.trail.on, stretch: i.cape.stretch, pen: i.cape.penetration, hem: i.cape.hemBackM, speed: i.speed, tip: i.combat.bladeTip });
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
const I = "window.__BTA__.play.info()";
/** standing, nothing running and nothing buffered — for three frames in a row (a buffered press starts one frame after the previous cut ends) */
const idle = async (page: Page, max = 300): Promise<number> => {
  let calm = 0;
  for (let i = 0; i < max; i++) {
    const ok = await ev(page, `(() => { const i = ${I}; return i.jump.phase === "Grounded" && !i.combat.busy && !i.combat.queued && i.combat.phase === "Ready"; })()`);
    calm = ok ? calm + 1 : 0;
    if (calm >= 3) return i;
    await frames(page, 1);
  }
  return -1;
};
const uniq = (a: any[]) => a.filter((v, i) => i === 0 || v !== a[i - 1]);
const rect = (page: Page, sel: string) => page.evaluate((s) => { const e = document.querySelector(s) as HTMLElement | null; if (!e) return null; const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null; return { x: r.left, y: r.top, w: r.width, h: r.height, hit: t ? t.id || t.tagName : "", shown: getComputedStyle(e).display !== "none" }; }, sel);
const centre = async (page: Page, sel: string) => { const r = await rect(page, sel); if (!r) throw new Error(`${sel} 不存在`); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; };
/** raw multi-touch through the DevTools protocol: every call sends the full list of fingers that are down */
type Pt = { x: number; y: number; id: number };
const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", pts: Pt[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id, radiusX: 6, radiusY: 6, force: 1 })) });
/** lift every finger that is not in `rest` (touchEnd itself always lifts all of them) */
const lift = (cdp: CDPSession, rest: Pt[]) => (rest.length ? touch(cdp, "touchMove", rest) : touch(cdp, "touchEnd", []));
/** pixels of the character's red cape in a screenshot (decoded in the page): strongly red, not foliage green */
const redPixels = (page: Page, png: Buffer): Promise<number> => page.evaluate(async (b64) => {
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("png")); img.src = "data:image/png;base64," + b64; });
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  const x = c.getContext("2d")!; x.drawImage(img, 0, 0);
  // the middle of the picture only: the attack button on the right is red too
  const x0 = Math.floor(img.width * 0.3), x1 = Math.floor(img.width * 0.66);
  const d = x.getImageData(x0, 0, x1 - x0, img.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i]! > 70 && d[i]! > 1.7 * d[i + 1]! && d[i]! > 1.7 * d[i + 2]!) n++;
  return n;
}, png.toString("base64"));
const pngShot = async (page: Page, file: string) => { await frames(page, 2); writeFileSync(file, await page.screenshot({ type: "png", timeout: 180_000 })); };

try {
  mkdirSync(shotDir, { recursive: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
    await sleep(500);
  }
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const g = await open(browser, `${BASE}?play=1&peace=1`);
  const { page, cdp } = g;
  await waitEntry(page);
  await settle(page);
  await ev(page, REC);
  // fixed resolution for everything except the render-scale checks, so pictures and counters are comparable
  await play(page, "setRenderScale(1)");
  const home = async (x = -13, z = -34, yaw = 0) => { await play(page, `teleport(${x}, ${z}, ${yaw})`); await frames(page, 3); await idle(page); };
  await home();
  const base0: any = await snap(page);

  // ------------------------------------------------------------------ HUD
  await G("R01", "HUD：左搖桿＋右側攻擊／跳躍／跑步／拔劍收劍＋⚙，全部在畫面內、可被手指點到，攻擊鍵最大", async () => {
    const ids = ["#playStickZone", "#playAttack", "#playJump", "#playRun", "#playSword", "#playMenuBtn"];
    const r: Record<string, any> = {};
    for (const id of ids) r[id] = await rect(page, id);
    const inside = ids.every((id) => r[id] && r[id].shown && r[id].x >= 0 && r[id].y >= 0 && r[id].x + r[id].w <= VIEW.width + 0.5 && r[id].y + r[id].h <= VIEW.height + 0.5);
    const hit = ["#playAttack", "#playJump", "#playRun", "#playSword", "#playMenuBtn"].every((id) => r[id]?.hit === id.slice(1));
    const btn = ["#playAttack", "#playJump", "#playRun", "#playSword"].map((id) => r[id]);
    const mm = await rect(page, "#forestMinimap");
    const all = mm && mm.shown ? [...btn, mm] : btn;
    const overlap = all.some((a, i) => all.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    const biggest = btn.slice(1).every((b) => r["#playAttack"].w * r["#playAttack"].h > b.w * b.h);
    const right = btn.every((b) => b.x > VIEW.width / 2) && r["#playStickZone"].x + r["#playStickZone"].w <= VIEW.width / 2 + 1;
    const h = await play(page, "hud()");
    await pngShot(page, `${shotDir}/hud.png`);
    result.hud = { rects: r, hud: h };
    S.check("R01", "HUD：左搖桿＋右側攻擊／跳躍／跑步／拔劍收劍＋⚙，全部在畫面內、可被手指點到，攻擊鍵最大", inside && hit && !overlap && biggest && right && h.play,
      `畫面內=${inside} 可點擊=${hit} 按鍵彼此或與小地圖重疊=${overlap} 攻擊鍵最大=${biggest}（${Math.round(r["#playAttack"].w)}px）左右分區=${right}`);
  });

  // ------------------------------------------------------------------ jump
  let jumpRows: any[] = [];
  await G("R02", "Jump State Test（Stage 4-R2 規格）：點「跳」→ JumpStart → Takeoff → Rising → Apex → Falling → Landing → Recovery → Grounded，原地跳高度 0.65 m", async () => {
    await home();
    const c = await centre(page, "#playJump");
    const n0 = (await play(page, "info()")).jump.count;
    const y0 = (await play(page, "info()")).pos[1];
    await recStart(page);
    await page.touchscreen.tap(c.x, c.y);
    let apexShot = false, riseShot = false;
    for (let i = 0; i < 80; i++) {
      await frames(page, 1);
      const j = (await play(page, "info()")).jump;
      if (!riseShot && j.phase === "Rising") { riseShot = true; await shot(page, `${shotDir}/jump_rising.png`).catch(() => undefined); }
      if (!apexShot && j.phase === "Falling") { apexShot = true; await shot(page, `${shotDir}/jump_falling.png`).catch(() => undefined); }
      if (i > 3 && j.phase === "Grounded") break;
    }
    jumpRows = await recStop(page);
    const seq = uniq(jumpRows.map((r) => r.jump));
    const apex = Math.max(...jumpRows.map((r) => r.y)) - y0;
    const i1 = await play(page, "info()");
    const order = ["JumpStart", "Takeoff", "Rising", "Apex", "Falling", "Landing", "Recovery"].filter((p) => seq.includes(p));
    const ordered = order.every((p, k) => k === 0 || seq.indexOf(p) > seq.indexOf(order[k - 1]!));
    result.jump = { sequence: seq, apexM: apex, frames: jumpRows.length, count: i1.jump.count - n0 };
    // the frame step of software rendering is 0.1 s: the short phases may fall between two frames, the long ones may not
    S.check("R02", "Jump State Test（Stage 4-R2 規格）：點「跳」→ JumpStart → Takeoff → Rising → Apex → Falling → Landing → Recovery → Grounded，原地跳高度 0.65 m",
      seq.includes("Rising") && seq.includes("Falling") && (seq.includes("Landing") || seq.includes("Recovery")) && ordered && seq[seq.length - 1] === "Grounded" && seq.includes("Apex") && apex >= 0.62 && apex <= 0.66 && i1.jump.count - n0 === 1,
      `狀態 ${seq.join("→")}｜最高點 ${apex.toFixed(3)} m（此處每格 0.1 s 取樣，頂點附近誤差 ≤ 1.2 cm）｜跳躍次數 +${i1.jump.count - n0}`);
  });

  await G("R03", "跳躍動畫：起跳前下蹲、空中身體姿勢改變、落地緩衝；空中停用 Foot IK、落地後恢復", async () => {
    const crouch = Math.max(...jumpRows.map((r) => r.crouch));
    const air = Math.max(...jumpRows.map((r) => r.air));
    const endAir = jumpRows[jumpRows.length - 1]?.air ?? 1;
    await frames(page, 6);
    const after = await play(page, "info()");
    S.check("R03", "跳躍動畫：起跳前下蹲、空中身體姿勢改變、落地緩衝；空中停用 Foot IK、落地後恢復", crouch > 0.03 && air > 0.9 && after.jump.airWeight < 0.2 && after.jump.grounded,
      `下蹲量最大 ${crouch.toFixed(3)} m｜空中權重最大 ${air.toFixed(2)}（≥0.5 時 Foot IK 停用）｜落地當格 ${endAir.toFixed(2)} → 之後 ${after.jump.airWeight.toFixed(2)}`);
  });

  await G("R04", "禁止空中連跳：空中再按跳躍不會再起跳；落地後才可再跳", async () => {
    await home();
    const n0 = (await play(page, "info()")).jump.count;
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Rising"`, 30);
    const c = await centre(page, "#playJump");
    await page.touchscreen.tap(c.x, c.y);
    await frames(page, 1);
    await page.touchscreen.tap(c.x, c.y);
    await until(page, `${I}.jump.phase === "Falling"`, 30);
    const vyFall = (await play(page, "info()")).jump.vy;
    await idle(page);
    await frames(page, 4);
    const n1 = (await play(page, "info()")).jump.count;
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Rising"`, 30);
    const n2 = (await play(page, "info()")).jump.count;
    await idle(page);
    S.check("R04", "禁止空中連跳：空中再按跳躍不會再起跳；落地後才可再跳", n1 - n0 === 1 && n2 - n1 === 1 && vyFall <= 0.01, `空中連按 2 次 → 跳躍次數 +${n1 - n0}｜落地後再按 → +${n2 - n1}`);
  });

  await G("R05", "多點觸控 移動＋跳躍／跑步＋跳躍：左手搖桿不放，右手點跳，空中仍向前移動，落地後繼續走", async () => {
    await home(-13, -34, 0);
    const z = await rect(page, "#playStickZone");
    const sx = z!.x + z!.w / 2, sy = z!.y + z!.h / 2;
    await touch(cdp, "touchStart", [{ x: sx, y: sy, id: 1 }]);
    await touch(cdp, "touchMove", [{ x: sx, y: sy - 60, id: 1 }]);
    await frames(page, 6);
    const a = await play(page, "info()");
    const j = await centre(page, "#playJump");
    const n0 = a.jump.count;
    await recStart(page);
    await touch(cdp, "touchStart", [{ x: sx, y: sy - 60, id: 1 }, { x: j.x, y: j.y, id: 2 }]);
    await lift(cdp, [{ x: sx, y: sy - 60, id: 1 }]);
    await until(page, `${I}.jump.phase === "Falling"`, 40);
    await shot(page, `${shotDir}/jump_moving.png`).catch(() => undefined);
    await until(page, `${I}.jump.phase === "Grounded"`, 60);
    await frames(page, 4);
    const rows = await recStop(page);
    const b = await play(page, "info()");
    const airRows = rows.filter((r) => r.jump === "Rising" || r.jump === "Falling");
    const airMove = airRows.length > 1 ? Math.hypot(airRows[airRows.length - 1].x - airRows[0].x, airRows[airRows.length - 1].z - airRows[0].z) : 0;
    // run + jump: tap the run button with a third finger, jump again
    const rb = await centre(page, "#playRun");
    await touch(cdp, "touchStart", [{ x: sx, y: sy - 60, id: 1 }, { x: rb.x, y: rb.y, id: 3 }]);
    await lift(cdp, [{ x: sx, y: sy - 60, id: 1 }]);
    await frames(page, 8);
    const run = await play(page, "info()");
    const hudRun = (await play(page, "hud()")).run;
    await touch(cdp, "touchStart", [{ x: sx, y: sy - 60, id: 1 }, { x: j.x, y: j.y, id: 4 }]);
    await lift(cdp, [{ x: sx, y: sy - 60, id: 1 }]);
    await until(page, `${I}.jump.phase === "Falling"`, 40);
    await until(page, `${I}.jump.phase === "Grounded"`, 60);
    const c = await play(page, "info()");
    await touch(cdp, "touchEnd", []);
    await frames(page, 10);
    const stopped = await play(page, "info()");
    if (hudRun) { const p = await centre(page, "#playRun"); await page.touchscreen.tap(p.x, p.y); }
    result.moveJump = { walkSpeed: a.speed, airMoveM: airMove, runSpeed: run.speed, jumps: c.jump.count - n0, stoppedSpeed: stopped.speed };
    S.check("R05", "多點觸控 移動＋跳躍／跑步＋跳躍：左手搖桿不放，右手點跳，空中仍向前移動，落地後繼續走",
      a.speed > 0.5 && b.jump.count - n0 === 1 && airMove > 0.3 && b.speed > 0.5 && hudRun && run.speed > a.speed + 0.5 && c.jump.count - n0 === 2 && stopped.speed < 0.2,
      `行走 ${a.speed.toFixed(2)} m/s，空中前進 ${airMove.toFixed(2)} m，落地後 ${b.speed.toFixed(2)} m/s｜跑步 ${run.speed.toFixed(2)} m/s 再跳一次（共 ${c.jump.count - n0} 次）｜放開後 ${stopped.speed.toFixed(2)} m/s`);
  });

  await G("R06", "Jump Collision Test：對著岩石／樹幹跳躍不會穿過去，也不會卡住；跳完仍在地面上", async () => {
    // find a solid obstacle near the spawn road and jump at it while pushing forward
    const obs: any = await ev(page, `(() => { const q = window.__BTA__.play; let best = null; for (let x = -40; x <= 40 && !best; x += 4) for (let z = -50; z <= 0 && !best; z += 4) { const g = q.ground(x, z); if (g.circles > 0 && g.water <= 0) best = { x, z }; } return best; })()`);
    if (!obs) throw new Error("找不到障礙物");
    await play(page, `teleport(${obs.x}, ${obs.z - 2.2}, 0)`);
    await frames(page, 3);
    const p0 = (await play(page, "info()")).pos;
    await play(page, "input(0, 1, true)");
    await frames(page, 6);
    let blockedSeen = "";
    for (let k = 0; k < 3; k++) {
      await play(page, "jump()");
      for (let i = 0; i < 40; i++) { await frames(page, 1); const s = await play(page, "info()"); if (s.blocked) blockedSeen = s.blocked; if (i > 3 && s.jump.phase === "Grounded") break; }
    }
    await play(page, "input(0, 0, false)");
    await idle(page);
    const p1 = await play(page, "info()");
    const g: any = await play(page, `ground(${p1.pos[0]}, ${p1.pos[2]})`);
    // free to walk away afterwards = not stuck
    await play(page, "input(0, -1, false)");
    await frames(page, 10);
    const p2 = await play(page, "info()");
    await play(page, "input(0, 0, false)");
    const away = Math.hypot(p2.pos[0] - p1.pos[0], p2.pos[2] - p1.pos[2]);
    result.jumpCollision = { obstacle: obs, start: p0, end: p1.pos, blocked: blockedSeen, groundError: p1.pos[1] - g.h, walkedAwayM: away };
    S.check("R06", "Jump Collision Test：對著岩石／樹幹跳躍不會穿過去，也不會卡住；跳完仍在地面上", blockedSeen !== "" && Math.abs(p1.pos[1] - g.h) < 0.05 && away > 0.3 && Number.isFinite(p1.pos[0]),
      `障礙 (${obs.x}, ${obs.z})｜被擋住=${blockedSeen || "否"}｜落點高度誤差 ${(p1.pos[1] - g.h).toFixed(3)} m｜之後可走開 ${away.toFixed(2)} m`);
  });

  // ------------------------------------------------------------------ attacks
  const armed = async () => { if ((await play(page, "info()")).weapon !== "Drawn") { await play(page, "weapon()"); await until(page, `${I}.weapon === "Drawn"`, 120); } };
  const sheathed = async () => { if ((await play(page, "info()")).weapon !== "Sheathed") { await play(page, "weapon()"); await until(page, `${I}.weapon === "Sheathed"`, 120); } };
  await G("R07", "Attack A1：點一次「攻擊」→ 只打出 A1（Windup → Active → Recovery），打完回到 Ready", async () => {
    await home();
    await armed();
    const c0 = (await play(page, "info()")).combat.count;
    const a = await centre(page, "#playAttack");
    await recStart(page);
    await page.touchscreen.tap(a.x, a.y);
    let shotDone = false;
    for (let i = 0; i < 60; i++) {
      await frames(page, 1);
      const c = (await play(page, "info()")).combat;
      if (!shotDone && c.active) { shotDone = true; await shot(page, `${shotDir}/attack_A1.png`).catch(() => undefined); }
      if (i > 3 && !c.busy && c.phase === "Ready") break;
    }
    const rows = await recStop(page);
    const c1 = (await play(page, "info()")).combat.count;
    const phases = uniq(rows.filter((r) => r.atk === "A1").map((r) => r.phase));
    result.a1 = { phases, count: c1, frames: rows.length };
    S.check("R07", "Attack A1：點一次「攻擊」→ 只打出 A1（Windup → Active → Recovery），打完回到 Ready", c1.A1 - c0.A1 === 1 && c1.A2 === c0.A2 && c1.A3 === c0.A3 && phases.includes("Active") && phases.includes("Recovery") && shotDone,
      `A1 +${c1.A1 - c0.A1}，A2 +${c1.A2 - c0.A2}，A3 +${c1.A3 - c0.A3}｜階段 ${phases.join("→")}`);
  });

  let comboRows: any[] = [];
  await G("R08", "Attack A2／A3 與 Combo Buffer：連點攻擊 → A1 → A2 → A3 依序各一次；亂按不會跳過收招或無限疊加", async () => {
    await home();
    await armed();
    const c0 = (await play(page, "info()")).combat.count;
    const a = await centre(page, "#playAttack");
    await recStart(page);
    const shots: Record<string, boolean> = {};
    // one tap per cut: the first starts A1, the next two are each given while the previous cut is still running
    let presses = 0;
    const need: (string | null)[] = [null, "A1", "A2"];
    for (let i = 0; i < 160; i++) {
      const c = (await play(page, "info()")).combat;
      if (presses < 3 && c.attack === need[presses] && !c.queued && (presses === 0 || c.u > 0.15)) { await page.touchscreen.tap(a.x, a.y); presses++; }
      await frames(page, 1);
      const d = (await play(page, "info()")).combat;
      // the A2 picture waits until the third press is given: under software rendering a picture outlasts the cut, and the
      // press that belongs into A2 was then never made (BUG B-013)
      if (d.attack && d.active && !shots[d.attack] && (d.attack !== "A2" || presses === 3)) { shots[d.attack] = true; if (d.attack !== "A1") await shot(page, `${shotDir}/attack_${d.attack}.png`).catch(() => undefined); }
      if (d.count.A3 - c0.A3 >= 1 && !d.busy && d.phase === "Ready") break;
    }
    comboRows = await recStop(page);
    const c1 = (await play(page, "info()")).combat.count;
    const seq = uniq(comboRows.map((r) => r.atk).filter(Boolean));
    // recovery is never skipped: every attack shows its Active phase before the next one starts
    const perAtk = ["A1", "A2", "A3"].map((id) => uniq(comboRows.filter((r) => r.atk === id).map((r) => r.phase)));
    const noSkip = perAtk.every((p) => p.includes("Active") || p.includes("Recovery") || p.includes("Combo Transition") || p.includes("ComboTransition"));
    // mashing: a tap on every frame for 3.5 s of game time. Cuts must still come in order, one at a time, each with
    // its live phase, and never faster than the animation allows
    await idle(page);
    await frames(page, 4);
    const m0 = (await play(page, "info()")).combat.count;
    await ev(page, "(window.__rec.rows = [], window.__rec.on = true)");
    let mash = 0;
    for (let i = 0; i < 35; i++) { await page.touchscreen.tap(a.x, a.y); mash++; await frames(page, 1); }
    await until(page, `!${I}.combat.busy`, 80);
    const mashRows: any[] = await recStop(page);
    const m1 = (await play(page, "info()")).combat.count;
    const mseq = uniq(mashRows.map((r) => r.atk).filter(Boolean));
    const cyc = ["A1", "A2", "A3"];
    const inOrder = mseq.every((id, k) => k === 0 ? id === "A1" : id === cyc[(cyc.indexOf(mseq[k - 1]) + 1) % 3]);
    const started = m1.A1 - m0.A1 + m1.A2 - m0.A2 + m1.A3 - m0.A3;
    // game time that passed while mashing (the frame step is clamped to 0.1 s) and the fastest the cuts may follow
    // each other: each one has to reach its hand-over point (A1 0.444 s, A2 0.517 s, A3 0.92 s)
    const gameT = mashRows.reduce((acc, r, k) => acc + (k ? Math.min(0.1, (r.t - mashRows[k - 1].t) / 1000) : 0), 0);
    const maxCuts = Math.ceil(gameT / ((0.6 * 0.74 + 0.68 * 0.76 + 0.92) / 3)) + 1;
    // every cut of the mash run shows its live phase: none is cut short
    const inst: string[][] = [];
    for (const r of mashRows) { if (!r.atk) continue; if (!inst.length || inst[inst.length - 1]![0] !== r.atk) inst.push([r.atk]); inst[inst.length - 1]!.push(r.phase); }
    const mashLive = inst.slice(0, -1).every((p) => p.includes("Active"));
    await idle(page);
    result.combo = { presses, sequence: seq, perAttackPhases: perAtk, count: c1, dropped: c1.dropped - c0.dropped, mash: { taps: mash, gameSeconds: gameT, maxCutsAllowed: maxCuts, started, sequence: mseq, everyCutLive: mashLive, dropped: m1.dropped - m0.dropped } };
    S.check("R08", "Attack A2／A3 與 Combo Buffer：連點攻擊 → A1 → A2 → A3 依序各一次；亂按不會跳過收招或無限疊加",
      seq.join(",") === "A1,A2,A3" && presses === 3 && c1.A1 - c0.A1 === 1 && c1.A2 - c0.A2 === 1 && c1.A3 - c0.A3 === 1 && c1.combos - c0.combos === 1 && noSkip && inOrder && mashLive && started >= 3 && started <= maxCuts && m1.dropped - m0.dropped > 0,
      `按 ${presses} 次 → ${seq.join("→")}（A1 +${c1.A1 - c0.A1}／A2 +${c1.A2 - c0.A2}／A3 +${c1.A3 - c0.A3}，完整連段 +${c1.combos - c0.combos}）｜狂按 ${mash} 次（遊戲時間 ${gameT.toFixed(1)} 秒）→ 只出 ${started} 刀（動畫長度允許的上限 ${maxCuts}），每刀都有完整有效段=${mashLive}，順序 ${mseq.join("→")}，丟棄 ${m1.dropped - m0.dropped} 次輸入`);
  });

  await G("R09", "Attack Recovery：A3 打完完整收招回到待機；收招後可正常移動、再次攻擊", async () => {
    const last = comboRows[comboRows.length - 1];
    await frames(page, 4);
    const i0 = await play(page, "info()");
    await play(page, "input(0, 1, false)");
    await frames(page, 8);
    const i1 = await play(page, "info()");
    await play(page, "input(0, 0, false)");
    await frames(page, 6);
    const n0 = i1.combat.count.A1;
    await play(page, "attack()");
    await until(page, `${I}.combat.count.A1 > ${n0}`, 30);
    const n1 = (await play(page, "info()")).combat.count.A1;
    await idle(page);
    S.check("R09", "Attack Recovery：A3 打完完整收招回到待機；收招後可正常移動、再次攻擊", !!last && i0.combat.phase === "Ready" && i0.combat.weight < 0.25 && i1.speed > 0.5 && n1 - n0 === 1,
      `收招後 phase=${i0.combat.phase}，攻擊姿勢權重 ${i0.combat.weight.toFixed(2)}｜之後行走 ${i1.speed.toFixed(2)} m/s｜再次攻擊 A1 +${n1 - n0}`);
  });

  await G("R10", "Auto Draw Attack：收劍狀態點攻擊 → 先完整拔劍，再接 A1；長劍沒有瞬間移到手上", async () => {
    await home();
    await sheathed();
    await frames(page, 4);
    const c0 = (await play(page, "info()")).combat.count.A1;
    const a = await centre(page, "#playAttack");
    await recStart(page);
    await page.touchscreen.tap(a.x, a.y);
    const swords: number[][] = [];
    for (let i = 0; i < 200; i++) {
      await frames(page, 1);
      const sw: any = await play(page, "sword()");
      const info = await play(page, "info()");
      swords.push([sw[12], sw[13], sw[14], info.pos[0], info.pos[1], info.pos[2]]);
      if (info.combat.count.A1 > c0 && !info.combat.busy && info.combat.phase === "Ready") break;
    }
    const rows = await recStop(page);
    const weapons = uniq(rows.map((r) => r.weapon));
    const firstA1 = rows.findIndex((r) => r.atk === "A1");
    const drawFrames = rows.slice(0, Math.max(0, firstA1)).filter((r) => r.weapon === "Drawing").length;
    const armedBeforeA1 = firstA1 > 0 && rows[firstA1].weapon === "Drawn";
    // largest move of the sword relative to the character between two rendered frames (0.1 s apart in software rendering)
    let step = 0;
    for (let i = 1; i < swords.length; i++) step = Math.max(step, Math.hypot(swords[i]![0]! - swords[i]![3]! - swords[i - 1]![0]! + swords[i - 1]![3]!, swords[i]![1]! - swords[i]![4]! - swords[i - 1]![1]! + swords[i - 1]![4]!, swords[i]![2]! - swords[i]![5]! - swords[i - 1]![2]! + swords[i - 1]![5]!));
    const c1 = (await play(page, "info()")).combat.count.A1;
    result.autoDraw = { weapons, drawFrames, firstA1Frame: firstA1, maxSwordStepPerFrameM: step };
    S.check("R10", "Auto Draw Attack：收劍狀態點攻擊 → 先完整拔劍，再接 A1；長劍沒有瞬間移到手上", c1 - c0 === 1 && weapons[0] === "Sheathed" && weapons.includes("Drawing") && weapons.includes("Drawn") && drawFrames >= 4 && armedBeforeA1,
      `武器狀態 ${weapons.join("→")}｜拔劍動畫 ${drawFrames} 格（每格 0.1 s）後才出現 A1｜A1 +${c1 - c0}｜劍相對人物單格最大位移 ${step.toFixed(2)} m（0.1 s 取樣；60 Hz 連續性見單元測試 R-11）`);
  });

  await G("R11", "互斥規則：空中不能攻擊；攻擊中不能跳、不能收劍；攻擊中轉向受限（不會瞬間 180°）", async () => {
    await home();
    await armed();
    const c0 = (await play(page, "info()")).combat.count;
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Rising"`, 30);
    await play(page, "attack()");
    await frames(page, 2);
    const air = (await play(page, "info()")).combat;
    await idle(page);
    await frames(page, 4);
    const c1 = (await play(page, "info()")).combat.count;
    // attack, then try to jump, sheathe and turn round
    const j0 = (await play(page, "info()")).jump.count;
    const yaw0 = (await play(page, "info()")).yawDeg;
    await play(page, "attack()");
    await until(page, `${I}.combat.attack === "A1"`, 20);
    await play(page, "jump()");
    await play(page, "weapon()");
    await play(page, "input(0, -1, false)");
    let maxTurn = 0, jumped = false, wState = "Drawn";
    for (let i = 0; i < 40; i++) {
      await frames(page, 1);
      const s = await play(page, "info()");
      if (!s.combat.busy) break;
      let d = Math.abs(s.yawDeg - yaw0) % 360; if (d > 180) d = 360 - d;
      maxTurn = Math.max(maxTurn, d);
      if (s.jump.phase !== "Grounded") jumped = true;
      if (s.weapon !== "Drawn") wState = s.weapon;
    }
    await play(page, "input(0, 0, false)");
    await idle(page);
    const j1 = (await play(page, "info()")).jump.count;
    result.exclusion = { airAttack: air, refusedAir: c1.refusedAir - c0.refusedAir, maxTurnDegDuringAttack: maxTurn, jumpedDuringAttack: jumped, weaponDuringAttack: wState };
    S.check("R11", "互斥規則：空中不能攻擊；攻擊中不能跳、不能收劍；攻擊中轉向受限（不會瞬間 180°）",
      c1.A1 === c0.A1 && air.attack === null && c1.refusedAir - c0.refusedAir >= 1 && !jumped && wState === "Drawn" && maxTurn < 120,
      `空中按攻擊：A1 +${c1.A1 - c0.A1}（拒絕 ${c1.refusedAir - c0.refusedAir} 次）｜攻擊中按跳：${jumped ? "跳了" : "沒跳"}（之後跳躍次數 +${j1 - j0}）｜攻擊中按收劍：${wState}｜攻擊中反向推搖桿最多轉 ${maxTurn.toFixed(0)}°`);
  });

  await G("R12", "Sword Trail：只在揮擊有效段出現，結束後消失；片段數在品質上限內", async () => {
    const withTrail = comboRows.filter((r) => r.trail).length;
    const activeRows = comboRows.filter((r) => r.active).length;
    const t = (await play(page, "info()")).combat.trail;
    await frames(page, 6);
    const off = (await play(page, "info()")).combat.trail;
    result.trail = { framesWithTrail: withTrail, activeFrames: activeRows, stats: t, afterwards: off };
    S.check("R12", "Sword Trail：只在揮擊有效段出現，結束後消失；片段數在品質上限內", t.shown > 0 && withTrail > 0 && t.shownWhileInactive === 0 && !off.on && t.maxSegments <= 15,
      `連段中有刀光的畫格 ${withTrail}（有效段畫格 ${activeRows}）｜累計顯示 ${t.shown} 格，非揮擊時顯示 ${t.shownWhileInactive} 格｜最多 ${t.maxSegments} 段｜結束後 on=${off.on}`);
  });

  await G("R13", "Cape Jump／Cape Attack：跳躍與三段攻擊時披風有反應，不過度拉伸、不穿入身體、無 NaN", async () => {
    const all = [...jumpRows, ...comboRows];
    const stretch = Math.max(...all.map((r) => r.stretch));
    const pen = Math.max(...all.map((r) => r.pen));
    const hemJ = Math.max(...jumpRows.map((r) => r.hem)) - Math.min(...jumpRows.map((r) => r.hem));
    const hemA = Math.max(...comboRows.map((r) => r.hem)) - Math.min(...comboRows.map((r) => r.hem));
    const c = (await play(page, "info()")).cape;
    result.cape = { maxStretch: stretch, maxPenetrationM: pen, hemTravelJumpM: hemJ, hemTravelComboM: hemA, info: c };
    S.check("R13", "Cape Jump／Cape Attack：跳躍與三段攻擊時披風有反應，不過度拉伸、不穿入身體、無 NaN", c.physics && c.nanResets === 0 && stretch < 1.15 && pen < 0.03 && hemJ > 0.01 && hemA > 0.01,
      `模擬開啟=${c.physics}｜最大拉伸 ${stretch.toFixed(3)}｜最大穿入 ${(pen * 100).toFixed(1)} cm｜下襬前後移動：跳躍 ${(hemJ * 100).toFixed(1)} cm、連段 ${(hemA * 100).toFixed(1)} cm｜NaN 重置 ${c.nanResets}`);
  });

  // ------------------------------------------------------------------ pictures (slow motion, test hook only)
  await G("R13b", "截圖（慢動作，僅供目視）", async () => {
    await home();
    await armed();
    const got: string[] = [];
    const SLOW = 0.12;
    // run in slow motion until the moment is there, freeze the character clock, take the picture, go on
    const snapAt = async (cond: string, name: string, max = 150): Promise<boolean> => {
      if ((await until(page, cond, max)) < 0) return false;
      await play(page, "timeScale(0)");
      await shot(page, `${shotDir}/${name}.png`);
      await play(page, `timeScale(${SLOW})`);
      got.push(name);
      return true;
    };
    await play(page, `timeScale(${SLOW})`);
    try {
      await play(page, "jump()");
      await snapAt(`${I}.jump.phase === "JumpStart" && ${I}.jump.pelvisDy < -0.08`, "jump_start");
      await snapAt(`${I}.jump.phase === "Rising" && ${I}.jump.vy < 2.6`, "jump_rising");
      await snapAt(`${I}.jump.phase === "Falling" && ${I}.jump.vy < -1.5`, "jump_falling");
      await snapAt(`${I}.jump.phase === "Landing"`, "jump_landing");
      await play(page, "timeScale(1)");
      await idle(page);
      await play(page, `timeScale(${SLOW})`);
      const next: Record<string, string> = { A1: "A2", A2: "A3" };
      const mid: Record<string, number> = { A1: 0.42, A2: 0.44, A3: 0.5 };
      await play(page, "attack()");
      for (const id of ["A1", "A2", "A3"]) {
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.phase === "Windup" && ${I}.combat.u > 0.24`, `attack_${id}_windup`);
        if (next[id]) await play(page, "attack()");
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.active && ${I}.combat.u >= ${mid[id]}`, `attack_${id}`);
        await snapAt(`${I}.combat.attack === "${id}" && ${I}.combat.phase === "Recovery"`, `attack_${id}_recovery`);
      }
    } finally {
      await play(page, "timeScale(1)");
    }
    await idle(page);
    result.pictures = got;
    S.check("R13b", "截圖（慢動作，僅供目視）", got.length === 13, `取得 ${got.length}/13 張：${got.map((x) => x.replace("attack_", "")).join("、")}`, "render-evidence");
  });

  // ------------------------------------------------------------------ camera
  await G("R14", "Camera Obstruction Test：樹冠擋住鏡頭時只淡化擋住的那幾棵（≤5），其餘森林不變；離開後恢復", async () => {
    // a tree crown right behind and above the character: look down from behind so the camera sits in the leaves
    const pick: any = await ev(page, `(() => { const q = window.__BTA__.play; const out = []; for (let x = -44; x <= 44; x += 6) for (let z = -52; z <= 20; z += 6) { for (const o of q.softAt(x, z, 4)) { if (!String(o.id).startsWith("tree:") || o.r === undefined) continue; const g = q.ground(o.c[0], o.c[2] + 2.2); if (g.water <= 0 && g.circles === 0) out.push({ id: o.id, c: o.c, r: o.r, h: o.c[1] - g.h }); } } const big = out.filter((o) => o.r >= 2.4 && o.h >= 2.5); big.sort((a, b) => a.h - b.h); return big[0] ?? null; })()`);
    if (!pick) throw new Error("附近沒有樹冠");
    // beside the trunk line, so that leaves (not the trunk) are between the camera and the character; of a few
    // positions take the one where the crown hides the character most
    await play(page, "cam(0, 0.9)");
    await play(page, "setCameraFade(false)");
    let best = { dx: 0, red: 1e9 };
    const tries: any[] = [];
    for (const dx of [0.45, 0.8, 1.15, -0.6]) {
      await play(page, `teleport(${pick.c[0] + dx}, ${pick.c[2] + 1.9}, 0)`);
      await frames(page, 8);
      const red = await redPixels(page, await shot(page));
      tries.push({ dx, red });
      if (red < best.red) best = { dx, red };
    }
    await play(page, `teleport(${pick.c[0] + best.dx}, ${pick.c[2] + 1.9}, 0)`);
    await frames(page, 12);
    const before = await play(page, "cameraFade()");
    const fBefore = await lab(page, "forestInfo()");
    const redBefore = await redPixels(page, await shot(page, `${shotDir}/camera_occlusion_before.png`));
    await play(page, "setCameraFade(true)");
    let faded: any = null;
    for (let i = 0; i < 40; i++) { await frames(page, 1); faded = await play(page, "cameraFade()"); if (faded.trees > 0) break; }
    await frames(page, 14);
    faded = await play(page, "cameraFade()");
    const cam = await play(page, "camState()");
    const nearSoft: any = await play(page, "softNear(6)");
    const redAfter = await redPixels(page, await shot(page, `${shotDir}/camera_occlusion_after.png`));
    const fAfter = await lab(page, "forestInfo()");
    const cnt: any = (await snap(page)).status.counters;
    // out in the open: everything solid again
    const spots: any[] = await ev(page, `(() => { const q = window.__BTA__.play; const out = []; for (let x = -44; x <= 44; x += 4) for (let z = -52; z <= 40; z += 4) { const g = q.ground(x, z); if (g.water <= 0 && g.circles === 0) out.push({ x, z, n: q.softAt(x, z, 7).length }); } out.sort((a, b) => a.n - b.n); return out.slice(0, 5); })()`);
    await play(page, "cam(0, -0.9)");
    let clear: any = null, open: any = null;
    for (const sp of spots) {
      await play(page, `teleport(${sp.x}, ${sp.z}, 0)`);
      await frames(page, 16);
      clear = await play(page, "cameraFade()");
      open = sp;
      if (clear.trees === 0 && clear.ids.length === 0) break;
    }
    if (!clear) throw new Error("找不到可站立的位置");
    result.cameraFade = { tree: pick, camera: cam, softWithin6m: nearSoft, openPlace: open, before, faded, capePixels: { before: redBefore, after: redAfter, positionsTried: tries }, cameraDist: cam.dist, clear, trees: { before: fBefore.vegetation, after: fAfter.vegetation }, drawCalls: cnt.drawCalls };
    S.check("R14", "Camera Obstruction Test：樹冠擋住鏡頭時只淡化擋住的那幾棵（≤5），其餘森林不變；離開後恢復",
      before.trees === 0 && faded.trees >= 1 && faded.trees <= 5 && faded.ids.length <= 5 && clear.trees === 0 && clear.ids.length === 0 && cnt.drawCalls <= 250 && redAfter > redBefore + 40 && redAfter >= redBefore * 1.5,
      `關閉時淡化 ${before.trees} 棵 → 開啟後 ${faded.trees} 棵（${faded.ids.join(", ")}）｜畫面中可見的披風（紅色）像素 ${redBefore} → ${redAfter}｜鏡頭距離 ${cam.dist.toFixed(2)} m｜離開後 ${clear.trees} 棵｜Draw Calls ${cnt.drawCalls}`);
  });

  await G("R15", "鏡頭水平 FOV 維持 70°；鏡頭碰撞仍會把鏡頭往前收（不穿牆）", async () => {
    await home();
    const i = await play(page, "info()");
    S.check("R15", "鏡頭水平 FOV 維持 70°；鏡頭碰撞仍會把鏡頭往前收（不穿牆）", Math.abs(i.camera.fovXDeg - 70) < 0.5 && i.camera.dist > 0.5, `水平 FOV ${i.camera.fovXDeg.toFixed(1)}°｜鏡頭距離 ${i.camera.dist.toFixed(2)} m`);
  });

  // ------------------------------------------------------------------ render scale
  await G("R16", "Render Scale 100／90／85／80／75%：3D 解析度依比例改變，畫布與 HUD 的 CSS 尺寸不變", async () => {
    await home();
    const rows: any[] = [];
    const hud0 = await rect(page, "#playAttack");
    const css0: any = await ev(page, "(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return [c.width, c.height]; })()");
    await play(page, "setRenderScale(1)");
    await frames(page, 3);
    const full: any = (await snap(page)).status;
    let ok = true;
    for (const s of [1, 0.9, 0.85, 0.8, 0.75]) {
      await play(page, `setRenderScale(${s})`);
      await frames(page, 4);
      const st: any = (await snap(page)).status;
      const f0: any = (await snap(page)).perf.totalFrames, t0 = Date.now();
      await frames(page, 6);
      const f1: any = (await snap(page)).perf.totalFrames;
      const fps = ((f1 - f0) * 1000) / (Date.now() - t0);
      const css: any = await ev(page, "(() => { const c = document.querySelector('canvas').getBoundingClientRect(); return [c.width, c.height]; })()");
      const hud = await rect(page, "#playAttack");
      const good = Math.abs(st.renderWidth - full.renderWidth * s) <= 2 && Math.abs(st.renderHeight - full.renderHeight * s) <= 2 && css[0] === css0[0] && css[1] === css0[1] && hud!.w === hud0!.w && hud!.x === hud0!.x;
      ok &&= good;
      rows.push({ scale: s, renderSize: `${st.renderWidth}×${st.renderHeight}`, megapixels: (st.renderWidth * st.renderHeight) / 1e6, softwareFps: Math.round(fps * 100) / 100, ok: good });
      if (s === 1 || s === 0.75) await shot(page, `${shotDir}/render_scale_${Math.round(s * 100)}.png`);
    }
    await play(page, "setRenderScale(1)");
    result.renderScale = { note: "softwareFps 為 SwiftShader 軟體渲染，不是 iPhone 數據", rows };
    S.check("R16", "Render Scale 100／90／85／80／75%：3D 解析度依比例改變，畫布與 HUD 的 CSS 尺寸不變", ok, rows.map((r) => `${Math.round(r.scale * 100)}%=${r.renderSize}`).join("，"));
  });

  await G("R17", "Dynamic Resolution：預設為動態、可手動關閉、設定會保存；異常長畫格（>250 ms）不觸發調整", async () => {
    await play(page, "setRenderScale('dynamic')");
    await frames(page, 12);
    const d: any = await play(page, "renderScale()");
    const stored: any = await ev(page, "localStorage.getItem('bta.renderScale')");
    await play(page, "setRenderScale(0.85)");
    await frames(page, 3);
    const fx: any = await play(page, "renderScale()");
    const stored2: any = await ev(page, "localStorage.getItem('bta.renderScale')");
    await play(page, "setRenderScale(1)");
    result.dynamicResolution = { dynamic: d, fixed: fx, note: "軟體渲染每格遠超過 250 ms，動態解析度依設計忽略這些畫格；升降邏輯（平滑、遲滯、冷卻、反悔保護）由單元測試 R-18 以模擬畫格時間驗證。iPhone 上的實際調整次數待實機量測。" };
    S.check("R17", "Dynamic Resolution：預設為動態、可手動關閉、設定會保存；異常長畫格（>250 ms）不觸發調整", d.mode === "dynamic" && stored === "dynamic" && d.adjustments === 0 && d.scale === 1 && fx.mode === "fixed" && Math.abs(fx.scale - 0.85) < 1e-6 && stored2 === "0.85",
      `動態：mode=${d.mode} scale=${d.scale} 調整 ${d.adjustments} 次｜固定 85%：mode=${fx.mode} scale=${fx.scale}｜localStorage ${stored} → ${stored2}`);
  });

  await G("R18", "效能報告新增欄位（Render Scale、Render Size、Dynamic Resolution、調整次數、跳躍／攻擊次數、動畫／披風 CPU）＋瓶頸 A/B 工具跑完會還原設定", async () => {
    await home();
    const shadow0 = (await lab(page, "shadowInfo()")).config.technique;
    const pr = page.evaluate(() => (window as any).__BTA__.play.perfTest(3));
    await sleep(300);
    await play(page, "jump()");
    await play(page, "attack()");
    const r: any = await pr;
    const need = ["Render Scale", "Render Size", "Dynamic Resolution Active", "Resolution Adjustment Count", "Jump Count", "Attack Count", "Animation CPU Time", "Cape CPU Time", "Scene Mode", "Map ID", "Build Version", "Quality Tier", "效能達標", "工程穩定性"];
    const missing = need.filter((k) => !String(r.text).includes(k));
    const ab: any = await page.evaluate(() => (window as any).__BTA__.play.abTest(0.2));
    await settle(page);
    const rs: any = await play(page, "renderScale()");
    const shadow1 = (await lab(page, "shadowInfo()")).config.technique;
    const capeOn = (await play(page, "info()")).cape.physics;
    const f = await lab(page, "forestInfo()");
    await ev(page, "(() => { const e = document.getElementById('playPerf'); if (e) e.style.display = 'none'; })()");
    result.perfReport = { text: r.text, missing };
    result.abTool = { note: "此處數值為 SwiftShader 軟體渲染，只證明工具可執行並還原設定；瓶頸判讀需要 iPhone 實機執行。", rows: ab.rows, pixelFit: ab.pixelFit };
    S.check("R18", "效能報告新增欄位（Render Scale、Render Size、Dynamic Resolution、調整次數、跳躍／攻擊次數、動畫／披風 CPU）＋瓶頸 A/B 工具跑完會還原設定",
      r.measured && missing.length === 0 && ab.measured && ab.rows.length === 10 && rs.mode === "fixed" && rs.scale === 1 && shadow1 === shadow0 && capeOn && f.active,
      `報告缺少欄位：${missing.length ? missing.join("、") : "無"}｜A/B ${ab.rows.length} 項｜還原：解析度 ${rs.mode} ${rs.scale}、陰影 ${shadow0}→${shadow1}、披風模擬 ${capeOn}`);
  });

  await G("R19", "預算：GPU 貼圖估算 < 128 MB、Draw Calls ≤ 250、三角形 ≤ 300,000（含淡化用的替身網格）", async () => {
    await home();
    await settle(page);
    const audit: any = await lab(page, "memoryAudit()");
    const tex = audit.lines.filter((l: any) => /Textures|environment/.test(l.category)).reduce((a: number, l: any) => a + l.bytes, 0) / 1048576;
    let dc = 0, tri = 0;
    for (const [x, z, yaw] of [[-13, -34, 0], [0, 0, 0], [-40, 5, 90], [40, -40, 315]] as number[][]) {
      await play(page, `teleport(${x}, ${z}, ${yaw})`);
      await frames(page, 3);
      await settle(page);
      const c: any = (await snap(page)).status.counters;
      dc = Math.max(dc, c.drawCalls); tri = Math.max(tri, Math.round(c.activeIndices / 3));
    }
    result.budget = { textureMB: tex, baselineTextureMB: 127.4, drawCallsMax: dc, trianglesMax: tri };
    S.check("R19", "預算：GPU 貼圖估算 < 128 MB、Draw Calls ≤ 250、三角形 ≤ 300,000（含淡化用的替身網格）", tex < 128 && dc <= 250 && tri <= 300000,
      `貼圖估算 ${tex.toFixed(1)} MB（R1 前 iPhone 報告 127.4 MB；目標 <120）｜Draw Calls 最大 ${dc}｜三角形最大 ${tri}`);
  });

  // ------------------------------------------------------------------ input robustness
  await G("R20", "多點觸控 移動＋鏡頭／移動＋攻擊；切到背景時放開所有輸入（回來不會自己走）", async () => {
    await home();
    await armed();
    const z = await rect(page, "#playStickZone");
    const sx = z!.x + z!.w / 2, sy = z!.y + z!.h / 2;
    const cam0 = (await play(page, "camState()")).yaw;
    await touch(cdp, "touchStart", [{ x: sx, y: sy, id: 1 }]);
    await touch(cdp, "touchMove", [{ x: sx, y: sy - 60, id: 1 }]);
    // second finger drags the camera area (upper right, away from the buttons)
    // BUG B-015: the fixed start point (62 % across) is under a skill button since Stage 6, so the finger cast a skill
    // instead of turning the camera. Take the nearest point to it, still in the right half, that is camera area.
    const ly = VIEW.height * 0.3;
    const lx = await page.evaluate(([w, y]) => {
      for (let f = 0.62; f >= 0.5; f -= 0.01) if (document.elementFromPoint(Math.round(w * f), Math.round(y))?.id === "playLook") return w * f;
      return -1;
    }, [VIEW.width, ly] as [number, number]);
    if (lx < 0) throw new Error("no free camera area in the right half of the screen at 30 % height");
    await touch(cdp, "touchStart", [{ x: sx, y: sy - 60, id: 1 }, { x: lx, y: ly, id: 2 }]);
    for (let k = 1; k <= 6; k++) await touch(cdp, "touchMove", [{ x: sx, y: sy - 60, id: 1 }, { x: lx + k * 12, y: ly, id: 2 }]);
    await lift(cdp, [{ x: sx, y: sy - 60, id: 1 }]);
    await frames(page, 6);
    const a = await play(page, "info()");
    const cam1 = (await play(page, "camState()")).yaw;
    // attack with the right thumb while the stick is held
    const atk = await centre(page, "#playAttack");
    const n0 = a.combat.count.A1;
    await touch(cdp, "touchStart", [{ x: sx, y: sy - 60, id: 1 }, { x: atk.x, y: atk.y, id: 3 }]);
    await lift(cdp, [{ x: sx, y: sy - 60, id: 1 }]);
    await until(page, `${I}.combat.count.A1 > ${n0}`, 20);
    const cam2 = (await play(page, "camState()")).yaw;
    const b = await play(page, "info()");
    await until(page, `!${I}.combat.busy`, 60);
    await frames(page, 6);
    const c = await play(page, "info()");
    // background the page with the stick still held
    await ev(page, "(window.dispatchEvent(new Event('blur')), document.dispatchEvent(new Event('visibilitychange')))");
    await frames(page, 10);
    const d = await play(page, "info()");
    await touch(cdp, "touchEnd", []);
    await frames(page, 3);
    const e = await play(page, "info()");
    result.multiTouch = { walkSpeed: a.speed, camYawChange: cam1 - cam0, camYawChangeOnAttackTap: cam2 - cam1, attackStarted: b.combat.count.A1 - n0, speedAfterAttack: c.speed, speedAfterBlur: d.speed, speedAfterRelease: e.speed };
    S.check("R20", "多點觸控 移動＋鏡頭／移動＋攻擊；切到背景時放開所有輸入（回來不會自己走）",
      a.speed > 0.5 && Math.abs(cam1 - cam0) > 0.05 && b.combat.count.A1 - n0 === 1 && Math.abs(cam2 - cam1) < 0.02 && c.speed > 0.5 && d.speed < 0.2 && e.speed < 0.2,
      `拖曳起點 ${lx.toFixed(0)}, ${ly.toFixed(0)}｜搖桿＋拖鏡頭：行走 ${a.speed.toFixed(2)} m/s、鏡頭轉 ${(cam1 - cam0).toFixed(2)} rad｜搖桿＋攻擊：A1 +${b.combat.count.A1 - n0}，點攻擊時鏡頭轉 ${(cam2 - cam1).toFixed(3)} rad｜攻擊後繼續走 ${c.speed.toFixed(2)} m/s｜切背景後 ${d.speed.toFixed(2)} m/s`);
  });

  await G("R21", "桌面鍵盤：WASD 移動、Space 跳、J 攻擊、Shift 跑、R 拔劍／收劍（既有除錯操作保留）", async () => {
    await home();
    await armed();
    const i0 = await play(page, "info()");
    await page.keyboard.down("KeyW");
    await frames(page, 8);
    const w = await play(page, "info()");
    await page.keyboard.down("ShiftLeft");
    await frames(page, 8);
    const r = await play(page, "info()");
    await page.keyboard.up("ShiftLeft");
    await page.keyboard.press("Space");
    await until(page, `${I}.jump.count > ${i0.jump.count}`, 20);
    const j = await play(page, "info()");
    await page.keyboard.up("KeyW");
    await idle(page);
    await frames(page, 4);
    await page.keyboard.press("KeyJ");
    await until(page, `${I}.combat.count.A1 > ${i0.combat.count.A1}`, 20);
    const a = await play(page, "info()");
    await idle(page);
    await frames(page, 4);
    await page.keyboard.press("KeyR");
    await until(page, `${I}.weapon === "Sheathed"`, 120);
    const s = await play(page, "info()");
    result.keyboard = { walk: w.speed, run: r.speed, jumps: j.jump.count - i0.jump.count, attacks: a.combat.count.A1 - i0.combat.count.A1, weapon: s.weapon };
    S.check("R21", "桌面鍵盤：WASD 移動、Space 跳、J 攻擊、Shift 跑、R 拔劍／收劍（既有除錯操作保留）", w.speed > 0.5 && r.speed > w.speed + 0.5 && j.jump.count - i0.jump.count === 1 && a.combat.count.A1 - i0.combat.count.A1 === 1 && s.weapon === "Sheathed",
      `W ${w.speed.toFixed(2)} m/s｜Shift ${r.speed.toFixed(2)} m/s｜Space 跳 +${j.jump.count - i0.jump.count}｜J 攻擊 +${a.combat.count.A1 - i0.combat.count.A1}｜R → ${s.weapon}`);
  });

  await G("R22", "壓力與穩定性：連續跳躍 12 次、完整連段 6 次、拔劍收劍、Context Lost 還原；Engine／Scene／Loop 1/1/1，JS Error 0，NaN 0", async () => {
    await home();
    const i0 = await play(page, "info()");
    for (let k = 0; k < 12; k++) {
      await play(page, "jump()");
      await until(page, `${I}.jump.count >= ${i0.jump.count + k + 1}`, 20);
      await until(page, `${I}.jump.phase === "Grounded"`, 60);
    }
    await armed();
    for (let k = 0; k < 6; k++) {
      const n = (await play(page, "info()")).combat.count.combos;
      for (let i = 0; i < 160; i++) {
        const c = (await play(page, "info()")).combat;
        if (c.count.combos > n && !c.busy) break;
        if (c.count.combos === n) await play(page, "attack()");
        await frames(page, 1);
      }
      if (k % 2 === 1) { await sheathed(); await armed(); }
    }
    const i1 = await play(page, "info()");
    // Context Lost in the middle of an attack
    await play(page, "attack()");
    await frames(page, 2);
    // the loss is asked for by the test; when a software-rendered frame takes longer than the request's time limit the
    // engine files it as a "natural" loss — either way the context was lost and has to come back
    const t0: any = (await snap(page)).totals;
    await loseAndRestore(page);
    await settle(page);
    const t1: any = (await snap(page)).totals;
    const lost = t1.testRecovered + t1.naturalRecovered > t0.testRecovered + t0.naturalRecovered && t1.unrecovered === 0;
    await idle(page);
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Grounded" && ${I}.jump.count > ${i1.jump.count}`, 80);
    await play(page, "attack()");
    await until(page, `${I}.combat.count.A1 > ${i1.combat.count.A1 + 1} || (!${I}.combat.busy && ${I}.combat.count.A1 > ${i1.combat.count.A1})`, 80);
    await idle(page);
    const i2 = await play(page, "info()");
    const s: any = await snap(page);
    const finite = [...i2.pos, i2.yawDeg, i2.cape.stretch].every((v: number) => Number.isFinite(v));
    await shot(page, `${shotDir}/after_stress.png`).catch(() => undefined);
    result.stress = { jumps: i1.jump.count - i0.jump.count, combos: i1.combat.count.combos - i0.combat.count.combos, contextLossSimulated: lost, afterLoss: { jumps: i2.jump.count - i1.jump.count, a1: i2.combat.count.A1 - i1.combat.count.A1, loaded: i2.loaded, capeNaN: i2.cape.nanResets }, lifecycle: s.lifecycle, loops: s.status.activeRenderLoops, totals: s.totals, pageErrors: g.pageErrors, consoleErrors: g.consoleErrors.slice(0, 10),
      note: "100 次跳躍／100 次完整連段／10 分鐘混合操作在單元測試 R-19 以 60 Hz 模擬執行；瀏覽器內因軟體渲染速度只跑 12 次／6 次。" };
    S.check("R22", "壓力與穩定性：連續跳躍 12 次、完整連段 6 次、拔劍收劍、Context Lost 還原；Engine／Scene／Loop 1/1/1，JS Error 0，NaN 0",
      i1.jump.count - i0.jump.count === 12 && i1.combat.count.combos - i0.combat.count.combos === 6 && lost && i2.loaded && i2.jump.count > i1.jump.count && i2.combat.count.A1 > i1.combat.count.A1 && finite && i2.cape.nanResets === 0 &&
        s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1 && s.totals.jsErrors === 0 && s.totals.rejections === 0 && s.totals.nonFinite === 0 && s.totals.unrecovered === 0 && g.pageErrors.length === 0,
      `跳躍 ${i1.jump.count - i0.jump.count}／連段 ${i1.combat.count.combos - i0.combat.count.combos}｜Context Lost 模擬=${lost}，還原後可跳可攻擊｜Engine/Scene/Loop ${s.lifecycle.engineInits}/${s.lifecycle.sceneInits}/${s.status.activeRenderLoops}｜JS Error ${s.totals.jsErrors}，Rejection ${s.totals.rejections}，NaN ${s.totals.nonFinite}，pageerror ${g.pageErrors.length}`);
    void base0;
  });

  // ------------------------------------------------------------------ Character Lab
  await G("R23", "Character Lab（?charlab=1）：跳躍／攻擊按鈕可用，測試木樁每一刀各判定一次命中；正式場景沒有木樁", async () => {
    const inGameDummy = (await play(page, "info()")).combat.dummy;
    await g.context.close();
    const c = await open(browser, `${BASE}?charlab=1`);
    await waitEntry(c.page);
    await settle(c.page);
    const P = c.page;
    const h0 = await play(P, "hud()");
    await ev(P, "document.getElementById('labJump').click()");
    let jumped = false;
    for (let i = 0; i < 40; i++) { await frames(P, 1); const j = (await play(P, "info()")).jump; if (j.phase !== "Grounded") jumped = true; if (jumped && j.phase === "Grounded") break; }
    await play(P, "dummy(true)");
    await frames(P, 3);
    const n = (await play(P, "info()")).combat.count.combos;
    for (let i = 0; i < 400; i++) {
      const cb = (await play(P, "info()")).combat;
      if (cb.count.combos > n && !cb.busy) break;
      // One press per swing. Pressing on every frame left a press in the buffer when the third swing ended, and a
      // buffered press starts a new combo (by design): whenever the loop stepped over the single "Ready" frame, a
      // fourth swing hit the dummy and the count read A1 2. No press while one is queued or during the last swing.
      if (cb.count.combos === n && !cb.queued && cb.attack !== "A3") await ev(P, "document.getElementById('labAttack').click()");
      await frames(P, 1);
    }
    const i1 = await play(P, "info()");
    await play(P, "orbitFrom(0.9, 1.3, 3.2)");
    await frames(P, 3);
    await shot(P, `${shotDir}/charlab_dummy.png`).catch(() => undefined);
    const s: any = await snap(P);
    result.charLab = { hud: h0, jumped, hits: i1.combat.hits, count: i1.combat.count, weapon: i1.weapon, jsErrors: s.totals.jsErrors, pageErrors: c.pageErrors };
    S.check("R23", "Character Lab（?charlab=1）：跳躍／攻擊按鈕可用，測試木樁每一刀各判定一次命中；正式場景沒有木樁",
      h0.charLab && !inGameDummy && jumped && i1.combat.dummy && i1.combat.hits.A1 === 1 && i1.combat.hits.A2 === 1 && i1.combat.hits.A3 === 1 && i1.combat.hits.total === 3 && s.totals.jsErrors === 0 && c.pageErrors.length === 0,
      `跳躍=${jumped}｜命中 A1 ${i1.combat.hits.A1}／A2 ${i1.combat.hits.A2}／A3 ${i1.combat.hits.A3}（共 ${i1.combat.hits.total}）｜出刀 A1 ${i1.combat.count.A1}／A2 ${i1.combat.count.A2}／A3 ${i1.combat.count.A3}｜正式場景木樁=${inGameDummy}｜JS Error ${s.totals.jsErrors}`);
    await c.context.close();
  });

  await browser.close();
  const passed = S.checks.filter((c) => c.pass).length;
  result.checks = S.checks;
  result.passed = passed;
  result.total = S.checks.length;
  exit = passed === S.checks.length && S.checks.length === 24 ? 0 : 1;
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
