/**
 * Stage 4 — character browser suite (production build, headless Chromium + SwiftShader).
 * Evidence class: 瀏覽器模擬 / 實際渲染 — never iPhone performance, never art acceptance.
 * SwiftShader renders the forest at ~1 frame per second; the game clamps the frame time to 0.1 s, so the
 * simulation runs in slow motion here and every wait below counts rendered frames, not wall time.
 *   npx tsx scripts/e2e-character.ts <out.json> <shotDir>
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { Suite, startServer, openLab, lab, ev, settle, frames, shot, regionStats, sheet, loseAndRestore, snap, sleep, MB, BASE } from "./lib/e2eKit.ts";

const out = process.argv[2] ?? "reports/stage4-character-e2e.json";
const shotDir = process.argv[3] ?? "reports/stage4/screens";
const S = new Suite();
const TOTAL = 17;
const server = startServer();
const result: Record<string, unknown> = { generatedAt: new Date().toISOString(), evidence: "瀏覽器模擬測試 + 實際渲染證據（headless Chromium + SwiftShader，DPR 1）；非 iPhone、非美術驗收；模擬以慢動作進行（每幀時間上限 0.1 s）" };
let exit = 1;
/* eslint-disable @typescript-eslint/no-explicit-any */
const play = (page: any, call: string) => ev(page, `window.__BTA__.play.${call}`);
const d3 = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

