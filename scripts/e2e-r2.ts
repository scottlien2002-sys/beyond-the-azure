/**
 * Stage 4-R2 — reworked jump in the browser (production build, headless Chromium + SwiftShader, mobile emulation:
 * touch input, iPhone user agent, 640×296): the three kinds of jump in the game, physics read-outs, foot IK and jump
 * layer weights, camera vertical follow, no mid-jump weapon swap, attack straight off a landing, Context Lost during
 * a jump, and the Character Lab jump tools (kinds, R1 / R2 switch, slow motion, pause / step, markers).
 * Evidence class: 瀏覽器模擬 / 實際渲染 — NOT iPhone Safari. Software rendering runs at < 1 FPS, so the game clock
 * advances by its 0.1 s frame-time clamp per frame: heights are sampled every 0.1 s.
 *   npx tsx scripts/e2e-r2.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { Suite, startServer, ev, settle, frames, shot, snap, sleep, loseAndRestore, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage4-r2-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage4/r2";
const S = new Suite();
const TOTAL = 12;
const server = startServer();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const VIEW = { width: 640, height: 296 };
const result: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader；行動裝置模擬：觸控輸入、iPhone User-Agent、640×296）。不是 iPhone Safari；軟體渲染每格約 0.1 s 遊戲時間。",
  total: TOTAL,
};
let exit = 1;
const ONLY = process.env.R2_ONLY ? process.env.R2_ONLY.split(",").map((x) => x.trim()).filter(Boolean) : null;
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
      const i = w.__BTA__.play.info(), c = w.__BTA__.play.camState();
      const gq = w.__BTA__.play.ground(i.pos[0], i.pos[2]);
      w.__rec.rows.push({ g: Math.max(gq.h, gq.deck ?? -1e9), prep: i.jump.prep, ph: i.jump.phase, kind: i.jump.kind, y: i.pos[1], vy: i.jump.vy, layer: i.jump.layer, ik: i.jump.footIK, pelvisDy: i.jump.pelvisDy, pelvisY: i.jump.pelvisY, lean: i.jump.lean, locked: i.jump.locked, speed: i.speed, camTy: c.ty, weapon: i.weapon, atk: i.combat.attack, stretch: i.cape.stretch, pen: i.cape.penetration, nan: i.nonFinite });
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
const air = (p: string) => p === "Rising" || p === "Apex" || p === "Falling";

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
  const idle = async () => { for (let i = 0; i < 200; i++) { if (await ev(page, `${I}.jump.phase === "Grounded" && !${I}.combat.busy`)) return; await frames(page, 1); } };
  const home = async (x = -13, z = -34, yaw = 0) => { await play(page, "input(0, 0, false)"); await play(page, `teleport(${x}, ${z}, ${yaw})`); await frames(page, 3); await idle(); };
  await home();

  // ------------------------------------------------------------------ the three kinds in the game
  const kinds: Record<string, any> = {};
  /** a jump of the given kind from the HUD jump button, recorded frame by frame */
  // A run-up, the jump and the frames measured after the landing cover about 16 m at the 0.1 s frames of the
  // software renderer. The lane north of the spawn point has a tree 12.5 m out: the character slid round it in the
  // frames after the landing and B03 measured that collision (3.17…3.44 m/s from run to run), not the landing.
  // The run-up uses a lane the world reports free of colliders for 20 m whose ground does not rise where the
  // character lands (B04 measures the look-at point against the ground: on rising ground it measures the camera
  // following a slope, not a landing). Both properties are checked here on every run; thresholds are unchanged.
  const RUN_LANE = { x: -14.5, z: -31, yaw: 90 };
  let laneChecked = false;
  const checkLane = async (): Promise<void> => {
    if (laneChecked) return;
    const { x, z, yaw } = RUN_LANE;
    if (!(await play(page, `laneClear(${x}, ${z}, ${yaw}, 20)`))) throw new Error("run lane is not clear of colliders");
    const hs: number[] = await page.evaluate(([x, z, yaw]) => { const a = (yaw * Math.PI) / 180; const o: number[] = []; for (let d = 0; d <= 17; d++) { const g = (window as any).__BTA__.play.ground(x + Math.sin(a) * d, z + Math.cos(a) * d); o.push(Math.max(g.h, g.deck ?? -1e9)); } return o; }, [x, z, yaw] as [number, number, number]);
    for (let d = 8; d < 17; d++) if (hs[d + 1]! - hs[d]! > 0.012) throw new Error(`run lane rises at ${d} m: ${hs.map((h) => h.toFixed(2)).join(" ")}`);
    if (Math.max(...hs) - Math.min(...hs) > 0.25) throw new Error(`run lane is not level: ${hs.map((h) => h.toFixed(2)).join(" ")}`);
    laneChecked = true;
  };
  const jumpOnce = async (kind: "idle" | "walk" | "run") => {
    if (kind === "run") { await checkLane(); await home(RUN_LANE.x, RUN_LANE.z, RUN_LANE.yaw); } else await home();
    if (kind !== "idle") { await play(page, `input(0, ${kind === "run" ? 1 : 0.5}, ${kind === "run"})`); await frames(page, 14); }
    const y0 = (await play(page, "info()")).pos[1];
    const sp0 = (await play(page, "info()")).speed;
    const b = await page.evaluate(() => { const e = document.getElementById("playJump")!.getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + e.height / 2 }; });
    await recStart(page);
    await page.touchscreen.tap(b.x, b.y);
    for (let i = 0; i < 90; i++) { await frames(page, 1); const p = (await play(page, "info()")).jump.phase; if (i > 4 && p === "Grounded") break; }
    await frames(page, 3);
    const rows = await recStop(page);
    await play(page, "input(0, 0, false)");
    return { rows, y0, sp0 };
  };
  const H = { idle: 0.65, walk: 0.75, run: 0.9 } as const;
  await G("B01", "遊戲中三種跳躍：原地／行走／奔跑依速度自動選擇，高度 0.65／0.75／0.9 m，階段含 Takeoff 與 Apex", async () => {
    let ok = true;
    const det: string[] = [];
    for (const kind of ["idle", "walk", "run"] as const) {
      const { rows, y0, sp0 } = await jumpOnce(kind);
      const seq = uniq(rows.map((r) => r.ph));
      // from the take-off point (a run-up crosses 5–6 m of forest ground before the feet leave it)
      const iUp = rows.findIndex((r) => air(r.ph));
      const yTake = iUp > 0 ? rows[iUp - 1].y : y0;
      const apex = Math.max(...rows.map((r) => r.y)) - yTake;
      const k = rows.find((r) => r.ph !== "Grounded")?.kind;
      const good = k === kind && seq.includes("JumpStart") && seq.includes("Apex") && seq.includes("Landing") && apex >= H[kind] - 0.035 && apex <= H[kind] + 0.005;
      ok &&= good;
      kinds[kind] = { sequence: seq, apexM: apex, kind: k, speedBefore: sp0, rows: rows.length };
      det.push(`${kind}：${k}，${apex.toFixed(3)} m，${seq.join("→")}`);
    }
    result.kinds = kinds;
    S.check("B01", "遊戲中三種跳躍：原地／行走／奔跑依速度自動選擇，高度 0.65／0.75／0.9 m，階段含 Takeoff 與 Apex", ok, det.join("｜"));
  });

  await G("B02", "離地才給速度、空中 Foot IK 0／跳躍層 1、落地後 Foot IK 回到 1、骨盆預備下沉", async () => {
    const { rows } = await jumpOnce("idle");
    const pre = rows.filter((r) => r.ph === "JumpStart" || r.ph === "Takeoff");
    const noLift = pre.every((r) => Math.abs(r.y - rows[0].y) < 1e-6 && r.vy === 0);
    const crouch = Math.max(...pre.map((r) => -r.pelvisDy));
    const inAir = rows.filter((r) => air(r.ph));
    // off from just after take-off until the feet reach for the ground (it follows the ground under each foot then)
    const ikAir = Math.max(...inAir.slice(2).filter((r) => r.prep < 0.05).map((r) => r.ik));
    const ikReach = Math.max(...inAir.filter((r) => r.prep > 0.5).map((r) => r.ik), 0);
    const layerAir = Math.min(...inAir.map((r) => r.layer));
    const end = rows[rows.length - 1];
    result.weights = { footIKWhileReaching: ikReach, noLiftBeforeTakeoff: noLift, crouchM: crouch, footIKMaxInAir: ikAir, jumpLayerMinInAir: layerAir, footIKAfter: end.ik, layerAfter: end.layer };
    S.check("B02", "離地才給速度、空中 Foot IK 0／跳躍層 1、落地後 Foot IK 回到 1、骨盆預備下沉", noLift && crouch > 0.06 && ikAir < 0.05 && layerAir > 0.99 && end.ik > 0.99 && end.layer < 0.01,
      `預備期高度不變=${noLift}｜骨盆下沉 ${(crouch * 100).toFixed(1)} cm｜空中（伸腳迎地前）Foot IK 最大 ${ikAir.toFixed(2)}、迎地時 ${ikReach.toFixed(2)}、跳躍層最小 ${layerAir.toFixed(2)}｜落地後 Foot IK ${end.ik.toFixed(2)}、跳躍層 ${end.layer.toFixed(2)}`);
  });

  await G("B03", "行走／奔跑跳躍保持水平速度，落地後不突然停下或加速", async () => {
    const det: string[] = [];
    let ok = true;
    for (const kind of ["walk", "run"] as const) {
      const { rows, sp0 } = await jumpOnce(kind);
      const inAir = rows.filter((r) => air(r.ph));
      const iL = rows.findIndex((r) => r.ph === "Landing");
      const post = rows.slice(iL, iL + 12);
      const minAir = Math.min(...inAir.map((r) => r.speed)), minPost = Math.min(...post.map((r) => r.speed)), maxPost = Math.max(...post.map((r) => r.speed));
      const good = minAir > sp0 * 0.95 && minPost > sp0 * 0.8 && maxPost < sp0 + 0.1;
      ok &&= good;
      det.push(`${kind}：起跳前 ${sp0.toFixed(2)}、空中最低 ${minAir.toFixed(2)}、落地後 ${minPost.toFixed(2)}～${maxPost.toFixed(2)} m/s${kind === "run" ? `（跑道 ${RUN_LANE.x}, ${RUN_LANE.z} 朝東）` : ""}`);
    }
    S.check("B03", "行走／奔跑跳躍保持水平速度，落地後不突然停下或加速", ok, det.join("｜"));
  });

  await G("B04", "鏡頭：只跟隨部分跳躍高度，落地後不下沉、不震動", async () => {
    const det: string[] = [];
    let ok = true;
    const cam: Record<string, unknown> = {};
    for (const kind of ["idle", "run"] as const) {
      const { rows } = await jumpOnce(kind);
      const iUp = rows.findIndex((r) => air(r.ph)), iL = rows.findIndex((r) => r.ph === "Landing");
      const take = rows[iUp - 1];
      const base = take.camTy;
      const rise = Math.max(...rows.slice(iUp, iL).map((r) => r.camTy)) - base;
      const apex = Math.max(...rows.slice(iUp, iL).map((r) => r.y)) - take.y;
      // after the landing the look-at point never sinks below its resting height over the ground it landed on
      const dip = Math.max(0, ...rows.slice(iL).map((r) => r.y + 1.42 - r.camTy));
      const good = rise > apex * 0.15 && rise < apex * 0.5 && dip < 0.01;
      ok &&= good;
      cam[kind] = { rise, apex, share: rise / apex, dipBelowBase: dip };
      det.push(`${kind}：鏡頭上升 ${rise.toFixed(2)} m／人物 ${apex.toFixed(2)} m（${((rise / apex) * 100).toFixed(0)}%），落地後低於原位 ${(dip * 100).toFixed(1)} cm`);
    }
    result.camera = cam;
    S.check("B04", "鏡頭：只跟隨部分跳躍高度，落地後不下沉、不震動", ok, det.join("｜"));
  });

  await G("B05", "跳躍中不能拔劍／收劍（掛載點不在空中切換）；落地後可以", async () => {
    await home();
    const w0 = (await play(page, "info()")).weapon;
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Rising"`, 30);
    const refused = !(await play(page, "weapon()"));
    await frames(page, 3);
    const wAir = (await play(page, "info()")).weapon;
    await idle();
    const allowed = await play(page, "weapon()");
    await until(page, `${I}.weapon === "Drawn" || ${I}.weapon === "Sheathed"`, 150);
    await frames(page, 2);
    const w1 = (await play(page, "info()")).weapon;
    S.check("B05", "跳躍中不能拔劍／收劍（掛載點不在空中切換）；落地後可以", refused && wAir === w0 && allowed && w1 !== w0,
      `空中按拔劍：${refused ? "拒絕" : "執行"}，武器 ${w0}→${wAir}｜落地後：${allowed ? "執行" : "拒絕"}，${w0}→${w1}`);
  });

  await G("B06", "落地後立即攻擊：觸地那一格按攻擊，A1 隨即開始，跳躍層讓位", async () => {
    await home();
    if ((await play(page, "info()")).weapon !== "Drawn") { await play(page, "weapon()"); await until(page, `${I}.weapon === "Drawn"`, 150); }
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Landing"`, 60);
    const n0 = (await play(page, "info()")).combat.count.A1;
    await play(page, "attack()");
    const f = await until(page, `${I}.combat.attack === "A1"`, 10);
    await frames(page, 3);
    const i = await play(page, "info()");
    await idle();
    const n1 = (await play(page, "info()")).combat.count.A1;
    S.check("B06", "落地後立即攻擊：觸地那一格按攻擊，A1 隨即開始，跳躍層讓位", f >= 0 && f <= 3 && n1 - n0 === 1 && i.jump.layer < 0.6,
      `按下後第 ${f} 格開始 A1（每格 0.1 s）｜A1 +${n1 - n0}｜3 格後跳躍層 ${i.jump.layer.toFixed(2)}`);
  });

  await G("B07", "截圖：遊戲中三種跳躍的側面／背面關鍵幀（慢動作定格；拍攝當格暫時隱藏地被以看見腿部）", async () => {
    const got: string[] = [];
    // a straight, open 14 m corridor (no trees, rocks, bushes or water) so nothing hides the character
    // the least obstructed straight 12 m lane in four directions: no rocks / trunks / water on it (hard rule), as few
    // crowns and bushes near it as possible
    const lane: any = await ev(page, `(() => { const q = window.__BTA__.play; let best = null; for (let x = -44; x <= 44; x += 2) for (let z = -52; z <= 36; z += 2) for (const yaw of [0, 90, 180, 270]) { const r = yaw * Math.PI / 180, dx = Math.sin(r), dz = Math.cos(r); let ok = true, soft = 0; const h0 = q.ground(x, z).h; for (let k = -1; k <= 12 && ok; k += 1) { const px = x + dx * k, pz = z + dz * k, g = q.ground(px, pz); if (g.water > 0 || g.circles > 0 || Math.abs(g.h - h0) > 1.2) ok = false; else soft += q.softAt(px, pz, 2).length; } if (ok && (!best || soft < best.soft)) best = { x, z, yaw, soft }; } return best; })()`);
    if (!lane) throw new Error("找不到可跑的直線");
    result.pictureLane = lane;
    for (const kind of ["idle", "walk", "run"] as const) {
      for (const view of ["side", "back"] as const) {
        await home(lane.x, lane.z, lane.yaw);
        // side view: the follow camera a quarter round; the stick is camera-relative, so the character is steered
        // sideways on the screen and still runs straight along the corridor
        if (view === "side") await play(page, "cam(1.5708, 0)");
        await frames(page, 6);
        const mag = kind === "run" ? 1 : 0.5;
        if (kind !== "idle") { await play(page, view === "side" ? `input(${-mag}, 0, ${kind === "run"})` : `input(0, ${mag}, ${kind === "run"})`); await frames(page, 10); }
        await play(page, "timeScale(0.12)");
        await play(page, "jump()");
        const snapAt = async (cond: string, name: string) => {
          if ((await until(page, cond, 160)) < 0) return;
          await play(page, "timeScale(0)");
          // (knee-high ground cover hidden for the picture only, so the legs can be seen; restored at once)
          await play(page, "groundCover(false)");
          await frames(page, 1);
          await shot(page, `${shotDir}/${kind}_${view}_${name}.png`);
          await play(page, "groundCover(true)");
          await play(page, "timeScale(0.12)");
          got.push(`${kind}_${view}_${name}`);
        };
        try {
          await snapAt(`${I}.jump.phase === "Takeoff"`, "1_takeoff");
          await snapAt(`${I}.jump.phase === "Apex"`, "2_apex");
          await snapAt(`${I}.jump.phase === "Falling" && ${I}.jump.prep > 0.5`, "3_reach");
          await snapAt(`${I}.jump.phase === "Landing" && ${I}.jump.t > 0.06`, "4_landing");
        } finally {
          await play(page, "timeScale(1)");
          await play(page, "input(0, 0, false)");
        }
        if (view === "side") await play(page, "cam(-1.5708, 0)");
        await idle();
      }
    }
    result.pictures = got;
    S.check("B07", "截圖：遊戲中三種跳躍的側面／背面關鍵幀（慢動作定格；拍攝當格暫時隱藏地被以看見腿部）", got.length === 24, `取得 ${got.length}/24 張`, "render-evidence");
  });

  await G("B08", "穩定性：每種跳躍連續 6 次、跳躍中 Context Lost 還原；Engine／Scene／Loop 1/1/1、JS Error 0、NaN 0", async () => {
    await home();
    const c0 = (await play(page, "info()")).jump.count;
    for (const kind of ["idle", "walk", "run"] as const) {
      if (kind !== "idle") { await play(page, `input(0, ${kind === "run" ? 1 : 0.5}, ${kind === "run"})`); await frames(page, 10); }
      for (let n = 0; n < 6; n++) {
        const before = (await play(page, "info()")).jump.count;
        await play(page, "jump()");
        await until(page, `${I}.jump.count > ${before}`, 30);
        await until(page, `${I}.jump.phase === "Grounded" || ${I}.jump.phase === "Recovery"`, 60);
      }
      await play(page, "input(0, 0, false)");
      await idle();
      await home();
    }
    const c1 = (await play(page, "info()")).jump.count;
    // Context Lost in the air
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Rising" || ${I}.jump.phase === "Apex"`, 30);
    const t0: any = (await snap(page)).totals;
    await loseAndRestore(page);
    await settle(page);
    const t1: any = (await snap(page)).totals;
    await idle();
    const i = await play(page, "info()");
    const back = Math.abs(i.pos[1] - (await play(page, `ground(${i.pos[0]}, ${i.pos[2]})`)).h) < 0.05;
    await play(page, "jump()");
    await until(page, `${I}.jump.phase === "Grounded" && ${I}.jump.count > ${i.jump.count}`, 80);
    const i2 = await play(page, "info()");
    const s: any = await snap(page);
    const lost = t1.testRecovered + t1.naturalRecovered > t0.testRecovered + t0.naturalRecovered && t1.unrecovered === 0;
    result.stability = { jumps: c1 - c0, contextLossRecovered: lost, backOnGround: back, lifecycle: s.lifecycle, loops: s.status.activeRenderLoops, totals: s.totals, nonFinite: i2.nonFinite, capeNaN: i2.cape.nanResets, pageErrors: g.pageErrors };
    S.check("B08", "穩定性：每種跳躍連續 6 次、跳躍中 Context Lost 還原；Engine／Scene／Loop 1/1/1、JS Error 0、NaN 0",
      c1 - c0 === 18 && lost && back && i2.jump.count > i.jump.count && i2.nonFinite === 0 && i2.cape.nanResets === 0 && s.lifecycle.engineInits === 1 && s.lifecycle.sceneInits === 1 && s.status.activeRenderLoops === 1 && s.totals.jsErrors === 0 && s.totals.nonFinite === 0 && g.pageErrors.length === 0,
      `跳躍 ${c1 - c0}/18｜空中 Context Lost 還原=${lost}，落回地面=${back}，之後可再跳｜Engine/Scene/Loop ${s.lifecycle.engineInits}/${s.lifecycle.sceneInits}/${s.status.activeRenderLoops}｜JS Error ${s.totals.jsErrors}，NaN ${s.totals.nonFinite}／${i2.nonFinite}，pageerror ${g.pageErrors.length}`);
  });
  await g.context.close();

  // ------------------------------------------------------------------ Character Lab
  const c = await open(browser, `${BASE}?charlab=1`);
  const P = c.page;
  await waitEntry(P);
  await settle(P);
  await ev(P, REC);
  const labIdle = async () => { for (let i = 0; i < 200; i++) { if (await ev(P, `${I}.jump.phase === "Grounded"`)) return; await frames(P, 1); } };

  await G("B09", "Character Lab：跳躍測試面板存在；原地／行走／奔跑各跳一次（原地踏步），種類與高度正確", async () => {
    const ui = await ev(P, "['labJumpR2','labStep','labJumpInfo'].every((id) => !!document.getElementById(id))");
    const det: string[] = [];
    let ok = !!ui;
    for (const kind of ["idle", "walk", "run"] as const) {
      await play(P, `labJumpKind("${kind}")`);
      await frames(P, 8);
      await recStart(P);
      await ev(P, "document.getElementById('labJumpR2').click()");
      for (let i = 0; i < 90; i++) { await frames(P, 1); if (i > 4 && (await ev(P, `${I}.jump.phase === "Grounded"`))) break; }
      const rows = await recStop(P);
      const apex = Math.max(...rows.map((r) => r.y)) - rows[0].y;
      const k = rows.find((r) => r.ph !== "Grounded")?.kind;
      const good = k === kind && apex >= H[kind] - 0.035 && apex <= H[kind] + 0.005;
      ok &&= good;
      det.push(`${kind}：${k} ${apex.toFixed(3)} m`);
    }
    const txt = await ev(P, "document.getElementById('labJumpInfo').textContent");
    ok &&= /Foot IK 權重/.test(txt) && /垂直速度/.test(txt) && /離地/.test(txt);
    S.check("B09", "Character Lab：跳躍測試面板存在；原地／行走／奔跑各跳一次（原地踏步），種類與高度正確", ok, `面板=${ui}｜${det.join("｜")}｜讀數「${String(txt).split("\n")[0]}」`);
  });

  await G("B10", "Character Lab：原版 R1／新版 R2 切換（R1 無 Takeoff、高度 0.9 m），只影響 Lab", async () => {
    await play(P, `labJumpKind("idle")`);
    await play(P, `jumpStyle("r1")`);
    await frames(P, 3);
    await recStart(P);
    await play(P, "jump()");
    for (let i = 0; i < 90; i++) { await frames(P, 1); if (i > 4 && (await ev(P, `${I}.jump.phase === "Grounded"`))) break; }
    const r1 = await recStop(P);
    await play(P, `jumpStyle("r2")`);
    const s1 = uniq(r1.map((r) => r.ph));
    const apex1 = Math.max(...r1.map((r) => r.y)) - r1[0].y;
    const style = await play(P, "jumpStyle()");
    S.check("B10", "Character Lab：原版 R1／新版 R2 切換（R1 無 Takeoff、高度 0.9 m），只影響 Lab", !s1.includes("Takeoff") && !s1.includes("Apex") && apex1 > 0.85 && apex1 <= 0.905 && style === "r2",
      `R1：${s1.join("→")}，${apex1.toFixed(3)} m｜切回 ${style}`);
  });

  await G("B11", "Character Lab：0.25× 慢動作、暫停、逐格（一格 = 1/60 s）、骨盆／腳掌接觸點標記", async () => {
    await labIdle();
    // slow motion: the same jump takes about four times as many frames
    const framesFor = async (scale: number) => {
      await play(P, `timeScale(${scale})`);
      await play(P, "jump()");
      let n = 0;
      for (; n < 400; n++) { await frames(P, 1); if (n > 3 && (await ev(P, `${I}.jump.phase === "Grounded"`))) break; }
      await play(P, "timeScale(1)");
      return n;
    };
    const f1 = await framesFor(1), f4 = await framesFor(0.25);
    // pause + step
    await play(P, "jump()");
    await until(P, `${I}.jump.phase === "Takeoff" || ${I}.jump.phase === "Rising"`, 30);
    await play(P, "pause(true)");
    await frames(P, 2);
    const a = await play(P, "info()");
    await frames(P, 4);
    const b = await play(P, "info()");
    await play(P, "step()");
    await frames(P, 2);
    const c2 = await play(P, "info()");
    await play(P, "pause(false)");
    const still = a.jump.t === b.jump.t && a.pos[1] === b.pos[1];
    const stepDt = c2.jump.phase === b.jump.phase ? c2.jump.t - b.jump.t : NaN;
    // markers
    await play(P, "jumpMarkers(true)");
    await frames(P, 3);
    const mk = await play(P, "jumpMarkerCount()");
    await play(P, "orbitFrom(0.9, 1.3, 3.4)");
    await frames(P, 2);
    await shot(P, `${shotDir}/charlab_markers.png`).catch(() => undefined);
    await play(P, "jumpMarkers(false)");
    await frames(P, 2);
    const mk0 = await play(P, "jumpMarkerCount()");
    await labIdle();
    result.labTools = { framesAt1x: f1, framesAt025x: f4, pausedStill: still, stepGameSeconds: stepDt, markers: mk, markersAfterOff: mk0 };
    S.check("B11", "Character Lab：0.25× 慢動作、暫停、逐格（一格 = 1/60 s）、骨盆／腳掌接觸點標記", f4 >= f1 * 3 && still && Math.abs(stepDt - 1 / 60) < 0.002 && mk === 4 && mk0 === 0,
      `同一跳：1× ${f1} 格、0.25× ${f4} 格｜暫停時不動=${still}｜逐格前進 ${Number.isFinite(stepDt) ? (stepDt * 1000).toFixed(1) + " ms" : "—"}｜標記 ${mk} 個，關閉後 ${mk0}`);
  });

  await G("B12", "離開 Character Lab 後，正式遊戲回到 R2、1×、不暫停（測試工具不改變遊戲規則）", async () => {
    await play(P, `jumpStyle("r1")`);
    await play(P, "timeScale(0.25)");
    await play(P, "pause(true)");
    await play(P, "enter()");
    await waitEntry(P);
    await settle(P);
    await frames(P, 3);
    const st = await play(P, "jumpStyle()");
    const y0 = (await play(P, "info()")).pos[1];
    await play(P, "jump()");
    let top = 0, n = 0;
    for (; n < 90; n++) { await frames(P, 1); const i = await play(P, "info()"); top = Math.max(top, i.pos[1] - y0); if (n > 4 && i.jump.phase === "Grounded") break; }
    const s: any = await snap(P);
    result.labLeak = { style: st, apexAfterLab: top, frames: n, jsErrors: s.totals.jsErrors, pageErrors: c.pageErrors };
    S.check("B12", "離開 Character Lab 後，正式遊戲回到 R2、1×、不暫停（測試工具不改變遊戲規則）", st === "r2" && top >= 0.615 && top <= 0.655 && n < 30 && s.totals.jsErrors === 0 && c.pageErrors.length === 0,
      `版本 ${st}｜原地跳 ${top.toFixed(3)} m，${n} 格完成｜JS Error ${s.totals.jsErrors}`);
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