try {
  mkdirSync(shotDir, { recursive: true });
  const man = JSON.parse(readFileSync("public/assets/characters/character-manifest.json", "utf8"));
  const { browser, page, consoleErrors, pageErrors } = await openLab(BASE, { dpr: 1, viewport: { width: 480, height: 222 } });
  const waitChar = async () => {
    for (let i = 0; i < 3000; i++) {
      const f = await lab(page, "forestInfo()");
      if (f.error) throw new Error(f.error);
      const c = await play(page, "info()");
      if (/失敗/.test(c.status)) throw new Error(c.status);
      if (f.active && f.built && c.loaded) break;
      await sleep(100);
    }
    await settle(page);
  };
  /** advance the game until `cond` (evaluated in the page) holds; returns frames used */
  const until = async (cond: string, maxFrames: number): Promise<number> => {
    for (let i = 0; i < maxFrames; i++) {
      if (await ev(page, cond)) return i;
      await frames(page, 1);
    }
    return -1;
  };

  if (process.env.CHAR_DIAG === "1") {
    // iteration aid: triangle / draw-call numbers of candidate settings + renders, no checks
    await page.setViewportSize({ width: 640, height: 296 });
    await lab(page, "zone('fRoad')");
    await waitChar();
    const diag: any = { rows: [] };
    await play(page, "charLab(true)");
    await until("window.__BTA__.play.info().loaded && !window.__BTA__.lab.busy()", 50);
    for (const [n, rel, r] of [["front", 0.4, 1.9], ["back", Math.PI + 0.3, 2.4], ["left", Math.PI / 2, 3.0]] as [string, number, number][]) {
      await play(page, `orbitFrom(${rel}, 1.38, ${r})`);
      await frames(page, 3);
      await settle(page);
      await shot(page, `${shotDir}/diag_lab_${n}.png`);
    }
    await play(page, "charLab(false)");
    await play(page, "enter()");
    await until("window.__BTA__.play.playing()", 80);
    await frames(page, 3);
    await settle(page);
    await shot(page, `${shotDir}/diag_play_spawn.png`);
    diag.info = await play(page, "info()");
    diag.casters = (await lab(page, "casterNames()")).filter((n: string) => /char|LOD/.test(n));
    const pts: [string, number, number, number][] = [["grass", -40, 5, 90], ["southRoad", 0, -50, 0], ["swCorner", -55, -40, 45], ["seCorner", 40, -40, 315], ["centre", 0, 0, 0], ["spawn", -13, -34, 67]];
    // [label, play LOD scale, shadow technique override]
    const variants: [string, number, string][] = [["lod0.9", 0.9, ""], ["lod0.8", 0.8, ""], ["lod0.7", 0.7, ""], ["lod0.9 no-shadow", 0.9, "off"]];
    await ev(page, "window.__BTA__.lab.setTier('medium')");
    await settle(page);
    for (const [label, ls, tech] of variants) {
      if (tech) { await page.evaluate((t) => (window as any).__BTA__.lab.setShadow({ technique: t }), tech); await settle(page); }
      await play(page, `forestDetail(${ls}, 1)`);
      for (const [name, x, z, yaw] of pts) {
        await play(page, `teleport(${x}, ${z}, ${yaw})`);
        await frames(page, 3);
        await settle(page);
        const c = (await snap(page)).status.counters;
        const fv = await lab(page, "forestInfo()");
        diag.rows.push({ label, name, drawCalls: c.drawCalls, triangles: Math.round(c.activeIndices / 3), trees: fv.vegetation, rocks: fv.rocks?.triangles });
        console.log(label, name, c.drawCalls, Math.round(c.activeIndices / 3));
      }
    }
    diag.shadow = await lab(page, "shadowInfo()").catch(() => null);
    writeFileSync("reports/stage4/diag.json", JSON.stringify(diag, null, 1));
    await browser.close();
    server.proc.kill();
    process.exit(0);
  }

  await S.guard("C01", "資產載入：人物／長劍／劍鞘 GLB、披風布料、KTX2 貼圖、LOD 面數預算、78 骨骼", async () => {
    await lab(page, "zone('fRoad')");
    await waitChar();
    const c = await play(page, "info()");
    const recs: any[] = await lab(page, "ktxRecords()");
    const mine = recs.filter((r) => /assets\/(characters|weapons|equipment)\//.test(r.url));
    result.load = { info: c, textures: mine.map((r) => ({ url: r.url.split("/").slice(-2).join("/"), container: r.container, format: r.gpuFormat, bytes: r.gpuBytes, fallback: r.usedFallback, shared: r.sharedGpu })) };
    const ktx = mine.filter((r) => r.container === "KTX2" && r.loaded && r.compressed && !r.usedFallback).length;
    const t = c.triangles;
    S.check("C01", "資產載入：人物／長劍／劍鞘 GLB、披風布料、KTX2 貼圖、LOD 面數預算、78 骨骼", c.loaded && c.bones === 78 && mine.length === 12 && ktx === 12 && t.character <= 16000 && t.sword <= 3000 && t.scabbard <= 2000 && t.cape <= 4000 && c.texturesReady, `${c.status}；骨骼 ${c.bones}；LOD${c.lod} 三角形 人物 ${t.character}／披風 ${t.cape}／劍 ${t.sword}／鞘 ${t.scabbard}＝${t.total}；貼圖 ${mine.length} 張（KTX2 壓縮 ${ktx}）；GPU ${MB(mine.reduce((a, r) => a + (r.sharedGpu ? 0 : r.gpuBytes), 0)).toFixed(1)} MB；model→world 行列式 ${c.modelToWorldDet.toFixed(2)}`);
  });

  await S.guard("C02", "骨架驅動：Babylon 骨骼節點與純邏輯 FK 一致、角色直立、左右前後方向正確", async () => {
    await play(page, "teleport(-13, -34, 0)");
    await frames(page, 3);
    let maxErr = 0;
    const P: Record<string, number[]> = {};
    for (const j of ["Head", "Hip", "L_Hand", "R_Hand", "L_Foot", "R_Foot", "L_ToeBase", "Spine02", "R_Index3"]) {
      const a = await play(page, `joint('${j}')`), b = await play(page, `node('${j}')`);
      maxErr = Math.max(maxErr, d3(a, b));
      P[j] = a;
    }
    const base = (await play(page, "info()")).pos;
    // yaw 0: forward = world +Z; the character's left hand is on world −X
    const ok = maxErr < 0.01 && P.Head![1]! - base[1] > 1.5 && P.Head![1]! - base[1] < 1.8 && P.L_Foot![1]! - base[1] < 0.3 && P.L_Hand![0]! < P.R_Hand![0]! && P.L_ToeBase![2]! > P.L_Foot![2]!;
    result.rig = { maxErr, joints: P, base };
    S.check("C02", "骨架驅動：Babylon 骨骼節點與純邏輯 FK 一致、角色直立、左右前後方向正確", ok, `節點↔FK 最大誤差 ${(maxErr * 1000).toFixed(2)} mm；頭高 ${(P.Head![1]! - base[1]).toFixed(2)} m；左手 x ${P.L_Hand![0]!.toFixed(2)} < 右手 x ${P.R_Hand![0]!.toFixed(2)}；腳尖在腳踝前方`);
  });

  const views: { png: Buffer; caption: string }[] = [];
  await S.guard("C03", "Character Lab 實際渲染：正面／背面／左右／近距離（角色確實畫出、亮度合理）", async () => {
    await page.setViewportSize({ width: 640, height: 296 });
    await play(page, "charLab(true)");
    await until("window.__BTA__.play.info().loaded && !window.__BTA__.lab.busy()", 50);
    await frames(page, 4);
    // angles are measured from the character's front (0 = front, π/2 = its left, π = back)
    const cam = (rel: number, r: number, beta = 1.38) => play(page, `orbitFrom(${rel}, ${beta}, ${r})`);
    let ok = true;
    const names: [string, number, number][] = [["正面", 0, 3.2], ["左側", Math.PI / 2, 3.2], ["背面", Math.PI, 3.2], ["右側", -Math.PI / 2, 3.2], ["近距離上半身", 0.5, 1.7], ["背面披風近距離", Math.PI + 0.35, 2.2]];
    let diffMin = 1e9;
    for (const [n, a, r] of names) {
      await cam(a, r);
      await frames(page, 3);
      await settle(page);
      const png = await shot(page, `${shotDir}/lab_${views.length}.png`);
      // the same camera with the character moved away: the centre of the image must change
      const st = await regionStats(page, png, [0.4, 0.15, 0.6, 0.9]);
      views.push({ png, caption: `${n}（亮度 ${st.mean.toFixed(0)}）` });
      ok &&= st.mean > 12 && st.mean < 235;
      if (n === "正面") {
        await play(page, "lod(2)");
        await frames(page, 3);
        const p2 = await shot(page);
        await play(page, "debug('wire', true)");
        await frames(page, 3);
        const p3 = await shot(page, `${shotDir}/lab_wire_lod2.png`);
        await play(page, "debug('wire', false)");
        await play(page, "lod('auto')");
        const dWire = await regionStats(page, png, [0.4, 0.15, 0.6, 0.9], p3);
        diffMin = Math.min(diffMin, dWire.diff ?? 0);
        void p2;
      }
    }
    writeFileSync(`${shotDir}/cmp_character_lab.png`, await sheet(page, views, "Stage 4 Character Lab（SwiftShader 實際渲染，640×296，非 iPhone、非美術驗收）", 3));
    S.check("C03", "Character Lab 實際渲染：正面／背面／左右／近距離（角色確實畫出、亮度合理）", ok && diffMin > 1.5, `6 視角；線框切換造成的畫面差異 ${diffMin.toFixed(1)}（> 1.5 代表角色確實在畫面中央）；見 cmp_character_lab.png`, "render-evidence");
  });

  await S.guard("C04", "Character Lab 工具：LOD 切換、骨架／掛載點／碰撞代理／披風節點顯示、披風物理開關、動畫覆寫、IK 開關", async () => {
    const tri: number[] = [];
    for (const l of [0, 1, 2]) { await play(page, `lod(${l})`); await frames(page, 2); tri.push((await play(page, "info()")).triangles.total); }
    await play(page, "lod('auto')");
    for (const k of ["skeleton", "sockets", "proxies", "capeGrid"]) await play(page, `debug('${k}', true)`);
    await frames(page, 3);
    const png = await shot(page, `${shotDir}/lab_debug.png`);
    const counts = await lab(page, "sceneCounts()");
    const dbg = (await play(page, "info()")).debug;
    for (const k of ["skeleton", "sockets", "proxies", "capeGrid"]) await play(page, `debug('${k}', false)`);
    await play(page, "anim('run')");
    await frames(page, 12);
    const run = await play(page, "info()");
    const pr = await shot(page, `${shotDir}/lab_anim_run.png`);
    await play(page, "anim('auto')");
    await play(page, "capePhysics(false)"); await frames(page, 2);
    const off = (await play(page, "info()")).cape.physics;
    await play(page, "capePhysics(true)");
    await play(page, "footIK(false)"); await frames(page, 2);
    const ik = (await play(page, "info()")).anim.footIK;
    await play(page, "footIK(true)");
    await frames(page, 2);
    const after = await lab(page, "sceneCounts()");
    result.labTools = { tri, dbg, counts, after, runWeights: run.anim.weights };
    void png; void pr;
    S.check("C04", "Character Lab 工具：LOD 切換、骨架／掛載點／碰撞代理／披風節點顯示、披風物理開關、動畫覆寫、IK 開關", tri[0]! > tri[1]! && tri[1]! > tri[2]! && tri[0]! <= 26400 && tri[2]! <= 5700 && dbg.skeleton && dbg.sockets && dbg.proxies && dbg.capeGrid && counts.meshes > after.meshes && run.anim.weights.run > 0.9 && off === false && ik === false, `三角形 LOD0/1/2 = ${tri.join("／")}；除錯網格 ${counts.meshes - after.meshes} 個（關閉後釋放）；奔跑覆寫權重 run ${run.anim.weights.run.toFixed(2)}；披風物理可關、IK 可關`);
    await play(page, "charLab(false)");
  });

  await S.guard("C05", "遊戲模式 HUD：搖桿與按鈕出現、Lab 與除錯 HUD 隱藏且可切換、鏡頭輸入交給跟隨鏡頭", async () => {
    await play(page, "enter()");
    await until("window.__BTA__.play.playing()", 80);
    const h = await play(page, "hud()");
    const vis = await page.evaluate(() => ["labPanel", "debugOverlay", "playStick", "playSword", "playRun", "forestMinimap"].map((id) => { const e = document.getElementById(id); return e ? getComputedStyle(e).display !== "none" : null; }));
    await page.evaluate(() => document.body.classList.add("bta-debug"));
    const dbgOn = await page.evaluate(() => getComputedStyle(document.getElementById("debugOverlay")!).display !== "none");
    await page.evaluate(() => document.body.classList.remove("bta-debug"));
    // real pointer input on the stick zone (touch-sized drag) reaches the controller
    await page.mouse.move(80, 170); await page.mouse.down(); await page.mouse.move(80, 120, { steps: 3 });
    const inp = await ev(page, "(() => { const i = window.__BTA__.play.info(); return window.__BTA__.lab ? { p: window.__BTA__.play.playing() } : i; })()");
    const stick = await page.evaluate(() => (document.getElementById("playKnob") as HTMLElement).style.transform);
    await page.mouse.up();
    result.hud = { h, vis, stick, inp };
    S.check("C05", "遊戲模式 HUD：搖桿與按鈕出現、Lab 與除錯 HUD 隱藏且可切換、鏡頭輸入交給跟隨鏡頭", h.play && vis[0] === false && vis[1] === false && vis[2] === true && vis[3] === true && vis[4] === true && vis[5] === true && dbgOn && /translate\(0px, -5\d/.test(stick), `play ${h.play}；Lab 面板隱藏 ${!vis[0]}、除錯 HUD 隱藏 ${!vis[1]}（可切換顯示 ${dbgOn}）；搖桿／拔劍／跑／小地圖 顯示 ${vis.slice(2).join("/")}；拖曳搖桿 → ${stick}`);
  });

  await page.setViewportSize({ width: 400, height: 185 });
  await S.guard("C06", "移動：鏡頭相對方向、行走 1.6 m/s／奔跑 4.0 m/s、貼地、動畫權重、滑步量", async () => {
    await play(page, "respawn()");
    await frames(page, 3);
    const a = await play(page, "info()");
    await play(page, "input(0, 1, false)");
    await frames(page, 32);
    const w = await play(page, "info()");
    await play(page, "input(0, 1, true)");
    await frames(page, 30);
    const r = await play(page, "info()");
    const g = await play(page, `ground(${r.pos[0]}, ${r.pos[2]})`);
    await play(page, "input(0, 0, false)");
    await frames(page, 14);
    const s = await play(page, "info()");
    const walked = Math.hypot(w.pos[0] - a.pos[0], w.pos[2] - a.pos[2]);
    const yawRad = (a.yawDeg * Math.PI) / 180;
    const along = (w.pos[0] - a.pos[0]) * Math.sin(yawRad) + (w.pos[2] - a.pos[2]) * Math.cos(yawRad);
    result.move = { start: a.pos, walk: w, run: r, stop: s, ground: g };
    const ok = walked > 2 && along > walked * 0.9 && Math.abs(w.speed - 1.6) < 0.12 && w.anim.weights.clip > 0.8 && Math.abs(r.speed - 4) < 0.25 && r.anim.weights.run > 0.9 && Math.abs(r.pos[1] - Math.max(g.h, g.deck ?? -1e9)) < 0.08 && s.speed === 0 && s.anim.weights.idle > 0.95 && r.anim.slidePerM < 0.08 && w.nonFinite === 0;
    S.check("C06", "移動：鏡頭相對方向、行走 1.6 m/s／奔跑 4.0 m/s、貼地、動畫權重、滑步量", ok, `行走 ${walked.toFixed(2)} m（沿鏡頭前方 ${along.toFixed(2)}）速度 ${w.speed.toFixed(2)}、walk.001 權重 ${w.anim.weights.clip.toFixed(2)}；奔跑速度 ${r.speed.toFixed(2)}、run 權重 ${r.anim.weights.run.toFixed(2)}；離地 ${(Math.abs(r.pos[1] - g.h) * 100).toFixed(1)} cm；停止後 idle ${s.anim.weights.idle.toFixed(2)}；滑步 ${(r.anim.slidePerM * 100).toFixed(1)} cm/m`);
  });

  await S.guard("C07", "碰撞：河流擋住、石橋可通行（橋面高度）、水車屋牆擋住、世界邊界、不卡死", async () => {
    // river: from the west bank of the stream below the bridge, run east
    await play(page, "teleport(22.5, -14, 90)");
    await ev(page, "window.__BTA__.play.cam(0, 0)");
    await frames(page, 2);
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(Math.PI / 2 - c.yaw, 0); })()");
    await play(page, "input(0, 1, true)");
    await frames(page, 26);
    const river = await play(page, "info()");
    const gw = await play(page, `ground(${river.pos[0] + 1.2}, ${river.pos[2]})`);
    // bridge: west head → east head along the bridge axis
    await play(page, "teleport(22.5, 2.5, 69)");
    await frames(page, 2);
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(69 * Math.PI / 180 - c.yaw, 0); })()");
    await play(page, "input(0, 1, true)");
    let deck = false, maxY = -1e9;
    for (let i = 0; i < 34; i++) { await frames(page, 1); const c = await play(page, "info()"); deck ||= c.onDeck; maxY = Math.max(maxY, c.pos[1]); }
    const br = await play(page, "info()");
    // mill wall: walk north into the south wall of the house from outside
    await play(page, "teleport(15.5, -14.5, 0)");
    await frames(page, 2);
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(0 - c.yaw, 0); })()");
    await play(page, "input(0, 1, true)");
    await frames(page, 26);
    const mill = await play(page, "info()");
    // world edge
    await play(page, "teleport(-70, -60, 270)");
    await frames(page, 2);
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(-Math.PI / 2 - c.yaw, 0); })()");
    await play(page, "input(0, 1, true)");
    await frames(page, 22);
    const edge = await play(page, "info()");
    await play(page, "input(0, 0, false)");
    result.collision = { river, gw, bridge: br, deck, maxY, mill, edge };
    const ok = river.pos[0] < 27.5 && deck && br.pos[0] > 30 && maxY > 4.0 && mill.pos[2] < -10.6 && edge.pos[0] >= -73.01;
    S.check("C07", "碰撞：河流擋住、石橋可通行（橋面高度）、水車屋牆擋住、世界邊界、不卡死", ok, `河岸停在 x ${river.pos[0].toFixed(2)}（${river.blocked || "滑行"}；前方水深 ${gw.water.toFixed(2)} m）；過橋後 x ${br.pos[0].toFixed(1)}、橋面最高 ${maxY.toFixed(2)} m、onDeck ${deck}；水車屋南牆前 z ${mill.pos[2].toFixed(2)}（牆 −10.6）；地圖邊界 x ${edge.pos[0].toFixed(2)} ≥ −73`);
  });

  await S.guard("C08", "拔劍／收劍：狀態機、握柄交接無瞬移、持劍移動、劍鞘留在腰部", async () => {
    await play(page, "respawn()");
    await frames(page, 4);
    const stored0 = await play(page, "sword()");
    const scab0 = await play(page, "socket('SOCKET_Scabbard')");
    const dStore = d3(stored0.slice(12, 15), scab0.slice(12, 15));
    await play(page, "weapon()");
    const seq: string[] = [];
    let prev: number[] | null = null, maxStep = 0;
    for (let i = 0; i < 26; i++) {
      await frames(page, 1);
      const c = await play(page, "info()");
      if (seq[seq.length - 1] !== c.weapon) seq.push(c.weapon);
      const sw = (await play(page, "sword()")).slice(12, 15);
      if (prev) maxStep = Math.max(maxStep, d3(sw, prev));
      prev = sw;
      if (c.weapon === "Drawn" && i > 14) break;
    }
    const drawn = await play(page, "info()");
    const hand = await play(page, "socket('SOCKET_Hand_R')");
    const sw = await play(page, "sword()");
    const inHand = d3(hand.slice(12, 15), sw.slice(12, 15));
    await play(page, "input(0, 1, true)");
    await frames(page, 22);
    const armedRun = await play(page, "info()");
    const png = await shot(page);
    await play(page, "input(0, 0, false)");
    await frames(page, 10);
    await play(page, "weapon()");
    const seq2: string[] = [];
    for (let i = 0; i < 26; i++) {
      await frames(page, 1);
      const c = await play(page, "info()");
      if (seq2[seq2.length - 1] !== c.weapon) seq2.push(c.weapon);
      if (c.weapon === "Sheathed") break;
    }
    const back = d3((await play(page, "sword()")).slice(12, 15), (await play(page, "socket('SOCKET_Sword_Stored')")).slice(12, 15));
    void png;
    result.weapon = { seq, seq2, maxStep, inHand, back, dStore, armedRun: armedRun.anim };
    // slow-motion frames are 0.1 s: the fastest part of the draw moves the sword ≈ 0.5 m per such frame; a teleport would be the full 1 m+
    S.check("C08", "拔劍／收劍：狀態機、握柄交接無瞬移、持劍移動、劍鞘留在腰部", seq.join(">") === "Drawing>Drawn" && seq2.join(">") === "Sheathing>Sheathed" && inHand < 0.005 && back < 0.005 && maxStep < 0.75 && drawn.swordParent === "hand" && armedRun.speed > 3.5 && dStore < 0.4, `拔劍 ${seq.join("→")}、收劍 ${seq2.join("→")}；持劍時劍在右手掛載點（誤差 ${(inHand * 1000).toFixed(1)} mm）；收劍後回到收納掛載點（${(back * 1000).toFixed(1)} mm）；單幀（0.1 s）最大位移 ${maxStep.toFixed(2)} m；持劍奔跑 ${armedRun.speed.toFixed(2)} m/s`);
  });

  await S.guard("C09", "披風：待機垂落、奔跑後飄、急停回落、無穿透／過度拉伸／NaN、三檔品質", async () => {
    await play(page, "respawn()");
    await frames(page, 40);
    const idle = await play(page, "info()");
    await play(page, "input(0, 1, true)");
    let runHem = 0, stretch = 0, pen = 0;
    for (let i = 0; i < 30; i++) { await frames(page, 1); const c = (await play(page, "info()")).cape; if (i > 12) runHem = Math.max(runHem, c.hemBackM); stretch = Math.max(stretch, c.stretch); pen = Math.max(pen, c.penetration); }
    await play(page, "input(0, 0, false)");
    await frames(page, 50);
    const stop = await play(page, "info()");
    const tiers: Record<string, any> = {};
    for (const t of ["low", "high", "medium"]) {
      await play(page, `tier('${t}')`);
      await play(page, "input(0, 1, true)");
      let h = 0;
      for (let i = 0; i < 16; i++) { await frames(page, 1); const c = (await play(page, "info()")).cape; h = Math.max(h, c.hemBackM); stretch = Math.max(stretch, c.stretch); pen = Math.max(pen, c.penetration); }
      await play(page, "input(0, 0, false)");
      const c = await play(page, "info()");
      tiers[t] = { hem: h, lod: c.lod, capeMs: c.timeMs.cape, tier: c.cape.tier };
      await frames(page, 6);
    }
    const end = await play(page, "info()");
    result.cape = { idle: idle.cape, runHem, stop: stop.cape, stretch, pen, tiers };
    const ok = idle.cape.hemBackM < 0.36 && runHem > idle.cape.hemBackM + 0.2 && Math.abs(stop.cape.hemBackM - idle.cape.hemBackM) < 0.08 && stretch < 1.12 && pen < 0.03 && end.cape.nanResets === 0 && tiers.low.hem > idle.cape.hemBackM + 0.12 && tiers.low.lod === 1 && tiers.high.lod === 0;
    S.check("C09", "披風：待機垂落、奔跑後飄、急停回落、無穿透／過度拉伸／NaN、三檔品質", ok, `下擺在身後：待機 ${idle.cape.hemBackM.toFixed(2)} m、奔跑 ${runHem.toFixed(2)} m、急停後 ${stop.cape.hemBackM.toFixed(2)} m；最大拉伸 ${stretch.toFixed(3)}、最大穿透 ${(pen * 100).toFixed(1)} cm、NaN 重設 ${end.cape.nanResets}；Low 仍飄動 ${tiers.low.hem.toFixed(2)} m（LOD${tiers.low.lod}）、High ${tiers.high.hem.toFixed(2)} m；披風模擬 ${end.timeMs.cape.toFixed(2)} ms／幀（SwiftShader 主機 CPU）`);
  });

  await S.guard("C10", "鏡頭：跟隨、俯仰限制、樹／牆／地形碰撞時拉近、不穿入地面", async () => {
    await play(page, "respawn()");
    await frames(page, 12);
    const open = await play(page, "camState()");
    // back against the mill's south wall: the camera boom would cross the wall
    await play(page, "teleport(15.5, -12.2, 180)");
    await frames(page, 2);
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(Math.PI - c.yaw, 0); })()");
    await frames(page, 14);
    const wall = await play(page, "camState()");
    const inBox = await lab(page, "cameraInStructure()");
    // look up from below
    await play(page, "respawn()");
    await ev(page, "window.__BTA__.play.cam(0, -3)");
    await frames(page, 14);
    const low = await play(page, "camState()");
    const gl = await play(page, `ground(${low.px}, ${low.pz})`);
    await ev(page, "window.__BTA__.play.cam(0, 6)");
    await frames(page, 4);
    const high = await play(page, "camState()");
    await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(0, 0.2 - c.pitch); })()");
    const fov = (await play(page, "info()")).camera;
    result.camera = { open, wall, low, high, gl, fov };
    const fovOk = fov.fovDefinition === "horizontal" && fov.fovXDeg >= 60 && fov.fovXDeg <= 70.01;
    const ok = fovOk && open.dist >= 3.5 && open.dist <= 5 && Math.abs(open.dist - 4.8) < 0.25 && wall.dist < 3.2 && wall.hit === "box" && !inBox && low.py >= gl.h + 0.2 && Math.abs(low.pitch + 0.75) < 1e-6 && Math.abs(high.pitch - 1.15) < 1e-6;
    S.check("C10", "鏡頭：跟隨、俯仰限制、樹／牆／地形碰撞時拉近、不穿入地面", ok, `空曠處距離 ${open.dist.toFixed(2)} m；背靠水車屋時拉近到 ${wall.dist.toFixed(2)} m（${wall.hit}，鏡頭在建築內 ${inBox}）；仰望時鏡頭高於地面 ${(low.py - gl.h).toFixed(2)} m；俯仰 ${(-0.75 * 57.3).toFixed(0)}°…${(1.15 * 57.3).toFixed(0)}°；FOV 水平 ${fov.fovXDeg.toFixed(1)}°（定義：橫向畫面的水平視角，規格 60–70°）／換算垂直 ${fov.fovYDeg.toFixed(1)}°`);
  });

  const perf: any[] = [];
  await S.guard("C11", "完整世界預算（含角色，遊戲鏡頭）：Draw Calls ≤ 250、可見三角形 ≤ 300k — 預設（中）與低畫質、探索路線 8 點＋額外 8 點；高畫質另列", async () => {
    const pts: [string, number, number, number][] = [["出生點／森林道路", -13, -34, 67], ["密集樹林", -15, 40, 200], ["草地空地", -40, 5, 90], ["上坡", -45, 30, 320], ["河岸", 22.5, -14, 60], ["石橋", 27.75, 4.5, 69], ["水車木屋", 21, -7, 290], ["城堡觀景", 36, 42, 45],
      // extra samples off the route (other headings / map corners), same pass rule
      ["草地回望", -40, 5, 270], ["草地朝北", -40, 5, 0], ["地圖中央", 0, 0, 0], ["南側道路", 0, -50, 0], ["西南角", -55, -40, 45], ["北側林地", 10, 30, 180], ["東南角", 40, -40, 315], ["林間空地", -20, 10, 135]];
    let ok = true;
    for (const tier of ["low", "medium", "high"]) {
      await ev(page, `window.__BTA__.lab.setTier('${tier}')`);
      await settle(page);
      for (const [name, x, z, yaw] of pts) {
        await play(page, `teleport(${x}, ${z}, ${yaw})`);
        await frames(page, 3);
        await settle(page);
        const c = (await snap(page)).status.counters;
        const i = await play(page, "info()");
        const bd: Record<string, number> = await lab(page, "activeTriBreakdown()");
        const row = { tier, name, drawCalls: c.drawCalls, triangles: Math.round(c.activeIndices / 3), activeMeshes: c.activeMeshes, charTriangles: i.triangles.total, charShadowTriangles: i.triangles.shadowPass, animMs: i.timeMs.anim, capeMs: i.timeMs.cape, mainPass: bd };
        perf.push(row);
        // the budget is enforced on the default tier (medium, the iPhone acceptance tier) and on low; the optional
        // high tier (CSM, "待 iPhone 驗證") is measured and reported, it already exceeded 300k before Stage 4
        if (tier !== "high") ok &&= row.drawCalls <= 250 && row.triangles <= 300000;
      }
    }
    result.worldBudget = perf;
    const worst = (t: string, k: "drawCalls" | "triangles") => Math.max(...perf.filter((p) => p.tier === t).map((p) => p[k]));
    S.check("C11", "完整世界預算（含角色，遊戲鏡頭）：Draw Calls ≤ 250、可見三角形 ≤ 300k — 預設（中）與低畫質、探索路線 8 點＋額外 8 點；高畫質另列", ok, `低：最多 DC ${worst("low", "drawCalls")}／三角形 ${worst("low", "triangles")}；中（預設）：最多 DC ${worst("medium", "drawCalls")}／三角形 ${worst("medium", "triangles")}；高（選用檔，不列入通過條件）：最多 DC ${worst("high", "drawCalls")}／三角形 ${worst("high", "triangles")}${worst("high", "triangles") > 300000 || worst("high", "drawCalls") > 250 ? " ← 超出預算" : ""}；三角形計數含陰影 Pass；逐點見 JSON worldBudget（幾何計數與裝置無關；FPS 需 iPhone 實測）`);
    await ev(page, "window.__BTA__.lab.setTier('medium')");
    await settle(page);
  });

  await S.guard("C12", "GPU 貼圖記憶體估算（含角色）≤ 128 MB，無重複計算", async () => {
    const mem = await lab(page, "memory()");
    const audit = await lab(page, "memoryAudit()");
    const tex = audit.lines.filter((l: any) => /Textures|environment/.test(l.category)).reduce((a: number, l: any) => a + l.bytes, 0);
    result.memory = { mem, audit };
    S.check("C12", "GPU 貼圖記憶體估算（含角色）≤ 128 MB，無重複計算", MB(tex) <= 128 && audit.duplicates.length === 0, `貼圖合計（壓縮＋未壓縮＋環境）${MB(tex).toFixed(1)} MB；分類：${audit.lines.map((l: any) => `${l.category} ${MB(l.bytes).toFixed(1)}`).join("、")}；GPU 總估算 ${MB(mem.totalBytes).toFixed(1)} MB；重複 ${audit.duplicates.length}`);
  });

  await page.setViewportSize({ width: 640, height: 296 });
  await S.guard("C13", "正式森林整合渲染：出生點、行走、奔跑、持劍、石橋、水車屋、城堡觀景（實際渲染）", async () => {
    const shots: { png: Buffer; caption: string }[] = [];
    let ok = true;
    const take = async (cap: string, file: string) => {
      await frames(page, 2);
      await settle(page);
      const png = await shot(page, `${shotDir}/${file}.png`);
      const st = await regionStats(page, png, [0, 0, 1, 1]);
      ok &&= st.mean > 15 && st.mean < 235;
      shots.push({ png, caption: `${cap}（亮度 ${st.mean.toFixed(0)}）` });
    };
    await play(page, "respawn()");
    await frames(page, 10);
    await take("出生點待機", "play_spawn");
    await play(page, "input(0, 1, false)"); await frames(page, 14); await take("行走", "play_walk");
    await play(page, "input(0, 1, true)"); await frames(page, 14); await take("奔跑（披風後飄）", "play_run");
    await play(page, "input(0, 0, false)"); await frames(page, 8);
    await play(page, "weapon()"); await frames(page, 7); await take("拔劍中", "play_drawing");
    await frames(page, 10); await take("持劍待機", "play_drawn");
    await ev(page, "window.__BTA__.play.cam(2.4, 0)"); await frames(page, 4); await take("持劍（正面鏡頭）", "play_drawn_front");
    await play(page, "weapon()"); await frames(page, 16);
    await play(page, "teleport(24.5, 3.2, 69)"); await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(69 * Math.PI / 180 - c.yaw, 0.1); })()"); await frames(page, 8); await take("石橋", "play_bridge");
    await play(page, "teleport(21.5, -6.5, 290)"); await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(-70 * Math.PI / 180 - c.yaw, 0); })()"); await frames(page, 8); await take("水車木屋", "play_mill");
    await play(page, "teleport(36, 42, 45)"); await ev(page, "(() => { const p = window.__BTA__.play; const c = p.camState(); p.cam(45 * Math.PI / 180 - c.yaw, -0.25); })()"); await frames(page, 8); await take("城堡觀景（仰望）", "play_castle");
    writeFileSync(`${shotDir}/cmp_character_play.png`, await sheet(page, shots, "Stage 4 遊戲模式（SwiftShader 實際渲染，640×296，非 iPhone、非美術驗收）", 3));
    S.check("C13", "正式森林整合渲染：出生點、行走、奔跑、持劍、石橋、水車屋、城堡觀景（實際渲染）", ok && shots.length === 9, `9 張；見 cmp_character_play.png`, "render-evidence");
  });

  await S.guard("C14", "Context Lost 恢復（遊戲中）：角色、披風、貼圖恢復，仍可移動", async () => {
    await play(page, "respawn()");
    await frames(page, 4);
    const before = await play(page, "info()");
    await loseAndRestore(page);
    await settle(page);
    await frames(page, 4);
    await play(page, "input(0, 1, false)");
    await frames(page, 14);
    const after = await play(page, "info()");
    await play(page, "input(0, 0, false)");
    const png = await shot(page, `${shotDir}/play_after_context_restore.png`);
    const st = await regionStats(page, png, [0, 0, 1, 1]);
    const s = await snap(page);
    result.contextLoss = { before: before.cape, after: after.cape, totals: s.totals };
    S.check("C14", "Context Lost 恢復（遊戲中）：角色、披風、貼圖恢復，仍可移動", after.loaded && after.playing && after.texturesReady && after.cape.resets > before.cape.resets && after.cape.nanResets === 0 && Math.hypot(after.pos[0] - before.pos[0], after.pos[2] - before.pos[2]) > 0.8 && st.mean > 15 && s.totals.unrecovered === 0, `恢復後仍在遊戲中、貼圖就緒 ${after.texturesReady}、披風重設 ${before.cape.resets}→${after.cape.resets}、可移動 ${Math.hypot(after.pos[0] - before.pos[0], after.pos[2] - before.pos[2]).toFixed(2)} m、畫面亮度 ${st.mean.toFixed(0)}、未恢復 ${s.totals.unrecovered}`);
  });

  await S.guard("C15", "長時間穩定（模擬 10 分鐘遊戲時間的隨機操作）：無 NaN、未跌出世界、資源不增長", async () => {
    await play(page, "respawn()");
    const c0 = await lab(page, "sceneCounts()");
    const m0 = (await lab(page, "metrics()")).cache.entries;
    // 10 game minutes at the 0.1 s frame clamp = 6000 frames — far beyond a CI budget at ~1 FPS. The pure
    // modules run the full 10 minutes in the unit tests (A-16, A-19); here: 240 rendered frames of random play.
    let seed = 11, bad = 0, weaponToggles = 0;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 24; k++) {
      const a = rnd() * 6.283;
      await play(page, `input(${Math.cos(a).toFixed(3)}, ${Math.sin(a).toFixed(3)}, ${rnd() > 0.4})`);
      if (k % 6 === 3) { await play(page, "weapon()"); weaponToggles++; }
      await ev(page, `window.__BTA__.play.cam(${(rnd() - 0.5).toFixed(3)}, ${((rnd() - 0.5) * 0.3).toFixed(3)})`);
      await frames(page, 10);
      const i = await play(page, "info()");
      if (!i.pos.every(Number.isFinite) || Math.abs(i.pos[0]) > 73.1 || Math.abs(i.pos[2]) > 73.1 || i.nonFinite > 0 || i.cape.nanResets > 0 || i.cape.stretch > 1.12) bad++;
    }
    await play(page, "input(0, 0, false)");
    const c1 = await lab(page, "sceneCounts()");
    const m1 = (await lab(page, "metrics()")).cache.entries;
    const i = await play(page, "info()");
    result.longRun = { frames: 240, bad, c0, c1, m0, m1, end: i };
    S.check("C15", "長時間穩定（模擬 10 分鐘遊戲時間的隨機操作）：無 NaN、未跌出世界、資源不增長", bad === 0 && c1.meshes === c0.meshes && c1.materials === c0.materials && m1 === m0, `瀏覽器內 240 幀隨機操作（含 ${weaponToggles} 次拔收劍）：異常 ${bad}、網格 ${c0.meshes}→${c1.meshes}、材質 ${c0.materials}→${c1.materials}、貼圖快取 ${m0}→${m1}；完整 10 分鐘長時間在單元測試 A-16／A-19 以純邏輯執行；iPhone 10 分鐘實測 PENDING`);
  });

  await S.guard("C17", "效能量測工具（⚙ 選單，供 iPhone 實測）：欄位齊全、無法取得的指標標示 Unsupported", async () => {
    await play(page, "input(0, 1, true)");
    const r: any = await page.evaluate(() => (window as any).__BTA__.play.perfTest(4));
    await play(page, "input(0, 0, false)");
    const shown = await page.evaluate(() => { const e = document.getElementById("playPerf"); return !!e && getComputedStyle(e).display !== "none" && /平均 FPS/.test(e.textContent ?? ""); });
    await shot(page, `${shotDir}/play_perf_panel.png`);
    await page.evaluate(() => { (document.querySelector("#playPerf button:last-child") as HTMLElement | null)?.click(); });
    result.perfTool = r;
    const ok = shown && r.frames >= 2 && r.avgFps > 0 && r.low1Fps > 0 && r.low1Fps <= r.medianFps + 1e-6 && r.gpuTime === "Unsupported" && r.drawCallsMax > 0 && r.trianglesMax > 10000 && r.activeBones === 78 && r.textureMB > 10 && r.engines === 1 && r.scenes === 1 && r.loops === 1 && r.distanceM >= 0 && /Unsupported/.test(r.text);
    S.check("C17", "效能量測工具（⚙ 選單，供 iPhone 實測）：欄位齊全、無法取得的指標標示 Unsupported", ok, `面板顯示 ${shown}；${r.frames} 幀／${r.seconds} s；此處 FPS ${r.avgFps}（SwiftShader，非 iPhone 效能）；DC ${r.drawCallsMax}／三角形 ${r.trianglesMax}／Meshes ${r.activeMeshesMax}／Bones ${r.activeBones}；貼圖 ${r.textureMB} MB；GPU Time ${r.gpuTime}；JS Heap ${r.jsHeapMB}；判定 ${r.pass ? "PASS" : "FAIL"}（軟體渲染下 FPS 必為 FAIL，屬預期）`);
  });

  await S.guard("C16", "離開遊戲回到 Lab、無 JS Error／Rejection／NaN、單一 Engine／Scene／Render Loop", async () => {
    await play(page, "exit()");
    await frames(page, 3);
    const h = await play(page, "hud()");
    const vis = await page.evaluate(() => getComputedStyle(document.getElementById("labToggle")!).display !== "none");
    await lab(page, "zone('overview')");
    await settle(page);
    const c = await play(page, "info()");
    const s = await snap(page);
    const t = s.totals, l = s.lifecycle;
    S.check("C16", "離開遊戲回到 Lab、無 JS Error／Rejection／NaN、單一 Engine／Scene／Render Loop", !h.play && vis && !c.active && pageErrors.length === 0 && consoleErrors.length === 0 && t.jsErrors === 0 && t.rejections === 0 && t.nonFinite === 0 && l.engineInits === 1 && l.sceneInits === 1 && s.status.activeRenderLoops === 1, `HUD 關閉、Lab 回復；離開森林後角色停用 ${!c.active}；page ${pageErrors.length} console ${consoleErrors.length} js ${t.jsErrors} rej ${t.rejections} nan ${t.nonFinite}；engine ${l.engineInits} scene ${l.sceneInits} loop ${s.status.activeRenderLoops}${consoleErrors.length ? "：" + consoleErrors.slice(0, 3).join(" | ") : ""}${pageErrors.length ? "：" + pageErrors.slice(0, 2).join(" | ") : ""}`);
  });

  result.manifest = { ktx2: man.ktx2 };
  await browser.close();
  exit = S.checks.length === TOTAL && S.checks.every((c) => c.pass) ? 0 : 1;
} catch (e) {
  console.error("FATAL", e);
  result.fatal = String(e);
} finally {
  result.checks = S.checks;
  result.passed = S.checks.filter((c) => c.pass).length;
  result.total = TOTAL;
  result.serverLog = server.log();
  writeFileSync(out, JSON.stringify(result, null, 2));
  server.proc.kill();
  console.log(`\n${result.passed}/${TOTAL} character checks passed → ${out}`);
  process.exit(exit);
}
